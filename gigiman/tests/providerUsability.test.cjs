const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { EventEmitter } = require('node:events');
const { runInNewContext } = require('node:vm');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

const repoRoot = join(__dirname, '..');

function load(file, dependencies = {}, globals = {}) {
  const exports = {};
  const { outputText } = ts.transpileModule(readFileSync(join(repoRoot, 'src', file), 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      jsx: ts.JsxEmit.React,
      esModuleInterop: true,
    },
  });
  const requireFn = id => {
    if (Object.prototype.hasOwnProperty.call(dependencies, id)) return dependencies[id];
    return require(id);
  };
  if (Object.keys(globals).length > 0) {
    runInNewContext(outputText, { exports, require: requireFn, AbortController, Date, console, ...globals });
  } else {
    new Function('exports', 'require', outputText)(exports, requireFn);
  }
  return exports;
}

const esm = mod => ({ __esModule: true, default: mod });

const rnw = require('react-native-web');
const { providerEnglish, providerTamil } = load('i18n/provider.ts');
const dashboardState = load('screens/EmpDashboard/dashboardState.ts');
const salaryApi = load('api/salary.api.ts', { './client': esm({ defaults: { baseURL: 'https://example.test/api' } }) });
const availabilityApi = load('api/operationalAvailability.api.ts', {
  axios: esm({ isAxiosError: err => Boolean(err && err.response) }),
  './client': esm({}),
});
const shiftAttendanceUtils = load('utils/shiftAttendance.ts');

const iconStub = {
  Ionicons: ({ name }) => React.createElement('span', { 'data-icon': name }),
};

const svgStub = {
  __esModule: true,
  default: ({ children, ...props }) => React.createElement('svg', props, children),
  Circle: props => React.createElement('circle', props),
};

const themeStub = {
  theme: {
    colors: {
      primary: '#26413C',
      surface: '#FFFFFF',
      border: '#E2E8F0',
      text: '#0F172A',
      textMuted: '#64748B',
      mediumLine: '#CBD5E1',
    },
    typography: {
      subheading: { fontSize: 20, fontWeight: '500' },
      body: { fontSize: 16, fontWeight: '400' },
      caption: { fontSize: 12, fontWeight: '400' },
    },
  },
};

function findElements(node, predicate, out = []) {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const item of node) findElements(item, predicate, out);
    return out;
  }
  if (predicate(node)) out.push(node);
  const children = node.props?.children;
  if (children) findElements(children, predicate, out);
  return out;
}

test('provider English and Tamil translation tables have full key parity and non-empty strings', () => {
  const enKeys = Object.keys(providerEnglish).sort();
  const taKeys = Object.keys(providerTamil).sort();
  assert.deepEqual(taKeys, enKeys);
  for (const key of enKeys) {
    assert.equal(typeof providerEnglish[key], 'string');
    assert.ok(providerEnglish[key].trim().length > 0, `empty en key: ${key}`);
    assert.equal(typeof providerTamil[key], 'string');
    assert.ok(providerTamil[key].trim().length > 0, `empty ta key: ${key}`);
  }
});

test('NO_CURRENT_RESERVATION alert renders exact worker copy and View My Shifts navigation in English and Tamil', () => {
  const err409 = {
    response: {
      status: 409,
      data: { message: 'Cannot go online: NO_CURRENT_RESERVATION', stack: 'Error: internal trace at file.js:99' },
    },
  };
  const failure = availabilityApi.availabilityFailure(err409);
  assert.equal(failure.code, 'NO_CURRENT_RESERVATION');
  assert.equal(failure.showShiftsAction, true);
  assert.doesNotMatch(failure.message, /NO_CURRENT_RESERVATION|internal trace/);

  let viewedShifts = 0;
  let closed = 0;

  for (const [lang, copy] of [['en', providerEnglish], ['ta', providerTamil]]) {
    const { default: AvailabilityAlertModal } = load('components/ui/AvailabilityAlertModal.tsx', {
      'react-native': {
        ...rnw,
        Modal: ({ visible, children }) => (visible ? React.createElement('div', { 'data-modal': 'true' }, children) : null),
      },
      '@expo/vector-icons': iconStub,
      'react-i18next': { useTranslation: () => ({ t: k => copy[k], i18n: { language: lang } }) },
    });

    const element = AvailabilityAlertModal({
      visible: true,
      failure,
      onClose: () => { closed++; },
      onViewShifts: () => { viewedShifts++; },
    });
    const html = renderToStaticMarkup(element);
    assert.ok(html.includes(copy.availErrNoReservationTitle));
    assert.ok(html.includes(copy.availErrNoReservationBody));
    assert.ok(html.includes(copy.viewMyShifts));
    assert.ok(html.includes(copy.ok));
    assert.doesNotMatch(html, /NO_CURRENT_RESERVATION|internal trace/);

    if (lang === 'en') {
      assert.ok(html.includes('No active shift'));
      assert.ok(html.includes('You can go online only during your booked shift. Please check your shifts.'));
      assert.ok(html.includes('View My Shifts'));
      assert.ok(html.includes('OK'));
    }

    const buttons = findElements(element, n => n.props?.accessibilityRole === 'button' && typeof n.props?.onPress === 'function');
    const shiftsBtn = buttons.find(btn => renderToStaticMarkup(btn).includes(copy.viewMyShifts));
    assert.ok(shiftsBtn, 'Expected View My Shifts button');
    shiftsBtn.props.onPress();
    const okBtn = buttons.find(btn => renderToStaticMarkup(btn).trim() === copy.ok || renderToStaticMarkup(btn).includes(`>${copy.ok}<`));
    assert.ok(okBtn, 'Expected OK button');
    okBtn.props.onPress();
  }
  assert.equal(viewedShifts, 2);
  assert.equal(closed, 2);

  const dashboardSrc = readFileSync(join(repoRoot, 'src/screens/EmpDashboard/index.tsx'), 'utf8');
  assert.match(dashboardSrc, /navigation\.navigate\("ShiftTab"\)/);
});

