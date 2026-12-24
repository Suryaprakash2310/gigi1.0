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
  attendanceExpired?: boolean;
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

export type AvailabilityErrorCode =
  | 'NO_CURRENT_RESERVATION'
  | 'NO_VALID_ATTENDANCE'
  | 'ON_BREAK'
  | 'WRONG_WORKFORCE'
  | 'ACCOUNT_INELIGIBLE'
  | 'DISABLED'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'UNCERTAIN'
  | 'UNKNOWN';

export interface AvailabilityAlertSpec {
  code: AvailabilityErrorCode;
  titleKey: string;
  messageKey: string;
  showShiftsAction: boolean;
}

export interface AvailabilityFailure extends AvailabilityAlertSpec {
  disabled: boolean;
  unauthorized: boolean;
  uncertain: boolean;
  message: string;
}

const alertSpecs: Record<AvailabilityErrorCode, AvailabilityAlertSpec> = {
  NO_CURRENT_RESERVATION: {
    code: 'NO_CURRENT_RESERVATION',
    titleKey: 'availErrNoReservationTitle',
    messageKey: 'availErrNoReservationBody',
    showShiftsAction: true,
  },
  NO_VALID_ATTENDANCE: {
    code: 'NO_VALID_ATTENDANCE',
    titleKey: 'availErrNoAttendanceTitle',
    messageKey: 'availErrNoAttendanceBody',
    showShiftsAction: false,
  },
  ON_BREAK: {
    code: 'ON_BREAK',
    titleKey: 'availErrOnBreakTitle',
    messageKey: 'availErrOnBreakBody',
    showShiftsAction: false,
  },
  WRONG_WORKFORCE: {
    code: 'WRONG_WORKFORCE',
    titleKey: 'availErrWrongWorkforceTitle',
    messageKey: 'availErrWrongWorkforceBody',
    showShiftsAction: false,
  },
  ACCOUNT_INELIGIBLE: {
    code: 'ACCOUNT_INELIGIBLE',
    titleKey: 'availErrAccountIneligibleTitle',
    messageKey: 'availErrAccountIneligibleBody',
    showShiftsAction: false,
  },
  DISABLED: {
    code: 'DISABLED',
    titleKey: 'availErrGenericTitle',
    messageKey: 'availErrGenericBody',
    showShiftsAction: false,
  },
  UNAUTHORIZED: {
    code: 'UNAUTHORIZED',
    titleKey: 'availErrUnauthorizedTitle',
    messageKey: 'availErrUnauthorizedBody',
    showShiftsAction: false,
  },
  FORBIDDEN: {
    code: 'FORBIDDEN',
    titleKey: 'availErrAccountIneligibleTitle',
    messageKey: 'availErrAccountIneligibleBody',
    showShiftsAction: false,
  },
  UNCERTAIN: {
    code: 'UNCERTAIN',
    titleKey: 'availErrUncertainTitle',
    messageKey: 'availErrUncertainBody',
    showShiftsAction: false,
  },
  UNKNOWN: {
    code: 'UNKNOWN',
    titleKey: 'availErrGenericTitle',
    messageKey: 'availErrGenericBody',
    showShiftsAction: false,
  },
};

const fallbackMessages: Record<AvailabilityErrorCode, string> = {
  NO_CURRENT_RESERVATION: 'You can go online only during your booked shift. Please check your shifts.',
  NO_VALID_ATTENDANCE: 'Check in to your active shift first before going online.',
  ON_BREAK: 'Resume your shift from attendance controls before going online.',
  WRONG_WORKFORCE: 'Your account is outside the Home Helper shift workforce.',
  ACCOUNT_INELIGIBLE: 'Your account is restricted or awaiting approval. Please contact support.',
  DISABLED: 'Shift availability is currently unavailable.',
  UNAUTHORIZED: 'Your session has expired. Sign in again to update your online status.',
  FORBIDDEN: 'Your account is restricted or awaiting approval. Please contact support.',
  UNCERTAIN: 'Could not verify availability. Check your connection and refresh.',
  UNKNOWN: 'Your online status could not be updated right now. Please refresh and try again.',
};

const knownEligibilityReasons = new Set<AvailabilityErrorCode>([
  'NO_CURRENT_RESERVATION',
  'NO_VALID_ATTENDANCE',
  'ON_BREAK',
  'WRONG_WORKFORCE',
  'ACCOUNT_INELIGIBLE',
]);

type ErrorPayload = { message?: string; code?: string; error?: { code?: string; message?: string } };

