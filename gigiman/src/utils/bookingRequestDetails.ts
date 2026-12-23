import { formatManeuverDistance, getHaversineDistance } from './navigation.utils';
import { Coordinates, parseCoordinates } from './location';

export interface BookingDetailSource {
  name?: string;
  servicerName?: string;
  hours?: number | string;
  durationInMinutes?: number | string;
  timeSlot?: string;
  isScheduled?: boolean;
  scheduleDateTime?: string;
  createdAt?: string;
  phoneNo?: string;
  distance?: string;
  distanceMeters?: number;
  address?: string;
  coordinates?: any;
  location?: any;
  userLocation?: any;
}

/**
 * Formats booking duration into a human-readable hours string (e.g. "2 hrs", "1.5 hrs").
 */
export function formatBookingHours(
  hours?: number | string,
  durationInMinutes?: number | string
): string {
  if (hours !== undefined && hours !== null && String(hours).trim() !== '') {
    const raw = String(hours).trim();
    const numeric = Number(raw);
    if (!Number.isNaN(numeric) && numeric > 0) {
      return `${Number(numeric.toFixed(2))} ${numeric === 1 ? 'hr' : 'hrs'}`;
    }
    return raw;
  }

  if (durationInMinutes !== undefined && durationInMinutes !== null && String(durationInMinutes).trim() !== '') {
    const raw = String(durationInMinutes).trim();
    const mins = Number(raw);
    if (!Number.isNaN(mins) && mins > 0) {
      const hrs = mins / 60;
      if (hrs >= 1) {
        const rounded = Number(hrs.toFixed(2));
        return `${rounded} ${rounded === 1 ? 'hr' : 'hrs'}`;
      }
      return `${Math.round(mins)} mins (${Number(hrs.toFixed(2))} hrs)`;
    }
    return raw;
  }

  return 'N/A';
}

/**
 * Formats the booking time slot from an explicit slot, scheduled timestamp, or instant request time.
 */
export function formatBookingTimeSlot(source: {
  timeSlot?: string;
  isScheduled?: boolean;
  scheduleDateTime?: string;
  createdAt?: string;
}): string {
  if (source.timeSlot && String(source.timeSlot).trim()) {
    return String(source.timeSlot).trim();
  }

  const rawDate = source.scheduleDateTime || source.createdAt;
  if (rawDate) {
    const parsed = new Date(rawDate);
    if (!Number.isNaN(parsed.getTime())) {
      const formatted = parsed.toLocaleString(undefined, {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
      });
      return source.isScheduled ? formatted : `Instant • ${formatted}`;
    }
  }

  return source.isScheduled ? 'Scheduled' : 'Immediate';
}

/**
 * Resolves the display distance from backend values or Haversine distance between servicer and user coordinates.
 */
export function resolveBookingDistance(
  source: BookingDetailSource,
  servicerCoords?: Coordinates | null
): string {
  if (source.distance && String(source.distance).trim()) {
    return String(source.distance).trim();
  }

  if (typeof source.distanceMeters === 'number' && Number.isFinite(source.distanceMeters)) {
    return formatManeuverDistance(source.distanceMeters);
  }

  const targetCoords =
    parseCoordinates(source) ||
    (source.address ? parseCoordinates(source.address) : null);

  if (servicerCoords && targetCoords) {
    const meters = getHaversineDistance(
      servicerCoords.latitude,
      servicerCoords.longitude,
      targetCoords.latitude,
      targetCoords.longitude
    );
    return formatManeuverDistance(meters);
  }

  return 'N/A';
}

/**
 * Resolves the servicer display name from the booking payload or logged-in profile.
 */
export function resolveServicerName(
  bookingServicerName?: string,
  profile?: any
): string {
  return (
    bookingServicerName ||
    profile?.fullname ||
    profile?.ownerName ||
    profile?.storeName ||
    profile?.name ||
    'Servicer'
  );
}
