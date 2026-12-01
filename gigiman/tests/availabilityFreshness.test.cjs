const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');
const { EventEmitter } = require('node:events');
const ts = require('typescript');

function load(file, imports = {}, globals = {}) {
  const exports = {};
  const { outputText } = ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  });
  runInNewContext(outputText, { exports, require: name => imports[name], ...globals });
  return exports;
}

const freshness = load('src/utils/availabilityFreshness.ts');
const iso = ms => new Date(ms).toISOString();
const window = (start, end) => ({ startsAt: iso(start), endsAt: iso(end) });
const confirmed = {
  onlineIntent: true, effectiveAvailable: true, presence: 'CONNECTED', currentReservationId: 'first',
};
const flush = () => new Promise(resolve => setImmediate(resolve));
const same = (a, b) => a?.length === b.length && b.every((value, i) => Object.is(value, a[i]));

function harness() {
  let now = 100;
  let sequence = 0;
  let cursor;
  let session = 'provider';
  let response = confirmed;
  const timers = new Map();
  const effects = [];
  const slots = [];
  const reads = [];
  const intents = [];
  const legacy = [];
  const socket = Object.assign(new EventEmitter(), { connected: true });
  const events = new EventEmitter();
  const AppState = {
    currentState: 'active',
    addEventListener(name, cb) {
      events.on(name, cb);
      return { remove: () => events.off(name, cb) };
    },
  };
  const react = {
    useRef: initial => (slots[cursor++] ??= { current: initial }),
    useState(initial) {
      const slot = (slots[cursor++] ??= { value: initial });
      return [slot.value, value => { slot.value = value; }];
    },
    useCallback(callback, deps) {
      const i = cursor++;
      if (!same(slots[i]?.deps, deps)) slots[i] = { deps, callback };
      return slots[i].callback;
    },
    useEffect(effect, deps) {
      const i = cursor++;
      const previous = slots[i];
      if (!same(previous?.deps, deps)) {
        const next = { deps };
        slots[i] = next;
        effects.push(() => { previous?.cleanup?.(); next.cleanup = effect(); });
      }
    },
  };
  const applyIntent = value => intents.push(value);
  const syncLegacy = async () => { legacy.push('restore'); };
  const { useOperationalAvailability: renderAvailability } = load('src/hooks/useOperationalAvailability.ts', {
    react,
    'react-native': { AppState },
    '@/socket/socket': { socket },
    '@/utils/availabilityFreshness': freshness,
    '@/api/operationalAvailability.api': {
      availabilityFailure: error => ({ disabled: error.message === 'disabled', message: error.message }),
      operationalAvailabilityApi: {
        async read() {
          reads.push(now);
          const value = await response;
          if (value instanceof Error) throw value;
          return value;
        },
        update() { assert.fail('Lifecycle events must never send an intent mutation'); },
      },
    },
  }, {
    Date: { now: () => now },
    setTimeout(cb, delay) {
      const id = ++sequence;
      timers.set(id, { cb, at: now + delay });
      return id;
    },
    clearTimeout: id => timers.delete(id),
  });
  return {
    reads, intents, legacy, socket, timers, events,
    response(value) { response = value; },
    session(value) { session = value; },
    advance(time) {
      now = time;
      for (const [id, timer] of [...timers]) {
        if (timer.at <= now && timers.delete(id)) timer.cb();
      }
    },
    state(value) {
      AppState.currentState = value;
      events.emit('change', value);
    },
    render() {
      cursor = 0;
      const result = renderAvailability(session, applyIntent, syncLegacy);
      effects.splice(0).forEach(run => run());
      return result;
    },
    unmount() { slots.forEach(slot => slot?.cleanup?.()); },
  };
}

async function ready(windows = [window(0, 200)]) {
  const h = harness();
  h.render().setWindows(windows);
  await flush();
  h.render();
  return h;
}

test('an open dashboard invalidates and refreshes at shift expiry', async () => {
  const h = await ready();
  h.response({ ...confirmed, effectiveAvailable: false, currentReservationId: null });
  h.advance(200);
  assert.equal(h.render().stale, true);
  await flush();
  assert.equal(h.render().availability.effectiveAvailable, false);
  assert.deepEqual(h.reads, [100, 200]);
  assert.deepEqual(h.intents, [true, true]);
});

test('adjacent reservations use a single refresh and preserve online intent', async () => {
  const h = await ready([window(0, 200), window(200, 300)]);
  h.response({ ...confirmed, currentReservationId: 'next' });
  h.advance(200);
  await flush();
  assert.equal(h.render().availability.currentReservationId, 'next');
  assert.equal(h.render().availability.effectiveAvailable, true);
  assert.deepEqual(h.reads, [100, 200]);
  assert.deepEqual(h.intents, [true, true]);
  assert.equal(h.timers.size, 1);
});

