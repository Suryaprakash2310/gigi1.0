const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');
const ts = require('typescript');

function load(file, imports = {}, globals = {}) {
  const exports = {};
  const { outputText } = ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React },
  });
  runInNewContext(outputText, { exports, require: name => imports[name], AbortController, ...globals });
  return exports;
}

const offerPayload = () => ({
  bookingId: 'booking', offerToken: 'exact-token', service: 'Home Helper', address: 'Address',
  assignmentExpiresAt: new Date(Date.now() + 50_000).toISOString(),
});

function harness(storage = new Map()) {
  let offer = null;
  let booking = null;
  let legacyOffer;
  let online = true;
  let offerEndpoint = true;
  let cursor;
  const slots = [];
  const effects = [];
  const reads = [];
  const react = {
    useContext: () => ({ userRole: 'solo', userToken: 'provider', isLoading: false }),
    createContext: () => ({ Provider: Symbol('Provider') }),
    useRef: initial => (slots[cursor++] ??= { current: initial }),
    useState(initial) {
      const slot = (slots[cursor++] ??= { value: initial });
      return [slot.value, value => {
        slot.value = typeof value === 'function' ? value(slot.value) : value;
      }];
    },
    useCallback(callback, deps) {
      const i = cursor++;
      if (!slots[i]?.deps.every((dep, j) => dep === deps[j])) slots[i] = { callback, deps };
      return slots[i].callback;
    },
    useEffect(effect, deps) {
      const i = cursor++;
      const previous = slots[i];
      if (!previous?.deps.every((dep, j) => dep === deps[j])) {
        const slot = slots[i] = { deps };
        effects.push(() => { previous?.cleanup?.(); slot.cleanup = effect(); });
      }
    },
    default: { createElement: (_type, props) => props.value },
  };
  const client = {
    async get(path, options) {
      reads.push({ path, options });
      if (!online) throw new Error('offline');
      if (path.endsWith('/offer')) {
        if (!offerEndpoint) throw { response: { status: 404 } };
        return { data: { success: true, offer } };
      }
      if (!path.endsWith('/servicer')) {
        if (legacyOffer === null) throw { response: { status: 403 } };
        return { data: { success: true, booking: legacyOffer } };
      }
      return { data: { success: true, booking } };
    },
  };
  const api = load('src/api/soloBooking.ts', { './client': { default: client } });
  const { ProviderBookingProvider } = load('src/context/ProviderBookingContext.tsx', {
    react,
    '@/api/soloBooking': api,
    '@/utils/location': { parseCoordinates: () => null },
    '@/utils/BookingSoundManager': { stopBookingSound() {} },
    '@react-native-async-storage/async-storage': { default: {
      async setItem(key, value) { storage.set(key, value); },
      async multiGet(keys) { return keys.map(key => [key, storage.get(key)]); },
      async multiRemove(keys) { keys.forEach(key => storage.delete(key)); },
    } },
    '@/utils/enums/CommonEnum': { UserRole: { SINGLE_EMPLOYEE: 'solo' } },
    '@/hooks/useOperationalAvailability': { useOperationalAvailability: () => ({}) },
    './AuthContext': {},
  }, { setInterval: () => 1, clearInterval() {} });
  return {
    api, reads,
    setOffer: value => { offer = value; },
    setBooking: value => { booking = value; },
    setLegacyOffer: value => { legacyOffer = value; },
    setOnline: value => { online = value; },
    disableOfferEndpoint: () => { offerEndpoint = false; },
    render() {
      cursor = 0;
      const value = ProviderBookingProvider({});
      effects.splice(0).forEach(effect => effect());
      return value;
    },
    unmount() { slots.forEach(slot => slot.cleanup?.()); },
  };
}

const flush = () => new Promise(resolve => setImmediate(resolve));

