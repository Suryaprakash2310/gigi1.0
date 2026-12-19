import axios from 'axios';
import apiClient from './client';
import { describeShiftError } from './shiftReservations.api';

export type AttendanceStatus = 'NOT_CHECKED_IN' | 'CHECKED_IN' | 'ON_BREAK' | 'CHECKED_OUT' | 'MISSED';
export type AttendanceAction = 'check-in' | 'break-start' | 'break-end' | 'check-out';
export type AttendanceLifecycle =
  | 'CURRENT'
  | 'COMPLETED'
  | 'EXPIRED_UNRESOLVED'
  | 'RECOVERED'
  | 'SUSPECT_CHECKOUT'
  | 'CONTINUATION'
  | null;
export type AttendanceReviewStatus = 'PENDING' | null;
export type AttendanceRecoverySource =
  | 'PROVIDER_CHECKOUT'
  | 'NEXT_CHECK_IN'
  | 'RESERVATION_CANCEL'
  | 'EXPIRY_SCAN';

export interface AttendanceRecovery {
  at: string;
  source: AttendanceRecoverySource;
  windowEndsAt: string;
  reviewStatus: 'PENDING';
  actorId?: string | null;
}

export interface AttendanceRecord {
  reservationId: string;
  occurrenceId: string;
  providerId: string;
  startsAt: string;
  endsAt: string;
  effectiveEndsAt?: string | null;
  status: AttendanceStatus;
  active?: boolean;
  lifecycle?: AttendanceLifecycle;
  reviewStatus?: AttendanceReviewStatus;
  recovery?: AttendanceRecovery | null;
  carriedFromReservationId?: string | null;
  checkedInAt: string | null;
  checkedOutAt: string | null;
  breaks: { startsAt: string; endsAt?: string | null }[];
  late: boolean;
  earlyLogout: boolean;
  overtimeMinutes: number;
}

type Response<T> = { success: boolean; timezone: 'Asia/Kolkata'; data: T };
const base = '/shift/v2';

export const shiftAttendanceApi = {
  async list() {
    const { data } = await apiClient.get<Response<AttendanceRecord[]>>(`${base}/attendance`, { timeout: 8_000 });
    if (!data.success || !Array.isArray(data.data)) throw new Error('Invalid attendance response');
    return data.data;
  },
  async record(reservationId: string, action: AttendanceAction) {
    const { data } = await apiClient.post<Response<AttendanceRecord>>(
      `${base}/reservations/${encodeURIComponent(reservationId)}/attendance/${action}`,
      undefined, { timeout: 12_000 },
    );
    if (!data.success || data.data?.reservationId !== reservationId) throw new Error('Invalid attendance response');
    return data.data;
  },
};

type AttendanceErrorData = {
  message?: string;
  code?: string;
  error?: { code?: string; message?: string };
};

export function describeAttendanceError(error: unknown) {
  const failure = describeShiftError(error);
  const response = axios.isAxiosError<AttendanceErrorData>(error)
    ? error.response
    : (typeof error === 'object' && error !== null && 'response' in error
      ? (error as { response?: { status?: number; data?: AttendanceErrorData } }).response
      : undefined);
  const status = response?.status;
  const rawMessage = typeof response?.data?.message === 'string'
    ? response.data.message
    : (typeof response?.data?.error?.message === 'string' ? response.data.error.message : '');
  const rawCode = typeof response?.data?.code === 'string'
    ? response.data.code
    : (typeof response?.data?.error?.code === 'string' ? response.data.error.code : '');

  if (status === 404 && rawMessage === 'Shift attendance is disabled') {
    return { ...failure, disabled: true, expired: false };
  }
  if (status === 409 && (rawCode === 'ATTENDANCE_EXPIRED' || /attendance has expired/i.test(rawMessage))) {
    return {
      ...failure,
      code: 'ATTENDANCE_EXPIRED' as const,
      messageKey: 'attendanceExpiredErr',
      expired: true,
      message: 'Your shift attendance window has ended. Refreshing your shift status.',
    };
  }
  if (status === 401) {
    return { ...failure, expired: false, message: 'Your session has expired. Sign in again to see attendance.' };
  }
  return failure.uncertain
    ? { ...failure, expired: false, message: 'Could not load attendance. Check your connection and try again.' }
    : { ...failure, expired: false };
}
