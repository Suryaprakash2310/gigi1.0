const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');
const ts = require('typescript');

function load(file, client) {
  const exports = {};
  const { outputText } = ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true },
  });
  runInNewContext(outputText, { exports, require: () => client });
  return exports;
}

const capacity = { method: 'CAPACITY_PREPAID', paymentVerified: true };
const legacy = { method: 'LEGACY', paymentVerified: false };
const id = '123456789012345678901234';
const response = (status = 'in_progress', completion = capacity) =>
  ({ data: { success: true, booking: { _id: id, status, completion } } });
const httpError = status => Object.assign(new Error('request failed'), { response: { status } });

function harness(reads, writes) {
  const calls = [];
  const client = {
    get: async (url, config) => {
      calls.push({ method: 'GET', url, config });
      const step = reads.shift();
      if (step instanceof Error) throw step;
      return step;
    },
    post: async (url, body, config) => {
      calls.push({ method: 'POST', url, body, config });
      const step = writes.shift();
      if (step instanceof Error) throw step;
      return step;
    },
  };
  const api = load('src/api/providerCompletion.ts', client);
  const pending = { current: false };
  const submit = outcome => api.submitCapacityCompletion(id, outcome, 'session', new AbortController().signal, pending);
  return { api, calls, submit };
}

test('classifies only explicit consistent Provider capabilities and preserves legacy routing', () => {
  const { api } = harness([], []);
  assert.equal(api.completionMethod(legacy), 'LEGACY');
  assert.equal(api.completionMethod(capacity), 'CAPACITY_PREPAID');
  assert.equal(api.completionMethod(undefined), 'UNAVAILABLE');
  assert.equal(api.completionMethod({ ...capacity, paymentVerified: false }), 'UNAVAILABLE');
  assert.equal(api.completionMethod({ ...legacy, paymentVerified: true }), 'UNAVAILABLE');
});

test('requires an explicit supported declaration and sends only the dedicated completion request', async () => {
  const { calls, submit } = harness([response()], [response('completed')]);
  assert.equal(await submit(undefined), 'rejected');
  assert.equal(calls.length, 0);
  assert.equal(await submit('FULL'), 'confirmed');
  assert.deepEqual(calls.map(call => [call.method, call.url]), [
    ['GET', '/booking/' + id], ['POST', '/booking/' + id + '/complete'],
  ]);
  assert.deepEqual(JSON.parse(JSON.stringify(calls[1].body)), { deliveryDeclaration: { version: 1, outcome: 'FULL' } });
  assert.equal(calls[1].config.expectedSession, 'session');
});

test('preserves incomplete, interrupted and disputed delivery outcomes', async () => {
  for (const outcome of ['PARTIAL', 'INTERRUPTED', 'DISPUTED']) {
    const { calls, submit } = harness([response()], [response('completed')]);
    assert.equal(await submit(outcome), 'confirmed');
    assert.equal(calls[1].body.deliveryDeclaration.outcome, outcome);
  }
});

test('an overlapping tap cannot trigger a second completion request', async () => {
  const { calls, submit } = harness([response()], [response('completed')]);
  const first = submit('PARTIAL');
  assert.equal(await submit('FULL'), 'busy');
  assert.equal(await first, 'confirmed');
  assert.equal(calls.filter(call => call.method === 'POST').length, 1);
});

test('timeout followed by a completed detail read confirms success without replay', async () => {
  const { calls, submit } = harness([response(), response('completed')], [new Error('timeout')]);
  assert.equal(await submit('PARTIAL'), 'confirmed');
  assert.deepEqual(calls.map(call => call.method), ['GET', 'POST', 'GET']);
});

test('retryable completion refreshes state and resends only on explicit retry', async () => {
  const { calls, submit } = harness([response(), response(), response()], [httpError(503), response('completed')]);
  assert.equal(await submit('INTERRUPTED'), 'retry');
  assert.equal(calls.length, 3);
  assert.equal(await submit('INTERRUPTED'), 'confirmed');
  assert.deepEqual(calls.filter(call => call.method === 'POST').map(call => call.body.deliveryDeclaration.outcome),
    ['INTERRUPTED', 'INTERRUPTED']);
});

