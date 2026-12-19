import type { OperationalAvailability } from '@/api/operationalAvailability.api';
import type { MonthlyEstimate, PeriodReport, SalaryError, SalaryReport } from '@/api/salary.api';

export function workStatus(a: OperationalAvailability | null | undefined, legacy: boolean,
  working: boolean, active: boolean, pending: boolean, loading: boolean, stale: boolean, review: boolean) {
  if (pending) return 'changing';
  if (active) return 'busy';
  if (loading) return 'checking';
  if (stale) return 'reconnect';
  if (review) return 'unknown';
  if (legacy) return working ? 'online' : 'offline';
  if (!a) return 'unknown';
  if (a.occupancy === 'BUSY') return 'busy';
  if (a.occupancy === 'OFFERED') return 'offer';
  if (a.eligibilityReason === 'NO_CURRENT_RESERVATION') return 'outside';
  if (a.onBreak) return 'break';
  if (!a.onlineIntent) return 'offline';
  if (a.presence !== 'CONNECTED') return 'reconnect';
  return a.effectiveAvailable && a.eligible && a.occupancy === 'AVAILABLE' ? 'online' : 'paused';
}

export function targetView(period: PeriodReport) {
  const slice = period.target.throughDate;
  const goal = slice.coverage === 'COMPLETE' ? slice.totals?.targetMinutes : undefined;
  const completed = period.throughDate.verifiedServiceMinutes;
  const known = goal != null && goal > 0 && completed != null;
  const points = known ? period.achievementThroughDate.achievementBasisPoints : null;
  const left = known ? period.achievementThroughDate.remainingMinutes : null;
  const message = goal == null ? 'missing' : goal === 0 ? 'zero'
    : points == null || left == null ? 'pending' : points >= 10000 && left === 0 ? 'done' : 'keep';
  return { goal, completed, points, left, message };
}

export type TargetAvailabilityKind =
  | 'feature_disabled'
  | 'network_failure'
  | 'unauthorized'
  | 'unsupported'
  | 'no_active_enrollment'
  | 'missing_policy_or_calendar'
  | 'no_completed_services'
  | 'pending_earnings_verification'
  | 'zero_target'
  | 'target_reached'
  | 'in_progress';

export type EarningsAvailabilityKind =
  | 'posted'
  | 'pending_earnings_verification'
  | 'no_completed_services'
  | 'no_active_enrollment'
  | 'missing_policy_or_calendar'
  | 'feature_disabled'
  | 'network_failure'
  | 'unavailable';

const missingPolicyReasonCodes = new Set([
  'MIXED_OR_MISSING_MONTH_TERMS',
  'PINNED_TERMS_UNAVAILABLE',
  'LEGACY_POLICY',
  'ELIGIBILITY_EVIDENCE_CONFLICT',
]);

const noEnrollmentReasonCodes = new Set([
  'NO_ACTIVE_ENROLLMENT',
  'NO_PILOT_COVERAGE',
]);

const pendingReasonCodes = new Set([
  'SERVICE_FINANCIAL_EVIDENCE_INCOMPLETE',
  'ELIGIBILITY_PENDING',
]);

