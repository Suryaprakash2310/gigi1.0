const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');
const ts = require('typescript');

const source = file => readFileSync(file, 'utf8');

function load(file, imports) {
  const exports = {};
  const { outputText } = ts.transpileModule(source(file), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
  });
  runInNewContext(outputText, {
    exports, require: name => imports[name], AbortController, Date, console,
  });
  return exports;
}

function fixture() {
  const calls = [];
  const client = {
    defaults: { baseURL: 'https://example.test/api' },
    async get(path, config) {
      calls.push({ path, config });
      return { data: { data: client.data } };
    },
  };
  return { client, calls, api: load('src/api/salary.api.ts', { './client': client }) };
}

const date = '2027-01-15';
const snapshot = {
  date, observedAt: '2027-01-15T12:00:00.000Z', scope: 'OWN_HISTORY',
  timezone: 'Asia/Kolkata', coverage: 'PARTIAL',
};
const target = {
  coverage: 'COMPLETE', totals: { targetMinutes: 360, expectedReservedMinutes: 480, restDays: 0, holidays: 0 },
  outsideEnrollmentDates: [], issues: [],
};
const observed = {
  verifiedServiceMinutes: 300, awaitingPostingMinutes: 60, deliveryReviewFulfillmentCount: 0,
  deliveryCoverage: 'PARTIAL', reservations: { coverage: 'OBSERVED_ROSTER', observedReservedMinutes: 480, observedReservationCount: 2 },
  attendance: { coverage: 'PARTIAL', provisional: true, grossMinutes: 480, breakMinutes: 30, netMinutes: 450 },
  shadowEarnings: { coverage: 'OBSERVED_ADMITTED_EVIDENCE', postedMinutes: 240, postedEarningsPaise: 40001, currency: 'INR', payable: false, reasonCodes: [] },
};
function period(fromDate = date, toDateExclusive = '2027-01-16') {
  return {
    target: { fromDate, toDateExclusive, fullPeriod: target, throughDate: target },
    throughDate: observed, achievementThroughDate: { remainingMinutes: 60, achievementBasisPoints: 8333 },
  };
}
const summary = {
  ...snapshot,
  periods: { day: period(), week: period('2027-01-11', '2027-01-18'), month: period('2027-01-01', '2027-02-01') },
};
const dateRange = { fromDate: date, toDateExclusive: '2027-01-16' };
const cursor = 'opaque.' + 'a'.repeat(64);
const signal = () => new AbortController().signal;

test('summary reuses the authenticated client with one no-identity request for all IST periods', async () => {
  const { client, api, calls } = fixture();
  const controller = new AbortController();
  client.data = summary;
  assert.equal(await api.salarySummary('current-session', controller.signal), summary);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].path, '/provider/salary/targets/summary');
  assert.equal(calls[0].config.params, undefined);
  assert.equal(calls[0].config.signal, controller.signal);
  assert.equal(calls[0].config.expectedSession, 'current-session');
});

test('salary API prefix works with configured origin, API root, and a trailing slash', () => {
  const { api } = fixture();
  assert.equal(api.salaryPath('https://example.test', 'summary'), '/api/provider/salary/targets/summary');
  assert.equal(api.salaryPath('https://example.test/api/', 'services'), '/provider/salary/targets/services');
  assert.equal(api.salaryPath('https://example.test/proxy/api', 'progress'), '/provider/salary/targets/progress');
});

