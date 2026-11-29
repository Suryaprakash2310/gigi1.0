import type { AttendanceAction, AttendanceRecord, AttendanceStatus } from '@/api/shiftAttendance.api';

export const checkInEarlyMs = 15 * 60_000;
export const attendanceLabels: Record<AttendanceStatus, string> = {
  NOT_CHECKED_IN: 'Not checked in',
  CHECKED_IN: 'Checked in',
  ON_BREAK: 'On break',
  CHECKED_OUT: 'Checked out',
  MISSED: 'Missed',
};

export function selectAttendance(records: AttendanceRecord[], now: number, attendanceReservationId?: string | null) {
  const sorted = [...records].sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
  const active = sorted.filter(record => record.status === 'CHECKED_IN' || record.status === 'ON_BREAK');
  const open = active.find(record => record.reservationId === attendanceReservationId) ?? active[0];
  const scheduled = sorted.find(record => now >= Date.parse(record.startsAt) && now < Date.parse(record.endsAt));
  const ready = sorted.find(record => record.status === 'NOT_CHECKED_IN' &&
    now >= Date.parse(record.startsAt) - checkInEarlyMs && now < Date.parse(record.endsAt));
  const current = open ?? (scheduled?.status === 'NOT_CHECKED_IN' ? scheduled : ready ?? scheduled);
  const upcoming = sorted.find(record => record.reservationId !== current?.reservationId &&
    record.status === 'NOT_CHECKED_IN' &&
    (Date.parse(record.startsAt) > now || (!!open && Date.parse(record.endsAt) > now)));
  return { current, upcoming };
}

export function attendanceActionRecorded(before: AttendanceRecord, after: AttendanceRecord, action: AttendanceAction) {
  switch (action) {
    case 'check-in': return !!after.checkedInAt;
    case 'check-out': return !!after.checkedOutAt;
    case 'break-start': return after.breaks.length > before.breaks.length;
    case 'break-end': {
      const index = before.breaks.length - 1;
      return index >= 0 && !!after.breaks[index]?.endsAt;
    }
  }
}

export function breakMinutes(record: AttendanceRecord, now: number) {
  return Math.floor(record.breaks.reduce((total, pause) =>
    total + Math.max(0, (pause.endsAt ? Date.parse(pause.endsAt) : now) - Date.parse(pause.startsAt)), 0) / 60_000);
}
