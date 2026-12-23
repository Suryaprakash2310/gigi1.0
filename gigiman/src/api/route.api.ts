import apiClient from './client';

export interface LatLngPoint {
  latitude: number;
  longitude: number;
}

export interface TrafficSegment {
  congestion: 'low' | 'moderate' | 'heavy' | 'severe' | 'unknown';
  coordinates: LatLngPoint[];
}

export interface RouteBounds {
  north: number;
  south: number;
  east: number;
  west: number;
}

export interface ParsedRoutePayload {
  summary: {
    totalDistance: string;
    totalDistanceMeters: number;
    totalDuration: string;
    totalDurationSeconds: number;
  };
  currentStep: any;
  nextStep: any;
  steps: any[];
  geometry: {
    type: 'LineString';
    coordinates: [number, number][];
  };
  encodedPolyline: string;
  bounds: RouteBounds | null;
  trafficSegments: TrafficSegment[];
}

export interface DirectionsResponse extends ParsedRoutePayload {
  success: boolean;
  alternatives?: ParsedRoutePayload[];
}

export interface BookingTrackingSnapshot {
  success: boolean;
  bookingId: string;
  status: string;
  destination: (LatLngPoint & { address?: string }) | null;
  providerLocation: (LatLngPoint & {
    snappedLocation?: LatLngPoint;
    heading?: number;
    eta?: string | null;
    distance?: string | null;
    distanceMeters?: number | null;
    durationSeconds?: number | null;
    totalDistance?: string | null;
    totalDistanceMeters?: number | null;
    traveledDistance?: string | null;
    traveledDistanceMeters?: number | null;
    remainingDistance?: string | null;
    remainingDistanceMeters?: number | null;
    totalDuration?: string | null;
    totalDurationSeconds?: number | null;
    remainingDuration?: string | null;
    remainingDurationSeconds?: number | null;
    isEstimated?: boolean;
    progressPercent?: number;
    isNearDestination?: boolean;
    hasArrived?: boolean;
  }) | null;
  traveledPath: LatLngPoint[];
  traveledPolyline: string;
  route: ParsedRoutePayload | null;
  currentStep: any;
  nextStep: any;
  bounds: RouteBounds | null;
}

const inFlightDirections = new Map<string, Promise<DirectionsResponse | null>>();
const inFlightTracking = new Map<string, Promise<BookingTrackingSnapshot | null>>();

export const getDirections = async (params: {
  startLat: number;
  startLng: number;
  destLat: number;
  destLng: number;
  profile?: 'driving-traffic' | 'driving' | 'walking' | 'cycling';
  alternatives?: boolean;
  signal?: AbortSignal;
}): Promise<DirectionsResponse | null> => {
  const { signal, ...query } = params;
  const key = `${query.profile || 'driving-traffic'}:${query.alternatives ? 'alt:' : ''}${query.startLat.toFixed(4)},${query.startLng.toFixed(4)}->${query.destLat.toFixed(4)},${query.destLng.toFixed(4)}`;
  const existing = inFlightDirections.get(key);
  if (existing) return existing;

  const promise = apiClient
    .get('/route/directions', { params: query, signal })
    .then((res) => (res.data?.success ? res.data : null))
    .catch(() => null)
    .finally(() => {
      inFlightDirections.delete(key);
    });

  inFlightDirections.set(key, promise);
  return promise;
};

export const getBookingTracking = async (
  bookingId: string,
  signal?: AbortSignal
): Promise<BookingTrackingSnapshot | null> => {
  const existing = inFlightTracking.get(bookingId);
  if (existing) return existing;

  const promise = apiClient
    .get(`/route/tracking/${bookingId}`, { signal })
    .then((res) => (res.data?.success ? res.data : null))
    .catch(() => null)
    .finally(() => {
      inFlightTracking.delete(bookingId);
    });

  inFlightTracking.set(bookingId, promise);
  return promise;
};
