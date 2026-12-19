import type { AttendanceAction, AttendanceRecord, AttendanceStatus } from '@/api/shiftAttendance.api';

export type AttendanceSessionCategory = 'current' | 'upcoming' | 'unresolved' | 'expired';

export type AttendanceAvailabilityHint = {
  attendanceReservationId?: string | null;
  attendanceExpired?: boolean;
};

export const checkInEarlyMs = 15 * 60_000;
export const attendanceLabels: Record<AttendanceStatus, string> = {
  NOT_CHECKED_IN: 'Not checked in',
  CHECKED_IN: 'Checked in',
  ON_BREAK: 'On break',
  CHECKED_OUT: 'Checked out',
  MISSED: 'Missed',
};

export function effectiveEndIso(record: Pick<AttendanceRecord, 'endsAt' | 'effectiveEndsAt'>): string {
  return record.effectiveEndsAt || record.endsAt;
}

export function effectiveEndMs(record: Pick<AttendanceRecord, 'endsAt' | 'effectiveEndsAt'>): number {
  return Date.parse(effectiveEndIso(record));
}

function normalizeAvailabilityHint(
  hint?: string | null | AttendanceAvailabilityHint,
): AttendanceAvailabilityHint {
  if (!hint) return {};
  if (typeof hint === 'string') return { attendanceReservationId: hint };
  return hint;
}

function expiredByAvailability(record: AttendanceRecord, hint: AttendanceAvailabilityHint): boolean {
  return Boolean(
    hint.attendanceExpired &&
    record.reservationId === hint.attendanceReservationId &&
    isOpenAttendance(record.status),
  );
}

function isClosedTerminalLifecycle(record: AttendanceRecord): boolean {
  return record.lifecycle === 'COMPLETED' ||
    record.lifecycle === 'RECOVERED' ||
    record.lifecycle === 'SUSPECT_CHECKOUT';
}

function isContinuouslyLinked(sorted: AttendanceRecord[], anchor: AttendanceRecord, target: AttendanceRecord): boolean {
  const anchorIndex = sorted.indexOf(anchor);
  const targetIndex = sorted.indexOf(target);
  if (anchorIndex < 0 || targetIndex <= anchorIndex) return false;
  for (let i = anchorIndex; i < targetIndex; i++) {
    if (Date.parse(sorted[i].endsAt) !== Date.parse(sorted[i + 1].startsAt)) return false;
  }
  return true;
}

export function isOpenAttendance(status: AttendanceStatus): boolean {
  return status === 'CHECKED_IN' || status === 'ON_BREAK';
}

export function isRecoveredRecord(record: AttendanceRecord): boolean {
  return record.lifecycle === 'RECOVERED' ||
    (record.status === 'CHECKED_OUT' && !record.checkedOutAt && !!record.recovery?.at);
}

export function isExpiredUnresolvedRecord(
  record: AttendanceRecord,
  now: number,
  availability?: string | null | AttendanceAvailabilityHint,
): boolean {
  const hint = normalizeAvailabilityHint(availability);
  if (record.lifecycle === 'EXPIRED_UNRESOLVED') return true;
  if (isClosedTerminalLifecycle(record) || record.lifecycle === 'CONTINUATION') return false;
  if (expiredByAvailability(record, hint)) return true;
  if (record.lifecycle === 'CURRENT') {
    const end = effectiveEndMs(record);
    return Number.isFinite(end) && end <= now && isOpenAttendance(record.status);
  }
  const end = effectiveEndMs(record);
  return Number.isFinite(end) && end <= now && isOpenAttendance(record.status);
}

export function isActiveOpenAttendance(
  record: AttendanceRecord,
  now: number,
  availability?: string | null | AttendanceAvailabilityHint,
): boolean {
  if (!isOpenAttendance(record.status)) return false;
  if (record.active === false) return false;
  if (isClosedTerminalLifecycle(record) || record.lifecycle === 'EXPIRED_UNRESOLVED') return false;
  const hint = normalizeAvailabilityHint(availability);
  if (expiredByAvailability(record, hint)) return false;
  const end = effectiveEndMs(record);
  return Number.isFinite(end) && end > now;
}

