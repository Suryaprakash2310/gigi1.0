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
    runInNewContext(outputText, {
      exports,
      require: requireFn,
      AbortController,
      Date,
      console,
      setTimeout,
      clearTimeout,
      requestAnimationFrame: cb => setTimeout(cb, 0),
      cancelAnimationFrame: id => clearTimeout(id),
      ...globals,
    });
  } else {
    new Function('exports', 'require', outputText)(exports, requireFn);
  }
  return exports;
}

const esm = mod => ({ __esModule: true, default: mod });
const rnw = require('react-native-web');

const { providerEnglish, providerTamil } = load('i18n/provider.ts');
const shiftReservationsUtils = load('utils/shiftReservations.ts');
const shiftAttendanceUtils = load('utils/shiftAttendance.ts');
const salaryApi = load('api/salary.api.ts', {
  './client': esm({ defaults: { baseURL: 'https://example.test/api' } }),
});
const dashboardState = load('screens/EmpDashboard/dashboardState.ts');

const shiftApiMod = load('api/shiftReservations.api.ts', {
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

function createHookReact({ onStateChange } = {}) {
  const hooksByPath = new Map();
  let currentSlots = [];
  let cursor = 0;
  const pendingEffects = [];

  const hookReact = {
    ...React,
    default: React,
    useState(initial) {
      const slots = currentSlots;
      const idx = cursor++;
      if (!(idx in slots)) {
        slots[idx] = typeof initial === 'function' ? initial() : initial;
      }
      const setState = value => {
        slots[idx] = typeof value === 'function' ? value(slots[idx]) : value;
        if (onStateChange) onStateChange();
      };
      return [slots[idx], setState];
    },
    useRef(initial) {
      const slots = currentSlots;
      const idx = cursor++;
      if (!(idx in slots)) slots[idx] = { current: initial };
      return slots[idx];
    },
    useCallback(fn) {
      return fn;
    },
    useContext() {
      return { userToken: 'tok-pui04', userRole: 'single_employee' };
    },
    useEffect(effect, deps) {
      const slots = currentSlots;
      const idx = cursor++;
      const prev = slots[idx];
      const changed = !deps || !prev || deps.length !== prev.deps?.length || deps.some((d, i) => d !== prev.deps[i]);
      if (changed) {
        pendingEffects.push(() => {
          prev?.cleanup?.();
          const cleanup = effect();
          slots[idx] = { deps, cleanup: typeof cleanup === 'function' ? cleanup : undefined };
        });
      }
    },
  };

  function expand(node, path = 'root') {
    if (!node || typeof node !== 'object') return node;
    if (Array.isArray(node)) {
      return node.map((item, idx) => expand(item, `${path}/${item?.key ?? idx}`));
    }
    if (typeof node.type === 'function') {
      const fnName = node.type.name || 'anon';
      const compPath = `${path}:${fnName}:${node.key ?? ''}`;
      if (!hooksByPath.has(compPath)) hooksByPath.set(compPath, []);
      const prevSlots = currentSlots;
      const prevCursor = cursor;
      currentSlots = hooksByPath.get(compPath);
      cursor = 0;
      let rendered;
      try {
        rendered = node.type(node.props || {});
      } finally {
        currentSlots = prevSlots;
        cursor = prevCursor;
      }
      return expand(rendered, compPath);
    }
    if (node.props && node.props.children !== undefined) {
      return {
        ...node,
        props: {
          ...node.props,
          children: expand(node.props.children, `${path}.c`),
        },
      };
    }
    return node;
  }

  return {
    react: hookReact,
    renderTree(Component, props = {}) {
      return expand(React.createElement(Component, props), 'root');
    },
    runEffects() {
      while (pendingEffects.length > 0) {
        const job = pendingEffects.shift();
        job();
      }
    },
  };
}

function extractText(node, out = []) {
  if (node === null || node === undefined || typeof node === 'boolean') return out;
  if (typeof node === 'string' || typeof node === 'number') {
    out.push(String(node));
    return out;
  }
  if (Array.isArray(node)) {
    for (const child of node) extractText(child, out);
    return out;
  }
  if (node.props?.children !== undefined) extractText(node.props.children, out);
  return out;
}

function findNodes(node, predicate, out = []) {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const item of node) findNodes(item, predicate, out);
    return out;
  }
  if (predicate(node)) out.push(node);
  if (node.props?.children !== undefined) findNodes(node.props.children, predicate, out);
  return out;
}

function buildShiftComponents(lang, copy, { reducedMotion = true, reactOverride } = {}) {
  const reactMock = reactOverride || {
    ...React,
    default: React,
    useState: initial => [typeof initial === 'function' ? initial() : initial, () => {}],
    useRef: initial => ({ current: initial }),
    useEffect: () => {},
    useCallback: fn => fn,
  };
  const rnStub = {
    ...rnw,
    AccessibilityInfo: { isReduceMotionEnabled: async () => reducedMotion, addEventListener: () => ({ remove() {} }) },
    Modal: ({ visible, children }) => (visible ? React.createElement('div', { 'data-modal': 'true' }, children) : null),
    RefreshControl: rnw.RefreshControl,
  };
  const commonDeps = {
    react: reactMock,
    'react-native': rnStub,
    '@expo/vector-icons': iconStub,
    'react-i18next': { useTranslation: () => ({ t: k => copy[k] ?? k, i18n: { language: lang } }) },
    '@/api/shiftReservations.api': shiftApiMod,
    '@/utils/shiftReservations': shiftReservationsUtils,
    '@/utils/shiftAttendance': shiftAttendanceUtils,
    '@/screens/EmpDashboard/dashboardState': dashboardState,
    '@/theme/theme': themeStub,
    '@/components/ui/AppButton': esm(({ title, onPress, disabled, loading }) =>
      React.createElement('button', { onPress, disabled, 'data-loading': String(!!loading) }, title)),
  };
  const reducedMod = load('hooks/useReducedMotion.ts', commonDeps);
  commonDeps['@/hooks/useReducedMotion'] = reducedMod;
  const availableCardMod = load('components/shifts/AvailableShiftCard.tsx', commonDeps);
  commonDeps['./AvailableShiftCard'] = availableCardMod;
  const bookingModalMod = load('components/shifts/ShiftBookingModal.tsx', commonDeps);
  const reservationCardMod = load('components/shifts/ReservationCard.tsx', commonDeps);
  const skeletonMod = load('components/shifts/ShiftSkeleton.tsx', commonDeps);
  const detailsMod = load('components/AttendanceDetails.tsx', commonDeps);
  return {
    ...availableCardMod,
    ...bookingModalMod,
    ...reservationCardMod,
    ...skeletonMod,
    AttendanceDetails: detailsMod.default,
  };
}

