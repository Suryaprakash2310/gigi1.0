import axios from 'axios';
import apiClient from './client';
import { describeShiftError } from './shiftReservations.api';

export type AttendanceStatus = 'NOT_CHECKED_IN' | 'CHECKED_IN' | 'ON_BREAK' | 'CHECKED_OUT' | 'MISSED';
export type AttendanceAction = 'check-in' | 'break-start' | 'break-end' | 'check-out';

export interface AttendanceRecord {
  reservationId: string;
  occurrenceId: string;
  providerId: string;
  startsAt: string;
  endsAt: string;
  status: AttendanceStatus;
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

export function describeAttendanceError(error: unknown) {
  const failure = describeShiftError(error);
  const response = axios.isAxiosError(error) ? error.response : undefined;
  if (response?.status === 404 && response.data?.message === 'Shift attendance is disabled') {
    return { ...failure, disabled: true };
  }
  if (response?.status === 401) {
    return { ...failure, message: 'Your session has expired. Sign in again to see attendance.' };
  }
  return failure.uncertain
    ? { ...failure, message: 'Could not load attendance. Check your connection and try again.' }
    : failure;
}
