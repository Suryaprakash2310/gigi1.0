import apiClient, { type SessionBoundConfig } from './client';

export const salaryPeriods = ['day', 'week', 'month'] as const;
export type SalaryPeriod = typeof salaryPeriods[number];
type Quantity = number | null;
type Coverage = 'PARTIAL' | 'UNAVAILABLE';
type TargetDay = { date: string; state: string; targetMinutes?: number };
type TargetSlice = {
  coverage: 'COMPLETE' | 'INCOMPLETE' | 'OUTSIDE_ENROLLMENT';
  totals: { targetMinutes: number; expectedReservedMinutes: number; restDays: number; holidays: number } | null;
  outsideEnrollmentDates: string[];
  issues: TargetDay[];
};
type Achievement = { remainingMinutes: Quantity; achievementBasisPoints: Quantity };
type Metrics = {
  verifiedServiceMinutes: Quantity;
  verifiedFulfillmentCount?: Quantity;
  awaitingPostingMinutes: Quantity;
  deliveryReviewFulfillmentCount: Quantity;
  deliveryCoverage: Coverage;
  reservations: { coverage: string; observedReservedMinutes: Quantity; observedReservationCount: Quantity };
  attendance: { coverage: string; provisional: boolean; grossMinutes: Quantity; breakMinutes: Quantity; netMinutes: Quantity };
  shadowEarnings: { coverage: string; currency: 'INR'; payable: false; postedMinutes: Quantity; postedEarningsPaise: Quantity; reasonCodes: string[] };
};
export type PeriodReport = {
  target: { fromDate: string; toDateExclusive: string; fullPeriod: TargetSlice; throughDate: TargetSlice };
  throughDate: Metrics;
  achievementThroughDate: Achievement;
};
type Snapshot = { coverage: Coverage; observedAt: string; timezone: 'Asia/Kolkata'; scope: 'OWN_HISTORY' };
export type SalaryReport = Snapshot & {
  date: string;
  periods: Partial<Record<SalaryPeriod, PeriodReport>>;
  daily?: { target: TargetDay; metrics: Metrics }[];
};
const postingStates = ['POSTED', 'AWAITING_POSTING', 'DELIVERY_REVIEW', 'FINANCIAL_REVIEW'] as const;
export type ServiceRow = {
  serviceDate: string;
  bookingReference: string | null;
  verifiedServiceMinutes: Quantity;
  purchasedMinutesUnderReview: Quantity;
  postedShadowEarningsPaise: Quantity;
  postingState: typeof postingStates[number];
};
export type ServicePage = Snapshot & {
  fromDate: string;
  toDateExclusive: string;
  data: ServiceRow[];
  nextCursor: string | null;
};

const object = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const integer = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const quantity = (value: unknown): value is Quantity => value === null || integer(value);
export const isBusinessDate = (value: unknown): value is string => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
      value < '0001-01-01' || value > '9998-12-31') return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
};
export const shiftBusinessDate = (date: string, days: number) =>
  new Date(Date.parse(date) + days * 86400000).toISOString().slice(0, 10);

const day = (value: unknown): value is TargetDay => object(value) && isBusinessDate(value.date) &&
  typeof value.state === 'string' && (value.targetMinutes === undefined || integer(value.targetMinutes));
const coverage = (value: unknown): value is Coverage => value === 'PARTIAL' || value === 'UNAVAILABLE';
const slice = (value: unknown): value is TargetSlice => object(value) &&
  (value.coverage === 'COMPLETE'
    ? object(value.totals) && integer(value.totals.targetMinutes) && integer(value.totals.expectedReservedMinutes) &&
      integer(value.totals.restDays) && integer(value.totals.holidays)
    : ['INCOMPLETE', 'OUTSIDE_ENROLLMENT'].includes(String(value.coverage)) && value.totals === null) &&
  Array.isArray(value.outsideEnrollmentDates) && value.outsideEnrollmentDates.every(isBusinessDate) &&
  Array.isArray(value.issues) && value.issues.every(day);
const achievement = (value: unknown): value is Achievement => object(value) &&
  quantity(value.remainingMinutes) && quantity(value.achievementBasisPoints);
