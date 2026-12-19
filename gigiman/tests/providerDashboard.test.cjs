const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

function load(file, dependencies = {}) {
  const exports = {};
  const { outputText } = ts.transpileModule(readFileSync(join(__dirname, '../src', file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.React, esModuleInterop: true },
  });
  new Function('exports', 'require', outputText)(exports, id => dependencies[id] || require(id));
  return exports;
}

const state = load('screens/EmpDashboard/dashboardState.ts');
const { providerEnglish, providerTamil } = load('i18n/provider.ts');
const online = { onlineIntent: true, effectiveAvailable: true, eligible: true, presence: 'CONNECTED', occupancy: 'AVAILABLE' };
const status = (overrides, ...flags) => state.workStatus({ ...online, ...overrides }, false, true, ...flags);

test('online requires confirmed availability with no pending, stale or busy state', () => {
  assert.equal(status({}), 'online');
  assert.equal(status({ onlineIntent: false }), 'offline');
  assert.equal(status({ effectiveAvailable: false }), 'paused');
  assert.equal(status({ presence: 'DISCONNECTED' }), 'reconnect');
  assert.equal(status({ occupancy: 'BUSY' }), 'busy');
  assert.equal(status({ occupancy: 'OFFERED' }), 'offer');
  assert.equal(status({ eligibilityReason: 'NO_CURRENT_RESERVATION' }), 'outside');
  assert.equal(status({ onBreak: true }), 'break');
  assert.equal(status({}, true), 'busy');
  assert.equal(status({}, false, true), 'changing');
  assert.equal(status({}, false, false, true), 'checking');
  assert.equal(status({}, false, false, false, true), 'reconnect');
  assert.equal(status({}, false, false, false, false, true), 'unknown');
  assert.equal(state.workStatus(undefined, false, true), 'unknown');
  assert.equal(state.workStatus(undefined, true, true, false, true), 'changing');
});

const period = {
  target: { fromDate: '2026-12-18', throughDate: { coverage: 'COMPLETE', totals: { targetMinutes: 180 } },
    fullPeriod: { totals: { targetMinutes: 180 } } },
  throughDate: { verifiedServiceMinutes: 195, shadowEarnings: { postedEarningsPaise: null, reasonCodes: [] } },
  achievementThroughDate: { remainingMinutes: 0, achievementBasisPoints: 10833 },
};

test('unavailable targets and approved zero hours cannot trigger a success message', () => {
  const change = throughDate => state.targetView({ ...period, target: { ...period.target, throughDate } });
  const unavailable = change({ coverage: 'INCOMPLETE', totals: null });
  assert.equal(unavailable.message, 'missing');
  assert.equal(unavailable.left, null);
  assert.equal(unavailable.points, null);
  assert.equal(change({ coverage: 'COMPLETE', totals: { targetMinutes: 0 } }).message, 'zero');
  assert.equal(state.targetView(period).message, 'done');
});

test('progress renders the returned percentage and preserves unknown earnings and job counts in both languages', () => {
  const salary = load('api/salary.api.ts', { './client': {} });
  for (const copy of [providerEnglish, providerTamil]) {
    const { ServiceProgress } = load('components/profile/ServiceProgress.tsx', {
      'react-native': require('react-native-web'), '@expo/vector-icons': {},
      'react-i18next': { useTranslation: () => ({ t: key => copy[key], i18n: { language: copy === providerTamil ? 'ta' : 'en' } }) },
      '@/api/salary.api': salary, '@/screens/EmpDashboard/dashboardState': state,
    });
    const html = renderToStaticMarkup(React.createElement(ServiceProgress, { period, compact: true, onJobs: () => {}, date: period.target.fromDate }));
    assert.ok(html.includes(copy.done));
    assert.ok(html.includes('108.33%'));
    assert.ok(html.includes('width:100%'));
    assert.equal(html.split(copy.unavailable).length - 1, 2);
    assert.ok(!html.includes('₹0'));
  }
});