test('AvailableShiftCard renders morning, afternoon, evening, special, festival, and full shifts accurately', () => {
  const nowFixed = Date.parse('2026-12-19T01:00:00.000Z');
  const shifts = [
    {
      _id: 's-morning', serviceDate: '2026-12-19', name: 'Morning Home Helper', kind: 'REGULAR',
      startsAt: '2026-12-19T02:30:00.000Z', endsAt: '2026-12-19T06:30:00.000Z',
      capacity: 10, availableCapacity: 4, incentive: { hourlyAmount: 85, currency: 'INR', note: 'Peak slot' },
    },
    {
      _id: 's-afternoon', serviceDate: '2026-12-19', name: 'Afternoon Care', kind: 'REGULAR',
      startsAt: '2026-12-19T07:30:00.000Z', endsAt: '2026-12-19T11:30:00.000Z',
      capacity: null, availableCapacity: null, incentive: null,
    },
    {
      _id: 's-evening', serviceDate: '2026-12-19', name: 'Evening Support', kind: 'REGULAR',
      startsAt: '2026-12-19T12:30:00.000Z', endsAt: '2026-12-19T15:30:00.000Z',
      capacity: 5, availableCapacity: 0, incentive: null,
    },
    {
      _id: 's-festival', serviceDate: '2026-12-19', name: 'Pongal Special Drive', kind: 'FESTIVAL',
      startsAt: '2026-12-19T03:30:00.000Z', endsAt: '2026-12-19T08:30:00.000Z',
      capacity: 8, availableCapacity: 1, incentive: { hourlyAmount: 140, currency: 'INR' },
    },
  ];

  for (const [lang, copy] of [['en', providerEnglish], ['ta', providerTamil]]) {
    const reactMock = {
      ...React,
      useState: initial => [initial, () => {}],
      useRef: initial => ({ current: initial }),
      useEffect: () => {},
    };
    const { AvailableShiftCard } = buildShiftComponents(lang, copy, { reactOverride: reactMock });
    const origNow = Date.now;
    Date.now = () => nowFixed;
    try {
      const morningHtml = renderToStaticMarkup(React.createElement(AvailableShiftCard, {
        shift: shifts[0], disabled: false, loading: false, hasSalaryPreview: true, onBook: () => {},
      }));
      assert.ok(morningHtml.includes('sunny-outline'));
      assert.ok(morningHtml.includes(copy.slotMorning));
      assert.ok(morningHtml.includes('4 ' + copy.spotsLeft));
      assert.ok(morningHtml.includes('85'));
      assert.ok(morningHtml.includes(copy.bookShiftBtn));

      const afternoonHtml = renderToStaticMarkup(React.createElement(AvailableShiftCard, {
        shift: shifts[1], disabled: false, loading: false, hasSalaryPreview: false, onBook: () => {},
      }));
      assert.ok(afternoonHtml.includes('partly-sunny-outline'));
      assert.ok(afternoonHtml.includes(copy.slotAfternoon));
      assert.ok(afternoonHtml.includes(copy.unlimitedSpots));
      assert.ok(afternoonHtml.includes(copy.noIncentiveConfigured));

      const fullHtml = renderToStaticMarkup(React.createElement(AvailableShiftCard, {
        shift: shifts[2], disabled: false, loading: false, hasSalaryPreview: true, onBook: () => {},
      }));
      assert.ok(fullHtml.includes('moon-outline'));
      assert.ok(fullHtml.includes(copy.shiftFull));
      assert.ok(fullHtml.includes(copy.shiftUnavailableBtn));
      assert.ok(!fullHtml.includes(copy.bookShiftBtn));

      const festHtml = renderToStaticMarkup(React.createElement(AvailableShiftCard, {
        shift: shifts[3], disabled: false, loading: false, hasSalaryPreview: true, onBook: () => {},
      }));
      assert.ok(festHtml.includes('sparkles-outline'));
      assert.ok(festHtml.includes(copy.shiftKindFestival));
      assert.ok(festHtml.includes('1 ' + copy.spotLeft));
      assert.ok(festHtml.includes('140'));
    } finally {
      Date.now = origNow;
    }
  }
});

test('date navigation preserves 14-day horizon and finds next day / next available date', () => {
  const dates = shiftReservationsUtils.windowDates({ from: '2026-12-18', to: '2027-01-10' });
  assert.equal(dates.length, 14);
  assert.equal(dates[0], '2026-12-18');
  assert.equal(dates[13], '2026-12-31');

  const now = Date.parse('2026-12-18T05:00:00.000Z');
  const shifts = [
    { _id: 'full-19', serviceDate: '2026-12-19', startsAt: '2026-12-19T03:30:00.000Z', availableCapacity: 0 },
    { _id: 'open-21', serviceDate: '2026-12-21', startsAt: '2026-12-21T03:30:00.000Z', availableCapacity: 3 },
  ];
  const { nextDate, nextAvailableDate } = shiftReservationsUtils.findNextBookingDate('2026-12-18', dates, shifts, [], now);
  assert.equal(nextDate, '2026-12-19');
  assert.equal(nextAvailableDate, '2026-12-21');

  const atEnd = shiftReservationsUtils.findNextBookingDate('2026-12-31', dates, shifts, [], now);
  assert.equal(atEnd.nextDate, null);
  assert.equal(atEnd.nextAvailableDate, null);

  const taParts = shiftReservationsUtils.shiftDatePartsLocalized('2026-12-19', 'ta');
  assert.equal(taParts.day, '19');
  assert.equal(taParts.month, 'டிச.');
});