test('confirmed reservation cancellation discards an older availability snapshot without writing intent', async () => {
  const h = await ready();
  let resolveOld;
  h.response(new Promise(resolve => { resolveOld = resolve; }));
  const oldRead = h.render().refresh();
  h.response({ ...confirmed, currentReservationId: null, effectiveAvailable: false });
  const afterCancellation = h.render().refreshAfterReservationChange();
  resolveOld({ ...confirmed, onlineIntent: false });
  await oldRead;
  await afterCancellation;
  assert.equal(h.render().availability.currentReservationId, null);
  assert.deepEqual(h.intents, [true, true]);
  assert.deepEqual(h.legacy, []);
  h.unmount();
});

test('transport connect waits for server presence and does not write online intent', async () => {
  const h = harness();
  h.response({ ...confirmed, presence: 'DISCONNECTED', effectiveAvailable: false });
  h.render();
  await flush();
  assert.equal(h.render().stale, true);
  h.response(confirmed);
  h.advance(450);
  await flush();
  assert.equal(h.render().stale, false);
  assert.deepEqual(h.reads, [100, 450]);
  assert.deepEqual(h.legacy, []);
});

test('failed expiry refresh keeps intent and marks the previous result unverified', async () => {
  const h = await ready();
  h.response(new Error('Network Error'));
  h.advance(200);
  await flush();
  assert.equal(h.render().stale, true);
  assert.equal(h.render().availability.onlineIntent, true);
  assert.match(h.render().message, /Network Error/);
  assert.deepEqual(h.intents, [true]);
});

test('disconnect does not confirm a delayed connected snapshot', async () => {
  const h = await ready();
  h.socket.connected = false;
  h.socket.emit('disconnect');
  await flush();
  assert.equal(h.render().stale, true);
  assert.equal(h.render().availability.onlineIntent, true);
  h.response({ ...confirmed, presence: 'DISCONNECTED', effectiveAvailable: false });
  await h.render().refresh();
  assert.equal(h.render().stale, false);
  assert.equal(h.render().availability.effectiveAvailable, false);
  assert.deepEqual(h.legacy, []);
});

test('foreground recovers after Android suspends the boundary timer', async () => {
  const h = await ready();
  h.state('background');
  h.advance(260);
  assert.deepEqual(h.reads, [100]);
  h.response({ ...confirmed, effectiveAvailable: false });
  h.state('active');
  await flush();
  assert.equal(h.render().availability.effectiveAvailable, false);
  assert.deepEqual(h.reads, [100, 260]);
});

test('a read started before a boundary cannot overwrite the newer confirmation', async () => {
  const h = await ready();
  let resolve;
  h.response(new Promise(done => { resolve = done; }));
  void h.render().refresh();
  h.advance(200);
  void h.render().refresh();
  assert.deepEqual(h.reads, [100, 100]);
  h.response({ ...confirmed, effectiveAvailable: false });
  resolve(confirmed);
  await flush();
  assert.equal(h.render().availability.effectiveAvailable, false);
  assert.deepEqual(h.reads, [100, 100, 200]);
  assert.deepEqual(h.intents, [true, true]);
});

test('logout and unmount remove shift timers, registration timers and listeners', async () => {
  const h = await ready();
  h.response({ ...confirmed, presence: 'DISCONNECTED' });
  h.socket.emit('connect');
  await flush();
  assert.equal(h.timers.size, 2);
  h.session(null);
  h.render();
  assert.equal(h.timers.size, 0);
  assert.equal(h.events.listenerCount('change'), 0);
  assert.equal(h.socket.listenerCount('connect'), 0);
  h.session('second-provider');
  h.render();
  await flush();
  h.unmount();
  assert.equal(h.timers.size, 0);
  assert.equal(h.socket.listenerCount('disconnect'), 0);
});

test('explicit disabled response still restores the legacy preference', async () => {
  const h = harness();
  h.response(new Error('disabled'));
  h.render();
  await flush();
  assert.equal(h.render().mode, 'legacy');
  assert.deepEqual(h.legacy, ['restore']);
});

test('availability refresh is isolated from active booking and service-state setters', async () => {
  const source = readFileSync('src/context/ProviderBookingContext.tsx', 'utf8');
  const callback = source.match(/const applyOnlineIntent = useCallback\(([\s\S]+?)\}, \[\]\);/);
  assert.ok(callback);
  assert.doesNotMatch(callback[1], /activeBooking|OtpVerified|resetBooking|navigate|timer|complet/i);
  const h = await ready();
  h.response({ ...confirmed, effectiveAvailable: false, occupancy: 'BUSY' });
  h.advance(200);
  await flush();
  assert.equal(h.render().availability.occupancy, 'BUSY');
  assert.deepEqual(h.intents, [true, true]);
});