test('other availability error codes map cleanly without exposing raw codes or stack traces', () => {
  const cases = [
    [{ response: { status: 409, data: { message: 'Cannot go online: NO_VALID_ATTENDANCE', stack: 'stack-1' } } }, 'NO_VALID_ATTENDANCE', false],
    [{ response: { status: 409, data: { message: 'Cannot go online: ON_BREAK', stack: 'stack-2' } } }, 'ON_BREAK', false],
    [{ response: { status: 409, data: { message: 'Cannot go online: WRONG_WORKFORCE', stack: 'stack-3' } } }, 'WRONG_WORKFORCE', false],
    [{ response: { status: 409, data: { message: 'Cannot go online: ACCOUNT_INELIGIBLE', stack: 'stack-4' } } }, 'ACCOUNT_INELIGIBLE', false],
    [{ response: { status: 401, data: { message: 'Invalid token' } } }, 'UNAUTHORIZED', false],
    [{ response: { status: 403, data: { message: 'A dedicated provider is required' } } }, 'WRONG_WORKFORCE', false],
    [{ response: { status: 500, data: { message: 'Internal Server Error', stack: 'MongoError: secret' } } }, 'UNCERTAIN', false],
    [new Error('connect ECONNREFUSED 127.0.0.1:5000'), 'UNCERTAIN', false],
  ];
  for (const [err, expectedCode, expectedShifts] of cases) {
    const f = availabilityApi.availabilityFailure(err);
    assert.equal(f.code, expectedCode);
    assert.equal(f.showShiftsAction, expectedShifts);
    assert.doesNotMatch(f.message, /NO_VALID_ATTENDANCE|ON_BREAK|WRONG_WORKFORCE|ACCOUNT_INELIGIBLE|stack-|MongoError|ECONNREFUSED|Internal Server Error/);
    assert.ok(providerEnglish[f.titleKey] && providerTamil[f.titleKey]);
    assert.ok(providerEnglish[f.messageKey] && providerTamil[f.messageKey]);
  }
});