test('protected bookings keep the active message and only legacy jobs offer extra hours', () => {
  const source = readFileSync(join(__dirname, '../src/screens/EmpBooking/index.tsx'), 'utf8');
  assert.match(source, /method === 'CAPACITY_PREPAID' && \(timerData\?\.remainingSeconds === 0[\s\S]*?providerText\('activeNote'\)/);
  assert.match(source, /method === 'LEGACY' && \(timerData\?\.timerStatus === 'EXTRA_TIME_RUNNING'[\s\S]*?Propose Extra Service \(Add Hours\)/);
});

test('dashboard handles loading, empty, retry, and active booking states without fake earnings', () => {
  let summary = { loading: true };
  const booking = { activeBookingId: 'active', operationalAvailability: { mode: 'v2', availability: online } };
  const common = {
    'react-native': require('react-native-web'),
    '@expo/vector-icons': { Ionicons: () => null },
    '@react-navigation/native': { useNavigation: () => ({}) },
    'react-i18next': { useTranslation: () => ({ t: key => providerEnglish[key], i18n: { language: 'en' } }) },
    '@/context/SalarySession': { useSalarySummary: () => summary },
    '@/theme/theme': { theme: { colors: {} } },
    '@/api/salary.api': load('api/salary.api.ts', { './client': {} }),
    '@/screens/EmpDashboard/dashboardState': state,
  };
  const progress = load('components/profile/ServiceProgress.tsx', common);
  const { SalaryEntryCard } = load('components/profile/SalaryEntryCard.tsx', { ...common, './ServiceProgress': progress });
  const render = () => renderToStaticMarkup(React.createElement(SalaryEntryCard, { location: 'home' }));
  assert.ok(render().includes(providerEnglish.loading));
  summary = { loading: false, report: { periods: {} } };
  assert.ok(render().includes(providerEnglish.missing));
  assert.ok(!render().includes('₹0'));
  summary = { error: 'temporary', loading: false };
  assert.ok(render().includes(providerEnglish.retry));
  const { default: Availability } = load('screens/EmpDashboard/AvailabilityCard.tsx', {
    ...common, './dashboardState': state, '@/components/profile/ServiceProgress': progress,
    '@/context/ProviderBookingContext': { useProviderBooking: () => booking },
  });
  const html = renderToStaticMarkup(React.createElement(Availability, {}));
  assert.ok(html.includes(providerEnglish.open));
  assert.ok(html.includes(providerEnglish.busy));
  assert.ok(!html.includes('>Online<'));
});

test('language preference restores only supported choices and leaves auth keys alone', async () => {
  const values = new Map([['userToken', 'untouched']]);
  const storage = { getItem: async key => values.get(key), setItem: async (key, value) => values.set(key, value) };
  const { restoreLanguage } = load('i18n/languagePreference.ts', { '@react-native-async-storage/async-storage': storage });
  const restart = async () => {
    const instance = require('i18next').createInstance();
    await instance.init({ lng: 'en', resources: { en: {}, ta: {} } });
    await restoreLanguage(instance);
    return instance;
  };
  const first = await restart();
  await first.changeLanguage('ta');
  const second = await restart();
  assert.equal(second.language, 'ta');
  await second.changeLanguage('en');
  assert.equal((await restart()).language, 'en');
  assert.equal(values.get('userToken'), 'untouched');
  assert.equal(values.size, 2);
  storage.getItem = async () => 'invalid';
  assert.equal((await restart()).language, 'en');
  storage.getItem = async () => { throw Error('unavailable'); };
  assert.equal((await restart()).language, 'en');
});

test('a late storage read cannot replace a newer language selection', async () => {
  let finish;
  const storage = { getItem: () => new Promise(resolve => { finish = resolve; }), setItem: async () => {} };
  const { restoreLanguage } = load('i18n/languagePreference.ts', { '@react-native-async-storage/async-storage': storage });
  const instance = require('i18next').createInstance();
  await instance.init({ lng: 'en', resources: { en: {}, ta: {} } });
  const restoring = restoreLanguage(instance);
  await instance.changeLanguage('ta');
  await instance.changeLanguage('en');
  finish('ta');
  await restoring;
  assert.equal(instance.language, 'en');
});

test('friendly dates use India time and durations preserve zero and missing minutes', () => {
  assert.equal(state.compactTime(150, 'ta', '-'), '2 மணி 30 நிமி');
  assert.equal(state.compactTime(150, 'en', '-'), '2h 30m');
  assert.equal(state.compactTime(240, 'en', '-'), '4h');
  assert.equal(state.compactTime(0, 'en', '-'), '0m');
  assert.equal(state.compactTime(null, 'en', '-'), '-');
  for (const language of ['en', 'ta']) {
    assert.equal(state.localDate('2026-12-17T18:30:00Z', language), state.localDate('2026-12-18', language));
    assert.doesNotMatch(state.localDate('2026-12-18', language), /IST|2026-12-18/);
  }
});

test('weekly progress separates the due target from the full week and localizes incomplete results', () => {
  const { ServiceProgress } = load('components/profile/ServiceProgress.tsx', {
    'react-native': require('react-native-web'), '@expo/vector-icons': {},
    'react-i18next': { useTranslation: () => ({ t: k => providerEnglish[k], i18n: { language: 'en' } }) },
    '@/api/salary.api': load('api/salary.api.ts', { './client': {} }),
    '@/screens/EmpDashboard/dashboardState': state,
  });
  const week = structuredClone(period);
  week.target.fullPeriod.totals.targetMinutes = 720;
  const render = () => renderToStaticMarkup(React.createElement(ServiceProgress, { period: week, range: 'week', date: '2026-12-18' }));
  assert.match(render(), /Target so far[\s\S]*3h[\s\S]*Full week target[\s\S]*12h/);
  week.target.throughDate = { coverage: 'INCOMPLETE', totals: null };
  assert.ok(render().includes(providerEnglish.incomplete));
  assert.ok(!render().includes('108.33%'));
});