test('salaryStatements and salaryStatementByMonth validate safe draft DTOs and reject payable or malformed shapes', async () => {
  const { client, api, calls } = fixture();
  const validStmt = {
    periodKey: '2027-01',
    state: 'COMPLETE_SHADOW_DRAFT',
    stale: false,
    staleReasons: [],
    revision: 1,
    generatedAt: '2027-02-01T10:00:00.000Z',
    payable: false,
    netPayableImplemented: false,
    verifiedServiceMinutes: 600,
    amounts: {
      currency: 'INR',
      configuredMonthlyGuaranteePaise: 1000000,
      proratedGuaranteePaise: 1000000,
      postedServiceEarningsPaise: 1560000,
      baseSalaryPaise: 1560000,
      guaranteeTopUpPaise: 0,
      incentivePaise: 200000,
      approvedAllowancesPaise: 30000,
      authorizedAdditionalEarningsPaise: 0,
      draftGrossSalaryPaise: 1790000,
      statutoryDeductionsPaise: null,
      netPayablePaise: null,
    },
    completeness: {
      state: 'COMPLETE_SHADOW_DRAFT',
      monthClosed: true,
      provisional: false,
      blockingReasons: [],
      pendingPostingMinutes: 0,
      pendingAllowanceCount: 0,
      pendingAdjustmentCount: 0,
    },
    allowancesSummary: [{ categoryKey: 'TRAVEL', amountPaise: 30000 }],
    adjustmentsSummary: [],
  };

  client.data = { statements: [validStmt], nextCursor: null };
  const list = await api.salaryStatements('sess-1', signal());
  assert.equal(list.length, 1);
  assert.equal(calls.at(-1).path, '/provider/salary/statements');
  assert.equal(calls.at(-1).config.expectedSession, 'sess-1');

  client.data = { ...validStmt, stale: true, staleReasons: ['ALLOWANCES_CHANGED'] };
  const one = await api.salaryStatementByMonth('2027-01', 'sess-1', signal());
  assert.equal(one.stale, true);
  assert.equal(calls.at(-1).path, '/provider/salary/statements/2027-01');

  client.data = { ...validStmt, payable: true };
  await assert.rejects(() => api.salaryStatementByMonth('2027-01', 'sess-1', signal()), /Invalid salary statement/);
  await assert.rejects(() => api.salaryStatementByMonth('invalid', 'sess-1', signal()), /Invalid payroll month/);
});

test('historical day, week and month requests use the exact selected IST date and period', async () => {
  const { client, api, calls } = fixture();
  for (const [key, row] of Object.entries(summary.periods)) {
    client.data = {
      ...snapshot, periods: { [key]: row },
      daily: [{ target: { date, state: 'ASSIGNED_WORKING_DAY', targetMinutes: 360 }, metrics: observed }],
    };
    assert.equal((await api.salaryProgress(key, date, 'session', signal())).periods[key], row);
    const call = calls.at(-1);
    assert.equal(call.path, '/provider/salary/targets/progress');
    assert.deepEqual({ ...call.config.params }, { period: key, date });
  }
});

test('empty periods authorize no preview entry while outside-enrollment periods retain history access', async () => {
  const { client, api } = fixture();
  const { hasSalaryExperience } = load('src/context/SalarySession.tsx', {
    react: { createContext: value => ({ value }) },
    'react/jsx-runtime': {},
    'react-native': {},
    '@react-navigation/native': {},
    '@/api/salary.api': api,
    '@/socket/socket': {},
    './AuthContext': {},
    '@/utils/enums/CommonEnum': {},
  });
  client.data = { ...snapshot, coverage: 'UNAVAILABLE', periods: {} };
  assert.equal(hasSalaryExperience(await api.salarySummary('session', signal())), false);
  const outside = { coverage: 'OUTSIDE_ENROLLMENT', totals: null, issues: [], outsideEnrollmentDates: [date] };
  client.data = {
    ...summary, coverage: 'UNAVAILABLE', periods: {
      ...summary.periods, day: { ...period(), target: { ...period().target, throughDate: outside } },
    },
  };
  assert.equal(hasSalaryExperience(await api.salarySummary('session', signal())), true);
});

test('malformed periods, payable earnings, and impossible dates are rejected', async () => {
  const { api, client } = fixture();
  client.data = { ...summary, periods: { day: period() } };
  await assert.rejects(api.salarySummary('session', signal()), /Invalid salary periods/);
  client.data = {
    ...summary,
    periods: {
      ...summary.periods,
      day: { ...period(), throughDate: { ...observed, shadowEarnings: { ...observed.shadowEarnings, payable: true } } },
    },
  };
  await assert.rejects(api.salarySummary('session', signal()), /Invalid salary periods/);
  await assert.rejects(api.salaryProgress('day', '2027-02-29', 'session', signal()), /Invalid business date/);
});

test('confirmed zero, unavailable values and exact integer paise are distinct', () => {
  const { api } = fixture();
  assert.equal(api.minutesLabel(0), '0 min');
  assert.equal(api.minutesLabel(null), 'Unavailable');
  assert.equal(api.minutesLabel(300), '5 hr 0 min');
  assert.equal(api.paiseLabel(0), '₹0.00');
  assert.equal(api.paiseLabel(null), 'Unavailable');
  assert.equal(api.paiseLabel(40001), '₹400.01');
});

test('achievement can exceed 100 percent while progress bar width is bounded', () => {
  const { api } = fixture();
  assert.equal(api.achievementLabel(13257), '132.57%');
  assert.equal(api.progressWidth(13257), 100);
  assert.equal(api.achievementLabel(null), 'Unavailable');
  assert.equal(api.achievementLabel(0), '0.00%');
});