test('ShiftBookingModal renders conditions, blocks duplicate taps, and renders cleanly in EN and TA', () => {
  const shift = {
    _id: 'occ-9',
    serviceDate: '2026-12-20',
    name: 'Weekend Special Shift',
    kind: 'SPECIAL',
    startsAt: '2026-12-20T03:30:00.000Z',
    endsAt: '2026-12-20T07:30:00.000Z',
    capacity: 5,
    availableCapacity: 2,
    incentive: null,
  };
  for (const [lang, copy] of [['en', providerEnglish], ['ta', providerTamil]]) {
    const { ShiftBookingModal } = buildShiftComponents(lang, copy);
    const htmlReady = renderToStaticMarkup(React.createElement(ShiftBookingModal, {
      visible: true, shift, submitting: false, hasSalaryPreview: true, onConfirm: () => {}, onClose: () => {},
    }));
    assert.ok(htmlReady.includes(copy.confirmBookingTitle));
    assert.ok(htmlReady.includes(shift.name));
    assert.ok(htmlReady.includes(copy.rateOnReservationNote));
    assert.ok(htmlReady.includes(copy.bookingCondCheckIn));
    assert.ok(htmlReady.includes(copy.bookingCondCancel));
    assert.ok(htmlReady.includes(copy.confirmBookingAction));
    assert.ok(htmlReady.includes(copy.goBackAction));

    const htmlSubmitting = renderToStaticMarkup(React.createElement(ShiftBookingModal, {
      visible: true, shift, submitting: true, hasSalaryPreview: true, onConfirm: () => {}, onClose: () => {},
    }));
    assert.ok(htmlSubmitting.includes('aria-disabled="true"'));
    assert.ok(htmlSubmitting.includes('role="progressbar"'));
    assert.ok(htmlSubmitting.includes(copy.confirmBookingAction));
  }
});

test('describeShiftError maps full capacity, overlap, cutoff, blockers, and uncertain failures without raw leaks', () => {
  const cases = [
    { status: 409, msg: 'No available capacity for this shift', code: 'FULL_CAPACITY', key: 'shiftErrFullCapacity' },
    { status: 409, msg: 'Shift overlaps an existing reservation', code: 'OVERLAPPING_RESERVATION', key: 'shiftErrOverlap' },
    { status: 409, msg: 'Provider has already reserved this occurrence', code: 'ALREADY_RESERVED', key: 'shiftErrAlreadyReserved' },
    { status: 409, msg: 'Shift is outside the reservation window or already started', code: 'OUTSIDE_WINDOW_OR_STARTED', key: 'shiftErrStartedOrExpired' },
    { status: 403, msg: 'Shift region does not match provider region', code: 'OUTSIDE_REGION', key: 'shiftErrRegion' },
    { status: 409, msg: 'Cancellation closes two hours before shift start', code: 'CANCELLATION_CLOSED', key: 'shiftErrCutoff' },
    { status: 409, msg: 'Attendance prevents shift cancellation', code: 'ATTENDANCE_BLOCKS_CANCEL', key: 'shiftErrAttendanceBlocksCancel' },
    { status: 409, msg: 'Accepted booking, active service or open offer prevents shift cancellation', code: 'BOOKING_BLOCKS_CANCEL', key: 'shiftErrBookingBlocksCancel' },
    { status: 409, msg: 'A protected commitment has no eligible replacement Provider', code: 'COMMITMENT_BLOCKS_CANCEL', key: 'shiftErrCommitmentBlocksCancel' },
    { status: 404, msg: 'Shift reservations are disabled', code: 'DISABLED', key: 'shiftAttendanceUnavailable' },
    { status: 500, msg: 'MongoServerError E11000', code: 'NETWORK_OR_UNCERTAIN', key: 'shiftErrNetwork' },
  ];
  for (const item of cases) {
    const res = shiftApiMod.describeShiftError({ response: { status: item.status, data: { message: item.msg } } });
    assert.equal(res.code, item.code);
    assert.equal(res.messageKey, item.key);
    assert.ok(!providerEnglish[res.messageKey].includes('Mongo'));
    assert.ok(!providerTamil[res.messageKey].includes('Mongo'));
  }
});

test('partitionReservations sorts upcoming chronologically and past newest-first, while excluding cancelled totals', () => {
  const now = Date.parse('2026-12-18T08:00:00.000Z');
  const reservations = [
    { _id: 'past-old', occurrenceId: 'o1', startsAt: '2026-12-13T02:30:00.000Z', endsAt: '2026-12-13T06:30:00.000Z', status: 'RESERVED' },
    { _id: 'past-new', occurrenceId: 'o2', startsAt: '2026-12-17T02:30:00.000Z', endsAt: '2026-12-17T06:30:00.000Z', status: 'RESERVED' },
    { _id: 'up-later', occurrenceId: 'o3', startsAt: '2026-12-20T02:30:00.000Z', endsAt: '2026-12-20T06:30:00.000Z', status: 'RESERVED' },
    { _id: 'up-cancelled', occurrenceId: 'o4', startsAt: '2026-12-18T11:30:00.000Z', endsAt: '2026-12-18T15:30:00.000Z', status: 'CANCELLED' },
    { _id: 'up-soon', occurrenceId: 'o5', startsAt: '2026-12-19T02:30:00.000Z', endsAt: '2026-12-19T06:30:00.000Z', status: 'RESERVED' },
  ];
  const out = shiftReservationsUtils.partitionReservations(reservations, '2026-12-18', now);
  assert.deepEqual(out.upcoming.map(r => r._id), ['up-cancelled', 'up-soon', 'up-later']);
  assert.equal(out.nearestUpcoming._id, 'up-soon');
  assert.equal(out.totals.upcoming.count, 2);
  assert.equal(out.totals.upcoming.minutes, 480);
  assert.deepEqual(out.past.map(r => r._id), ['past-new', 'past-old']);
  assert.deepEqual(out.today.map(r => r._id), ['up-cancelled']);
  assert.equal(out.totals.today.count, 0);
});

