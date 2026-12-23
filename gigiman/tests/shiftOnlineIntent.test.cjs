const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');
const ts = require('typescript');

function load(file, imports = {}) {
  const exports = {};
  const { outputText } = ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  });
  runInNewContext(outputText, { exports, require: name => imports[name] });
  return exports;
}

const { onlineIntentNotice } = load('src/api/operationalAvailability.api.ts', {
  axios: { isAxiosError: () => false },
  './client': { default: {} },
});

const baseState = {
  providerId: 'p1',
  name: 'Helper',
  region: 'BLR',
  onlineIntent: false,
  eligible: true,
  eligibilityReason: null,
  currentReservationId: 'res1',
  currentOccurrenceId: 'occ1',
  attendanceReservationId: 'res1',
  attendanceStatus: 'CHECKED_IN',
  onBreak: false,
  occupancy: 'AVAILABLE',
  presence: 'CONNECTED',
  effectiveAvailable: true,
};

test('onlineIntentNotice returns null when employee is eligible in an active shift', () => {
  assert.equal(onlineIntentNotice(baseState), null);
});

test('onlineIntentNotice returns informational notice when not in a shift', () => {
  const notice = onlineIntentNotice({
    ...baseState,
    eligible: false,
    eligibilityReason: 'NO_CURRENT_RESERVATION',
    currentReservationId: null,
    attendanceReservationId: null,
    attendanceStatus: null,
    effectiveAvailable: false,
  });
  assert.deepEqual(JSON.parse(JSON.stringify(notice)), {
    title: 'Not in a shift',
    message: 'You are not currently in an active shift. Check in to a reserved shift before turning Online intent ON.',
  });
});

test('onlineIntentNotice returns check-in notice when shift has no valid attendance', () => {
  const notice = onlineIntentNotice({
    ...baseState,
    eligible: false,
    eligibilityReason: 'NO_VALID_ATTENDANCE',
    attendanceReservationId: null,
    attendanceStatus: 'NOT_CHECKED_IN',
    effectiveAvailable: false,
  });
  assert.deepEqual(JSON.parse(JSON.stringify(notice)), {
    title: 'Check-in required',
    message: 'Check in to your reserved shift before turning Online intent ON.',
  });
});

test('onlineIntentNotice returns break notice when on break', () => {
  const notice = onlineIntentNotice({
    ...baseState,
    eligible: false,
    eligibilityReason: 'ON_BREAK',
    attendanceStatus: 'ON_BREAK',
    onBreak: true,
    effectiveAvailable: false,
  });
  assert.deepEqual(JSON.parse(JSON.stringify(notice)), {
    title: 'Shift on break',
    message: 'Resume your shift before turning Online intent ON.',
  });
});

test('EmpDashboard informs user instead of calling updateAvailability when toggling ON outside a shift', () => {
  const source = readFileSync('src/screens/EmpDashboard/index.tsx', 'utf8');
  assert.match(
    source,
    /if \(usesV2\) \{\s*if \(value && availability\) \{\s*const notice = onlineIntentNotice\(availability\);\s*if \(notice\) \{\s*Alert\.alert\(notice\.title, notice\.message\);\s*return;\s*\}\s*\}\s*await updateAvailability\(value\);/,
  );
});

test('ShiftAttendanceCard turns online intent OFF after confirmed check-out', () => {
  const source = readFileSync('src/screens/EmpDashboard/ShiftAttendanceCard.tsx', 'utf8');
  assert.match(
    source,
    /const recorded = await submit\(current, action\);\s*if \(mode !== 'legacy'\) \{\s*const nextAvailability = await refreshAvailability\(\);\s*if \(action === 'check-out' && recorded && \(nextAvailability\?\.onlineIntent \?\? availability\?\.onlineIntent\)\) \{\s*await updateAvailability\(false\);/,
  );
});