test('pending posting and provisional attendance preserve independent backend quantities', async () => {
  const { api, client } = fixture();
  client.data = summary;
  const result = (await api.salarySummary('session', signal())).periods.day;
  assert.equal(result.throughDate.verifiedServiceMinutes, 300);
  assert.equal(result.throughDate.shadowEarnings.postedMinutes, 240);
  assert.equal(result.throughDate.awaitingPostingMinutes, 60);
  assert.equal(result.throughDate.attendance.netMinutes, 450);
  assert.equal(result.throughDate.attendance.provisional, true);
  assert.equal(result.achievementThroughDate.remainingMinutes, 60);
  assert.equal(api.achievementLabel(result.achievementThroughDate.achievementBasisPoints), '83.33%');
});

test('an incomplete target and approved rest-day zero stay distinct in historical progress', async () => {
  const { client, api } = fixture();
  const incomplete = { ...target, coverage: 'INCOMPLETE', totals: null, issues: [{ date, state: 'UNSUPPORTED_TARGET_MODE' }] };
  const zero = { ...target, totals: { ...target.totals, targetMinutes: 0, restDays: 1 } };
  client.data = {
    ...snapshot, periods: {
      week: {
        ...summary.periods.week,
        target: { ...summary.periods.week.target, throughDate: zero, fullPeriod: incomplete },
        achievementThroughDate: { remainingMinutes: 0, achievementBasisPoints: null },
      },
    },
    daily: [{ target: { date, state: 'APPROVED_NON_WORKING', targetMinutes: 0 }, metrics: observed }],
  };
  const result = await api.salaryProgress('week', date, 'session', signal());
  assert.equal(result.periods.week.target.fullPeriod.totals, null);
  assert.equal(result.periods.week.target.throughDate.totals.targetMinutes, 0);
  assert.equal(result.daily[0].target.state, 'APPROVED_NON_WORKING');
});

test('history sends a bounded cursor with unchanged dates and preserves redacted service values', async () => {
  const { api, client, calls } = fixture();
  client.data = {
    ...snapshot, ...dateRange, nextCursor: cursor,
    data: [{
      serviceDate: date, bookingReference: 'GGM-2701-0123', postingState: 'AWAITING_POSTING',
      verifiedServiceMinutes: 60, purchasedMinutesUnderReview: 0, postedShadowEarningsPaise: null,
    }],
  };
  const page = await api.salaryServices(dateRange.fromDate, dateRange.toDateExclusive, 'session', signal());
  assert.equal(page.data[0].verifiedServiceMinutes, 60);
  assert.equal(page.data[0].postedShadowEarningsPaise, null);
  await api.salaryServices(dateRange.fromDate, dateRange.toDateExclusive, 'session', signal(), page.nextCursor);
  assert.deepEqual({ ...calls[0].config.params }, { ...dateRange, limit: 25 });
  assert.deepEqual({ ...calls[1].config.params }, { ...dateRange, limit: 25, cursor });
  assert.equal(api.salaryMaxPages, 21);
});

test('history rejects ranges beyond 31 IST dates and unsafe booking references', async () => {
  const { api, client, calls } = fixture();
  await assert.rejects(api.salaryServices(date, '2027-03-01', 'session', signal()), /Invalid service history range/);
  assert.equal(calls.length, 0);
  client.data = {
    ...snapshot, ...dateRange, nextCursor: null,
    data: [{
      serviceDate: date, bookingReference: 'internal_ledger_identifier', postingState: 'POSTED',
      verifiedServiceMinutes: 60, purchasedMinutesUnderReview: 0, postedShadowEarningsPaise: 0,
    }],
  };
  await assert.rejects(api.salaryServices(date, dateRange.toDateExclusive, 'session', signal()), /Invalid service history/);
});

test('disabled, unauthorized, unsupported, unavailable and transport errors stay distinct', () => {
  const { api } = fixture();
  const failure = (status, code) => ({ response: { status, data: { error: { code } } } });
  assert.equal(api.salaryError(failure(404, 'SALARY_REPORTING_DISABLED')), 'disabled');
  assert.equal(api.salaryError(failure(401, 'UNAUTHENTICATED')), 'unauthorized');
  assert.equal(api.salaryError(failure(403, 'FORBIDDEN')), 'unsupported');
  assert.equal(api.salaryError(failure(404, 'NOT_FOUND')), 'unavailable');
  assert.equal(api.salaryError(failure(422, 'PERFORMANCE_QUERY_LIMIT')), 'range');
  assert.equal(api.salaryError(failure(503, 'SALARY_NOT_READY')), 'temporary');
  assert.equal(api.salaryError(new Error('Offline')), 'temporary');
});