export function classifyTargetAvailability(params: {
  error?: SalaryError;
  report?: SalaryReport;
  period?: PeriodReport;
  monthlyEstimate?: MonthlyEstimate | null;
  monthlyError?: SalaryError;
}): TargetAvailabilityKind {
  const { error, report, period, monthlyEstimate, monthlyError } = params;
  if (error === 'disabled' || monthlyError === 'disabled') return 'feature_disabled';
  if (error === 'unauthorized' || monthlyError === 'unauthorized') return 'unauthorized';
  if (error === 'unsupported' || monthlyError === 'unsupported') return 'unsupported';
  if (error === 'temporary' || error === 'range' || error === 'unavailable') return 'network_failure';

  if (report && Object.keys(report.periods).length === 0) return 'no_active_enrollment';

  if (period) {
    const through = period.target.throughDate;
    const full = period.target.fullPeriod;
    if (through.coverage === 'OUTSIDE_ENROLLMENT') return 'no_active_enrollment';
    if (through.coverage === 'INCOMPLETE' || (through.totals == null && full.coverage === 'INCOMPLETE')) {
      return 'missing_policy_or_calendar';
    }
    const goal = through.totals?.targetMinutes ?? null;
    const m = period.throughDate;
    const hasPending =
      (m.awaitingPostingMinutes ?? 0) > 0 ||
      (m.deliveryReviewFulfillmentCount ?? 0) > 0 ||
      m.shadowEarnings.reasonCodes.length > 0;
    if (goal === 0) return 'zero_target';
    if (m.verifiedServiceMinutes == null || m.verifiedServiceMinutes === 0) {
      return hasPending ? 'pending_earnings_verification' : 'no_completed_services';
    }
    const points = period.achievementThroughDate.achievementBasisPoints;
    const left = period.achievementThroughDate.remainingMinutes;
    if (points != null && points >= 10000 && left === 0) return 'target_reached';
    if (hasPending && m.shadowEarnings.postedEarningsPaise == null) return 'pending_earnings_verification';
    return 'in_progress';
  }

  if (monthlyEstimate) {
    if (monthlyEstimate.status === 'DISABLED_BY_POLICY') return 'feature_disabled';
    if (monthlyEstimate.reasonCodes.some(code => noEnrollmentReasonCodes.has(code))) return 'no_active_enrollment';
    if (monthlyEstimate.status === 'UNCONFIGURED' || monthlyEstimate.reasonCodes.some(code => missingPolicyReasonCodes.has(code))) {
      return 'missing_policy_or_calendar';
    }
    if (monthlyEstimate.reasonCodes.some(code => pendingReasonCodes.has(code)) ||
      monthlyEstimate.throughDate?.financialReadiness === 'PENDING_EVIDENCE' ||
      monthlyEstimate.throughDate?.financialReadiness === 'PENDING_REVIEW') {
      return 'pending_earnings_verification';
    }
  }

  return 'no_active_enrollment';
}

export function classifyEarningsAvailability(
  period?: PeriodReport,
  error?: SalaryError,
  monthlyEstimate?: MonthlyEstimate | null,
): EarningsAvailabilityKind {
  if (error === 'disabled') return 'feature_disabled';
  if (error === 'temporary' || error === 'range') return 'network_failure';
  if (!period) return 'unavailable';
  if (period.target.throughDate.coverage === 'OUTSIDE_ENROLLMENT') return 'no_active_enrollment';
  if (period.target.throughDate.coverage === 'INCOMPLETE') return 'missing_policy_or_calendar';
  const m = period.throughDate;
  if (m.shadowEarnings.postedEarningsPaise != null) return 'posted';
  const hasPending =
    (m.awaitingPostingMinutes ?? 0) > 0 ||
    (m.deliveryReviewFulfillmentCount ?? 0) > 0 ||
    m.shadowEarnings.reasonCodes.length > 0 ||
    monthlyEstimate?.reasonCodes.some(code => pendingReasonCodes.has(code));
  if (hasPending) return 'pending_earnings_verification';
  if (m.verifiedServiceMinutes == null || m.verifiedServiceMinutes === 0) return 'no_completed_services';
  return 'unavailable';
}

export function progressRingMetrics(
  points: number | null | undefined,
  goal: number | null | undefined,
  completed: number | null | undefined,
) {
  const isZeroTarget = goal === 0;
  const hasAuthoritativeProgress =
    points != null &&
    Number.isFinite(points) &&
    goal != null &&
    goal > 0 &&
    completed != null;
  const rawPercent = hasAuthoritativeProgress ? Number((points / 100).toFixed(2)) : null;
  const arcPercent = hasAuthoritativeProgress ? Math.min(100, Math.max(0, points / 100)) : 0;
  const isTargetReached = hasAuthoritativeProgress && points >= 10000;
  const isOverTarget = hasAuthoritativeProgress && points > 10000;
  const shouldAnimate = hasAuthoritativeProgress && arcPercent > 0;
  return {
    hasAuthoritativeProgress,
    rawPercent,
    arcPercent,
    isZeroTarget,
    isTargetReached,
    isOverTarget,
    shouldAnimate,
  };
}

const EN_MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
] as const;

const EN_MONTHS_SHORT = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
] as const;

const TA_MONTHS = [
  'ஜனவரி', 'பிப்ரவரி', 'மார்ச்', 'ஏப்ரல்', 'மே', 'ஜூன்',
  'ஜூலை', 'ஆகஸ்ட்', 'செப்டம்பர்', 'அக்டோபர்', 'நவம்பர்', 'டிசம்பர்',
] as const;

const TA_MONTHS_SHORT = [
  'ஜன.', 'பிப்.', 'மார்.', 'ஏப்.', 'மே', 'ஜூன்',
  'ஜூலை', 'ஆக.', 'செப்.', 'அக்.', 'நவ.', 'டிச.',
] as const;

