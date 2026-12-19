import type { ShiftOccurrence, ShiftReservation, ShiftWindow } from '@/api/shiftReservations.api';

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
const istHourFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: india, hour: '2-digit', hour12: false,
});
const dayMs = 86_400_000;

const EN_WEEKDAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const TA_WEEKDAYS_SHORT = ['ஞாயி', 'திங்', 'செவ்', 'புத', 'வியா', 'வெள்', 'சனி'] as const;
const EN_MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;
const TA_MONTHS_SHORT = ['ஜன.', 'பிப்.', 'மார்.', 'ஏப்.', 'மே', 'ஜூன்', 'ஜூலை', 'ஆக.', 'செப்.', 'அக்.', 'நவ.', 'டிச.'] as const;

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

export const shiftDateLabel = (date: string) => dayLabel.format(new Date(`${date}T00:00:00+05:30`));
export const attendanceTimeLabel = (value: string) =>
  `${shiftDateLabel(istDate(value))} · ${clock.format(new Date(value))} IST`;

export function shiftTimeLabel(startsAt: string, endsAt: string) {
  const endsNextDay = istDate(startsAt) !== istDate(endsAt);
  return `${clock.format(new Date(startsAt))} – ${clock.format(new Date(endsAt))}${endsNextDay ? ' next day' : ''} IST`;
}

export function shiftDatePartsLocalized(date: string, language: string) {
  const parsed = new Date(`${date}T00:00:00Z`);
  const weekdayIndex = parsed.getUTCDay();
  const day = String(parsed.getUTCDate());
  const monthIndex = parsed.getUTCMonth();
  const year = String(parsed.getUTCFullYear());
  const ta = language === 'ta';
  return {
    weekday: (ta ? TA_WEEKDAYS_SHORT : EN_WEEKDAYS_SHORT)[weekdayIndex] ?? '',
    day,
    month: (ta ? TA_MONTHS_SHORT : EN_MONTHS_SHORT)[monthIndex] ?? '',
    year,
  };
}

export function shiftDateLabelLocalized(date: string, language: string, includeYear = false) {
  const { weekday, day, month, year } = shiftDatePartsLocalized(date, language);
  return includeYear ? `${weekday}, ${day} ${month} ${year}` : `${weekday}, ${day} ${month}`;
}

export function shiftTimeRangeLocalized(startsAt: string, endsAt: string, language: string, nextDayText = 'next day') {
  const endsNextDay = istDate(startsAt) !== istDate(endsAt);
  const startClock = clock.format(new Date(startsAt));
  const endClock = clock.format(new Date(endsAt));
  const label = `${startClock} – ${endClock}`;
  return endsNextDay ? `${label} (${nextDayText})` : label;
}

export const shiftMinutes = (startsAt: string, endsAt: string) =>
  Math.max(0, Math.round((Date.parse(endsAt) - Date.parse(startsAt)) / 60_000));

export const durationLabel = (minutes: number) => {
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return [hours ? `${hours} hr` : '', remainder || !hours ? `${remainder} min` : ''].filter(Boolean).join(' ');
};

export function durationLabelLocalized(minutes: number, language: string) {
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  if (language === 'ta') {
    return [hours ? `${hours} மணி` : '', remainder || !hours ? `${remainder} நிமி` : ''].filter(Boolean).join(' ');
  }
  return durationLabel(minutes);
}

export type ShiftSlotKind = 'morning' | 'afternoon' | 'evening' | 'night' | 'special' | 'festival';

export function classifyShiftSlot(startsAt: string, kind: ShiftOccurrence['kind'] = 'REGULAR'): ShiftSlotKind {
  if (kind === 'FESTIVAL') return 'festival';
  if (kind === 'SPECIAL') return 'special';
  const rawHour = Number(istHourFormat.format(new Date(startsAt)));
  const hour = Number.isFinite(rawHour) ? rawHour % 24 : 8;
  if (hour >= 4 && hour < 12) return 'morning';
  if (hour >= 12 && hour < 17) return 'afternoon';
  if (hour >= 17 && hour < 21) return 'evening';
  return 'night';
}

export function findNextBookingDate(
  selectedDate: string | undefined,
  dates: string[],
  shifts: ShiftOccurrence[],
  reservations: ShiftReservation[],
  now: number,
) {
  if (!selectedDate || !dates.length) return { nextDate: null, nextAvailableDate: null };
  const idx = dates.indexOf(selectedDate);
  const nextDate = idx >= 0 && idx + 1 < dates.length ? dates[idx + 1] : null;
  const reservedIds = new Set(reservations.filter(r => r.status === 'RESERVED').map(r => r.occurrenceId));
  const nextAvailableDate = dates.slice(Math.max(0, idx + 1)).find(date =>
    shifts.some(shift =>
      shift.serviceDate === date &&
      !reservedIds.has(shift._id) &&
      Date.parse(shift.startsAt) > now &&
      shift.availableCapacity !== 0,
    ),
  ) ?? null;
  return { nextDate, nextAvailableDate };
}

export type ReservationFilter = 'upcoming' | 'today' | 'past';

export function partitionReservations(
  reservations: ShiftReservation[],
  todayDate: string,
  now: number,
) {
  const today = reservations
    .filter(item =>
      istDate(item.startsAt) === todayDate ||
      (Date.parse(item.startsAt) <= now && Date.parse(item.endsAt) > now),
    )
    .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));

  const upcoming = reservations
    .filter(item => Date.parse(item.endsAt) > now)
    .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));

  const past = reservations
    .filter(item => Date.parse(item.endsAt) <= now)
    .sort((a, b) => Date.parse(b.startsAt) - Date.parse(a.startsAt));

  const nearestUpcoming = upcoming.find(item => item.status === 'RESERVED') ?? null;

  return {
    today,
    upcoming,
    past,
    nearestUpcoming,
    totals: {
      upcoming: summarizeReservations(upcoming),
      today: summarizeReservations(today),
      past: summarizeReservations(past),
    },
  };
}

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