const metrics = (value: unknown): value is Metrics => {
  if (!object(value)) return false;
  const { reservations, attendance, shadowEarnings } = value;
  return quantity(value.verifiedServiceMinutes) && quantity(value.awaitingPostingMinutes) &&
    (value.verifiedFulfillmentCount === undefined || quantity(value.verifiedFulfillmentCount)) &&
    quantity(value.deliveryReviewFulfillmentCount) && coverage(value.deliveryCoverage) &&
    object(reservations) && typeof reservations.coverage === 'string' &&
    quantity(reservations.observedReservedMinutes) && quantity(reservations.observedReservationCount) &&
    object(attendance) && typeof attendance.coverage === 'string' && typeof attendance.provisional === 'boolean' &&
    quantity(attendance.grossMinutes) && quantity(attendance.breakMinutes) && quantity(attendance.netMinutes) &&
    object(shadowEarnings) && typeof shadowEarnings.coverage === 'string' && shadowEarnings.currency === 'INR' &&
    shadowEarnings.payable === false && quantity(shadowEarnings.postedMinutes) &&
    quantity(shadowEarnings.postedEarningsPaise) && Array.isArray(shadowEarnings.reasonCodes) &&
    shadowEarnings.reasonCodes.every((reason: unknown) => typeof reason === 'string');
};
const periodReport = (value: unknown): value is PeriodReport => object(value) && object(value.target) &&
  isBusinessDate(value.target.fromDate) && isBusinessDate(value.target.toDateExclusive) &&
  value.target.fromDate < value.target.toDateExclusive &&
  slice(value.target.fullPeriod) && slice(value.target.throughDate) &&
  metrics(value.throughDate) && achievement(value.achievementThroughDate);
const snapshot = (value: Record<string, unknown>) =>
  value.scope === 'OWN_HISTORY' && value.timezone === 'Asia/Kolkata' && coverage(value.coverage) &&
  typeof value.observedAt === 'string' && Number.isFinite(Date.parse(value.observedAt));
const serviceRow = (value: unknown): value is ServiceRow => object(value) &&
  isBusinessDate(value.serviceDate) && (value.bookingReference === null ||
    (typeof value.bookingReference === 'string' && /^GGM-\d{4}-\d{4,16}$/.test(value.bookingReference))) &&
  quantity(value.verifiedServiceMinutes) && quantity(value.purchasedMinutesUnderReview) &&
  quantity(value.postedShadowEarningsPaise) && postingStates.some(state => state === value.postingState);

export const salaryPath = (baseURL: string | undefined, endpoint: 'summary' | 'progress' | 'services') =>
  salaryRoot(baseURL) + '/targets/' + endpoint;