export function isPendingReviewRecord(record: AttendanceRecord): boolean {
  if (record.reviewStatus === 'PENDING') return true;
  if (record.lifecycle === 'RECOVERED' ||
      record.lifecycle === 'SUSPECT_CHECKOUT' ||
      record.lifecycle === 'EXPIRED_UNRESOLVED') {
    return true;
  }
  return isDelayedCheckoutRecord(record);
}

export function isDelayedCheckoutRecord(record: AttendanceRecord): boolean {
  if (record.lifecycle !== undefined && record.lifecycle !== null) {
    return record.lifecycle === 'SUSPECT_CHECKOUT';
  }
  if (!record.checkedOutAt) return false;
  const end = effectiveEndMs(record);
  const out = Date.parse(record.checkedOutAt);
  if (!Number.isFinite(end) || !Number.isFinite(out)) return false;
  return record.overtimeMinutes > 120 || out - end > 120 * 60_000;
}

export function classifyAttendanceSession(
  record: AttendanceRecord,
  now: number,
  isContinuousAnchor = false,
  availability?: string | null | AttendanceAvailabilityHint,
): AttendanceSessionCategory {
  const hint = normalizeAvailabilityHint(availability);
  const start = Date.parse(record.startsAt);
  const end = effectiveEndMs(record);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return 'expired';
  if (isContinuousAnchor && !expiredByAvailability(record, hint) && record.lifecycle !== 'EXPIRED_UNRESOLVED' && record.active !== false) {
    return 'current';
  }
  if (record.lifecycle === 'EXPIRED_UNRESOLVED') return 'unresolved';
  if (isClosedTerminalLifecycle(record)) return 'expired';
  if (expiredByAvailability(record, hint)) return isOpenAttendance(record.status) ? 'unresolved' : 'expired';
  if (record.lifecycle === 'CURRENT') {
    if (end <= now || record.active === false) return isOpenAttendance(record.status) ? 'unresolved' : 'expired';
    return 'current';
  }
  if (record.lifecycle === 'CONTINUATION') {
    if (record.status === 'CHECKED_OUT' || end <= now) return 'expired';
    if (now >= start - checkInEarlyMs) return 'current';
    return 'upcoming';
  }
  if (end <= now) {
    if (isContinuousAnchor) return 'current';
    return isOpenAttendance(record.status) ? 'unresolved' : 'expired';
  }
  if (now >= start || (record.status === 'NOT_CHECKED_IN' && now >= start - checkInEarlyMs)) {
    return 'current';
  }
  if (isOpenAttendance(record.status) && now >= start - checkInEarlyMs) {
    return 'current';
  }
  return 'upcoming';
}

