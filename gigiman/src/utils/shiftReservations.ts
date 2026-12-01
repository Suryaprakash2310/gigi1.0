import type { ShiftReservation, ShiftWindow } from '@/api/shiftReservations.api';

const india = 'Asia/Kolkata';
const calendar = new Intl.DateTimeFormat('en-GB', {
  timeZone: india, year: 'numeric', month: '2-digit', day: '2-digit',
});
const dayLabel = new Intl.DateTimeFormat('en-IN', {
  timeZone: india, weekday: 'short', day: 'numeric', month: 'short',
});
const clock = new Intl.DateTimeFormat('en-IN', {
  timeZone: india, hour: 'numeric', minute: '2-digit', hour12: true,
});
const dayMs = 86_400_000;

export function istDate(value: string | number | Date): string {
  const parts = calendar.formatToParts(new Date(value));
  const get = (type: string) => parts.find(part => part.type === type)?.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export function windowDates({ from, to }: ShiftWindow): string[] {
  const first = Date.parse(`${from}T00:00:00Z`);
  const last = Date.parse(`${to}T00:00:00Z`);
  const count = Math.min(14, Math.max(0, (last - first) / dayMs + 1));
  return Array.from({ length: count }, (_, index) =>
    new Date(first + index * dayMs).toISOString().slice(0, 10)
  );
}

export const shiftDateLabel = (date: string) => dayLabel.format(new Date(`${date}T00:00:00Z`));
export const attendanceTimeLabel = (value: string) =>
  `${shiftDateLabel(istDate(value))} · ${clock.format(new Date(value))} IST`;

export function shiftTimeLabel(startsAt: string, endsAt: string) {
  const endsNextDay = istDate(startsAt) !== istDate(endsAt);
  return `${clock.format(new Date(startsAt))} – ${clock.format(new Date(endsAt))}${endsNextDay ? ' next day' : ''} IST`;
}

export const shiftMinutes = (startsAt: string, endsAt: string) =>
  Math.max(0, Math.round((Date.parse(endsAt) - Date.parse(startsAt)) / 60_000));

export const durationLabel = (minutes: number) => {
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return [hours ? `${hours} hr` : '', remainder || !hours ? `${remainder} min` : ''].filter(Boolean).join(' ');
};

export const cancellationCutoff = (startsAt: string) => Date.parse(startsAt) - 2 * 60 * 60_000;

export const cancellationClosed = (startsAt: string, now = Date.now()) => {
  const cutoff = cancellationCutoff(startsAt);
  return !Number.isFinite(cutoff) || now > cutoff;
};

export function summarizeReservations(reservations: ShiftReservation[]) {
  const reserved = reservations.filter(item => item.status === 'RESERVED');
  return {
    count: reserved.length,
    minutes: reserved.reduce((total, item) => total + shiftMinutes(item.startsAt, item.endsAt), 0),
  };
}