test('restart recovers a missed offer, reconnect deduplicates it, and null removes it', async () => {
  const h = harness();
  const offer = offerPayload();
  h.setOffer(offer);
  const { refreshBookingRecovery } = h.render();
  await flush();
  const [first] = h.render().clientRequests;
  assert.equal(first.offerToken, offer.offerToken);
  assert.equal(first.expiresAt, Date.parse(offer.assignmentExpiresAt));
  assert.equal(h.reads.length, 2);
  assert(h.reads.every(({ options }) => options.timeout === 5000));
  await refreshBookingRecovery();
  assert.equal(h.render().clientRequests[0], first);
  h.setOffer(null);
  await refreshBookingRecovery();
  assert.equal(h.render().clientRequests.length, 0);
  h.unmount();
});

test('expired and superseded offers cannot be displayed or extend the same token countdown', async () => {
  const h = harness();
  const offer = offerPayload();
  h.setOffer({ ...offer, assignmentExpiresAt: new Date(Date.now() - 1000).toISOString() });
  const { refreshBookingRecovery } = h.render();
  await flush();
  assert.equal(h.render().clientRequests.length, 0);
  h.setOffer(offer);
  await refreshBookingRecovery();
  h.setOffer({ ...offer, offerToken: 'replacement' });
  await refreshBookingRecovery();
  assert.equal(h.render().clientRequests[0].offerToken, 'replacement');
  assert.equal(h.render().clientRequests.length, 1);
  const deadline = h.api.createRecoveredOfferDeadline();
  assert.equal(deadline({ ...offer, expiresAt: 20 }, 10), 20);
  assert.equal(deadline({ ...offer, expiresAt: 30 }, 21), null);
  h.unmount();
});

test('offline restart preserves the cached booking, reconnect verifies it, and Admin changes replace or clear it', async () => {
  const h = harness(new Map([['activeBookingId', 'accepted'], ['otpVerified', 'true']]));
  h.setOnline(false);
  const { refreshBookingRecovery } = h.render();
  await flush();
  assert.equal(h.render().activeBookingId, 'accepted');
  assert.equal(h.render().otpVerified, true);
  h.setOnline(true);
  h.setBooking({ _id: 'accepted', status: 'in_progress', assignmentStatus: 'ASSIGNED' });
  await refreshBookingRecovery();
  assert.equal(h.render().assignmentVerified, true);
  h.setOnline(false);
  await refreshBookingRecovery();
  assert.equal(h.render().activeBookingId, 'accepted');
  h.setOnline(true);
  h.setBooking({ _id: 'reassigned-to-me', status: 'confirmed', assignmentStatus: 'ASSIGNED' });
  await refreshBookingRecovery();
  assert.equal(h.render().activeBookingId, 'reassigned-to-me');
  assert.equal(h.render().otpVerified, false);
  h.setBooking(null);
  await refreshBookingRecovery();
  assert.equal(h.render().activeBookingId, null);
  assert.equal(h.render().workingMode, false);
  h.unmount();
});

test('legacy endpoint absence preserves legacy offers and still recovers accepted bookings', async () => {
  const h = harness();
  h.disableOfferEndpoint();
  const { refreshBookingRecovery, addBookingRequest } = h.render();
  const offer = { id: 'legacy', expiresAt: Date.now() + 1000 };
  addBookingRequest(offer);
  await flush();
  assert.equal(h.render().clientRequests[0], offer);
  h.setLegacyOffer(null);
  await refreshBookingRecovery();
  assert.equal(h.render().clientRequests.length, 0);
  h.setBooking({ _id: 'legacy', status: 'accepted' });
  await refreshBookingRecovery();
  assert.equal(h.render().activeBookingId, 'legacy');
  assert.equal(h.api.isRecoveryOfferSignal({ ...offerPayload(), user: {} }), false);
  assert.equal(h.api.isRecoveryOfferSignal(offerPayload()), true);
  assert.equal(Object.hasOwn(h.api.offerResponsePayload('legacy'), 'offerToken'), false);
  h.unmount();
});