export function isMonthKey(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}$/.test(value)) return false;
  const month = Number(value.slice(5, 7));
  return month >= 1 && month <= 12;
}

export function formatMonthName(monthKey: string, language: string, short = false): string {
  if (!isMonthKey(monthKey)) return monthKey;
  const year = monthKey.slice(0, 4);
  const index = Number(monthKey.slice(5, 7)) - 1;
  const names = language === 'ta'
    ? (short ? TA_MONTHS_SHORT : TA_MONTHS)
    : (short ? EN_MONTHS_SHORT : EN_MONTHS);
  return `${names[index]} ${year}`;
}

export function shiftMonthKey(monthKey: string, deltaMonths: number): string | null {
  if (!isMonthKey(monthKey) || !Number.isInteger(deltaMonths)) return null;
  const year = Number(monthKey.slice(0, 4));
  const month = Number(monthKey.slice(5, 7)) - 1;
  const shifted = new Date(Date.UTC(year, month + deltaMonths, 1));
  const nextYear = shifted.getUTCFullYear();
  if (nextYear < 1 || nextYear > 9998) return null;
  return `${String(nextYear).padStart(4, '0')}-${String(shifted.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function resolveSalaryMonthDate(monthKey: string, today: string): string | null {
  if (!isMonthKey(monthKey) || !/^\d{4}-\d{2}-\d{2}$/.test(today)) return null;
  const first = `${monthKey}-01`;
  const parsedFirst = Date.parse(`${first}T00:00:00Z`);
  const parsedToday = Date.parse(`${today}T00:00:00Z`);
  if (!Number.isFinite(parsedFirst) || !Number.isFinite(parsedToday)) return null;
  if (new Date(parsedFirst).toISOString().slice(0, 10) !== first) return null;
  if (new Date(parsedToday).toISOString().slice(0, 10) !== today) return null;
  if (first > today) return null;
  if (monthKey === today.slice(0, 7)) return today;
  const end = new Date(parsedFirst);
  end.setUTCMonth(end.getUTCMonth() + 1, 0);
  return end.toISOString().slice(0, 10);
}

export type SelectableMonth = {
  monthKey: string;
  apiDate: string;
  labelEn: string;
  labelTa: string;
  isCurrent: boolean;
};

export function buildPermittedMonths(
  today: string,
  count = 12,
  extraMonthKeys: string[] = [],
  earliestMonthKey = '2024-01',
): SelectableMonth[] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(today)) return [];
  const currentMonthKey = today.slice(0, 7);
  if (!isMonthKey(currentMonthKey)) return [];
  const keys = new Set<string>();
  for (let offset = 0; offset < Math.max(1, count); offset++) {
    const candidate = shiftMonthKey(currentMonthKey, -offset);
    if (!candidate || candidate < earliestMonthKey) break;
    if (resolveSalaryMonthDate(candidate, today)) keys.add(candidate);
  }
  for (const extra of extraMonthKeys) {
    if (isMonthKey(extra) && extra >= earliestMonthKey && resolveSalaryMonthDate(extra, today)) {
      keys.add(extra);
    }
  }
  return [...keys]
    .sort((a, b) => b.localeCompare(a))
    .map(monthKey => ({
      monthKey,
      apiDate: resolveSalaryMonthDate(monthKey, today)!,
      labelEn: formatMonthName(monthKey, 'en'),
      labelTa: formatMonthName(monthKey, 'ta'),
      isCurrent: monthKey === currentMonthKey,
    }));
}

export function compactTime(minutes: number | null | undefined, language: string, unavailable: string) {
  if (minutes == null) return unavailable;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return [hours && hours + (language === 'ta' ? ' மணி' : 'h'),
    (rest || !hours) && rest + (language === 'ta' ? ' நிமி' : 'm')].filter(Boolean).join(' ');
}

export function localDate(value: string, language: string, withYear = true) {
  return new Intl.DateTimeFormat(language === 'ta' ? 'ta-IN' : 'en-IN', {
    timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short',
    ...(withYear ? { year: 'numeric' } : { weekday: 'short' }),
  }).format(new Date(value.length === 10 ? value + 'T00:00:00+05:30' : value));
}

export function localClock(value: string, language: string) {
  return new Intl.DateTimeFormat(language === 'ta' ? 'ta-IN' : 'en-IN', {
    timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', hour12: true,
  }).format(new Date(value));
}