test('rejected go-online requests do not optimistically show online, log diagnostics, and guard active-status write', async () => {
  const warnings = [];
  const intents = [];
  const slots = [];
  const effects = [];
  let cursor = 0;
  const socket = Object.assign(new EventEmitter(), { connected: true });
  const AppState = { currentState: 'active', addEventListener: () => ({ remove() {} }) };
  const offlineAvailability = {
    providerId: 'p1', name: 'Helper', region: 'trichy', onlineIntent: false, eligible: false,
    eligibilityReason: 'NO_CURRENT_RESERVATION', currentReservationId: null, currentOccurrenceId: null,
    attendanceReservationId: null, attendanceStatus: null, onBreak: false, occupancy: 'AVAILABLE',
    presence: 'CONNECTED', effectiveAvailable: false,
  };
  const same = (a, b) => a?.length === b.length && b.every((v, i) => Object.is(v, a[i]));
  const react = {
    useRef: initial => (slots[cursor++] ??= { current: initial }),
    useState(initial) {
      const slot = (slots[cursor++] ??= { value: initial });
      return [slot.value, next => { slot.value = typeof next === 'function' ? next(slot.value) : next; }];
    },
    useCallback(cb, deps) {
      const i = cursor++;
      if (!same(slots[i]?.deps, deps)) slots[i] = { deps, cb };
      return slots[i].cb;
    },
    useEffect(effect, deps) {
      const i = cursor++;
      const prev = slots[i];
      if (!same(prev?.deps, deps)) {
        slots[i] = { deps };
        effects.push(() => { prev?.cleanup?.(); slots[i].cleanup = effect(); });
      }
    },
  };
  const originalWarn = console.warn;
  console.warn = (...args) => warnings.push(args);
  try {
    const { useOperationalAvailability } = load('hooks/useOperationalAvailability.ts', {
      react,
      'react-native': { AppState },
      '@/socket/socket': { socket },
      '@/utils/availabilityFreshness': load('utils/availabilityFreshness.ts'),
      '@/api/operationalAvailability.api': {
        availabilityFailure: err => availabilityApi.availabilityFailure(err),
        operationalAvailabilityApi: {
          async read() { return offlineAvailability; },
          async update() {
            throw { response: { status: 409, data: { message: 'Cannot go online: NO_CURRENT_RESERVATION' } } };
          },
        },
      },
    }, {
      console,
      setTimeout,
      clearTimeout,
    });

    const applyIntent = v => intents.push(v);
    const syncLegacy = async () => {};
    const renderHook = () => {
      cursor = 0;
      const val = useOperationalAvailability('session-1', applyIntent, syncLegacy);
      effects.splice(0).forEach(run => run());
      return val;
    };
    renderHook();
    await new Promise(resolve => setImmediate(resolve));
    await new Promise(resolve => setImmediate(resolve));
    const hook = renderHook();
    assert.equal(hook.availability.onlineIntent, false);

    const result = await hook.update(true);
    await new Promise(resolve => setImmediate(resolve));
    await new Promise(resolve => setImmediate(resolve));
    const after = renderHook();
    assert.equal(result.ok, false);
    assert.equal(result.failure.code, 'NO_CURRENT_RESERVATION');
    assert.equal(result.failure.showShiftsAction, true);
    assert.equal(after.availability.onlineIntent, false);
    assert.ok(intents.every(v => v === false), 'onlineIntent must never become true after rejection');
    assert.equal(after.messageKey, 'availErrNoReservationBody');
    assert.ok(warnings.length >= 1, 'diagnostic warning must be logged for developers');
    slots.forEach(s => s?.cleanup?.());
  } finally {
    console.warn = originalWarn;
  }

  const dashboardSrc = readFileSync(join(repoRoot, 'src/screens/EmpDashboard/index.tsx'), 'utf8');
  assert.match(dashboardSrc, /const result = await updateAvailability\(value\);\s*if \(!result\?\.ok\)/);
});