test('ReservationCard and AttendanceDetails handle unresolved 115 hr 50 min historical session safely without delayed checkout action', () => {
  const dec18Now = Date.parse('2026-12-18T09:00:00.000Z');
  const delayedDec13Res = {
    _id: 'res-dec13',
    occurrenceId: 'occ-dec13',
    startsAt: '2026-12-13T02:30:00.000Z',
    endsAt: '2026-12-13T06:30:00.000Z',
    status: 'RESERVED',
    occurrence: {
      _id: 'occ-dec13', serviceDate: '2026-12-13', name: 'Morning Shift', kind: 'REGULAR',
      startsAt: '2026-12-13T02:30:00.000Z', endsAt: '2026-12-13T06:30:00.000Z',
      capacity: 10, availableCapacity: 4, incentive: null,
    },
  };
  const delayedRecord = {
    reservationId: 'res-dec13',
    startsAt: '2026-12-13T02:30:00.000Z',
    endsAt: '2026-12-13T06:30:00.000Z',
    status: 'CHECKED_OUT',
    checkedInAt: '2026-12-13T02:32:00.000Z',
    checkedOutAt: '2026-12-18T02:20:00.000Z',
    late: false,
    earlyLogout: false,
    overtimeMinutes: 6950,
    breaks: [],
  };
  const openUnresolvedRecord = {
    ...delayedRecord,
    status: 'CHECKED_IN',
    checkedOutAt: null,
    overtimeMinutes: 0,
  };

  assert.equal(shiftAttendanceUtils.isDelayedCheckoutRecord(delayedRecord), true);

  for (const [lang, copy] of [['en', providerEnglish], ['ta', providerTamil]]) {
    // Expand details immediately in SSR check by initializing useState(true) on ReservationCard
    const reactExpanded = {
      ...React,
      useState: () => [true, () => {}],
      useRef: initial => ({ current: initial }),
      useEffect: () => {},
    };
    const { ReservationCard, AttendanceDetails } = buildShiftComponents(lang, copy, { reactOverride: reactExpanded });

    const delayedHtml = renderToStaticMarkup(React.createElement(ReservationCard, {
      reservation: delayedDec13Res,
      record: delayedRecord,
      now: dec18Now,
      canCheckIn: false,
      isCurrentActive: false,
      unresolvedBlocksCheckIn: false,
      attendanceBusy: false,
      missingAnchor: false,
      cancelDisabled: false,
      cancelling: false,
      attendanceBlocksCancellation: true,
      onAttendanceAction: () => {},
      onVerifyAttendance: () => {},
      onCancel: () => {},
      attendanceDetailsSection: React.createElement(AttendanceDetails, { record: delayedRecord, now: dec18Now }),
    }));

    assert.ok(delayedHtml.includes(copy.delayedCheckoutWarning));
    assert.ok(delayedHtml.includes(copy.postShiftNonVerifiedNote));
    assert.ok(delayedHtml.includes(lang === 'ta' ? '115 மணி 50 நிமி' : '115 hr 50 min'));
    assert.ok(!delayedHtml.includes(copy.cancelShiftAction));
    assert.ok(!delayedHtml.includes(copy.end));

    const unresolvedHtml = renderToStaticMarkup(React.createElement(ReservationCard, {
      reservation: delayedDec13Res,
      record: openUnresolvedRecord,
      now: dec18Now,
      canCheckIn: false,
      isCurrentActive: false,
      unresolvedBlocksCheckIn: false,
      attendanceBusy: false,
      missingAnchor: false,
      cancelDisabled: false,
      cancelling: false,
      attendanceBlocksCancellation: true,
      onAttendanceAction: () => {},
      onVerifyAttendance: () => {},
      onCancel: () => {},
    }));
    assert.ok(unresolvedHtml.includes(copy.statusExpiredUnresolved));
    assert.ok(unresolvedHtml.includes(copy.unresolvedHistoricalNote));
    assert.ok(!unresolvedHtml.includes(copy.start));
    assert.ok(!unresolvedHtml.includes(copy.end));
  }
});