const salaryRoot = (baseURL: string | undefined) =>
  (/(?:^|\/)api\/*$/i.test(baseURL ?? '') ? '' : '/api') + '/provider/salary';

type RateWindow = { from: string; to: string; ratePaisePerHour: number };
export type ShiftRate = { status: 'CONFIGURED' | 'MISSING_RATE' | 'NO_ENROLLMENT' | 'UNAVAILABLE'; windows: RateWindow[] };

export async function salaryShiftRate(occurrenceId: string, expectedSession: string, signal: AbortSignal): Promise<ShiftRate> {
  if (!/^[a-f0-9]{24}$/i.test(occurrenceId)) throw new Error('Invalid shift occurrence');
  const config: SessionBoundConfig = { expectedSession, signal, timeout: 8000 };
  const response = await apiClient.get<{ data?: unknown }>(
    salaryRoot(apiClient.defaults.baseURL) + '/shifts/' + occurrenceId + '/rate', config,
  );
  const value = response.data?.data;
  if (!object(value) || value.currency !== 'INR' || value.frozen !== false || !Array.isArray(value.windows) ||
      !['CONFIGURED', 'MISSING_RATE', 'NO_ENROLLMENT', 'UNAVAILABLE'].includes(String(value.status)) ||
      (value.status === 'CONFIGURED' ? value.windows.length < 1 || value.windows.length > 512 : value.windows.length !== 0) ||
      !value.windows.every((window, index, windows) => object(window) && typeof window.from === 'string' &&
        typeof window.to === 'string' && Date.parse(window.to) > Date.parse(window.from) &&
        (index === 0 || windows[index - 1]?.to === window.from) &&
        integer(window.ratePaisePerHour) && window.ratePaisePerHour > 0 && window.ratePaisePerHour <= 10_000_000)) {
    throw new Error('Invalid shift rate preview');
  }
  return value as unknown as ShiftRate;
}

async function read(endpoint: 'summary' | 'progress' | 'services', expectedSession: string, signal: AbortSignal, params?: Record<string, string | number>) {
  const config: SessionBoundConfig = { params, signal, timeout: 12000, expectedSession };
  const response = await apiClient.get<{ data?: unknown }>(salaryPath(apiClient.defaults.baseURL, endpoint), config);
  const value = response.data?.data;
  if (!object(value) || !snapshot(value)) throw new Error('Invalid salary response');
  return value;
}

async function report(session: string, signal: AbortSignal, input?: { period: SalaryPeriod; date: string }): Promise<SalaryReport> {
  if (input && !isBusinessDate(input.date)) throw new Error('Invalid business date');
  const value = await read(input ? 'progress' : 'summary', session, signal, input);
  const { periods, date, daily } = value;
  const expected = input ? [input.period] : salaryPeriods;
  if (!isBusinessDate(date) || (input && input.date !== date) || !object(periods) ||
      !(Object.keys(periods).length === 0 && value.coverage === 'UNAVAILABLE') &&
      (Object.keys(periods).length !== expected.length || !expected.every(key => {
        const period = periods[key];
        return periodReport(period) && date >= period.target.fromDate && date < period.target.toDateExclusive;
      }))) throw new Error('Invalid salary periods');
  if ((input && Object.keys(periods).length > 0 && !Array.isArray(daily)) ||
      (daily !== undefined && (!Array.isArray(daily) || daily.length > 31 ||
        !daily.every(row => object(row) && day(row.target) && metrics(row.metrics))))) {
    throw new Error('Invalid salary daily details');
  }
  return value as unknown as SalaryReport;
}

export function validHistoryRange(fromDate: string, toDateExclusive: string) {
  if (!isBusinessDate(fromDate) || !isBusinessDate(toDateExclusive)) return false;
  const span = Date.parse(toDateExclusive) - Date.parse(fromDate);
  return span > 0 && span <= 31 * 86400000;
}

export const salaryPageLimit = 25;
export const salaryMaxPages = 21;
export async function salaryServices(fromDate: string, toDateExclusive: string, session: string, signal: AbortSignal, cursor?: string): Promise<ServicePage> {
  if (!validHistoryRange(fromDate, toDateExclusive)) throw new Error('Invalid service history range');
  const value = await read('services', session, signal, { fromDate, toDateExclusive, limit: salaryPageLimit, ...(cursor ? { cursor } : {}) });
  if (value.fromDate !== fromDate || value.toDateExclusive !== toDateExclusive ||
      !Array.isArray(value.data) || value.data.length > salaryPageLimit ||
      !value.data.every(row => serviceRow(row) && row.serviceDate >= fromDate && row.serviceDate < toDateExclusive) ||
      !(value.nextCursor === null || (typeof value.nextCursor === 'string' && value.nextCursor.length <= 256 &&
        /^[A-Za-z0-9_-]+\.[a-f0-9]{64}$/.test(value.nextCursor)))) {
    throw new Error('Invalid service history');
  }
  return value as unknown as ServicePage;
}

export const salarySummary = (session: string, signal: AbortSignal) => report(session, signal);
export const salaryProgress = (period: SalaryPeriod, date: string, session: string, signal: AbortSignal) =>
  report(session, signal, { period, date });

export function salaryError(error: unknown) {
  const response = object(error) && object(error.response) ? error.response : undefined;
  const body = response && object(response.data) && object(response.data.error) ? response.data.error : undefined;
  if (body && ['SALARY_REPORTING_DISABLED', 'SALARY_PERFORMANCE_DISABLED', 'SALARY_DISABLED', 'SALARY_INCENTIVE_DISABLED', 'SALARY_GUARANTEE_DISABLED'].includes(String(body.code))) {
    return 'disabled';
  }
  switch (response?.status) {
    case 401: return 'unauthorized';
    case 403: return 'unsupported';
    case 404: return 'unavailable';
    case 400:
    case 422: return 'range';
    default: return 'temporary';
  }
}
export type SalaryError = ReturnType<typeof salaryError>;

export const salaryMessages: Record<SalaryError, string> = {
  disabled: 'Earnings preview is turned off.',
  unauthorized: 'Your session could not be verified. Sign in again to see your earnings preview.',
  unsupported: 'Earnings preview is unavailable for this account.',
  unavailable: 'Earnings preview is currently unavailable.',
  range: 'This date selection could not be loaded. Try a shorter range or refresh to start again.',
  temporary: 'Unable to load earnings preview. Check your connection and retry.',
};

export function minutesLabel(minutes: Quantity | undefined) {
  if (minutes == null) return 'Unavailable';
  return minutes < 60 ? minutes + ' min' : Math.floor(minutes / 60) + ' hr ' + (minutes % 60) + ' min';
}

export function paiseLabel(paise: Quantity | undefined) {
  if (paise == null) return 'Unavailable';
  // Format integer rupees and the exact remainder separately.
  return '₹' + Math.floor(paise / 100).toLocaleString('en-IN') + '.' + String(paise % 100).padStart(2, '0');
}

export const achievementLabel = (basisPoints: Quantity) =>
  basisPoints === null ? 'Unavailable' : (basisPoints / 100).toFixed(2) + '%';
export const progressWidth = (basisPoints: number) => Math.min(100, basisPoints / 100);

export type GuaranteeSlice = {
  configuredMonthlyGuaranteePaise: Quantity;
  proratedGuaranteePaise: Quantity;
  approvedWorkingDays: Quantity;
  eligibleUnits: Quantity;
  ineligibleUnits: Quantity;
  pendingUnits: Quantity;
};
type EligibilityDay = { date: string; unit: string; classification: string; recordedEvent?: string };
export type IncentiveBucket = {
  kind: string; status: string; creditDate?: string; includedInMonth: boolean;
  achievedMilestoneMinutes?: Quantity; nextMilestoneMinutes?: Quantity; verifiedMinutes?: Quantity;
  remainingMinutes?: Quantity; estimatedRulePaise: Quantity;
};
export type MonthlySlice = {
  estimatedMonthlySalaryPaise: Quantity;
  postedServiceEarningsPaise: Quantity;
  guaranteeTopUpPaise: Quantity;
  pendingPostingMinutes: Quantity;
  incentivePaise: Quantity;
  verifiedServiceMinutes: Quantity;
  financialReadiness: string;
  guaranteeStatus: string;
  guarantee: GuaranteeSlice | null;
  incentives: { status: string; rules: IncentiveBucket[] };
};
export type MonthlyEstimate = { date: string; status: string; throughDate: MonthlySlice | null; reasonCodes: string[] };
export type GuaranteeSummary = { date: string; status: string; throughDate: GuaranteeSlice | null; days: EligibilityDay[] };

const guaranteeKeys = ['configuredMonthlyGuaranteePaise', 'proratedGuaranteePaise', 'approvedWorkingDays',
  'eligibleUnits', 'ineligibleUnits', 'pendingUnits'] as const;
const monthlyKeys = ['estimatedMonthlySalaryPaise', 'postedServiceEarningsPaise', 'guaranteeTopUpPaise',
  'pendingPostingMinutes', 'incentivePaise', 'verifiedServiceMinutes'] as const;
const progressKeys = ['achievedMilestoneMinutes', 'nextMilestoneMinutes', 'verifiedMinutes', 'remainingMinutes'] as const;

function guaranteeSlice(value: unknown): value is GuaranteeSlice {
  return object(value) && guaranteeKeys.every(key => quantity(value[key]));
}

function monthlySlice(value: unknown): value is MonthlySlice {
  return object(value) && monthlyKeys.every(key => quantity(value[key])) &&
    typeof value.financialReadiness === 'string' && typeof value.guaranteeStatus === 'string' &&
    (value.guarantee === null || guaranteeSlice(value.guarantee)) &&
    object(value.incentives) && typeof value.incentives.status === 'string' && Array.isArray(value.incentives.rules) &&
    value.incentives.rules.every(rule => object(rule) && ['DAILY', 'WEEKLY', 'MONTHLY_SLAB', 'FESTIVAL', 'SPECIAL_DEMAND'].includes(String(rule.kind)) &&
      typeof rule.status === 'string' && typeof rule.includedInMonth === 'boolean' && quantity(rule.estimatedRulePaise) &&
      (rule.creditDate === undefined || isBusinessDate(rule.creditDate)) &&
      progressKeys.every(key => rule[key] === undefined || quantity(rule[key])));
}

async function monthlyRead(endpoint: '/salary-estimate' | '/guarantee/summary', date: string, expectedSession: string, signal: AbortSignal) {
  if (!isBusinessDate(date)) throw new Error('Invalid business date');
  const config: SessionBoundConfig = { params: { date }, signal, timeout: 12000, expectedSession };
  const response = await apiClient.get<{ data?: unknown }>(salaryRoot(apiClient.defaults.baseURL) + endpoint, config);
  const value = response.data?.data;
  if (!object(value) || value.date !== date || value.payable !== false || value.timezone !== 'Asia/Kolkata' ||
      typeof value.status !== 'string') throw new Error('Invalid monthly salary response');
  return { status: value.status, report: value };
}

export async function salaryMonthlyEstimate(date: string, session: string, signal: AbortSignal): Promise<MonthlyEstimate> {
  const { status, report } = await monthlyRead('/salary-estimate', date, session, signal);
  const value = report.throughDate;
  const throughDate = monthlySlice(value) ? value : null;
  if (value !== null && throughDate === null) throw new Error('Invalid salary estimate breakdown');
  const reasons = value !== null && object(report.throughDate) ? report.throughDate.reasonCodes : report.reasonCodes;
  const reasonCodes = Array.isArray(reasons) ? reasons.filter((reason): reason is string => typeof reason === 'string') : [];
  return { date, status, throughDate, reasonCodes };
}

export async function salaryGuaranteeSummary(date: string, session: string, signal: AbortSignal): Promise<GuaranteeSummary> {
  const { status, report } = await monthlyRead('/guarantee/summary', date, session, signal);
  const { throughDate: value, days } = report;
  const throughDate = guaranteeSlice(value) ? value : null;
  if ((value !== null && throughDate === null) || !Array.isArray(days) || days.length > 31 ||
      !days.every(row => object(row) && isBusinessDate(row.date) && row.date.slice(0, 7) === date.slice(0, 7) &&
        typeof row.unit === 'string' && typeof row.classification === 'string' && (row.recordedEvent === undefined || typeof row.recordedEvent === 'string'))) {
    throw new Error('Invalid guarantee details');
  }
  return { date, status, throughDate, days: days.map(({ date: day, unit, classification, recordedEvent }) => ({ date: day, unit, classification, recordedEvent })) };
}

export function salaryMonthDate(month: string, today: string) {
  const first = month + '-01';
  if (!isBusinessDate(first) || !isBusinessDate(today) || first > today) return null;
  if (month === today.slice(0, 7)) return today;
  const end = new Date(first + 'T00:00:00Z');
  end.setUTCMonth(end.getUTCMonth() + 1, 0);
  return end.toISOString().slice(0, 10);
}

export type ProviderPayrollStatement = {
  periodKey: string;
  state: 'DRAFT' | 'PENDING_EVIDENCE' | 'COMPLETE_SHADOW_DRAFT' | 'SUPERSEDED';
  stale: boolean;
  staleReasons: string[];
  revision: number;
  generatedAt: string;
  payable: false;
  netPayableImplemented: false;
  verifiedServiceMinutes: Quantity;
  amounts: {
    currency: 'INR';
    configuredMonthlyGuaranteePaise: Quantity;
    proratedGuaranteePaise: Quantity;
    postedServiceEarningsPaise: Quantity;
    baseSalaryPaise: Quantity;
    guaranteeTopUpPaise: Quantity;
    incentivePaise: Quantity;
    approvedAllowancesPaise: Quantity;
    authorizedAdditionalEarningsPaise: Quantity;
    draftGrossSalaryPaise: Quantity;
    statutoryDeductionsPaise: null;
    netPayablePaise: null;
  };
  completeness: {
    state: string;
    monthClosed: boolean;
    provisional: boolean;
    blockingReasons: string[];
    pendingPostingMinutes: number;
    pendingAllowanceCount: number;
    pendingAdjustmentCount: number;
  };
  allowancesSummary: { categoryKey: string; amountPaise: number }[];
  adjustmentsSummary: { amountPaise: number }[];
  approvalStatus?: 'NOT_SUBMITTED' | 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED';
  approvedGrossSalaryPaise?: Quantity;
  postApprovalDiscrepancy?: boolean;
  discrepancyReasons?: string[];
  syntheticSettlementStatus?: string;
  manualSettlement?: {
    state: 'PAYABLE' | 'PARTIALLY_PAID' | 'PAID';
    paymentStatus: 'UNPAID' | 'PARTIALLY_PAID' | 'PAID';
    finalPayablePaise: Quantity;
    paidAmountPaise: Quantity;
    remainingBalancePaise: Quantity;
    lastPaymentAt: string | null;
  } | null;
};

const statementAmountKeys = [
  'configuredMonthlyGuaranteePaise', 'proratedGuaranteePaise', 'postedServiceEarningsPaise',
  'baseSalaryPaise', 'guaranteeTopUpPaise', 'incentivePaise', 'approvedAllowancesPaise',
  'authorizedAdditionalEarningsPaise', 'draftGrossSalaryPaise',
] as const;

function isStatementDto(value: unknown): value is ProviderPayrollStatement {
  if (!object(value) || typeof value.periodKey !== 'string' || !/^\d{4}-\d{2}$/.test(value.periodKey)) return false;
  if (!['DRAFT', 'PENDING_EVIDENCE', 'COMPLETE_SHADOW_DRAFT', 'SUPERSEDED'].includes(String(value.state))) return false;
  if (typeof value.stale !== 'boolean' || !Array.isArray(value.staleReasons)) return false;
  if (!integer(value.revision) || value.revision < 1 || typeof value.generatedAt !== 'string') return false;
  if (value.payable !== false || value.netPayableImplemented !== false || !quantity(value.verifiedServiceMinutes)) return false;
  if (!object(value.amounts) || value.amounts.currency !== 'INR') return false;
  if (value.amounts.statutoryDeductionsPaise !== null || value.amounts.netPayablePaise !== null) return false;
  if (!statementAmountKeys.every(k => quantity(value.amounts[k]))) return false;
  if (!object(value.completeness) || !Array.isArray(value.completeness.blockingReasons)) return false;
  if (value.approvalStatus !== undefined && !['NOT_SUBMITTED', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED'].includes(String(value.approvalStatus))) return false;
  if (value.approvedGrossSalaryPaise !== undefined && !quantity(value.approvedGrossSalaryPaise)) return false;
  if (value.postApprovalDiscrepancy !== undefined && typeof value.postApprovalDiscrepancy !== 'boolean') return false;
  if (value.discrepancyReasons !== undefined && (!Array.isArray(value.discrepancyReasons) || !value.discrepancyReasons.every(r => typeof r === 'string'))) return false;
  if (value.syntheticSettlementStatus !== undefined && typeof value.syntheticSettlementStatus !== 'string') return false;
  if (value.manualSettlement !== undefined && value.manualSettlement !== null) {
    const ms = value.manualSettlement;
    if (!object(ms)) return false;
    if (!['PAYABLE', 'PARTIALLY_PAID', 'PAID'].includes(String(ms.state))) return false;
    if (!['UNPAID', 'PARTIALLY_PAID', 'PAID'].includes(String(ms.paymentStatus))) return false;
    if (!quantity(ms.finalPayablePaise) || !quantity(ms.paidAmountPaise) || !quantity(ms.remainingBalancePaise)) return false;
    if (ms.lastPaymentAt !== null && (typeof ms.lastPaymentAt !== 'string' || !Number.isFinite(Date.parse(ms.lastPaymentAt)))) return false;
  }
  return true;
}

export async function salaryStatements(expectedSession: string, signal: AbortSignal): Promise<ProviderPayrollStatement[]> {
  const config: SessionBoundConfig = { signal, timeout: 12000, expectedSession };
  const response = await apiClient.get<{ data?: unknown }>(salaryRoot(apiClient.defaults.baseURL) + '/statements', config);
  const data = response.data?.data;
  if (!object(data) || !Array.isArray(data.statements) || !data.statements.every(isStatementDto)) {
    throw new Error('Invalid salary statements response');
  }
  return data.statements;
}

export async function salaryStatementByMonth(periodKey: string, expectedSession: string, signal: AbortSignal): Promise<ProviderPayrollStatement> {
  if (!/^\d{4}-\d{2}$/.test(periodKey)) throw new Error('Invalid payroll month');
  const config: SessionBoundConfig = { signal, timeout: 12000, expectedSession };
  const response = await apiClient.get<{ data?: unknown }>(salaryRoot(apiClient.defaults.baseURL) + '/statements/' + periodKey, config);
  const data = response.data?.data;
  if (!isStatementDto(data)) throw new Error('Invalid salary statement response');
  return data;
}
