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
  runInNewContext(outputText, {
    exports,
    require: requireFn,
    AbortController,
    Date,
    console,
    setTimeout,
    clearTimeout,
    ...globals,
  });
  return exports;
}

const esm = mod => ({ __esModule: true, default: mod });
const rnw = require('react-native-web');

const { providerEnglish, providerTamil } = load('i18n/provider.ts');
const shiftAttendanceUtils = load('utils/shiftAttendance.ts');
const shiftReservationsUtils = load('utils/shiftReservations.ts');
const freshnessUtils = load('utils/availabilityFreshness.ts');
const dashboardState = load('screens/EmpDashboard/dashboardState.ts');

const shiftReservationsApiStub = load('api/shiftReservations.api.ts', {
  axios: esm({ isAxiosError: err => Boolean(err && err.response) }),
  './client': esm({}),
});

const iconStub = {
  Ionicons: ({ name }) => React.createElement('span', { 'data-icon': name }),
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

function createHookHarness() {
  const slots = [];
  const effects = [];
  let cursor = 0;
  const react = {
    ...React,
    default: React,
    useState(initial) {
      const idx = cursor++;
      if (!(idx in slots)) slots[idx] = typeof initial === 'function' ? initial() : initial;
      const setState = val => {
        slots[idx] = typeof val === 'function' ? val(slots[idx]) : val;
      };
      return [slots[idx], setState];
    },
    useRef(initial) {
      const idx = cursor++;
      if (!(idx in slots)) slots[idx] = { current: initial };
      return slots[idx];
    },
    useCallback: fn => fn,
    useContext: () => ({ userToken: 'tok-att', userRole: 'single_employee' }),
    useEffect(effect, deps) {
      const idx = cursor++;
      const prev = slots[idx];
      const changed = !deps || !prev || deps.length !== prev.deps?.length || deps.some((d, i) => d !== prev.deps[i]);
      if (changed) {
        effects.push(() => {
          prev?.cleanup?.();
          const cleanup = effect();
          slots[idx] = { deps, cleanup: typeof cleanup === 'function' ? cleanup : undefined };
        });
      }
    },
  };
  return {
    react,
    call(fn, ...args) {
      cursor = 0;
      return fn(...args);
    },
    runEffects() {
      while (effects.length) {
        effects.shift()();
      }
    },
  };
}

test('shiftAttendanceApi sends empty checkout body for recovery and maps HTTP 409 ATTENDANCE_EXPIRED cleanly', async () => {
  const posts = [];
  const mockClient = {
    get: async () => ({ data: { success: true, timezone: 'Asia/Kolkata', data: [] } }),
    post: async (url, body, opts) => {
      posts.push({ url, body, opts });
      return {
        data: {
          success: true,
          timezone: 'Asia/Kolkata',
          data: {
            reservationId: 'res-exp',
            occurrenceId: 'occ-1',
            providerId: 'p1',
            startsAt: '2026-12-18T02:30:00.000Z',
            endsAt: '2026-12-18T06:30:00.000Z',
            effectiveEndsAt: '2026-12-18T06:30:00.000Z',
            status: 'CHECKED_OUT',
            active: false,
            lifecycle: 'RECOVERED',
            reviewStatus: 'PENDING',
            recovery: {
              at: '2026-12-19T02:00:00.000Z',
              source: 'PROVIDER_CHECKOUT',
              windowEndsAt: '2026-12-18T06:30:00.000Z',
              reviewStatus: 'PENDING',
            },
            checkedInAt: '2026-12-18T02:32:00.000Z',
            checkedOutAt: null,
            breaks: [],
            late: false,
            earlyLogout: false,
            overtimeMinutes: 0,
          },
        },
      };
    },
  };
  const apiMod = load('api/shiftAttendance.api.ts', {
    axios: esm({ isAxiosError: err => Boolean(err && err.response) }),
    './client': esm(mockClient),
    './shiftReservations.api': shiftReservationsApiStub,
  });

  const rec = await apiMod.shiftAttendanceApi.record('res-exp', 'check-out');
  assert.equal(posts.length, 1);
  assert.equal(posts[0].url, '/shift/v2/reservations/res-exp/attendance/check-out');
  assert.equal(posts[0].body, undefined);
  assert.equal(rec.lifecycle, 'RECOVERED');
  assert.equal(rec.checkedOutAt, null);

  const expiredErr = apiMod.describeAttendanceError({
    response: { status: 409, data: { code: 'ATTENDANCE_EXPIRED', message: 'Shift attendance has expired' } },
  });
  assert.equal(expiredErr.expired, true);
  assert.equal(expiredErr.code, 'ATTENDANCE_EXPIRED');
  assert.equal(expiredErr.messageKey, 'attendanceExpiredErr');
  assert.ok(providerEnglish[expiredErr.messageKey]);
  assert.ok(providerTamil[expiredErr.messageKey]);
});

test('selectAttendance honors server lifecycles, CONTINUATION anchors, availability.attendanceExpired, and eligible new check-in', () => {
  const dec19Now = Date.parse('2026-12-19T04:00:00.000Z');

  // 1. Expired historical + later eligible NOT_CHECKED_IN -> later shift is current (check-in allowed), expired is separate unresolved
  const expiredDec18 = {
    reservationId: 'res-old', occurrenceId: 'o-old', providerId: 'p1',
    startsAt: '2026-12-18T02:30:00.000Z', endsAt: '2026-12-18T06:30:00.000Z',
    effectiveEndsAt: '2026-12-18T06:30:00.000Z',
    status: 'ON_BREAK', active: false, lifecycle: 'EXPIRED_UNRESOLVED', reviewStatus: 'PENDING',
    recovery: null, checkedInAt: '2026-12-18T02:31:00.000Z', checkedOutAt: null,
    breaks: [{ startsAt: '2026-12-18T04:00:00.000Z', endsAt: null }],
    late: false, earlyLogout: false, overtimeMinutes: 0,
  };
  const dec19Ready = {
    reservationId: 'res-new', occurrenceId: 'o-new', providerId: 'p1',
    startsAt: '2026-12-19T04:00:00.000Z', endsAt: '2026-12-19T08:00:00.000Z',
    effectiveEndsAt: '2026-12-19T08:00:00.000Z',
    status: 'NOT_CHECKED_IN', active: false, lifecycle: null, reviewStatus: null,
    recovery: null, checkedInAt: null, checkedOutAt: null,
    breaks: [], late: false, earlyLogout: false, overtimeMinutes: 0,
  };
  const selected = shiftAttendanceUtils.selectAttendance([expiredDec18, dec19Ready], dec19Now, {
    attendanceReservationId: 'res-old',
    attendanceExpired: true,
  });
  assert.equal(selected.current.reservationId, 'res-new');
  assert.equal(selected.unresolved.length, 1);
  assert.equal(selected.unresolved[0].reservationId, 'res-old');

  // 2. RECOVERED session (status CHECKED_OUT, checkedOutAt null) is NOT unresolved and NEVER blocks check-in
  const recovered = {
    ...expiredDec18,
    status: 'CHECKED_OUT',
    lifecycle: 'RECOVERED',
    recovery: { at: '2026-12-19T01:00:00.000Z', source: 'EXPIRY_SCAN', windowEndsAt: '2026-12-18T06:30:00.000Z', reviewStatus: 'PENDING' },
  };
  const afterRecovery = shiftAttendanceUtils.selectAttendance([recovered], dec19Now, { attendanceReservationId: null });
  assert.equal(afterRecovery.current, undefined);
  assert.equal(afterRecovery.unresolved.length, 0);
  assert.equal(afterRecovery.expired.length, 1);

  // 3. CONTINUATION shifts use carriedFromReservationId original anchor even when effectiveEndsAt extends across shifts
  const anchorShift = {
    reservationId: 'anchor-1', occurrenceId: 'o1', providerId: 'p1',
    startsAt: '2026-12-19T02:30:00.000Z', endsAt: '2026-12-19T06:30:00.000Z',
    effectiveEndsAt: '2026-12-19T10:30:00.000Z',
    status: 'CHECKED_IN', active: true, lifecycle: 'CURRENT', reviewStatus: null,
    recovery: null, checkedInAt: '2026-12-19T02:30:00.000Z', checkedOutAt: null,
    breaks: [], late: false, earlyLogout: false, overtimeMinutes: 0,
  };
  const contShift = {
    reservationId: 'cont-2', occurrenceId: 'o2', providerId: 'p1',
    startsAt: '2026-12-19T06:30:00.000Z', endsAt: '2026-12-19T10:30:00.000Z',
    effectiveEndsAt: '2026-12-19T10:30:00.000Z',
    status: 'NOT_CHECKED_IN', active: false, lifecycle: 'CONTINUATION', carriedFromReservationId: 'anchor-1',
    reviewStatus: null, recovery: null, checkedInAt: null, checkedOutAt: null,
    breaks: [], late: false, earlyLogout: false, overtimeMinutes: 0,
  };
  const contNow = Date.parse('2026-12-19T07:00:00.000Z');
  const contSel = shiftAttendanceUtils.selectAttendance([anchorShift, contShift], contNow, {
    attendanceReservationId: 'anchor-1',
    attendanceExpired: false,
  });
  assert.equal(contSel.current.reservationId, 'cont-2');
  assert.equal(contSel.continuousAnchor.reservationId, 'anchor-1');
  assert.equal(contSel.unresolved.length, 0);

  // 4. nextAvailabilityBoundary honors effectiveEndsAt
  const boundary = freshnessUtils.nextAvailabilityBoundary([anchorShift], contNow);
  assert.equal(boundary, Date.parse('2026-12-19T10:30:00.000Z'));

  // 5. attendance.attendanceExpired = true immediately stops active status even slightly before local effectiveEndsAt
  const preClockExpired = shiftAttendanceUtils.selectAttendance([anchorShift], contNow, {
    attendanceReservationId: 'anchor-1',
    attendanceExpired: true,
  });
  assert.equal(preClockExpired.current, undefined);
  assert.equal(preClockExpired.unresolved.length, 1);
  assert.equal(shiftAttendanceUtils.isActiveOpenAttendance(anchorShift, contNow, {
    attendanceReservationId: 'anchor-1',
    attendanceExpired: true,
  }), false);
});

test('expired break timer stops and unclosed breaks are never calculated through now', () => {
  const now = Date.parse('2026-12-19T06:00:00.000Z'); // 18 hours after shift ended
  const closedBreakPlusOpenExpired = {
    reservationId: 'res-b1', occurrenceId: 'o1', providerId: 'p1',
    startsAt: '2026-12-18T02:30:00.000Z', endsAt: '2026-12-18T06:30:00.000Z',
    effectiveEndsAt: '2026-12-18T06:30:00.000Z',
    status: 'ON_BREAK', active: false, lifecycle: 'EXPIRED_UNRESOLVED', reviewStatus: 'PENDING',
    checkedInAt: '2026-12-18T02:31:00.000Z', checkedOutAt: null,
    breaks: [
      { startsAt: '2026-12-18T03:00:00.000Z', endsAt: '2026-12-18T03:15:00.000Z' },
      { startsAt: '2026-12-18T05:00:00.000Z', endsAt: null },
    ],
    late: false, earlyLogout: false, overtimeMinutes: 0,
  };
  assert.equal(shiftAttendanceUtils.breakMinutes(closedBreakPlusOpenExpired, now), 15);
  assert.equal(shiftAttendanceUtils.canAccrueLiveBreak(closedBreakPlusOpenExpired, now), false);

  const recoveredSameBreak = {
    ...closedBreakPlusOpenExpired,
    status: 'CHECKED_OUT',
    lifecycle: 'RECOVERED',
    recovery: { at: '2026-12-18T08:00:00.000Z', source: 'PROVIDER_CHECKOUT', windowEndsAt: '2026-12-18T06:30:00.000Z', reviewStatus: 'PENDING' },
  };
  assert.equal(shiftAttendanceUtils.breakMinutes(recoveredSameBreak, now), 15);

  const activeNow = Date.parse('2026-12-18T05:30:00.000Z');
  const activeOnBreak = {
    ...closedBreakPlusOpenExpired,
    active: true,
    lifecycle: 'CURRENT',
    reviewStatus: null,
  };
  assert.equal(shiftAttendanceUtils.canAccrueLiveBreak(activeOnBreak, activeNow), true);
  assert.equal(shiftAttendanceUtils.breakMinutes(activeOnBreak, activeNow), 45);
});

test('attendanceActionRecorded & useShiftAttendance handle recovery timeout, duplicate checkout retry, and 409 ATTENDANCE_EXPIRED', async () => {
  const before = {
    reservationId: 'res-rec', occurrenceId: 'o1', providerId: 'p1',
    startsAt: '2026-12-18T02:30:00.000Z', endsAt: '2026-12-18T06:30:00.000Z',
    effectiveEndsAt: '2026-12-18T06:30:00.000Z',
    status: 'CHECKED_IN', active: true, lifecycle: 'EXPIRED_UNRESOLVED', reviewStatus: 'PENDING',
    recovery: null, checkedInAt: '2026-12-18T02:32:00.000Z', checkedOutAt: null,
    breaks: [], late: false, earlyLogout: false, overtimeMinutes: 0,
  };
  const recoveredAfter = {
    ...before,
    status: 'CHECKED_OUT',
    active: false,
    lifecycle: 'RECOVERED',
    checkedOutAt: null,
    recovery: { at: '2026-12-18T07:00:00.000Z', source: 'PROVIDER_CHECKOUT', windowEndsAt: '2026-12-18T06:30:00.000Z', reviewStatus: 'PENDING' },
  };
  assert.equal(shiftAttendanceUtils.attendanceActionRecorded(before, recoveredAfter, 'check-out'), true);

  let listData = [before];
  let resolveRecord;
  let recordCalls = 0;
  let listCalls = 0;

  const h = createHookHarness();
  const { useShiftAttendance } = load('hooks/useShiftAttendance.ts', {
    react: h.react,
    'react-native': { AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) } },
    '@react-navigation/native': { useFocusEffect: cb => h.react.useEffect(() => cb(), []) },
    '@/context/AuthContext': { AuthContext: {} },
    '@/socket/socket': { socket: new EventEmitter() },
    '@/utils/shiftAttendance': shiftAttendanceUtils,
    '@/api/shiftAttendance.api': {
      describeAttendanceError: err => {
        if (err?.response?.data?.code === 'ATTENDANCE_EXPIRED') {
          return { disabled: false, blocked: false, uncertain: false, expired: true, messageKey: 'attendanceExpiredErr', message: 'Expired' };
        }
        return { disabled: false, blocked: false, uncertain: !err?.response, expired: false, message: 'Network uncertain' };
      },
      shiftAttendanceApi: {
        list: async () => { listCalls++; return listData; },
        record: (id, action) => {
          recordCalls++;
          return new Promise((res, rej) => { resolveRecord = { res, rej, id, action }; });
        },
      },
    },
  });

  let state = h.call(useShiftAttendance, true);
  h.runEffects();
  await new Promise(r => setImmediate(r));
  state = h.call(useShiftAttendance, true);
  assert.equal(state.records.length, 1);

  // Trigger check-out recovery timeout; duplicate simultaneous submit is blocked by actionLock
  const p1 = state.submit(state.records[0], 'check-out');
  const p2 = state.submit(state.records[0], 'check-out');
  assert.equal(recordCalls, 1);

  // Backend committed recovery before client timed out -> refresh returns RECOVERED with checkedOutAt: null
  listData = [recoveredAfter];
  resolveRecord.rej(new Error('timeout'));
  await Promise.all([p1, p2]);
  state = h.call(useShiftAttendance, true);
  assert.equal(state.needsReview, false);
  assert.equal(state.feedbackKey, 'attendanceClosedForReviewToast');
  assert.equal(state.records[0].checkedOutAt, null);

  // Next, test 409 ATTENDANCE_EXPIRED on break action refreshes list and sets attendanceExpiredErr
  const currentRecord = { ...before, reservationId: 'res-b2', lifecycle: 'CURRENT', status: 'CHECKED_IN' };
  listData = [currentRecord];
  await state.reload();
  state = h.call(useShiftAttendance, true);
  const prevListCalls = listCalls;
  const breakPromise = state.submit(state.records[0], 'break-start');
  listData = [{ ...currentRecord, lifecycle: 'EXPIRED_UNRESOLVED', active: false, reviewStatus: 'PENDING' }];
  resolveRecord.rej({ response: { status: 409, data: { code: 'ATTENDANCE_EXPIRED', message: 'Shift attendance has expired' } } });
  await breakPromise;
  state = h.call(useShiftAttendance, true);
  assert.equal(state.feedbackKey, 'attendanceExpiredErr');
  assert.ok(listCalls > prevListCalls);
});