export function selectAttendance(
  records: AttendanceRecord[],
  now: number,
  availabilityOrAnchor?: string | null | AttendanceAvailabilityHint,
) {
  const hint = normalizeAvailabilityHint(availabilityOrAnchor);
  const anchorId = hint.attendanceReservationId;

  const sorted = [...records]
    .filter(record => Number.isFinite(Date.parse(record.startsAt)) && Number.isFinite(effectiveEndMs(record)))
    .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));

  // Own scheduled occurrence currently in-window (prefers exact [startsAt, endsAt), then effectiveEndsAt)
  const inScheduledWindow = sorted.find(record =>
    !isClosedTerminalLifecycle(record) &&
    record.lifecycle !== 'EXPIRED_UNRESOLVED' &&
    !expiredByAvailability(record, hint) &&
    now >= Date.parse(record.startsAt) &&
    now < Date.parse(record.endsAt),
  );
  const inEffectiveWindow = sorted.find(record =>
    !isClosedTerminalLifecycle(record) &&
    record.lifecycle !== 'EXPIRED_UNRESOLVED' &&
    !expiredByAvailability(record, hint) &&
    now >= Date.parse(record.startsAt) &&
    now < effectiveEndMs(record),
  );
  const inWindow = inScheduledWindow ?? inEffectiveWindow;

  const ready = sorted.find(record =>
    record.lifecycle !== 'CONTINUATION' &&
    record.status === 'NOT_CHECKED_IN' &&
    now >= Date.parse(record.startsAt) - checkInEarlyMs &&
    now < Date.parse(record.endsAt),
  );

  const openActive = sorted.filter(record =>
    isActiveOpenAttendance(record, now, hint) &&
    now >= Date.parse(record.startsAt) - checkInEarlyMs,
  );
  const activeCurrent = openActive.find(record => record.reservationId === anchorId) ?? openActive[0];

  const openPastEnd = sorted.filter(record =>
    isOpenAttendance(record.status) &&
    !isClosedTerminalLifecycle(record) &&
    Date.parse(record.endsAt) <= now,
  );

  // Authoritative CONTINUATION linkage first, then legacy adjacent shift linkage
  let continuousAnchor: AttendanceRecord | undefined;
  if (inWindow && inWindow.status !== 'CHECKED_OUT' && inWindow.status !== 'MISSED' && !isClosedTerminalLifecycle(inWindow)) {
    if (inWindow.lifecycle === 'CONTINUATION' && inWindow.carriedFromReservationId) {
      const serverAnchor = sorted.find(record =>
        record.reservationId === inWindow.carriedFromReservationId &&
        isActiveOpenAttendance(record, now, hint),
      );
      if (serverAnchor) continuousAnchor = serverAnchor;
    } else if (inWindow.lifecycle === undefined || inWindow.lifecycle === null) {
      continuousAnchor = openPastEnd.find(record =>
        record.reservationId === anchorId &&
        !expiredByAvailability(record, hint) &&
        isContinuouslyLinked(sorted, record, inWindow),
      ) ?? openPastEnd.find(record =>
        !expiredByAvailability(record, hint) &&
        isContinuouslyLinked(sorted, record, inWindow),
      );
    }
  }

  const current = (continuousAnchor ? inWindow : undefined) ??
    activeCurrent ??
    (inWindow?.status === 'NOT_CHECKED_IN' && inWindow.lifecycle !== 'CONTINUATION' ? inWindow : ready ?? (inWindow?.lifecycle !== 'CONTINUATION' ? inWindow : undefined));

  const unresolved = sorted
    .filter(record => {
      const isAnchor = record.reservationId === continuousAnchor?.reservationId;
      return classifyAttendanceSession(record, now, isAnchor, hint) === 'unresolved';
    })
    .sort((a, b) => Date.parse(b.endsAt) - Date.parse(a.endsAt));

  const expired = sorted
    .filter(record => {
      if (record.reservationId === continuousAnchor?.reservationId) return false;
      const cat = classifyAttendanceSession(record, now, false, hint);
      return cat === 'expired';
    })
    .sort((a, b) => Date.parse(b.endsAt) - Date.parse(a.endsAt));

  const upcoming = sorted.find(record =>
    record.reservationId !== current?.reservationId &&
    record.lifecycle !== 'CONTINUATION' &&
    record.status === 'NOT_CHECKED_IN' &&
    Date.parse(record.startsAt) > now &&
    effectiveEndMs(record) > now,
  );

  return { current, upcoming, unresolved, expired, continuousAnchor };
}

export function attendanceActionRecorded(before: AttendanceRecord, after: AttendanceRecord, action: AttendanceAction) {
  switch (action) {
    case 'check-in': return !!after.checkedInAt;
    case 'check-out': return !!after.checkedOutAt || !!after.recovery?.at || after.lifecycle === 'RECOVERED';
    case 'break-start': return after.breaks.length > before.breaks.length;
    case 'break-end': {
      const index = before.breaks.length - 1;
      return index >= 0 && !!after.breaks[index]?.endsAt;
    }
  }
}

export function canAccrueLiveBreak(
  record: AttendanceRecord,
  now: number,
  availability?: string | null | AttendanceAvailabilityHint,
): boolean {
  return isActiveOpenAttendance(record, now, availability);
}

export function breakMinutes(
  record: AttendanceRecord,
  now: number,
  availability?: string | null | AttendanceAvailabilityHint,
) {
  const accrueOpen = canAccrueLiveBreak(record, now, availability);
  return Math.floor(record.breaks.reduce((total, pause) => {
    if (!pause.endsAt && !accrueOpen) return total;
    const end = pause.endsAt ? Date.parse(pause.endsAt) : now;
    return total + Math.max(0, end - Date.parse(pause.startsAt));
  }, 0) / 60_000);
}
