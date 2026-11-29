import axios from 'axios';
import apiClient from './client';
import type { AttendanceStatus } from './shiftAttendance.api';

export interface OperationalAvailability {
  providerId: string;
  name: string | null;
  region: string | null;
  onlineIntent: boolean;
  eligible: boolean;
  eligibilityReason: string | null;
  currentReservationId: string | null;
  currentOccurrenceId: string | null;
  attendanceReservationId: string | null;
  attendanceStatus: AttendanceStatus | null;
  onBreak: boolean;
  occupancy: 'AVAILABLE' | 'OFFERED' | 'BUSY' | 'HELD';
  presence: 'CONNECTED' | 'DISCONNECTED' | 'UNKNOWN';
  effectiveAvailable: boolean;
}

const path = '/shift/v2/availability';
type Envelope = { success: boolean; data: OperationalAvailability };

function unwrap({ success, data }: Envelope) {
  if (!success || !data?.providerId || typeof data.onlineIntent !== 'boolean' ||
      typeof data.effectiveAvailable !== 'boolean') throw new Error('Invalid availability response');
  return data;
}

export const operationalAvailabilityApi = {
  async read() {
    const { data } = await apiClient.get<Envelope>(path, { timeout: 8000 });
    return unwrap(data);
  },
  async update(online: boolean) {
    const { data } = await apiClient.put<Envelope>(path, { online }, { timeout: 10000 });
    return unwrap(data);
  },
};

const reasons: Record<string, string> = {
  NO_CURRENT_RESERVATION: 'No reserved shift is in progress.',
  NO_VALID_ATTENDANCE: 'Check in to your reserved shift.',
  ON_BREAK: 'Resume your shift to become eligible.',
  WRONG_WORKFORCE: 'Your account is outside the Home Helper workforce.',
  ACCOUNT_INELIGIBLE: 'Your account is restricted or awaiting approval.',
};

export function availabilityFailure(error: unknown) {
  const response = axios.isAxiosError<{ message?: string }>(error) ? error.response : undefined;
  const status = response?.status;
  const message = typeof response?.data?.message === 'string' ? response.data.message : '';
  const code = message.replace(/^Cannot go online: /, '');
  return {
    disabled: status === 404 && (message === 'Workforce availability is disabled' || message === 'Shift reservations are disabled'),
    unauthorized: status === 401 || status === 403,
    uncertain: !status || status === 408 || status >= 500,
    message: status === 401 ? 'Sign in again to check your availability.'
      : status && status < 500 && message ? (reasons[code] ?? message)
      : 'Could not verify availability. Check your connection and refresh.',
  };
}

export function availabilityReasons(state: OperationalAvailability) {
  const messages: string[] = [];
  if (!state.onlineIntent) messages.push('Online intent is off.');
  if (state.eligibilityReason) messages.push(reasons[state.eligibilityReason] ?? state.eligibilityReason);
  else if (state.onBreak) messages.push(reasons.ON_BREAK);
  else if (!state.eligible) messages.push('The server reports that you are ineligible.');
  if (state.presence !== 'CONNECTED') messages.push(
    state.presence === 'DISCONNECTED' ? 'Disconnected from the server.' : 'Connection status could not be verified.'
  );
  if (state.occupancy !== 'AVAILABLE') {
    messages.push(state.occupancy === 'BUSY' ? 'An active booking is in progress.'
      : state.occupancy === 'OFFERED' ? 'A booking offer is pending.'
      : 'The server is holding your availability.');
  }
  return messages;
}