test('AttendanceDetails & ReservationCard show RECOVERED, SUSPECT_CHECKOUT with 0 overtime, CONTINUATION, and unclosed breaks in EN & TA', () => {
  const now = Date.parse('2026-12-19T05:00:00.000Z');
  const recoveredRec = {
    reservationId: 'r-rec', occurrenceId: 'o1', providerId: 'p1',
    startsAt: '2026-12-18T02:30:00.000Z', endsAt: '2026-12-18T06:30:00.000Z',
    effectiveEndsAt: '2026-12-18T06:30:00.000Z',
    status: 'CHECKED_OUT', active: false, lifecycle: 'RECOVERED', reviewStatus: 'PENDING',
    recovery: { at: '2026-12-18T11:00:00.000Z', source: 'PROVIDER_CHECKOUT', windowEndsAt: '2026-12-18T06:30:00.000Z', reviewStatus: 'PENDING' },
    checkedInAt: '2026-12-18T02:32:00.000Z', checkedOutAt: null,
    breaks: [{ startsAt: '2026-12-18T04:00:00.000Z', endsAt: null }],
    late: false, earlyLogout: false, overtimeMinutes: 0,
  };
  const suspectZeroOvertime = {
    reservationId: 'r-susp', occurrenceId: 'o2', providerId: 'p1',
    startsAt: '2026-12-13T02:30:00.000Z', endsAt: '2026-12-13T06:30:00.000Z',
    effectiveEndsAt: '2026-12-13T06:30:00.000Z',
    status: 'CHECKED_OUT', active: false, lifecycle: 'SUSPECT_CHECKOUT', reviewStatus: 'PENDING',
    recovery: null,
    checkedInAt: '2026-12-13T02:32:00.000Z', checkedOutAt: '2026-12-18T02:20:00.000Z',
    breaks: [], late: false, earlyLogout: false, overtimeMinutes: 0,
  };
  const contPending = {
    reservationId: 'r-cont', occurrenceId: 'o3', providerId: 'p1',
    startsAt: '2026-12-18T06:30:00.000Z', endsAt: '2026-12-18T10:30:00.000Z',
    effectiveEndsAt: '2026-12-18T10:30:00.000Z',
    status: 'CHECKED_OUT', active: false, lifecycle: 'CONTINUATION', carriedFromReservationId: 'r-rec',
    reviewStatus: 'PENDING', recovery: null,
    checkedInAt: null, checkedOutAt: null, breaks: [], late: false, earlyLogout: false, overtimeMinutes: 0,
  };

  assert.equal(shiftAttendanceUtils.isDelayedCheckoutRecord(suspectZeroOvertime), true);
  assert.equal(shiftAttendanceUtils.isDelayedCheckoutRecord(recoveredRec), false);

  for (const [lang, copy] of [['en', providerEnglish], ['ta', providerTamil]]) {
    const reactMock = {
      ...React,
      useState: initial => [typeof initial === 'function' ? initial() : initial, () => {}],
      useRef: initial => ({ current: initial }),
      useEffect: () => {},
    };
    const rnStub = { ...rnw, AccessibilityInfo: { isReduceMotionEnabled: async () => true, addEventListener: () => ({ remove() {} }) } };
    const commonDeps = {
      react: reactMock,
      'react-native': rnStub,
      '@expo/vector-icons': iconStub,
      'react-i18next': { useTranslation: () => ({ t: k => copy[k] ?? k, i18n: { language: lang } }) },
      '@/utils/shiftAttendance': shiftAttendanceUtils,
      '@/utils/shiftReservations': shiftReservationsUtils,
      '@/screens/EmpDashboard/dashboardState': dashboardState,
      '@/theme/theme': themeStub,
      '@/hooks/useReducedMotion': { useReducedMotion: () => true },
      '@/components/ui/AppButton': esm(({ title }) => React.createElement('button', null, title)),
    };
    const availMod = load('components/shifts/AvailableShiftCard.tsx', commonDeps);
    commonDeps['./AvailableShiftCard'] = availMod;
    const { ReservationCard } = load('components/shifts/ReservationCard.tsx', commonDeps);
    const { default: AttendanceDetails } = load('components/AttendanceDetails.tsx', commonDeps);

    // 1. RECOVERED: checkedOutAt null -> Not recorded; recovery timestamp shown as Closed for review; unclosed break NOT in progress
    const recHtml = renderToStaticMarkup(React.createElement(AttendanceDetails, { record: recoveredRec, now }));
    assert.ok(recHtml.includes(copy.statusRecoveredShift));
    assert.ok(recHtml.includes(copy.checkedOutNotRecorded));
    assert.ok(recHtml.includes(copy.recoveryClosedAtLabel));
    assert.ok(recHtml.includes(copy.recoveryNotCheckoutNote));
    assert.ok(recHtml.includes(copy.unclosedBreakLabel));
    assert.ok(!recHtml.includes(copy.inProgressLabel));
    assert.ok(!recHtml.includes(`${copy.checkedOutAtLabel}: ${dashboardState.localDate(recoveredRec.recovery.at, lang, false)}`));

    // 2. SUSPECT_CHECKOUT with overtimeMinutes === 0 still shows delayed checkout review warning
    const suspHtml = renderToStaticMarkup(React.createElement(AttendanceDetails, { record: suspectZeroOvertime, now }));
    assert.ok(suspHtml.includes(copy.delayedCheckoutWarning));
    assert.ok(suspHtml.includes(copy.postShiftNonVerifiedNote));
    assert.ok(suspHtml.includes(copy.checkedOutAtLabel));

    // 3. CONTINUATION pending review with overtimeMinutes === 0 still shows PENDING warning
    const contHtml = renderToStaticMarkup(React.createElement(AttendanceDetails, { record: contPending, now }));
    assert.ok(contHtml.includes(copy.continuousCarriedFrom));
    assert.ok(contHtml.includes(copy.statusPendingReview));

    // 4. ReservationCard for RECOVERED shows statusRecoveredShift badge and no active break/checkout buttons
    const resCardHtml = renderToStaticMarkup(React.createElement(ReservationCard, {
      reservation: {
        _id: 'r-rec', occurrenceId: 'o1', startsAt: recoveredRec.startsAt, endsAt: recoveredRec.endsAt,
        status: 'RESERVED', occurrence: { _id: 'o1', serviceDate: '2026-12-18', name: 'Morning Shift', kind: 'REGULAR', startsAt: recoveredRec.startsAt, endsAt: recoveredRec.endsAt, capacity: 5, availableCapacity: 1, incentive: null },
      },
      record: recoveredRec,
      now,
      canCheckIn: false,
      isCurrentActive: false,
      attendanceBusy: false,
      missingAnchor: false,
      cancelDisabled: false,
      cancelling: false,
      attendanceBlocksCancellation: true,
      onAttendanceAction: () => {},
      onVerifyAttendance: () => {},
      onCancel: () => {},
    }));
    assert.ok(resCardHtml.includes(copy.statusRecoveredShift));
    assert.ok(!resCardHtml.includes(copy.start));
    assert.ok(!resCardHtml.includes(copy.end));
  }
});