function extractErrorDetails(error: unknown) {
  const response = axios.isAxiosError<ErrorPayload>(error)
    ? error.response
    : (typeof error === 'object' && error !== null && 'response' in error
      ? (error as { response?: { status?: number; data?: ErrorPayload } }).response
      : undefined);
  const status = response?.status;
  const rawMessage = typeof response?.data?.message === 'string'
    ? response.data.message
    : (typeof response?.data?.error?.message === 'string' ? response.data.error.message : '');
  const explicitCode = typeof response?.data?.code === 'string'
    ? response.data.code
    : (typeof response?.data?.error?.code === 'string' ? response.data.error.code : '');
  const parsedFromMessage = rawMessage.replace(/^Cannot go online:\s*/i, '').trim();
  const rawCode = explicitCode || parsedFromMessage;
  return { status, rawMessage, rawCode };
}

export function classifyAvailabilityError(error: unknown): AvailabilityErrorCode {
  if (typeof error === 'string' && knownEligibilityReasons.has(error as AvailabilityErrorCode)) {
    return error as AvailabilityErrorCode;
  }
  const { status, rawMessage, rawCode } = extractErrorDetails(error);
  if (knownEligibilityReasons.has(rawCode as AvailabilityErrorCode)) {
    return rawCode as AvailabilityErrorCode;
  }
  if (status === 404 && (rawMessage === 'Workforce availability is disabled' || rawMessage === 'Shift reservations are disabled')) {
    return 'DISABLED';
  }
  if (status === 401) return 'UNAUTHORIZED';
  if (status === 403) {
    if (/dedicated provider/i.test(rawMessage)) return 'WRONG_WORKFORCE';
    return 'FORBIDDEN';
  }
  if (!status || status === 408 || status >= 500) return 'UNCERTAIN';
  return 'UNKNOWN';
}

export function availabilityAlertSpec(errorOrCode: unknown): AvailabilityAlertSpec {
  const code = classifyAvailabilityError(errorOrCode);
  return alertSpecs[code];
}

export function availabilityFailure(error: unknown): AvailabilityFailure {
  const { status, rawMessage, rawCode } = extractErrorDetails(error);
  const code = classifyAvailabilityError(error);
  const disabled = code === 'DISABLED';
  const unauthorized = status === 401 || status === 403;
  const uncertain = !status || status === 408 || status >= 500;
  if (!disabled) {
    console.warn('[Availability] Rejected or failed request', {
      status: status ?? null,
      code: rawCode || code,
      hasMessage: Boolean(rawMessage),
    });
  }
  return {
    ...alertSpecs[code],
    disabled,
    unauthorized,
    uncertain,
    message: fallbackMessages[code],
  };
}

export function onlineIntentNotice(state: OperationalAvailability): { title: string; message: string } | null {
  if (state.eligible) return null;
  const code = state.eligibilityReason;
  if (!state.currentReservationId || code === 'NO_CURRENT_RESERVATION') {
    return {
      title: 'Not in a shift',
      message: 'You are not currently in an active shift. Check in to a reserved shift before turning Online intent ON.',
    };
  }
  if (code === 'NO_VALID_ATTENDANCE') {
    return {
      title: 'Check-in required',
      message: 'Check in to your reserved shift before turning Online intent ON.',
    };
  }
  if (state.onBreak || code === 'ON_BREAK') {
    return {
      title: 'Shift on break',
      message: 'Resume your shift before turning Online intent ON.',
    };
  }
  const resolvedCode = code ? classifyAvailabilityError(code) : null;
  return {
    title: 'Online intent unavailable',
    message: (resolvedCode && resolvedCode !== 'UNKNOWN' && fallbackMessages[resolvedCode]) ||
      'You are not currently eligible to turn Online intent ON.',
  };
}

export function availabilityReasons(state: OperationalAvailability) {
  const messages: string[] = [];
  if (!state.onlineIntent) messages.push('Online intent is off.');
  if (state.eligibilityReason) {
    const code = classifyAvailabilityError(state.eligibilityReason);
    messages.push(fallbackMessages[code]);
  } else if (state.onBreak) {
    messages.push(fallbackMessages.ON_BREAK);
  } else if (!state.eligible) {
    messages.push('The server reports that you are ineligible.');
  }
  if (state.presence !== 'CONNECTED') {
    messages.push(
      state.presence === 'DISCONNECTED'
        ? 'Disconnected from the server.'
        : 'Connection status could not be verified.',
    );
  }
  if (state.occupancy !== 'AVAILABLE') {
    messages.push(
      state.occupancy === 'BUSY'
        ? 'An active booking is in progress.'
        : state.occupancy === 'OFFERED'
          ? 'A booking offer is pending.'
          : 'The server is holding your availability.',
    );
  }
  return messages;
}