test('the shared interceptor rejects a read for a replaced or logged-out session', async () => {
  let request;
  let stored = 'new-session';
  class Cancelled extends Error {}
  load('src/api/client.ts', {
    axios: { CanceledError: Cancelled, create: () => ({
      interceptors: { request: { use: callback => { request = callback; } }, response: { use() {} } },
    }) },
    '@react-native-async-storage/async-storage': { getItem: async () => stored },
    '../utils/config/env': {},
  });
  await assert.rejects(request({ expectedSession: 'old-session' }), /Session changed/);
  assert.equal((await request({ expectedSession: 'new-session' })).headers.Authorization, 'Bearer new-session');
  stored = null;
  await assert.rejects(request({ expectedSession: 'new-session' }), /Session changed/);
});

test('session coalesces overlapping reads, drops a superseded response and aborts on disposal', async () => {
  const socket = new EventEmitter();
  const reads = [];
  const updates = [];
  let dispose;
  const react = {
    createContext: () => ({ Provider: 'provider' }),
    useState: initial => [initial, update => { updates.push(update); }],
    useRef: current => ({ current }),
    useCallback: callback => callback,
    useMemo: callback => callback(),
    useContext: () => ({ userToken: 'session', userRole: 'single_employee' }),
    useEffect: callback => { dispose = callback(); },
  };
  const { SalarySession } = load('src/context/SalarySession.tsx', {
    react,
    'react/jsx-runtime': { jsx: (type, props, key) => ({ type, props, key }) },
    'react-native': { AppState: { addEventListener: () => ({ remove() {} }) } },
    '@react-navigation/native': {},
    '@/api/salary.api': { salarySummary: (session, signal) => new Promise(resolve => reads.push({ session, signal, resolve })) },
    '@/socket/socket': { socket },
    './AuthContext': {},
    '@/utils/enums/CommonEnum': { UserRole: { SINGLE_EMPLOYEE: 'single_employee' } },
  });
  const session = SalarySession({ children: null });
  assert.equal(session.key, 'session');
  const { refresh } = session.type(session.props).props.value;
  refresh();
  refresh(true);
  assert.equal(reads.length, 1);
  socket.emit('booking-completed');
  assert.equal(reads[0].signal.aborted, true);
  assert.equal(reads.length, 2);
  reads[0].resolve(summary);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(updates.some(update => update.report === summary), false);
  dispose();
  assert.equal(reads[1].signal.aborted, true);
  assert.equal(socket.listenerCount('booking-completed'), 0);
});

test('preview routes are wired alongside booking recovery and attendance entry points', () => {
  assert.match(source('src/navigation/EmpProfileStack.tsx'), /name="Earnings" component=\{SalaryScreen\}/);
  assert.match(source('src/screens/profile/ProfileScreen.tsx'), /hasSalaryExperience\(salaryReport\)/);
  assert.match(source('src/screens/EmpDashboard/index.tsx'), /ShiftAttendanceCard[\s\S]*SalaryEntryCard location="home"/);
  assert.match(source('src/screens/profile/MyShiftsScreen.tsx'), /useShiftAttendance\(!!snapshot\)/);
  assert.match(source('src/screens/profile/MyShiftsScreen.tsx'), /SalaryEntryCard location="shifts"/);
  assert.match(source('src/screens/EmpBooking/BookingCompleted.tsx'), /useInvalidateSalarySummary\(\)/);
});