test('ShiftAttendanceCard stops break timer on expired session and allows later valid check-in when unresolved exists', () => {
  const dec19Now = Date.parse('2026-12-19T04:00:00.000Z');
  const timeoutDelays = [];
  const expiredOnBreak = {
    reservationId: 'res-exp-1', occurrenceId: 'o-old', providerId: 'p1',
    startsAt: '2026-12-18T02:30:00.000Z', endsAt: '2026-12-18T06:30:00.000Z',
    effectiveEndsAt: '2026-12-18T06:30:00.000Z',
    status: 'ON_BREAK', active: false, lifecycle: 'EXPIRED_UNRESOLVED', reviewStatus: 'PENDING',
    checkedInAt: '2026-12-18T02:31:00.000Z', checkedOutAt: null,
    breaks: [{ startsAt: '2026-12-18T04:00:00.000Z', endsAt: null }],
    late: false, earlyLogout: false, overtimeMinutes: 0,
  };
  const validToday = {
    reservationId: 'res-valid-2', occurrenceId: 'o-new', providerId: 'p1',
    startsAt: '2026-12-19T04:00:00.000Z', endsAt: '2026-12-19T08:00:00.000Z',
    effectiveEndsAt: '2026-12-19T08:00:00.000Z',
    status: 'NOT_CHECKED_IN', active: false, lifecycle: null, reviewStatus: null,
    checkedInAt: null, checkedOutAt: null, breaks: [], late: false, earlyLogout: false, overtimeMinutes: 0,
  };

  const reactMock = {
    ...React,
    useState: initial => [typeof initial === 'function' ? initial() : initial, () => {}],
    useRef: initial => ({ current: initial }),
    useEffect: fn => { fn(); },
  };
  const commonDeps = {
    react: reactMock,
    'react-native': rnw,
    '@react-navigation/native': { useIsFocused: () => true },
    'react-i18next': { useTranslation: () => ({ t: k => providerEnglish[k] ?? k, i18n: { language: 'en' } }) },
    '@/theme/theme': themeStub,
    '@/screens/EmpDashboard/dashboardState': dashboardState,
    './dashboardState': dashboardState,
    '@/utils/shiftReservations': shiftReservationsUtils,
    '@/utils/shiftAttendance': shiftAttendanceUtils,
    '@/components/ui/AppButton': esm(({ title, disabled }) => React.createElement('button', { disabled }, title)),
    '@/components/ui/Card': { Card: ({ children }) => React.createElement('div', null, children) },
    '@/api/activeStatus': { updateActiveStatus: async () => ({}) },
    '@/context/ProviderBookingContext': {
      useProviderBooking: () => ({
        operationalAvailability: {
          mode: 'v2',
          availability: { attendanceReservationId: 'res-exp-1', attendanceExpired: true },
          refresh: async () => {},
          setWindows: () => {},
        },
      }),
    },
    '@/hooks/useShiftAttendance': {
      useShiftAttendance: () => ({
        records: [expiredOnBreak, validToday],
        loading: false, disabled: false, error: undefined, feedback: undefined, feedbackKey: undefined,
        pending: undefined, needsReview: false,
        refresh: async () => {}, reload: async () => {}, submit: async () => {},
      }),
    },
  };
  const detailsMod = load('components/AttendanceDetails.tsx', { ...commonDeps, '@expo/vector-icons': iconStub });
  const { default: ShiftAttendanceCard } = load('screens/EmpDashboard/ShiftAttendanceCard.tsx', {
    ...commonDeps,
    '@/components/AttendanceDetails': esm(detailsMod.default),
  }, {
    Date: Object.assign(function (...a) { return new Date(...a); }, { now: () => dec19Now, parse: Date.parse, UTC: Date.UTC }),
    setTimeout: (_fn, ms) => { timeoutDelays.push(ms); return 1; },
    clearTimeout: () => {},
  });

  const html = renderToStaticMarkup(React.createElement(ShiftAttendanceCard, { onMyShifts: () => {} }));
  // Eligible check-in is rendered ENABLED even while unresolved expired session appears separately
  assert.ok(html.includes(providerEnglish.checkIn));
  assert.ok(html.includes('<button>Check in</button>'));
  assert.ok(html.includes(providerEnglish.unresolvedTitle));
  assert.ok(html.includes(providerEnglish.closeSession));
  // 60s active break ticker MUST NOT be scheduled when break belongs to expired session
  assert.ok(!timeoutDelays.includes(60_000));
});