test('overlapping recovery signals discard stale results and serialize a trailing read', async () => {
  const { api } = harness();
  const finish = [];
  const applied = [];
  const reads = api.createRecoveryRead(async current => {
    const result = await new Promise(resolve => finish.push(resolve));
    if (current()) applied.push(result);
    return result;
  });
  const first = reads.refresh();
  assert.equal(reads.refresh(), first);
  assert.equal(reads.refresh(), first);
  finish.shift()('stale');
  await flush();
  assert.equal(finish.length, 1);
  finish.shift()('fresh');
  assert.equal(await first, 'fresh');
  assert.deepEqual(applied, ['fresh']);
  const last = reads.refresh();
  reads.stop();
  finish.shift()('after logout');
  assert.equal(await last, undefined);
  assert.deepEqual(applied, ['fresh']);
});

test('a stopped offer alert releases sound that was still loading', async () => {
  let loaded;
  let plays = 0;
  let releases = 0;
  const { playBookingSound, stopBookingSound } = load('src/utils/BookingSoundManager.ts', {
    'expo-av': { Audio: { Sound: { createAsync: () => new Promise(resolve => { loaded = resolve; }) } } },
    'react-native': { Vibration: { cancel() {}, vibrate() { assert.fail('Offer was removed'); } } },
  });
  const playing = playBookingSound();
  await flush();
  const stopped = stopBookingSound();
  loaded({ sound: {
    async playAsync() { plays++; },
    async unloadAsync() { releases++; },
  } });
  await Promise.all([playing, stopped]);
  assert.equal(plays, 0);
  assert.equal(releases, 1);
});

for (const action of ['accept', 'reject']) {
  test(`uncertain ${action} emits the exact token once and checks state without replay`, async () => {
    const { api } = harness();
    const pending = { current: false };
    const sent = [];
    let checks = 0;
    const signal = new AbortController().signal;
    const send = () => sent.push(api.offerResponsePayload('booking', 'exact-token'));
    const confirm = async () => { checks++; return false; };
    const response = api.respondToSoloOffer(pending, send, confirm, signal, async () => {});
    assert.equal(await api.respondToSoloOffer(pending, send, confirm, signal), undefined);
    assert.equal(await response, false);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].offerToken, 'exact-token');
    assert.equal(checks, 3);
    assert.equal(pending.current, false);
  });
}

test('shift cancellation validates the reservation, surfaces protected commitments and handles uncertainty', async () => {
  const posts = [];
  let result = { data: { success: true, data: { _id: 'reserved/id', status: 'CANCELLED' } } };
  const { shiftReservationsApi, describeShiftError } = load('src/api/shiftReservations.api.ts', {
    './client': { default: { async post(...args) {
      posts.push(args);
      if (result instanceof Error) throw result;
      return result;
    } } },
    axios: { default: { isAxiosError: error => !!error.response } },
  });
  assert.equal((await shiftReservationsApi.cancel('reserved/id')).status, 'CANCELLED');
  assert.equal(posts[0][0], '/shift/v2/reservations/reserved%2Fid/cancel');
  assert.equal(posts[0][2].timeout, 12_000);
  const rejected = Object.assign(new Error(), { response: {
    status: 409, data: { message: 'A protected commitment has no eligible replacement Provider' },
  } });
  result = rejected;
  await assert.rejects(shiftReservationsApi.cancel('reserved/id'), error => {
    assert.equal(describeShiftError(error).uncertain, false);
    assert.equal(describeShiftError(error).message, rejected.response.data.message);
    return true;
  });
  result = { data: { success: true, data: { _id: 'wrong', status: 'CANCELLED' } } };
  await assert.rejects(shiftReservationsApi.cancel('reserved/id'), error => describeShiftError(error).uncertain);
  assert.equal(posts.length, 3);
  assert.equal(describeShiftError({ response: {
    status: 404, data: { message: 'Shift reservations are disabled' },
  } }).disabled, true);
  const { cancellationClosed, cancellationCutoff } = load('src/utils/shiftReservations.ts');
  const start = '2026-12-03T09:00:00.000Z';
  const cutoff = cancellationCutoff(start);
  assert.equal(cutoff, Date.parse('2026-12-03T07:00:00.000Z'));
  assert.equal(cancellationClosed(start, cutoff), false);
  assert.equal(cancellationClosed(start, cutoff + 1), true);
});