test('target controls keep summary periods local and scope selected-date reads to the selected period', () => {
  const screen = source('src/screens/profile/SalaryScreen.tsx');
  assert.match(screen, /salaryPeriods\.map\(key =>/);
  assert.match(screen, /onPress=\{\(\) => setPeriod\(key\)\}/);
  assert.match(screen, /salaryProgress\(period, historical, userToken, controller\.signal\)/);
  assert.match(screen, /return \(\) => controller\.abort\(\)/);
});

test('booking prices use neutral employee labels and legacy payment still uses its existing API', () => {
  assert.match(source('src/screens/EmpDashboard/ClientRequestCard.tsx'), /'toolshop' \? 'Payout' : 'Customer booking price'/);
  assert.match(source('src/screens/profile/RecentBookingHistoryScreen.tsx'), /Booking value overview/);
  assert.match(source('src/screens/EmpBooking/index.tsx'), /paymentSuccessApi\(\{[\s\S]*paymentMethod: "CASH"/);
});


test('monthly estimate and guarantee reuse the bound session and preserve unavailable and zero amounts', async () => {
  const { api, client, calls } = fixture();
  const controller = signal();
  client.data = { ...snapshot, payable: false, status: 'PENDING_EVIDENCE', throughDate: {
    estimatedMonthlySalaryPaise: null, postedServiceEarningsPaise: 0, guaranteeTopUpPaise: 0,
    pendingPostingMinutes: 60, incentivePaise: 50000, verifiedServiceMinutes: 7800,
    financialReadiness: 'PENDING_EVIDENCE', guaranteeStatus: 'SHADOW_ESTIMATE',
    guarantee: { configuredMonthlyGuaranteePaise: 1000000, proratedGuaranteePaise: null,
      approvedWorkingDays: 26, eligibleUnits: 10, ineligibleUnits: 0, pendingUnits: 1 },
    incentives: { status: 'ACHIEVED_PROVISIONALLY', rules: [{ kind: 'MONTHLY_SLAB', includedInMonth: true,
      status: 'ACHIEVED_PROVISIONALLY', achievedMilestoneMinutes: 7800, nextMilestoneMinutes: 9360,
      remainingMinutes: 1560, estimatedRulePaise: 50000 }] },
  } };
  const estimate = await api.salaryMonthlyEstimate(date, 'first-session', controller);
  assert.equal(estimate.throughDate.estimatedMonthlySalaryPaise, null);
  assert.equal(estimate.throughDate.postedServiceEarningsPaise, 0);
  assert.equal(estimate.throughDate.incentives.rules[0].nextMilestoneMinutes, 9360);
  assert.equal(calls[0].path, '/provider/salary/salary-estimate');
  assert.equal(calls[0].config.expectedSession, 'first-session');
  assert.equal(calls[0].config.signal, controller);
  const historical = '2026-12-31';
  client.defaults.baseURL = 'http://localhost:5000';
  client.data = { ...snapshot, date: historical, payable: false, status: 'UNAVAILABLE', throughDate: null, days: [] };
  const guarantee = await api.salaryGuaranteeSummary(historical, 'other-session', controller);
  assert.equal(guarantee.throughDate, null);
  assert.equal(calls[1].path, '/api/provider/salary/guarantee/summary');
  assert.equal(calls[1].config.expectedSession, 'other-session');
  assert.equal(calls[1].config.params.date, historical);
  await assert.rejects(api.salaryGuaranteeSummary(date, 'other-session', controller), /Invalid monthly/);
});

test('monthly estimates classify disabled and temporary failures without interpreting them as zero', () => {
  const { api } = fixture();
  assert.equal(api.salaryError({ response: { status: 404, data: { error: { code: 'SALARY_INCENTIVE_DISABLED' } } } }), 'disabled');
  assert.equal(api.salaryError({ response: { status: 401 } }), 'unauthorized');
  assert.equal(api.salaryError(new Error('Offline')), 'temporary');
});


test('historical salary month uses the last IST day while the current month uses today', () => {
  const { api } = fixture();
  assert.equal(api.salaryMonthDate('2028-02', '2028-03-03'), '2028-02-29');
  assert.equal(api.salaryMonthDate('2028-03', '2028-03-03'), '2028-03-03');
  assert.equal(api.salaryMonthDate('2028-04', '2028-03-03'), null);
  assert.equal(api.salaryMonthDate('2028-13', '2028-03-03'), null);
});

test('guarantee summary returns public day classifications and discards internal decision fields', async () => {
  const { api, client } = fixture();
  client.data = { ...snapshot, payable: false, status: 'SHADOW_ESTIMATE', throughDate: {
    configuredMonthlyGuaranteePaise: 1000000, proratedGuaranteePaise: 0, approvedWorkingDays: 26,
    eligibleUnits: 0, ineligibleUnits: 1, pendingUnits: 0 },
    days: [{ date, unit: 'INELIGIBLE', classification: 'UNPAID_LEAVE', decision: { evidenceRef: 'PRIVATE' } }],
  };
  const report = await api.salaryGuaranteeSummary(date, 'fixture-session', signal());
  assert.equal(report.days[0].classification, 'UNPAID_LEAVE');
  assert.equal(report.days[0].decision, undefined);
  assert.equal(report.throughDate.proratedGuaranteePaise, 0);
});

test('monthly screen aborts superseded reads and binds refreshes to the active session', async () => {
  const socket = new EventEmitter();
  const requests = [];
  const updates = [];
  const cleanups = [];
  const renderNode = (type, props, key) => ({ type, props, key });
  const { default: MonthlySalary } = load('src/screens/profile/MonthlySalary.tsx', {
    '@/screens/EmpDashboard/dashboardState': load('src/screens/EmpDashboard/dashboardState.ts', {}),
    react: {
      useState: value => [value, next => updates.push(next)],
      useRef: current => ({ current }),
      useEffect: effect => { const cleanup = effect(); if (cleanup) cleanups.push(cleanup); },
    },
    'react/jsx-runtime': { jsx: renderNode, jsxs: renderNode },
    'react-native': {
      AppState: { addEventListener: () => ({ remove() {} }) },
      StyleSheet: { create: styles => styles },
    },
    '@react-navigation/native': { useIsFocused: () => true },
    '@/socket/socket': { socket },
    '@/theme/theme': { theme: { colors: {} } },
    '@/api/salary.api': {
      paiseLabel: () => 'Unavailable',
      salaryMonthlyEstimate: (date, session, signal) => new Promise(resolve => requests.push({ date, session, signal, resolve })),
      salaryGuaranteeSummary: () => { throw new Error('Eligibility details are loaded on demand'); },
    },
  });
  const dispose = () => cleanups.splice(0).forEach(callback => callback());
  const screen = source('src/screens/profile/SalaryScreen.tsx');
  assert.match(screen, /<MonthlySalary key=\{userToken\}/);
  assert.match(screen, /revision=\{revision \+ ":" \+ monthlyReload\}/);
  MonthlySalary({ today: date, session: 'maker-one', revision: '0:0' });
  assert.equal(requests.length, 1);
  dispose();
  MonthlySalary({ today: date, session: 'maker-one', revision: '1:0' });
  assert.equal(requests[0].signal.aborted, true);
  assert.equal(requests.length, 2);
  dispose();
  MonthlySalary({ today: date, session: 'other-account', revision: '0:0' });
  assert.equal(requests[1].signal.aborted, true);
  assert.equal(requests[2].session, 'other-account');
  requests[0].resolve({ status: 'OLD_COMPLETION' });
  requests[1].resolve({ status: 'OLD_ACCOUNT' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(updates.some(update => update?.data), false);
  dispose();
  assert.equal(requests[2].signal.aborted, true);
  assert.equal(socket.listenerCount('connect'), 0);
});

test('salaryStatements validates S04-A approval fields, preserves backward compatibility, and rejects payable=true', async () => {
  const baseStatement = {
    periodKey: '2027-01',
    state: 'COMPLETE_SHADOW_DRAFT',
    stale: false,
    staleReasons: [],
    revision: 2,
    generatedAt: '2027-02-01T10:00:00.000Z',
    payable: false,
    netPayableImplemented: false,
    verifiedServiceMinutes: 2400,
    amounts: {
      currency: 'INR',
      configuredMonthlyGuaranteePaise: 1000000,
      proratedGuaranteePaise: 1000000,
      postedServiceEarningsPaise: 1560000,
      baseSalaryPaise: 1560000,
      guaranteeTopUpPaise: 0,
      incentivePaise: 200000,
      approvedAllowancesPaise: 30000,
      authorizedAdditionalEarningsPaise: 0,
      draftGrossSalaryPaise: 1790000,
      statutoryDeductionsPaise: null,
      netPayablePaise: null,
    },
    completeness: {
      state: 'COMPLETE',
      monthClosed: true,
      provisional: false,
      blockingReasons: [],
      pendingPostingMinutes: 0,
      pendingAllowanceCount: 0,
      pendingAdjustmentCount: 0,
    },
    allowancesSummary: [{ categoryKey: 'TRAVEL', amountPaise: 30000 }],
    adjustmentsSummary: [],
  };

  const { client, api } = fixture();
  client.data = {
    statements: [
      baseStatement,
      {
        ...baseStatement,
        periodKey: '2026-12',
        approvalStatus: 'APPROVED',
        approvedGrossSalaryPaise: 1790000,
        postApprovalDiscrepancy: true,
        discrepancyReasons: ['LATE_LEDGER_POSTING'],
        syntheticSettlementStatus: 'RECONCILED_SYNTHETIC',
      },
    ],
  };

  const list = await api.salaryStatements('sess-1', new AbortController().signal);
  assert.equal(list.length, 2);
  assert.equal(list[0].approvalStatus, undefined);
  assert.equal(list[0].amounts.netPayablePaise, null);
  assert.equal(list[1].approvalStatus, 'APPROVED');
  assert.equal(list[1].approvedGrossSalaryPaise, 1790000);
  assert.equal(list[1].postApprovalDiscrepancy, true);
  assert.deepEqual(list[1].discrepancyReasons, ['LATE_LEDGER_POSTING']);
  assert.equal(list[1].payable, false);
  assert.equal(list[1].amounts.netPayablePaise, null);

  client.data = { statements: [{ ...baseStatement, payable: true }] };
  await assert.rejects(() => api.salaryStatements('sess-1', new AbortController().signal), /Invalid salary statements response/);

  client.data = {
    statements: [{
      ...baseStatement,
      amounts: { ...baseStatement.amounts, netPayablePaise: 1790000 },
    }],
  };
  await assert.rejects(() => api.salaryStatements('sess-1', new AbortController().signal), /Invalid salary statements response/);

  const screenSource = source('src/screens/profile/MonthlySalary.tsx');
  assert.match(screenSource, /Net payable salary/);
  assert.match(screenSource, /Final payable salary/);
  assert.match(screenSource, /Salary paid/);
  assert.match(screenSource, /Remaining balance/);
  assert.match(screenSource, /Approved Gross \(Not Payable\)/);
  assert.match(screenSource, /Monthly guarantee.*configuredMonthlyGuaranteePaise/s);
  assert.doesNotMatch(screenSource, /syntheticTransactionRef/);
  assert.doesNotMatch(screenSource, /Paid ₹/);
});

test('salaryStatements and salaryStatementByMonth validate read-only manualSettlement balances and reject malformed payloads', async () => {
  const baseStatement = {
    periodKey: '2026-11',
    state: 'COMPLETE_SHADOW_DRAFT',
    stale: false,
    staleReasons: [],
    revision: 2,
    generatedAt: '2026-12-01T10:00:00.000Z',
    payable: false,
    netPayableImplemented: false,
    verifiedServiceMinutes: 2400,
    amounts: {
      currency: 'INR',
      configuredMonthlyGuaranteePaise: 1000000,
      proratedGuaranteePaise: 1000000,
      postedServiceEarningsPaise: 1560000,
      baseSalaryPaise: 1560000,
      guaranteeTopUpPaise: 0,
      incentivePaise: 200000,
      approvedAllowancesPaise: 30000,
      authorizedAdditionalEarningsPaise: 0,
      draftGrossSalaryPaise: 1790000,
      statutoryDeductionsPaise: null,
      netPayablePaise: null,
    },
    completeness: {
      state: 'COMPLETE',
      monthClosed: true,
      provisional: false,
      blockingReasons: [],
      pendingPostingMinutes: 0,
      pendingAllowanceCount: 0,
      pendingAdjustmentCount: 0,
    },
    allowancesSummary: [],
    adjustmentsSummary: [],
    approvalStatus: 'APPROVED',
    approvedGrossSalaryPaise: 1790000,
  };

  const { client, api } = fixture();

  // Accepts manualSettlement: null, UNPAID, PARTIALLY_PAID, and PAID
  client.data = {
    statements: [
      { ...baseStatement, periodKey: '2026-08', manualSettlement: null },
      {
        ...baseStatement,
        periodKey: '2026-09',
        manualSettlement: {
          state: 'PAYABLE',
          paymentStatus: 'UNPAID',
          finalPayablePaise: 1790000,
          paidAmountPaise: 0,
          remainingBalancePaise: 1790000,
          lastPaymentAt: null,
        },
      },
      {
        ...baseStatement,
        periodKey: '2026-10',
        manualSettlement: {
          state: 'PARTIALLY_PAID',
          paymentStatus: 'PARTIALLY_PAID',
          finalPayablePaise: 1790000,
          paidAmountPaise: 1000000,
          remainingBalancePaise: 790000,
          lastPaymentAt: '2026-11-05T10:30:00.000Z',
        },
      },
      {
        ...baseStatement,
        periodKey: '2026-11',
        manualSettlement: {
          state: 'PAID',
          paymentStatus: 'PAID',
          finalPayablePaise: 1790000,
          paidAmountPaise: 1790000,
          remainingBalancePaise: 0,
          lastPaymentAt: '2026-12-05T20:00:00.000Z',
        },
      },
    ],
  };

  const list = await api.salaryStatements('sess-1', new AbortController().signal);
  assert.equal(list.length, 4);
  assert.equal(list[0].manualSettlement, null);
  assert.equal(list[1].manualSettlement.paymentStatus, 'UNPAID');
  assert.equal(list[1].manualSettlement.paidAmountPaise, 0);
  assert.equal(list[2].manualSettlement.paymentStatus, 'PARTIALLY_PAID');
  assert.equal(list[2].manualSettlement.remainingBalancePaise, 790000);
  assert.equal(list[3].manualSettlement.paymentStatus, 'PAID');
  assert.equal(list[3].manualSettlement.remainingBalancePaise, 0);

  client.data = {
    ...baseStatement,
    manualSettlement: {
      state: 'PAID',
      paymentStatus: 'PAID',
      finalPayablePaise: 1790000,
      paidAmountPaise: 1790000,
      remainingBalancePaise: 0,
      lastPaymentAt: '2026-12-05T20:00:00.000Z',
    },
  };
  const single = await api.salaryStatementByMonth('2026-11', 'sess-1', new AbortController().signal);
  assert.equal(single.manualSettlement.finalPayablePaise, 1790000);

  // Rejects malformed manualSettlement payloads
  const invalidPayloads = [
    { state: 'INVALID_STATE', paymentStatus: 'PAID', finalPayablePaise: 100, paidAmountPaise: 100, remainingBalancePaise: 0, lastPaymentAt: null },
    { state: 'PAID', paymentStatus: 'INVALID_STATUS', finalPayablePaise: 100, paidAmountPaise: 100, remainingBalancePaise: 0, lastPaymentAt: null },
    { state: 'PAID', paymentStatus: 'PAID', finalPayablePaise: -1, paidAmountPaise: 100, remainingBalancePaise: 0, lastPaymentAt: null },
    { state: 'PAID', paymentStatus: 'PAID', finalPayablePaise: 100.5, paidAmountPaise: 100, remainingBalancePaise: 0, lastPaymentAt: null },
    { state: 'PAID', paymentStatus: 'PAID', finalPayablePaise: 100, paidAmountPaise: 100, remainingBalancePaise: 0, lastPaymentAt: 'not-a-date' },
  ];
  for (const bad of invalidPayloads) {
    client.data = { ...baseStatement, manualSettlement: bad };
    await assert.rejects(() => api.salaryStatementByMonth('2026-11', 'sess-1', new AbortController().signal), /Invalid salary statement response/);
  }
});

test('post-completion invalidation bypasses the 30s focus cache once on return to dashboard', async () => {
  const socket = new EventEmitter();
  const reads = [];
  let dispose = () => {};
  const react = {
    createContext: value => ({ Provider: ({ children }) => children, _value: value }),
    useContext: () => ({}),
    useState: initial => [initial, () => {}],
    useRef: initial => ({ current: initial }),
    useCallback: callback => callback,
    useMemo: callback => callback(),
    useContext: () => ({ userToken: 'session', userRole: 'single_employee' }),
    useEffect: callback => { dispose = callback(); },
  };
  const { SalarySession } = load('src/context/SalarySession.tsx', {
    react,
    'react/jsx-runtime': { jsx: (type, props, key) => ({ type, props, key }) },
    'react-native': { AppState: { addEventListener: () => ({ remove() {} }) } },
    '@react-navigation/native': {},
    '@/api/salary.api': { salarySummary: (session, signal) => new Promise(resolve => reads.push({ session, signal, resolve })) },
    '@/socket/socket': { socket },
    './AuthContext': {},
    '@/utils/enums/CommonEnum': { UserRole: { SINGLE_EMPLOYEE: 'single_employee' } },
  });
  const session = SalarySession({ children: null });
  const { refresh, invalidate } = session.type(session.props).props.value;

  refresh();
  assert.equal(reads.length, 1);
  reads[0].resolve(summary);
  await new Promise(resolve => setImmediate(resolve));

  invalidate();
  assert.equal(reads.length, 2);
  reads[1].resolve(summary);
  await new Promise(resolve => setImmediate(resolve));

  // Subsequent focus refresh() without force should bypass the 30s cache once after invalidation.
  refresh();
  assert.equal(reads.length, 3);
  reads[2].resolve(summary);
  await new Promise(resolve => setImmediate(resolve));

  // A further unforced refresh() within 30s is once again coalesced by the cache.
  refresh();
  assert.equal(reads.length, 3);

  dispose();
});