test('expired Dec 13 shift on Dec 18 never appears as current shift and renders unresolved attendance separately', () => {
  const dec13 = {
    reservationId: 'res-dec13',
    occurrenceId: 'occ-dec13',
    providerId: 'p1',
    startsAt: '2026-12-13T02:30:00.000Z',
    endsAt: '2026-12-13T06:30:00.000Z',
    status: 'CHECKED_IN',
    checkedInAt: '2026-12-13T02:32:00.000Z',
    checkedOutAt: null,
    breaks: [],
    late: false,
    earlyLogout: false,
    overtimeMinutes: 0,
  };
  const dec18Current = {
    reservationId: 'res-dec18',
    occurrenceId: 'occ-dec18',
    providerId: 'p1',
    startsAt: '2026-12-18T02:30:00.000Z',
    endsAt: '2026-12-18T06:30:00.000Z',
    status: 'NOT_CHECKED_IN',
    checkedInAt: null,
    checkedOutAt: null,
    breaks: [],
    late: false,
    earlyLogout: false,
    overtimeMinutes: 0,
  };
  const dec18Now = Date.parse('2026-12-18T04:00:00.000Z');

  // 1. Only Dec 13 open attendance on Dec 18 -> NOT current, classified as unresolved
  const onlyDec13 = shiftAttendanceUtils.selectAttendance([dec13], dec18Now, 'res-dec13');
  assert.equal(onlyDec13.current, undefined);
  assert.equal(onlyDec13.upcoming, undefined);
  assert.equal(onlyDec13.unresolved.length, 1);
  assert.equal(onlyDec13.unresolved[0].reservationId, 'res-dec13');
  assert.equal(shiftAttendanceUtils.classifyAttendanceSession(dec13, dec18Now), 'unresolved');

  // 2. Dec 13 open + Dec 18 scheduled -> Dec 18 is current, Dec 13 stays separate unresolved
  const withDec18 = shiftAttendanceUtils.selectAttendance([dec13, dec18Current], dec18Now, 'res-dec13');
  assert.equal(withDec18.current.reservationId, 'res-dec18');
  assert.equal(withDec18.unresolved.length, 1);
  assert.equal(withDec18.unresolved[0].reservationId, 'res-dec13');

  // 3. Checked-out / missed Dec 13 -> expired (not current, not unresolved)
  const closedDec13 = { ...dec13, status: 'CHECKED_OUT', checkedOutAt: '2026-12-13T06:30:00.000Z' };
  const expiredOnly = shiftAttendanceUtils.selectAttendance([closedDec13], dec18Now, null);
  assert.equal(expiredOnly.current, undefined);
  assert.equal(expiredOnly.unresolved.length, 0);
  assert.equal(expiredOnly.expired.length, 1);
  assert.equal(shiftAttendanceUtils.classifyAttendanceSession(closedDec13, dec18Now), 'expired');

  // 4. Continuous adjacent shifts (08:00-12:00 checked-in + 12:00-16:00) at 12:30 -> current is 12:00-16:00, continuousAnchor is 08:00-12:00
  const shift1 = { ...dec18Current, reservationId: 's1', startsAt: '2026-12-18T02:30:00.000Z', endsAt: '2026-12-18T06:30:00.000Z', status: 'CHECKED_IN', checkedInAt: '2026-12-18T02:30:00.000Z' };
  const shift2 = { ...dec18Current, reservationId: 's2', startsAt: '2026-12-18T06:30:00.000Z', endsAt: '2026-12-18T10:30:00.000Z', status: 'NOT_CHECKED_IN' };
  const continuous = shiftAttendanceUtils.selectAttendance([shift1, shift2], Date.parse('2026-12-18T07:00:00.000Z'), 's1');
  assert.equal(continuous.current.reservationId, 's2');
  assert.equal(continuous.continuousAnchor.reservationId, 's1');
  assert.equal(continuous.unresolved.length, 0);

  // 5. Render ShiftAttendanceCard in EN and TA for Dec 13 unresolved session on Dec 18
  for (const [lang, copy] of [['en', providerEnglish], ['ta', providerTamil]]) {
    const reactMock = {
      ...React,
      useState: initial => [initial, () => {}],
      useRef: initial => ({ current: initial }),
      useEffect: () => {},
    };
    const commonDeps = {
      react: reactMock,
      'react-i18next': { useTranslation: () => ({ t: k => copy[k], i18n: { language: lang } }) },
      'react-native': rnw,
      '@react-navigation/native': { useIsFocused: () => true },
      '@/theme/theme': themeStub,
      '@/screens/EmpDashboard/dashboardState': dashboardState,
      './dashboardState': dashboardState,
      '@/utils/shiftReservations': load('utils/shiftReservations.ts'),
      '@/utils/shiftAttendance': shiftAttendanceUtils,
      '@/components/ui/AppButton': esm(({ title }) => React.createElement('button', null, title)),
      '@/components/ui/Card': { Card: ({ children }) => React.createElement('div', null, children) },
      '@/api/activeStatus': { updateActiveStatus: async () => ({}) },
      '@/context/ProviderBookingContext': {
        useProviderBooking: () => ({
          operationalAvailability: {
            mode: 'v2',
            availability: { attendanceReservationId: 'res-dec13', eligibilityReason: 'NO_CURRENT_RESERVATION' },
            refresh: async () => {},
            setWindows: () => {},
          },
        }),
      },
      '@/hooks/useShiftAttendance': {
        useShiftAttendance: () => ({
          records: [dec13], loading: false, disabled: false, error: undefined,
          feedback: undefined, pending: undefined, needsReview: false,
          refresh: async () => {}, reload: async () => {}, submit: async () => {},
        }),
      },
    };
    const detailsMod = load('components/AttendanceDetails.tsx', commonDeps);
    const { default: ShiftAttendanceCard } = load('screens/EmpDashboard/ShiftAttendanceCard.tsx', {
      ...commonDeps,
      '@/components/AttendanceDetails': esm(detailsMod.default),
    }, { Date: { now: () => dec18Now } });

    const html = renderToStaticMarkup(React.createElement(ShiftAttendanceCard, { onMyShifts: () => {} }));
    assert.ok(html.includes(copy.noShift), `${lang}: should display noShift under Current shift`);
    assert.ok(html.includes(copy.unresolvedTitle), `${lang}: should display separate unresolved card`);
    assert.ok(html.includes(copy.unresolvedMessage), `${lang}: should explain unresolved attendance`);
    assert.ok(html.includes(copy.closeSession), `${lang}: should offer recovery check-out`);
    assert.ok(!html.includes(copy.start), `${lang}: must NOT show Start break on expired shift`);
    assert.ok(html.includes('2026'), `${lang}: should show year for past unresolved date`);
  }
});

