import apiClient, { type SessionBoundConfig } from './client';

export const deliveryOutcomes = ['FULL', 'PARTIAL', 'INTERRUPTED', 'DISPUTED'] as const;
export type DeliveryOutcome = typeof deliveryOutcomes[number];
export type CompletionMethod = 'LEGACY' | 'CAPACITY_PREPAID' | 'UNAVAILABLE';
export const pendingDeliveryKey = 'pendingCapacityDelivery';

export function storedDelivery(raw: string | null, providerId: string | null, bookingId: string): DeliveryOutcome | undefined {
  if (!raw || !providerId) return undefined;
  try {
    const value = JSON.parse(raw);
    if (value?.providerId === providerId && value?.bookingId === bookingId && deliveryOutcomes.includes(value.outcome)) {
      return value.outcome;
    }
  } catch {
    // Old or corrupted local state cannot supply a declaration.
  }
}

export function completionMethod(value: unknown): CompletionMethod {
  if (!value || typeof value !== 'object') return 'UNAVAILABLE';
  const capability = value as Record<string, unknown>;
  if (capability.method === 'CAPACITY_PREPAID' && capability.paymentVerified === true) return 'CAPACITY_PREPAID';
  if (capability.method === 'LEGACY' && capability.paymentVerified === false) return 'LEGACY';
  return 'UNAVAILABLE';
}

type BookingRead = { _id: string; status: string; completion?: unknown };
function matchesBooking(booking: BookingRead | undefined, id: string): booking is BookingRead {
  return booking?._id === id && typeof booking.status === 'string';
}

function statusOf(error: unknown): number | undefined {
  return (error as { response?: { status?: number } })?.response?.status;
}

export type CompletionResult = 'confirmed' | 'retry' | 'uncertain' | 'stale' | 'unauthorized' | 'rejected' | 'busy';

export async function submitCapacityCompletion(
  id: string,
  outcome: DeliveryOutcome,
  expectedSession: string,
  signal: AbortSignal,
  pending: { current: boolean },
  remember?: () => Promise<void>,
): Promise<CompletionResult> {
  if (pending.current) return 'busy';
  if (!deliveryOutcomes.includes(outcome)) return 'rejected';
  pending.current = true;
  const path = '/booking/' + encodeURIComponent(id);
  const config: SessionBoundConfig = { expectedSession, signal, timeout: 8000 };
  const read = async () => {
    const { data } = await apiClient.get<{ success: boolean; booking?: BookingRead }>(path, config);
    if (!data.success || !matchesBooking(data.booking, id)) throw new Error('Booking could not be verified');
    return data.booking;
  };
  const canComplete = (booking: BookingRead) => booking.status.toLowerCase() === 'in_progress' &&
    completionMethod(booking.completion) === 'CAPACITY_PREPAID';
  const hasCompleted = (booking: BookingRead) => booking.status.toLowerCase() === 'completed';
  try {
    const initial = await read();
    if (signal.aborted) return 'uncertain';
    if (hasCompleted(initial)) return 'confirmed';
    if (!canComplete(initial)) return 'stale';
    await remember?.();
    if (signal.aborted) return 'uncertain';
    try {
      const { data } = await apiClient.post<{ success: boolean; booking?: BookingRead }>(
        path + '/complete', { deliveryDeclaration: { version: 1, outcome } }, config,
      );
      if (!signal.aborted && data.success && matchesBooking(data.booking, id) && hasCompleted(data.booking)) return 'confirmed';
    } catch (error) {
      const status = statusOf(error);
      if (status === 401 || status === 403) return 'unauthorized';
      if (status === 400 || status === 422) return 'rejected';
    }
    if (signal.aborted) return 'uncertain';
    const current = await read();
    if (signal.aborted) return 'uncertain';
    if (hasCompleted(current)) return 'confirmed';
    return canComplete(current) ? 'retry' : 'stale';
  } catch (error) {
    const status = statusOf(error);
    if (status === 401 || status === 403) return 'unauthorized';
    return status === 404 ? 'stale' : 'uncertain';
  } finally {
    pending.current = false;
  }
}
