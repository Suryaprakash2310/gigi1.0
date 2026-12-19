export type ShiftWindow = {
  startsAt: string;
  endsAt: string;
  effectiveEndsAt?: string | null;
};

export function nextAvailabilityBoundary(windows: ShiftWindow[], now: number) {
  return windows.reduce((next, shift) => {
    const start = Date.parse(shift.startsAt);
    const end = Date.parse(shift.effectiveEndsAt || shift.endsAt);
    return Math.min(next, start > now ? start : Infinity, end > now ? end : Infinity);
  }, Infinity);
}

export const registrationRetryDelays = [350, 750] as const;