test('active booking remains accessible and completable across shift expiry', () => {
  let openedBooking = null;
  const bookingCtx = {
    activeBookingId: 'booking-active-99',
    workingMode: false,
    operationalAvailability: {
      mode: 'v2',
      loading: false,
      pending: false,
      stale: false,
      needsReview: false,
      availability: {
        providerId: 'p1', name: 'Helper', region: 'trichy',
        onlineIntent: false, eligible: false, eligibilityReason: 'NO_CURRENT_RESERVATION',
        currentReservationId: null, currentOccurrenceId: null,
        attendanceReservationId: 'res-dec13', attendanceStatus: 'CHECKED_IN',
        onBreak: false, occupancy: 'BUSY', presence: 'CONNECTED', effectiveAvailable: false,
      },
      refresh: async () => {},
    },
  };
  const progressStub = { LanguageButton: () => React.createElement('button', null, 'Lang') };
  const reactMock = {
    ...React,
    useState: initial => [initial, () => {}],
  };
  const { default: AvailabilityCard } = load('screens/EmpDashboard/AvailabilityCard.tsx', {
    react: reactMock,
    'react-native': rnw,
    '@expo/vector-icons': iconStub,
    'react-i18next': { useTranslation: () => ({ t: k => providerEnglish[k], i18n: { language: 'en' } }) },
    '@/context/ProviderBookingContext': { useProviderBooking: () => bookingCtx },
    '@/components/profile/ServiceProgress': progressStub,
    './dashboardState': dashboardState,
  });
  const cardEl = AvailabilityCard({ name: 'Arun', open: id => { openedBooking = id; }, toggle: async () => {} });
  const html = renderToStaticMarkup(cardEl);
  assert.ok(html.includes(providerEnglish.active));
  assert.ok(html.includes(providerEnglish.open));
  assert.ok(html.includes(providerEnglish.busy));

  const buttons = findElements(cardEl, n => n.props?.accessibilityRole === 'button' && typeof n.props?.onPress === 'function');
  const openBtn = buttons.find(btn => renderToStaticMarkup(btn).includes(providerEnglish.open));
  assert.ok(openBtn);
  openBtn.props.onPress();
  assert.equal(openedBooking, 'booking-active-99');
});

test('target unavailable states distinguish disabled, enrollment, policy/calendar, network, no services, and pending review', () => {
  const basePeriod = {
    target: {
      fromDate: '2026-12-18',
      toDateExclusive: '2026-12-19',
      fullPeriod: { coverage: 'COMPLETE', totals: { targetMinutes: 360, expectedReservedMinutes: 480, restDays: 0, holidays: 0 }, outsideEnrollmentDates: [], issues: [] },
      throughDate: { coverage: 'COMPLETE', totals: { targetMinutes: 360, expectedReservedMinutes: 480, restDays: 0, holidays: 0 }, outsideEnrollmentDates: [], issues: [] },
    },
    throughDate: {
      verifiedServiceMinutes: null,
      verifiedFulfillmentCount: null,
      awaitingPostingMinutes: 0,
      deliveryReviewFulfillmentCount: 0,
      deliveryCoverage: 'UNAVAILABLE',
      reservations: { coverage: 'UNAVAILABLE', observedReservedMinutes: null, observedReservationCount: null },
      attendance: { coverage: 'UNAVAILABLE', provisional: false, grossMinutes: null, breakMinutes: null, netMinutes: null },
      shadowEarnings: { coverage: 'UNAVAILABLE', currency: 'INR', payable: false, postedMinutes: null, postedEarningsPaise: null, reasonCodes: [] },
    },
    achievementThroughDate: { remainingMinutes: null, achievementBasisPoints: null },
  };

  assert.equal(dashboardState.classifyTargetAvailability({ error: 'disabled' }), 'feature_disabled');
  assert.equal(dashboardState.classifyTargetAvailability({ error: 'temporary' }), 'network_failure');
  assert.equal(dashboardState.classifyTargetAvailability({ report: { periods: {} } }), 'no_active_enrollment');
  assert.equal(dashboardState.classifyTargetAvailability({
    period: { ...basePeriod, target: { ...basePeriod.target, throughDate: { coverage: 'OUTSIDE_ENROLLMENT', totals: null, outsideEnrollmentDates: ['2026-12-18'], issues: [] } } },
  }), 'no_active_enrollment');
  assert.equal(dashboardState.classifyTargetAvailability({
    period: { ...basePeriod, target: { ...basePeriod.target, throughDate: { coverage: 'INCOMPLETE', totals: null, outsideEnrollmentDates: [], issues: [{ date: '2026-12-18', state: 'MISSING_CALENDAR_COVERAGE' }] } } },
  }), 'missing_policy_or_calendar');
  assert.equal(dashboardState.classifyTargetAvailability({ period: basePeriod }), 'no_completed_services');
  assert.equal(dashboardState.classifyEarningsAvailability(basePeriod), 'no_completed_services');
  assert.equal(dashboardState.classifyTargetAvailability({
    period: { ...basePeriod, throughDate: { ...basePeriod.throughDate, awaitingPostingMinutes: 60 } },
  }), 'pending_earnings_verification');
  assert.equal(dashboardState.classifyEarningsAvailability({
    ...basePeriod,
    throughDate: { ...basePeriod.throughDate, verifiedServiceMinutes: 180, shadowEarnings: { ...basePeriod.throughDate.shadowEarnings, reasonCodes: ['EARNINGS_UNDER_REVIEW'] } },
  }), 'pending_earnings_verification');
});

