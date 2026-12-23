import apiClient from "./client";

export const isTerminalBooking = (status: unknown) =>
  typeof status === "string" &&
  ["completed", "cancelled", "canceled", "cancalled", "rejected"].includes(status.toLowerCase());

export const isActiveAssignment = (booking: { status?: string; assignmentStatus?: string } | null) =>
  !!booking && !isTerminalBooking(booking.status) &&
  booking.assignmentStatus !== "OFFERED" &&
  (booking.assignmentStatus === "ASSIGNED" ||
    ["assigned", "accepted", "in_progress", "provider_on_the_way", "provider_arrived", "on_the_way", "arrived", "trip_started"].includes(
      booking.status?.toLowerCase() ?? ""
    ));

export interface ActiveAssignment {
  _id: string;
  status?: string;
  assignmentStatus?: string;
}

export async function fetchActiveAssignment(signal?: AbortSignal): Promise<ActiveAssignment | null> {
  const { data } = await apiClient.get<{ success: boolean; booking: ActiveAssignment | null }>(
    "/booking/active/servicer", { timeout: 5000, signal }
  );
  if (!data?.success || !("booking" in data) || (data.booking !== null &&
      (typeof data.booking?._id !== "string" || typeof data.booking.status !== "string"))) {
    throw new Error("Invalid active booking response");
  }
  return isActiveAssignment(data.booking) ? data.booking : null;
}

export interface RecoveredOffer {
  bookingId: string;
  offerToken: string;
  assignmentExpiresAt: string;
  service: string;
  address: string;
  totalPrice?: number;
  employeeCount?: number;
  createdAt?: string;
  isScheduled?: boolean;
  scheduleDateTime?: string;
  durationInMinutes?: number | string;
  hours?: number | string;
  hrs?: number | string;
  durationHours?: number | string;
  timeSlot?: string;
  slot?: string;
  slotLabel?: string;
  servicerName?: string;
  location?: { type?: string; coordinates?: number[] };
  coordinates?: number[];
  userLocation?: { coordinates?: number[] };
  distance?: string | number;
  distanceKm?: number;
  distanceMeters?: number;
  user?: {
    name?: string;
    fullname?: string;
    phoneNo?: string;
    phone?: string;
    phoneNumber?: string;
    phoneMasked?: string;
  };
  userName?: string;
  userPhone?: string;
  phoneNo?: string;
}

export async function fetchRecoverableOffer(signal?: AbortSignal): Promise<(RecoveredOffer & { expiresAt: number }) | null> {
  const { data } = await apiClient.get<{ success: boolean; offer: RecoveredOffer | null }>(
    "/booking/active/servicer/offer", { timeout: 5000, signal }
  );
  if (!data?.success || !("offer" in data)) throw new Error("Invalid offer response");
  const offer = data.offer;
  if (offer === null) return null;
  if (typeof offer?.bookingId !== "string" || !offer.bookingId ||
      typeof offer.offerToken !== "string" || !offer.offerToken ||
      typeof offer.assignmentExpiresAt !== "string" || !Number.isFinite(Date.parse(offer.assignmentExpiresAt))) {
    throw new Error("Invalid recovered offer");
  }
  const expiresAt = getOfferDeadline(offer);
  return expiresAt === null ? null : { ...offer, expiresAt };
}

export async function isLegacyOfferOpen(id: string, signal?: AbortSignal) {
  try {
    const { data } = await apiClient.get<{ success: boolean; booking: ActiveAssignment }>(
      `/booking/${encodeURIComponent(id)}`, { timeout: 3000, signal }
    );
    if (!data?.success || data.booking?._id !== id) return undefined;
    if (isTerminalBooking(data.booking.status)) return false;
    return data.booking.assignmentStatus ? data.booking.assignmentStatus === "OFFERED" : undefined;
  } catch (error: any) {
    return [403, 404].includes(error?.response?.status) ? false : undefined;
  }
}

// Capacity dispatch and socket recovery send the same token-bound payload.
// Managed legacy dispatch also uses tokens, with customer details in its event.
export const isRecoveryOfferSignal = (payload: any) =>
  !!payload?.offerToken && payload.assignmentExpiresAt != null && !payload.user && !payload.isAdminManual;

export function createRecoveredOfferDeadline() {
  const deadlines = new Map<string, number>();
  return (offer: RecoveredOffer & { expiresAt: number }, now = Date.now()) => {
    const key = JSON.stringify([offer.bookingId, offer.offerToken]);
    const deadline = Math.min(offer.expiresAt, deadlines.get(key) ?? offer.expiresAt);
    if (!deadlines.has(key) && deadlines.size >= 128) {
      const oldest = deadlines.keys().next();
      if (!oldest.done) deadlines.delete(oldest.value);
    }
    deadlines.set(key, deadline);
    return deadline > now ? deadline : null;
  };
}

// Coalesce overlapping signals into one trailing read. Discard the superseded snapshot.
export function createRecoveryRead<T>(read: (isCurrent: () => boolean) => Promise<T | undefined>) {
  let pending: Promise<T | undefined> | undefined;
  let requested = 0;
  let stopped = false;
  return {
    refresh() {
      if (stopped) return Promise.resolve(undefined);
      requested++;
      pending ??= (async () => {
        while (!stopped) {
          const snapshot = requested;
          const isCurrent = () => !stopped && snapshot === requested;
          const result = await read(isCurrent);
          if (isCurrent()) return result;
        }
      })().finally(() => { pending = undefined; });
      return pending;
    },
    stop() { stopped = true; },
  };
}

export function getOfferDeadline(payload: {
  assignmentExpiresAt?: string | number;
  expiresAt?: string | number;
  offerToken?: string;
}, receivedAt = Date.now()): number | null {
  const raw = payload.assignmentExpiresAt ?? payload.expiresAt;
  if (raw == null) return payload.offerToken ? null : receivedAt + 50_000;
  const deadline = typeof raw === "number" ? raw : Date.parse(raw);
  return Number.isFinite(deadline) && deadline > receivedAt ? deadline : null;
}

export function createOfferTracker() {
  const seen = new Map<string, { deadline: number; tokens: Set<string> }>();
  return (id: string, deadline: number, token?: string) => {
    const previous = seen.get(id);
    if (previous && (!token || previous.tokens.has(token) || deadline < previous.deadline)) return false;
    const tokens = previous?.tokens ?? new Set<string>();
    if (token) tokens.add(token);
    seen.set(id, { deadline, tokens });
    return true;
  };
}

export const offerResponsePayload = (bookingId: string, offerToken?: string) =>
  offerToken === undefined ? { bookingId } : { bookingId, offerToken };

export async function respondToSoloOffer(
  pending: { current: boolean },
  send: () => void,
  confirmed: () => Promise<boolean>,
  signal: AbortSignal,
  pause = waitForOfferUpdate,
) {
  if (pending.current || signal.aborted) return;
  pending.current = true;
  try {
    send();
    for (let attempt = 0; attempt < 3 && !signal.aborted; attempt++) {
      if (attempt) await pause(signal);
      if (!signal.aborted && await confirmed()) return true;
    }
    return false;
  } finally {
    pending.current = false;
  }
}

function waitForOfferUpdate(signal: AbortSignal) {
  return new Promise<void>(resolve => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, 700);
    signal.addEventListener("abort", done);
  });
}
