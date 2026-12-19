import axios from 'axios';
import apiClient from './client';

export interface ShiftIncentive {
  hourlyAmount: number;
  currency: string;
  note?: string;
}

export interface ShiftOccurrence {
  _id: string;
  serviceDate: string;
  name: string;
  kind: 'REGULAR' | 'SPECIAL' | 'FESTIVAL';
  startsAt: string;
  endsAt: string;
  capacity: number | null;
  availableCapacity: number | null;
  incentive: ShiftIncentive | null;
}

export interface ReservationRecord {
  _id: string;
  occurrenceId: string | null;
  startsAt: string;
  endsAt: string;
  status: 'RESERVED' | 'CANCELLED';
}

export interface ShiftReservation extends ReservationRecord {
  occurrence: ShiftOccurrence | null;
}

export interface ShiftWindow {
  from: string;
  to: string;
}

type Envelope<T> = { success: boolean; data: T };
const base = '/shift/v2';
const readOptions = { timeout: 8_000 };
const writeOptions = { timeout: 12_000 };

export const shiftReservationsApi = {
  async occurrences() {
    const { data } = await apiClient.get<Envelope<ShiftOccurrence[]> & {
      timezone: string;
      window: ShiftWindow;
    }>(`${base}/occurrences`, readOptions);
    if (!data.success || !Array.isArray(data.data) || !data.window?.from || !data.window?.to) {
      throw new Error('Invalid shift availability response');
    }
    return data;
  },
  async reservations() {
    const { data } = await apiClient.get<Envelope<ShiftReservation[]> & { timezone: string }>(
      `${base}/reservations`, readOptions
    );
    if (!data.success || !Array.isArray(data.data)) throw new Error('Invalid reservations response');
    return data.data;
  },
  async reserve(id: string): Promise<ShiftReservation> {
    const { data } = await apiClient.post<Envelope<ReservationRecord> & { occurrence: ShiftOccurrence }>(
      `${base}/occurrences/${encodeURIComponent(id)}/reservations`, undefined, writeOptions
    );
    if (!data.success || !data.data?._id || !data.occurrence?._id) throw new Error('Invalid reservation response');
    return { ...data.data, occurrence: data.occurrence };
  },
  async cancel(id: string): Promise<ReservationRecord> {
    const { data } = await apiClient.post<Envelope<ReservationRecord>>(
      `${base}/reservations/${encodeURIComponent(id)}/cancel`, undefined, writeOptions
    );
    if (!data.success || data.data?._id !== id || data.data.status !== 'CANCELLED') {
      throw new Error('Invalid cancellation response');
    }
    return data.data;
  },
};

export type ShiftErrorCode =
  | 'DISABLED'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'FULL_CAPACITY'
  | 'ALREADY_RESERVED'
  | 'OVERLAPPING_RESERVATION'
  | 'OUTSIDE_WINDOW_OR_STARTED'
  | 'OUTSIDE_REGION'
  | 'NOT_FOUND'
  | 'CANCELLATION_CLOSED'
  | 'ATTENDANCE_BLOCKS_CANCEL'
  | 'BOOKING_BLOCKS_CANCEL'
  | 'COMMITMENT_BLOCKS_CANCEL'
  | 'NETWORK_OR_UNCERTAIN'
  | 'UNKNOWN';

const shiftErrorMessageKeys: Record<ShiftErrorCode, string> = {
  DISABLED: 'shiftAttendanceUnavailable',
  UNAUTHORIZED: 'shiftErrSession',
  FORBIDDEN: 'shiftErrRegion',
  FULL_CAPACITY: 'shiftErrFullCapacity',
  ALREADY_RESERVED: 'shiftErrAlreadyReserved',
  OVERLAPPING_RESERVATION: 'shiftErrOverlap',
  OUTSIDE_WINDOW_OR_STARTED: 'shiftErrStartedOrExpired',
  OUTSIDE_REGION: 'shiftErrRegion',
  NOT_FOUND: 'shiftErrNotFound',
  CANCELLATION_CLOSED: 'shiftErrCutoff',
  ATTENDANCE_BLOCKS_CANCEL: 'shiftErrAttendanceBlocksCancel',
  BOOKING_BLOCKS_CANCEL: 'shiftErrBookingBlocksCancel',
  COMMITMENT_BLOCKS_CANCEL: 'shiftErrCommitmentBlocksCancel',
  NETWORK_OR_UNCERTAIN: 'shiftErrNetwork',
  UNKNOWN: 'shiftErrNetwork',
};

function classifyShiftErrorCode(status: number | undefined, message: string): ShiftErrorCode {
  if (status === 404 && message === 'Shift reservations are disabled') return 'DISABLED';
  if (status === 401) return 'UNAUTHORIZED';
  if (status === 403) {
    return /region/i.test(message) ? 'OUTSIDE_REGION' : 'FORBIDDEN';
  }
  if (!status || status >= 500 || status === 408) return 'NETWORK_OR_UNCERTAIN';
  if (/already reserved/i.test(message)) return 'ALREADY_RESERVED';
  if (/overlaps an existing reservation/i.test(message)) return 'OVERLAPPING_RESERVATION';
  if (/no available capacity/i.test(message)) return 'FULL_CAPACITY';
  if (/outside the reservation window|already started/i.test(message)) return 'OUTSIDE_WINDOW_OR_STARTED';
  if (/cancellation closes two hours/i.test(message)) return 'CANCELLATION_CLOSED';
  if (/attendance prevents shift cancellation/i.test(message)) return 'ATTENDANCE_BLOCKS_CANCEL';
  if (/accepted booking, active service or open offer prevents/i.test(message)) return 'BOOKING_BLOCKS_CANCEL';
  if (/protected commitment/i.test(message)) return 'COMMITMENT_BLOCKS_CANCEL';
  if (status === 404 || /not found/i.test(message)) return 'NOT_FOUND';
  return 'UNKNOWN';
}

export function describeShiftError(error: unknown) {
  const response = axios.isAxiosError<{ message?: string }>(error) ? error.response : undefined;
  const status = response?.status;
  const rawMessage = typeof response?.data?.message === 'string' ? response.data.message : '';
  const code = classifyShiftErrorCode(status, rawMessage);
  return {
    code,
    messageKey: shiftErrorMessageKeys[code],
    disabled: code === 'DISABLED',
    blocked: status === 401 || status === 403,
    uncertain: !status || status >= 500 || status === 408,
    message: status === 401 ? 'Your session has expired. Sign in again to access My Shifts.'
      : status && status < 500 && rawMessage ? rawMessage
      : 'Could not reach shift reservations. Check your connection and try again.',
  };
}