test('ReservationCard displays active attendance controls today and guards check-in when unresolved session exists', () => {
  const now = Date.parse('2026-12-18T05:00:00.000Z');
  const activeRes = {
    _id: 'res-today',
    occurrenceId: 'occ-today',
    startsAt: '2026-12-18T04:00:00.000Z',
    endsAt: '2026-12-18T09:00:00.000Z',
    status: 'RESERVED',
    occurrence: {
      _id: 'occ-today', serviceDate: '2026-12-18', name: 'Today Morning Shift', kind: 'REGULAR',
      startsAt: '2026-12-18T04:00:00.000Z', endsAt: '2026-12-18T09:00:00.000Z',
      capacity: 10, availableCapacity: 2, incentive: null,
    },
  };
  const checkedInRecord = {
    reservationId: 'res-today',
    startsAt: activeRes.startsAt,
    endsAt: activeRes.endsAt,
    status: 'CHECKED_IN',
    checkedInAt: '2026-12-18T04:01:00.000Z',
    checkedOutAt: null,
    late: false,
    earlyLogout: false,
    overtimeMinutes: 0,
    breaks: [],
  };
  const notCheckedInRecord = { ...checkedInRecord, status: 'NOT_CHECKED_IN', checkedInAt: null };

  const { ReservationCard } = buildShiftComponents('en', providerEnglish);
  const activeHtml = renderToStaticMarkup(React.createElement(ReservationCard, {
    reservation: activeRes,
    record: checkedInRecord,
    now,
    canCheckIn: false,
    isCurrentActive: true,
    unresolvedBlocksCheckIn: false,
    attendanceBusy: false,
    missingAnchor: false,
    cancelDisabled: false,
    cancelling: false,
    attendanceBlocksCancellation: true,
    onAttendanceAction: () => {},
    onVerifyAttendance: () => {},
    onCancel: () => {},
  }));
  assert.ok(activeHtml.includes(providerEnglish.statusActiveShift));
  assert.ok(activeHtml.includes(providerEnglish.start));
  assert.ok(activeHtml.includes(providerEnglish.end));
  assert.ok(!activeHtml.includes(providerEnglish.cancelShiftAction));

  const readyCheckInHtml = renderToStaticMarkup(React.createElement(ReservationCard, {
    reservation: activeRes,
    record: notCheckedInRecord,
    now,
    canCheckIn: true,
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
  assert.ok(readyCheckInHtml.includes(providerEnglish.checkIn));
  assert.ok(!readyCheckInHtml.includes('disabled'));

  const busyCheckInHtml = renderToStaticMarkup(React.createElement(ReservationCard, {
    reservation: activeRes,
    record: notCheckedInRecord,
    now,
    canCheckIn: true,
    isCurrentActive: false,
    attendanceBusy: true,
    missingAnchor: false,
    cancelDisabled: false,
    cancelling: false,
    attendanceBlocksCancellation: true,
    onAttendanceAction: () => {},
    onVerifyAttendance: () => {},
    onCancel: () => {},
  }));
  assert.ok(busyCheckInHtml.includes(providerEnglish.checkIn));
  assert.ok(busyCheckInHtml.includes('disabled'));
});

test('MyShiftsScreen full interactive booking, duplicate-tap guard, error handling, filters, rates, and TA layout', async () => {
  const fixedNow = Date.parse('2026-12-18T05:00:00.000Z');
  const prevRaf = globalThis.requestAnimationFrame;
  const prevCancelRaf = globalThis.cancelAnimationFrame;
  globalThis.requestAnimationFrame = () => 0;
  globalThis.cancelAnimationFrame = () => {};
  try {
  const reserveCalls = [];
  let resolveReserve;
  let rateResponse = { status: 'NO_ENROLLMENT', occurrenceId: 'occ-up' };

  const occurrences = [
    {
      _id: 'occ-avail', serviceDate: '2026-12-19', name: 'Tomorrow Afternoon', kind: 'REGULAR',
      startsAt: '2026-12-19T07:30:00.000Z', endsAt: '2026-12-19T11:30:00.000Z',
      capacity: 6, availableCapacity: 3, incentive: { hourlyAmount: 100, currency: 'INR' },
    },
    {
      _id: 'occ-avail-2', serviceDate: '2026-12-19', name: 'Tomorrow Evening Special', kind: 'SPECIAL',
      startsAt: '2026-12-19T12:30:00.000Z', endsAt: '2026-12-19T15:30:00.000Z',
      capacity: 4, availableCapacity: 2, incentive: null,
    },
  ];
  const initialReservations = [
    {
      _id: 'res-up', occurrenceId: 'occ-up',
      startsAt: '2026-12-20T03:30:00.000Z', endsAt: '2026-12-20T07:30:00.000Z', status: 'RESERVED',
      occurrence: {
        _id: 'occ-up', serviceDate: '2026-12-20', name: 'Sunday Morning', kind: 'REGULAR',
        startsAt: '2026-12-20T03:30:00.000Z', endsAt: '2026-12-20T07:30:00.000Z',
        capacity: 5, availableCapacity: 2, incentive: null,
      },
    },
  ];

  const fakeApi = {
    async occurrences() {
      return {
        success: true,
        timezone: 'Asia/Kolkata',
        window: { from: '2026-12-18', to: '2026-12-20' },
        data: occurrences,
      };
    },
    async reservations() {
      return initialReservations;
    },
    reserve(id) {
      reserveCalls.push(id);
      return new Promise(resolve => { resolveReserve = resolve; });
    },
    async cancel(id) {
      return { _id: id, occurrenceId: 'occ-up', startsAt: initialReservations[0].startsAt, endsAt: initialReservations[0].endsAt, status: 'CANCELLED' };
    },
  };

  let currentLang = 'en';
  const h = createHookReact();
  const rnInteractive = {
    ...rnw,
    AppState: { currentState: 'active', addEventListener: () => ({ remove() {} }) },
    AccessibilityInfo: { isReduceMotionEnabled: async () => true, addEventListener: () => ({ remove() {} }) },
    Alert: { alert: () => {} },
    Modal: ({ visible, children }) => (visible ? React.createElement('div', { 'data-modal': 'true' }, children) : null),
    RefreshControl: rnw.RefreshControl,
  };
  const baseDeps = {
    react: h.react,
    'react-native': rnInteractive,
    '@expo/vector-icons': iconStub,
    '@react-navigation/native': { useFocusEffect: cb => { h.react.useEffect(() => cb(), []); }, useIsFocused: () => true },
    'react-i18next': {
      useTranslation: () => ({
        t: k => (currentLang === 'ta' ? providerTamil : providerEnglish)[k] ?? k,
        i18n: { language: currentLang },
      }),
    },
    '@/components/AppHeader': esm(({ title }) => React.createElement('header', null, title)),
    '@/components/ui/AppButton': esm(({ title, onPress, disabled }) =>
      React.createElement('button', { onPress, disabled }, title)),
    '@/components/ui/Card': { Card: ({ children }) => React.createElement('div', null, children) },
    '@/context/AuthContext': { AuthContext: {} },
    '@/context/ProviderBookingContext': {
      useProviderBooking: () => ({
        operationalAvailability: {
          mode: 'v2',
          availability: { attendanceReservationId: null },
          refresh: async () => {},
          refreshAfterReservationChange: async () => {},
        },
      }),
    },
    '@/hooks/useShiftAttendance': {
      useShiftAttendance: () => ({
        records: [], loading: false, disabled: false, error: undefined,
        feedback: undefined, pending: undefined, needsReview: false,
        refresh: async () => {}, reload: async () => {}, submit: async () => {},
      }),
    },
    '@/components/profile/SalaryEntryCard': { SalaryEntryCard: () => React.createElement('div', null, 'SalaryCard') },
    '@/components/profile/ServiceProgress': { LanguageButton: () => React.createElement('button', null, 'Lang') },
    '@/context/SalarySession': {
      hasSalaryExperience: r => Boolean(r?.periods?.day),
      useSalarySummary: () => ({ report: { periods: { day: {} } } }),
    },
    '@/api/salary.api': { ...salaryApi, salaryShiftRate: async () => rateResponse },
    '@/socket/socket': { socket: new EventEmitter() },
    '@/theme/theme': themeStub,
    '@/utils/enums/CommonEnum': { UserRole: { SINGLE_EMPLOYEE: 'single_employee' } },
    '@/api/shiftReservations.api': { ...shiftApiMod, shiftReservationsApi: fakeApi },
    '@/utils/shiftReservations': shiftReservationsUtils,
    '@/utils/shiftAttendance': shiftAttendanceUtils,
    '@/screens/EmpDashboard/dashboardState': dashboardState,
    './ShiftManagementScreen': esm(() => React.createElement('div', null, 'LegacyShiftManagement')),
  };
  const dateGlobals = {
    Date: Object.assign(function (...args) { return new Date(...args); }, {
      now: () => fixedNow,
      parse: Date.parse,
      UTC: Date.UTC,
    }),
    setTimeout: () => 0,
    clearTimeout: () => {},
  };
  const reducedMod = load('hooks/useReducedMotion.ts', baseDeps);
  baseDeps['@/hooks/useReducedMotion'] = reducedMod;
  const availMod = load('components/shifts/AvailableShiftCard.tsx', baseDeps, dateGlobals);
  baseDeps['./AvailableShiftCard'] = availMod;
  baseDeps['@/components/shifts/AvailableShiftCard'] = availMod;
  baseDeps['@/components/shifts/ShiftBookingModal'] = load('components/shifts/ShiftBookingModal.tsx', baseDeps, dateGlobals);
  baseDeps['@/components/shifts/ReservationCard'] = load('components/shifts/ReservationCard.tsx', baseDeps, dateGlobals);
  baseDeps['@/components/shifts/ShiftSkeleton'] = load('components/shifts/ShiftSkeleton.tsx', baseDeps);
  baseDeps['@/components/AttendanceDetails'] = esm(load('components/AttendanceDetails.tsx', baseDeps).default);

  const { default: ShiftEntryScreen } = load('screens/profile/MyShiftsScreen.tsx', baseDeps, dateGlobals);
  const nav = { canGoBack: () => true, goBack: () => {}, getState: () => ({ type: 'tab' }) };

  // 1. Initial load shows loading skeleton, then focus effect fetches snapshot
  let tree = h.renderTree(ShiftEntryScreen, { navigation: nav });
  assert.ok(extractText(tree).length > 0);
  h.runEffects();
  await new Promise(r => setImmediate(r));
  await new Promise(r => setImmediate(r));

  // 2. Day 1 (2026-12-18) is empty -> displays friendly empty state + Check next day
  tree = h.renderTree(ShiftEntryScreen, { navigation: nav });
  let text = extractText(tree).join(' | ');
  assert.ok(text.includes(providerEnglish.bookShiftsTab));
  assert.ok(text.includes(providerEnglish.myShiftsTab));
  assert.ok(text.includes(providerEnglish.noShiftsOnDate));
  assert.ok(text.includes(providerEnglish.checkNextDay));

  // Click Check next day -> jumps to 2026-12-19 with Tomorrow Afternoon shift
  const nextBtn = findNodes(tree, n => n.type === 'button' && extractText(n).some(s => s.includes(providerEnglish.checkNextDay)))[0];
  nextBtn.props.onPress();
  tree = h.renderTree(ShiftEntryScreen, { navigation: nav });
  text = extractText(tree).join(' | ');
  assert.ok(text.includes('Tomorrow Afternoon'));
  assert.ok(text.includes(providerEnglish.bookShiftBtn));

  // 3. Click Book Shift -> opens ShiftBookingModal; booking success only after API resolves; duplicate tap blocked
  const bookBtn = findNodes(tree, n => n.props?.accessibilityRole === 'button' && extractText(n).includes(providerEnglish.bookShiftBtn))[0];
  bookBtn.props.onPress();
  tree = h.renderTree(ShiftEntryScreen, { navigation: nav });
  assert.ok(extractText(tree).join(' ').includes(providerEnglish.confirmBookingTitle));
  assert.ok(!extractText(tree).join(' ').includes(providerEnglish.bookingSuccessTitle));

  const confirmBtn = findNodes(tree, n => n.props?.accessibilityRole === 'button' && extractText(n).includes(providerEnglish.confirmBookingAction))[0];
  confirmBtn.props.onPress();
  // Second tap before resolution must not issue a second reserve API call
  const confirmBtn2 = findNodes(h.renderTree(ShiftEntryScreen, { navigation: nav }), n => n.props?.accessibilityRole === 'button' && extractText(n).includes(providerEnglish.confirmBookingAction))[0];
  if (confirmBtn2) confirmBtn2.props.onPress();
  assert.equal(reserveCalls.length, 1);

  resolveReserve({
    _id: 'res-new',
    occurrenceId: 'occ-avail',
    startsAt: occurrences[0].startsAt,
    endsAt: occurrences[0].endsAt,
    status: 'RESERVED',
    occurrence: occurrences[0],
  });
  await new Promise(r => setImmediate(r));
  await new Promise(r => setImmediate(r));

  tree = h.renderTree(ShiftEntryScreen, { navigation: nav });
  assert.ok(extractText(tree).join(' ').includes(providerEnglish.bookingSuccessTitle));

  // 4. Navigate to My Shifts via "View in My Shifts" CTA -> verifies nearest upcoming, count, Reserved hours, explicit scope, missing earning rate
  const viewMyShiftsBtn = findNodes(tree, n => n.props?.accessibilityRole === 'button' && extractText(n).includes(providerEnglish.viewInMyShifts))[0];
  viewMyShiftsBtn.props.onPress();
  tree = h.renderTree(ShiftEntryScreen, { navigation: nav });
  text = extractText(tree).join(' | ');
  assert.ok(text.includes(providerEnglish.nearestUpcomingTitle));
  assert.ok(text.includes(providerEnglish.reservedHoursLabel));
  assert.ok(text.includes(providerEnglish.scopeUpcoming));
  assert.ok(text.includes(providerEnglish.filterUpcoming));
  assert.ok(text.includes(providerEnglish.filterToday));
  assert.ok(text.includes(providerEnglish.filterPast));

  // Open View details + Configured rate (NO_ENROLLMENT)
  const detailsBtn = findNodes(tree, n => n.props?.accessibilityRole === 'button' && extractText(n).includes(providerEnglish.viewDetails))[0];
  detailsBtn.props.onPress();
  tree = h.renderTree(ShiftEntryScreen, { navigation: nav });
  const rateBtn = findNodes(tree, n => n.type === 'button' && extractText(n).includes(providerEnglish.configuredRateShow))[0];
  rateBtn.props.onPress();
  tree = h.renderTree(ShiftEntryScreen, { navigation: nav });
  h.runEffects();
  await new Promise(r => setImmediate(r));
  await new Promise(r => setImmediate(r));
  tree = h.renderTree(ShiftEntryScreen, { navigation: nav });
  assert.ok(extractText(tree).join(' ').includes(providerEnglish.configuredRateNoEnrollment));

  // 5. Switch to Tamil and verify labels render in Tamil cleanly
  currentLang = 'ta';
  tree = h.renderTree(ShiftEntryScreen, { navigation: nav });
  text = extractText(tree).join(' | ');
  assert.ok(text.includes(providerTamil.bookShiftsTab));
  assert.ok(text.includes(providerTamil.myShiftsTab));
  assert.ok(text.includes(providerTamil.nearestUpcomingTitle));
  assert.ok(text.includes(providerTamil.reservedHoursLabel));
  assert.ok(text.includes(providerTamil.scopeUpcoming));

  // 6. Test booking failure (409 capacity full) shows localized error and never shows success banner
  currentLang = 'en';
  fakeApi.reserve = () => Promise.reject({ response: { status: 409, data: { message: 'No available capacity for this shift' } } });
  const bookTabBtn = findNodes(tree, n => n.props?.accessibilityRole === 'tab' && extractText(n).includes(providerTamil.bookShiftsTab))[0];
  bookTabBtn.props.onPress();
  tree = h.renderTree(ShiftEntryScreen, { navigation: nav });
  const day19Pill = findNodes(tree, n => n.props?.accessibilityRole === 'button' && extractText(n).some(s => s === '19'))[0];
  day19Pill.props.onPress();
  tree = h.renderTree(ShiftEntryScreen, { navigation: nav });
  const bookBtnRetry = findNodes(tree, n => n.props?.accessibilityRole === 'button' && extractText(n).includes(providerEnglish.bookShiftBtn))[0];
  bookBtnRetry.props.onPress();
  tree = h.renderTree(ShiftEntryScreen, { navigation: nav });
  const confirmFailBtn = findNodes(tree, n => n.props?.accessibilityRole === 'button' && extractText(n).includes(providerEnglish.confirmBookingAction))[0];
  confirmFailBtn.props.onPress();
  await new Promise(r => setImmediate(r));
  await new Promise(r => setImmediate(r));
  await new Promise(r => setImmediate(r));
  tree = h.renderTree(ShiftEntryScreen, { navigation: nav });
  const failText = extractText(tree).join(' | ');
  assert.ok(failText.includes(providerEnglish.shiftErrFullCapacity));
  assert.ok(!failText.includes(providerEnglish.bookingSuccessTitle));
  } finally {
    globalThis.requestAnimationFrame = prevRaf;
    globalThis.cancelAnimationFrame = prevCancelRaf;
  }
});

test('ShiftSkeleton skips looping animation under reduced motion and P-UI-04 palette uses dark green #033921', () => {
  const loopCalls = [];
  const rnSpy = {
    ...rnw,
    AccessibilityInfo: { isReduceMotionEnabled: async () => true, addEventListener: () => ({ remove() {} }) },
    Animated: {
      ...rnw.Animated,
      loop: (...args) => { loopCalls.push(args); return { start() {}, stop() {} }; },
    },
  };
  const { ShiftSkeleton } = load('components/shifts/ShiftSkeleton.tsx', {
    react: { ...React, useState: initial => [true, () => {}], useRef: initial => ({ current: initial }), useEffect: fn => fn() },
    'react-native': rnSpy,
    '@/hooks/useReducedMotion': { useReducedMotion: () => true },
  });
  const html = renderToStaticMarkup(React.createElement(ShiftSkeleton));
  assert.ok(html.includes('Loading shifts'));
  assert.equal(loopCalls.length, 0);

  const screenSource = readFileSync(join(repoRoot, 'src/screens/profile/MyShiftsScreen.tsx'), 'utf8');
  assert.ok(screenSource.includes('#033921'));
  assert.ok(screenSource.includes('#F4F7F4'));
  assert.ok(screenSource.includes('#FFFFFF'));
  assert.ok(screenSource.includes('minHeight: 48'));
});

test('EmployeeStack renders five bottom tabs in exact order with centered Targets tab, Dashboard & Profile navigation, and EN/TA labels', () => {
  const iconSpy = {
    Ionicons: ({ name, color }) => React.createElement('span', { 'data-icon': name, 'data-color': color }),
    MaterialCommunityIcons: ({ name, color }) => React.createElement('span', { 'data-mci': name, 'data-color': color }),
  };
  const EmpDashboardStub = () => null;
  const ShiftStub = () => null;
  const SalaryStub = () => null;
  const BookingStackStub = () => null;
  const ProfileStackStub = () => null;

  const registeredScreens = [];
  let capturedNavigatorProps = null;
  const FakeNavigator = ({ children, ...props }) => {
    capturedNavigatorProps = props;
    React.Children.forEach(children, child => {
      if (child && child.props?.name) registeredScreens.push(child.props);
    });
    return React.createElement('div', { 'data-testid': 'tab-navigator' }, children);
  };
  const FakeScreen = () => null;

  for (const [lang, copy, expected] of [
    ['en', providerEnglish, ['Home', 'Shifts', 'Targets', 'Bookings', 'Profile']],
    ['ta', providerTamil, ['முகப்பு', 'ஷிப்ட்', 'இலக்கு', 'வேலைகள்', 'சுயவிவரம்']],
  ]) {
    registeredScreens.length = 0;
    capturedNavigatorProps = null;

    const { default: EmployeeStack } = load('navigation/EmployeeStack.tsx', {
      react: {
        ...React,
        useState: initial => [initial, () => {}],
        useRef: initial => ({ current: initial }),
        useEffect: () => {},
        useContext: () => ({}),
      },
      'react-native': {
        ...rnw,
        Platform: { OS: 'android', select: obj => obj.android },
      },
      '@react-navigation/bottom-tabs': {
        createBottomTabNavigator: () => ({ Navigator: FakeNavigator, Screen: FakeScreen }),
      },
      'react-native-safe-area-context': {
        useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 24, left: 0 }),
      },
      'react-i18next': {
        useTranslation: () => ({ t: k => copy[k] ?? k, i18n: { language: lang } }),
      },
      '@expo/vector-icons': iconSpy,
      '../screens/EmpDashboard': { EmpDashboard: EmpDashboardStub },
      './EmpBookingStack': esm(BookingStackStub),
      './EmpProfileStack': esm(ProfileStackStub),
      '../screens/profile/MyShiftsScreen': esm(ShiftStub),
      '../screens/profile/SalaryScreen': esm(SalaryStub),
      '@/context/SalarySession': {
        SalarySession: ({ children }) => React.createElement('div', { 'data-testid': 'salary-session' }, children),
      },
      '@/hooks/useReducedMotion': { useReducedMotion: () => true },
    });

    const html = renderToStaticMarkup(React.createElement(EmployeeStack));
    assert.ok(html.includes('salary-session'), `${lang}: tabs must be wrapped in single SalarySession`);
    assert.deepEqual(registeredScreens.map(s => s.name), ['Home', 'ShiftTab', 'TargetsTab', 'BookingStack', 'ProfileTab']);
    assert.equal(registeredScreens[2].component, SalaryStub, `${lang}: center TargetsTab must reuse SalaryScreen`);
    assert.equal(capturedNavigatorProps.backBehavior, 'initialRoute');

    const renderedLabels = [];
    for (const s of registeredScreens) {
      const opts = capturedNavigatorProps.screenOptions({ route: { name: s.name } });
      const labelElement = opts.tabBarLabel({ focused: s.name === 'TargetsTab', color: '#033921' });
      const labelHtml = renderToStaticMarkup(labelElement);
      const labelText = labelHtml.replace(/<[^>]+>/g, '');
      renderedLabels.push(labelText);
      const iconHtml = renderToStaticMarkup(opts.tabBarIcon({ focused: s.name === 'TargetsTab', color: '#033921' }));
      if (s.name === 'TargetsTab') {
        assert.ok(iconHtml.includes('bullseye-arrow'), `${lang}: center Targets tab must render target icon`);
      }
      assert.equal(opts.tabBarActiveTintColor, '#033921');
      assert.ok(
        JSON.stringify(labelElement.props.style).includes('#033921'),
        `${lang}: focused color must use GIGIMAN dark green`,
      );
    }
    assert.deepEqual(renderedLabels, expected, `${lang}: bottom tab labels mismatch`);
    assert.ok(!renderedLabels.includes('BookingStack') && !renderedLabels.includes('ProfileTab'));

    // Verify existing BookingStack and ProfileTab tap listeners reset to root screens
    const navCalls = [];
    const mockNav = { navigate: (...args) => navCalls.push(args) };
    registeredScreens[3].listeners({ navigation: mockNav }).tabPress();
    registeredScreens[4].listeners({ navigation: mockNav }).tabPress();
    assert.deepEqual(navCalls, [
      ['BookingStack', { screen: 'Booking' }],
      ['ProfileTab', { screen: 'Profile' }],
    ]);
  }

  // Verify Dashboard navigates View My Targets -> TargetsTab while preserving Profile -> Earnings
  const dashboardSrc = readFileSync(join(repoRoot, 'src/screens/EmpDashboard/index.tsx'), 'utf8');
  assert.match(dashboardSrc, /navigation\.navigate\("TargetsTab"\)/);
  assert.doesNotMatch(dashboardSrc, /navigation\.navigate\("ProfileTab",\s*\{\s*screen:\s*"Earnings"/);
  const profileSrc = readFileSync(join(repoRoot, 'src/screens/profile/ProfileScreen.tsx'), 'utf8');
  assert.match(profileSrc, /navigation\.navigate\('Earnings'\)/);
  const profileStackSrc = readFileSync(join(repoRoot, 'src/navigation/EmpProfileStack.tsx'), 'utf8');
  assert.match(profileStackSrc, /name="Earnings"\s+component=\{SalaryScreen\}/);

  // Verify MyShiftsScreen & SalaryScreen hide header back button on root tab while showing it on stack/subview
  const shiftsSrc = readFileSync(join(repoRoot, 'src/screens/profile/MyShiftsScreen.tsx'), 'utf8');
  assert.match(shiftsSrc, /getState\?\.\(\)\?\.type === 'stack' && navigation\.canGoBack\(\)/);
  const salarySrc = readFileSync(join(repoRoot, 'src/screens/profile/SalaryScreen.tsx'), 'utf8');
  assert.match(salarySrc, /BackHandler/);
  assert.match(salarySrc, /showBack=\{showBack\}/);
});