test('SalaryScreen keeps Today/Weekly/Monthly selectors visible and avoids MonthlySalary dump when disabled or empty', () => {
  for (const [scenarioName, summaryState, expectedKey] of [
    ['disabled', { loading: false, error: 'disabled', report: undefined, refresh: () => {}, revision: 0 }, 'stateDisabledTitle'],
    ['network', { loading: false, error: 'temporary', report: undefined, refresh: () => {}, revision: 0 }, 'stateNetworkTitle'],
    ['noEnrollment', { loading: false, error: undefined, report: { date: '2026-12-18', periods: {} }, refresh: () => {}, revision: 0 }, 'stateNoEnrollmentTitle'],
  ]) {
    for (const [lang, copy] of [['en', providerEnglish], ['ta', providerTamil]]) {
      let monthlyMounted = false;
      const reactMock = {
        ...React,
        useState: initial => [typeof initial === 'function' ? initial() : initial, () => {}],
        useRef: initial => ({ current: initial }),
        useCallback: fn => fn,
        useContext: () => ({ userToken: 'tok-1', userRole: 'single_employee' }),
        useEffect: () => {},
      };
      const { default: SalaryScreen } = load('screens/profile/SalaryScreen.tsx', {
        react: reactMock,
        'react-native': rnw,
        '@expo/vector-icons': iconStub,
        '@react-navigation/native': { useIsFocused: () => true, useNavigation: () => ({ goBack: () => {} }) },
        'react-i18next': { useTranslation: () => ({ t: k => copy[k], i18n: { language: lang } }) },
        '@/screens/EmpDashboard/dashboardState': dashboardState,
        '@/components/profile/ServiceProgress': { LanguageButton: () => React.createElement('button', null, 'Lang') },
        '@/components/profile/TargetProgressRing': { TargetProgressRing: () => React.createElement('div', null, 'Ring') },
        '@/components/AppHeader': esm(({ title }) => React.createElement('header', null, title)),
        './MonthlySalary': esm(() => {
          monthlyMounted = true;
          return React.createElement('div', null, 'MonthlySalary');
        }),
        '@/api/salary.api': salaryApi,
        '@/context/SalarySession': { hasSalaryExperience: r => Boolean(r?.periods?.day), useSalarySummary: () => summaryState },
        '@/context/AuthContext': { AuthContext: {} },
        '@/utils/enums/CommonEnum': { UserRole: { SINGLE_EMPLOYEE: 'single_employee' } },
        '@/theme/theme': themeStub,
      });

      const html = renderToStaticMarkup(React.createElement(SalaryScreen));
      assert.ok(html.includes(copy.today), `${scenarioName}/${lang}: Today tab missing`);
      assert.ok(html.includes(copy.week), `${scenarioName}/${lang}: Weekly tab missing`);
      assert.ok(html.includes(copy.month), `${scenarioName}/${lang}: Monthly tab missing`);
      assert.ok(html.includes(copy[expectedKey]), `${scenarioName}/${lang}: expected ${expectedKey}`);
      assert.equal(monthlyMounted, false, `${scenarioName}/${lang}: MonthlySalary should not mount when unavailable`);
    }
  }
});

test('TargetProgressRing enforces animation boundaries, reduced motion, zero target, and over-target clamping', () => {
  const unavailable = dashboardState.progressRingMetrics(null, 360, null);
  assert.equal(unavailable.hasAuthoritativeProgress, false);
  assert.equal(unavailable.arcPercent, 0);
  assert.equal(unavailable.shouldAnimate, false);

  const zeroTarget = dashboardState.progressRingMetrics(null, 0, 0);
  assert.equal(zeroTarget.isZeroTarget, true);
  assert.equal(zeroTarget.hasAuthoritativeProgress, false);
  assert.equal(zeroTarget.shouldAnimate, false);

  const zeroProgress = dashboardState.progressRingMetrics(0, 360, 0);
  assert.equal(zeroProgress.hasAuthoritativeProgress, true);
  assert.equal(zeroProgress.rawPercent, 0);
  assert.equal(zeroProgress.arcPercent, 0);
  assert.equal(zeroProgress.shouldAnimate, false);

  const partial = dashboardState.progressRingMetrics(8333, 360, 300);
  assert.equal(partial.rawPercent, 83.33);
  assert.equal(partial.arcPercent, 83.33);
  assert.equal(partial.isTargetReached, false);
  assert.equal(partial.shouldAnimate, true);

  const overTarget = dashboardState.progressRingMetrics(13257, 360, 477);
  assert.equal(overTarget.rawPercent, 132.57);
  assert.equal(overTarget.arcPercent, 100);
  assert.equal(overTarget.isTargetReached, true);
  assert.equal(overTarget.isOverTarget, true);

  const reactMock = {
    ...React,
    useState: initial => [initial, () => {}],
    useRef: initial => ({ current: initial }),
    useEffect: () => {},
  };
  const { TargetProgressRing } = load('components/profile/TargetProgressRing.tsx', {
    react: reactMock,
    'react-native': {
      ...rnw,
      AccessibilityInfo: { isReduceMotionEnabled: async () => true, addEventListener: () => ({ remove() {} }) },
    },
    '@expo/vector-icons': iconStub,
    'react-native-svg': svgStub,
    '@/screens/EmpDashboard/dashboardState': dashboardState,
  });

  const unavailableHtml = renderToStaticMarkup(React.createElement(TargetProgressRing, {
    points: null, goal: 360, completed: null,
    completedLabel: 'Not recorded yet', targetLabel: '6h', statusLabel: 'No completed services yet',
  }));
  assert.ok(!unavailableHtml.includes('0%'), 'Unavailable data must not render or animate as 0%');
  assert.ok(unavailableHtml.includes('No completed services yet'));

  const zeroHtml = renderToStaticMarkup(React.createElement(TargetProgressRing, {
    points: null, goal: 0, completed: 0,
    completedLabel: '0m', targetLabel: '0m', statusLabel: 'No hours required for this period.',
  }));
  assert.ok(zeroHtml.includes('No hours required for this period.'));

  const overHtml = renderToStaticMarkup(React.createElement(TargetProgressRing, {
    points: 13257, goal: 360, completed: 477,
    completedLabel: '7h 57m', targetLabel: '6h', statusLabel: 'Target reached. Well done!',
    overTargetLabel: 'Above target!',
  }));
  assert.ok(overHtml.includes('132.6%'));
  assert.ok(overHtml.includes('Above target!'));
  assert.ok(overHtml.includes('stroke-dashoffset="0"'), 'Over-target ring arc must clamp at 100% (0 offset)');
});