test('restart and reconnect use the booking detail and never convert missing evidence into payment', async () => {
  const existing = harness([response('completed')], []);
  assert.equal(await existing.submit('FULL'), 'confirmed');
  assert.deepEqual(existing.calls.map(call => call.method), ['GET']);
  for (const capability of [null, legacy, { method: 'UNAVAILABLE', paymentVerified: false }]) {
    const stale = harness([response('in_progress', capability)], []);
    assert.equal(await stale.submit('FULL'), 'stale');
    assert.equal(stale.calls.length, 1);
  }
  const denied = harness([response()], [httpError(403)]);
  assert.equal(await denied.submit('FULL'), 'unauthorized');
  assert.equal(denied.calls.length, 2);
});

test('an unreadable outcome stays uncertain and never issues a second payment or completion', async () => {
  const { calls, submit } = harness([response(), new Error('offline')], [new Error('timeout')]);
  assert.equal(await submit('PARTIAL'), 'uncertain');
  assert.deepEqual(calls.map(call => call.method), ['GET', 'POST', 'GET']);
});

test('a stored retry restores the same declaration only for its provider and booking', () => {
  const { api } = harness([], []);
  const previous = JSON.stringify({ providerId: 'helper', bookingId: id, outcome: 'INTERRUPTED' });
  assert.equal(api.storedDelivery(previous, 'helper', id), 'INTERRUPTED');
  assert.equal(api.storedDelivery(previous, 'other', id), undefined);
  assert.equal(api.storedDelivery(previous, 'helper', 'other-booking'), undefined);
  assert.equal(api.storedDelivery('invalid JSON', 'helper', id), undefined);
  assert.equal(api.storedDelivery(previous.replace('INTERRUPTED', 'UNKNOWN'), 'helper', id), undefined);
});

test('configured shift rates validate exact windows and unavailable coverage', async () => {
  const responses = [
    { status: 'CONFIGURED', windows: [
      { from: '2027-01-15T06:30:00.000Z', to: '2027-01-15T07:30:00.000Z', ratePaisePerHour: 10001 },
      { from: '2027-01-15T07:30:00.000Z', to: '2027-01-15T08:30:00.000Z', ratePaisePerHour: 15000 },
    ] },
    { status: 'MISSING_RATE', windows: [] },
    { status: 'CONFIGURED', windows: [] },
  ];
  const salary = load('src/api/salary.api.ts', {
    defaults: { baseURL: 'https://example.test/api' },
    get(url, config) {
      assert.equal(url, '/provider/salary/shifts/' + id + '/rate');
      assert.equal(config.params, undefined);
      return { data: { data: { ...responses.shift(), currency: 'INR', frozen: false } } };
    },
  });
  const read = () => salary.salaryShiftRate(id, 'session', new AbortController().signal);
  assert.equal((await read()).windows[0].ratePaisePerHour, 10001);
  assert.equal((await read()).status, 'MISSING_RATE');
  await assert.rejects(read(), /Invalid shift rate preview/);
});

test('booking and shift screens keep the new controls separate from existing operations', () => {
  const read = name => readFileSync('src/screens/' + name, 'utf8');
  const booking = read('EmpBooking/index.tsx');
  assert.match(booking, /method !== 'LEGACY'/);
  assert.match(booking, /disabled=\{!delivery \|\| isSubmitting\}/);
  assert.match(booking, /retryDelivery \? 'Check and retry completion'/);
  assert.match(read('EmpBooking/BookingCompleted.tsx'), /useInvalidateSalarySummary/);
  assert.match(read('profile/MyShiftsScreen.tsx'), /Configured service rate per completed hour/);
  assert.match(read('profile/MyShiftsScreen.tsx'), /AttendanceDetails record=\{record\}/);
  assert.match(read('profile/SalaryScreen.tsx'), /Verified completed services/);
});

