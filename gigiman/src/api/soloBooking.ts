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
  if (!data.success || !("booking" in data)) throw new Error("Invalid active booking response");
  return data.booking?._id && isActiveAssignment(data.booking) ? data.booking : null;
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