test('Month selection replaces manual YYYY-MM input, enforces historical range, and supports English & Tamil names', () => {
  const monthlySource = readFileSync(join(repoRoot, 'src/screens/profile/MonthlySalary.tsx'), 'utf8');
  assert.doesNotMatch(monthlySource, /TextInput/);
  assert.doesNotMatch(monthlySource, /placeholder="YYYY-MM"/);

  assert.equal(dashboardState.formatMonthName('2026-12', 'en'), 'December 2026');
  assert.equal(dashboardState.formatMonthName('2026-12', 'ta'), 'டிசம்பர் 2026');
  assert.equal(dashboardState.formatMonthName('2026-01', 'ta'), 'ஜனவரி 2026');

  assert.equal(dashboardState.shiftMonthKey('2026-01', -1), '2025-12');
  assert.equal(dashboardState.shiftMonthKey('2026-12', 1), '2027-01');

  assert.equal(dashboardState.resolveSalaryMonthDate('2026-12', '2026-12-18'), '2026-12-18');
  assert.equal(dashboardState.resolveSalaryMonthDate('2026-11', '2026-12-18'), '2026-11-30');
  assert.equal(dashboardState.resolveSalaryMonthDate('2028-02', '2028-03-03'), '2028-02-29');
  assert.equal(dashboardState.resolveSalaryMonthDate('2027-01', '2026-12-18'), null);

  const months = dashboardState.buildPermittedMonths('2026-12-18', 6);
  assert.equal(months.length, 6);
  assert.equal(months[0].monthKey, '2026-12');
  assert.equal(months[0].apiDate, '2026-12-18');
  assert.equal(months[0].isCurrent, true);
  assert.equal(months[0].labelEn, 'December 2026');
  assert.equal(months[0].labelTa, 'டிசம்பர் 2026');
  assert.equal(months[1].monthKey, '2026-11');
  assert.equal(months[1].apiDate, '2026-11-30');
  assert.equal(months[1].isCurrent, false);

  for (const [lang, expectedMonth] of [['en', 'December 2026'], ['ta', 'டிசம்பர் 2026']]) {
    const copy = lang === 'ta' ? providerTamil : providerEnglish;
    const reactMock = {
      ...React,
      useState: initial => [typeof initial === 'function' ? initial() : initial, () => {}],
      useRef: initial => ({ current: initial }),
      useEffect: () => {},
    };
    const { default: MonthlySalary } = load('screens/profile/MonthlySalary.tsx', {
      react: reactMock,
      'react-native': {
        ...rnw,
        Modal: ({ visible, children }) => (visible ? React.createElement('div', null, children) : null),
      },
      '@react-navigation/native': { useIsFocused: () => true },
      '@/socket/socket': { socket: new EventEmitter() },
      '@/screens/EmpDashboard/dashboardState': dashboardState,
      '@/api/salary.api': salaryApi,
      '@/theme/theme': themeStub,
    });
    const html = renderToStaticMarkup(React.createElement(MonthlySalary, {
      today: '2026-12-18',
      session: 'sess-1',
      revision: '0:0',
      language: lang,
      translate: k => copy[k],
    }));
    assert.ok(html.includes(expectedMonth), `${lang}: expected month selector label ${expectedMonth}`);
    assert.ok(!html.includes('<input'), `${lang}: should not render manual YYYY-MM TextInput`);
  }
});

test('redesigned SalaryScreen displays through-date vs full-period distinction, earnings, jobs, and salary nav in EN and TA', () => {
  const weekPeriod = {
    target: {
      fromDate: '2026-12-14',
      toDateExclusive: '2026-12-21',
      throughDate: {
        coverage: 'COMPLETE',
        totals: { targetMinutes: 1080, expectedReservedMinutes: 1200, restDays: 0, holidays: 0 },
        outsideEnrollmentDates: [],
        issues: [],
      },
      fullPeriod: {
        coverage: 'COMPLETE',
        totals: { targetMinutes: 1800, expectedReservedMinutes: 2400, restDays: 1, holidays: 0 },
        outsideEnrollmentDates: [],
        issues: [],
      },
    },
    throughDate: {
      verifiedServiceMinutes: 900,
      verifiedFulfillmentCount: 5,
      awaitingPostingMinutes: 0,
      deliveryReviewFulfillmentCount: 0,
      deliveryCoverage: 'PARTIAL',
      reservations: { coverage: 'OBSERVED_ROSTER', observedReservedMinutes: 1200, observedReservationCount: 3 },
      attendance: { coverage: 'PARTIAL', provisional: false, grossMinutes: 1200, breakMinutes: 60, netMinutes: 1140 },
      shadowEarnings: { coverage: 'OBSERVED_ADMITTED_EVIDENCE', currency: 'INR', payable: false, postedMinutes: 900, postedEarningsPaise: 225000, reasonCodes: [] },
    },
    achievementThroughDate: { remainingMinutes: 180, achievementBasisPoints: 8333 },
  };
  const report = {
    date: '2026-12-18',
    observedAt: '2026-12-18T09:00:00.000Z',
    timezone: 'Asia/Kolkata',
    coverage: 'PARTIAL',
    scope: 'OWN_HISTORY',
    periods: { day: weekPeriod, week: weekPeriod, month: weekPeriod },
  };

  for (const [lang, copy] of [['en', providerEnglish], ['ta', providerTamil]]) {
    const stateValues = [false, 'targets', 'week', '', undefined, '', 0, undefined, 0];
    let stateIdx = 0;
    const reactMock = {
      ...React,
      useState: initial => [stateIdx < stateValues.length ? stateValues[stateIdx++] : (typeof initial === 'function' ? initial() : initial), () => {}],
      useRef: initial => ({ current: initial }),
      useCallback: fn => fn,
      useContext: () => ({ userToken: 'tok-1', userRole: 'single_employee' }),
      useEffect: () => {},
    };
    const { TargetProgressRing } = load('components/profile/TargetProgressRing.tsx', {
      react: reactMock,
      'react-native': {
        ...rnw,
        AccessibilityInfo: { isReduceMotionEnabled: async () => true, addEventListener: () => ({ remove() {} }) },
      },
      '@expo/vector-icons': iconStub,
      'react-native-svg': svgStub,
      '@/screens/EmpDashboard/dashboardState': dashboardState,
    });
    const { default: SalaryScreen } = load('screens/profile/SalaryScreen.tsx', {
      react: reactMock,
      'react-native': rnw,
      '@expo/vector-icons': iconStub,
      '@react-navigation/native': { useIsFocused: () => true, useNavigation: () => ({ goBack: () => {} }) },
      'react-i18next': { useTranslation: () => ({ t: k => copy[k], i18n: { language: lang } }) },
      '@/screens/EmpDashboard/dashboardState': dashboardState,
      '@/components/profile/ServiceProgress': { LanguageButton: () => React.createElement('button', null, 'Lang') },
      '@/components/profile/TargetProgressRing': { TargetProgressRing },
      '@/components/AppHeader': esm(({ title }) => React.createElement('header', null, title)),
      './MonthlySalary': esm(() => null),
      '@/api/salary.api': salaryApi,
      '@/context/SalarySession': {
        hasSalaryExperience: r => Boolean(r?.periods?.day),
        useSalarySummary: () => ({ report, loading: false, error: undefined, refresh: () => {}, revision: 0 }),
      },
      '@/context/AuthContext': { AuthContext: {} },
      '@/utils/enums/CommonEnum': { UserRole: { SINGLE_EMPLOYEE: 'single_employee' } },
      '@/theme/theme': themeStub,
    });

    const html = renderToStaticMarkup(React.createElement(SalaryScreen));
    assert.ok(html.includes('83.3%'), `${lang}: expected percentage in ring`);
    assert.ok(html.includes(copy.throughTargetTitle), `${lang}: expected through-date target title`);
    assert.ok(html.includes(copy.weekGoal), `${lang}: expected full-week target title`);
    assert.ok(html.includes('2,250'), `${lang}: expected earnings ₹2,250`);
    assert.ok(html.includes('>5<'), `${lang}: expected 5 completed jobs`);
    assert.ok(html.includes(copy.viewSalaryDetails), `${lang}: expected View salary details button`);
    assert.ok(!html.includes('undefined'), `${lang}: must not render undefined text`);
  }
});
