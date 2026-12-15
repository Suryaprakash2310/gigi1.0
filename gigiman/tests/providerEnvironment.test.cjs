const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');
const ts = require('typescript');
const { resolveEnvironment } = require('../src/utils/config/environment');

const repoRoot = path.resolve(__dirname, '..');

function loadSocketWithDevFlag(isDev) {
  let capturedCall = null;
  const source = readFileSync(path.join(repoRoot, 'src/socket/socket.ts'), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true },
  });
  runInNewContext(outputText, {
    exports: {},
    __DEV__: isDev,
    require(id) {
      if (id === 'socket.io-client') {
        return {
          io(url, opts) {
            capturedCall = { url, opts };
            return { url, opts };
          },
        };
      }
      if (id === '../utils/config/env' || id === '@/utils/config/env') {
        return { SOCKET_URL: 'https://realtime.example.com' };
      }
      throw new Error(`Unexpected require: ${id}`);
    },
  });
  return capturedCall;
}

test('release configuration requires public HTTPS endpoints and optional live Razorpay public key without salaryLocal', () => {
  const valid = resolveEnvironment({
    api: 'https://api.example.com/api/',
    socket: 'https://realtime.example.com/',
    salaryLocal: 'false',
    rzKeyId: 'rzp_live_ExampleKey123',
  }, false);

  assert.deepEqual(valid, {
    salaryLocal: false,
    api: 'https://api.example.com/api',
    socket: 'https://realtime.example.com',
    rzKeyId: 'rzp_live_ExampleKey123',
  });

  assert.throws(() => resolveEnvironment({}, false), /EXPO_PUBLIC_API_BASE_URL, EXPO_PUBLIC_SOCKET_URL/);
  assert.throws(() => resolveEnvironment({
    api: 'https://api.example.com/api',
    socket: 'https://realtime.example.com',
    rzKeyId: 'rzp_test_ShouldRejectInRelease',
  }, false), /live Razorpay public key/);
  assert.throws(() => resolveEnvironment({
    api: 'https://api.example.com/api',
    rzKeyId: 'rzp_live_ExampleKey123',
    salaryLocal: 'true',
  }, false), /Salary development requires Metro development mode/);
});

test('development defaults to loopback backend and rejects live Razorpay public keys', () => {
  assert.deepEqual(resolveEnvironment({}, true), {
    salaryLocal: false,
    api: 'http://127.0.0.1:5000/api',
    socket: 'http://127.0.0.1:5000',
    rzKeyId: '',
  });
  assert.equal(resolveEnvironment({ rzKeyId: 'rzp_test_LocalKey99' }, true).rzKeyId, 'rzp_test_LocalKey99');
  assert.throws(() => resolveEnvironment({ rzKeyId: 'rzp_live_UnsafeInDev' }, true), /test public key/);
});

test('validate-production-env accepts a live key and blocks invalid configuration and exposed EXPO_PUBLIC secret vars', () => {
  const script = path.join(repoRoot, 'scripts/validate-production-env.js');
  const ok = spawnSync(process.execPath, [script, '--production'], {
    env: {
      PATH: process.env.PATH,
      EXPO_PUBLIC_API_BASE_URL: 'https://api.example.com/api',
      EXPO_PUBLIC_SOCKET_URL: 'https://realtime.example.com',
      EXPO_PUBLIC_RZ_KEY_ID: 'rzp_live_ValidKey999',
    },
    encoding: 'utf8',
  });
  assert.equal(ok.status, 0, ok.stderr);

  const endpoints = {
    EXPO_PUBLIC_API_BASE_URL: 'https://api.example.com/api',
    EXPO_PUBLIC_SOCKET_URL: 'https://realtime.example.com',
  };
  const validate = (env) => spawnSync(process.execPath, [script, '--production'], {
    env: { ...endpoints, ...env }, encoding: 'utf8',
  });
  assert.equal(validate({}).status, 0);
  for (const key of ['rzp_test_Example', 'rzp_live_', 'rzp_live_bad-key', 'invalid']) {
    assert.match(validate({ EXPO_PUBLIC_RZ_KEY_ID: key }).stderr, /live Razorpay public key/);
  }
  for (const name of ['API_BASE_URL', 'SOCKET_URL']) {
    const variable = 'EXPO_PUBLIC_' + name;
    assert.equal(validate({ [variable]: '', [name]: endpoints[variable] }).status, 1);
    assert.equal(validate({ [variable]: endpoints[variable].replace('https:', 'http:') }).status, 1);
  }

  const exposedSecret = spawnSync(process.execPath, [script, '--production'], {
    env: {
      PATH: process.env.PATH,
      EXPO_PUBLIC_API_BASE_URL: 'https://api.example.com/api',
      EXPO_PUBLIC_SOCKET_URL: 'https://realtime.example.com',
      EXPO_PUBLIC_RZ_KEY_SECRET: 'never-embed',
    },
    encoding: 'utf8',
  });
  assert.notEqual(exposedSecret.status, 0);
  assert.match(exposedSecret.stderr, /EXPO_PUBLIC_RZ_KEY_SECRET/);
});

test('EAS production profile and app.json avoid hardcoded test keys and preserve remote build management', () => {
  const appJson = JSON.parse(readFileSync(path.join(repoRoot, 'app.json'), 'utf8'));
  const easJson = JSON.parse(readFileSync(path.join(repoRoot, 'eas.json'), 'utf8'));

  assert.equal(appJson.expo.extra?.extra, undefined);
  assert.doesNotMatch(JSON.stringify(appJson), /rzp_test_/);

  assert.equal(easJson.cli.appVersionSource, 'remote');
  assert.deepEqual(easJson.build.production, {
    environment: 'production',
    env: { GIGIMAN_REQUIRE_PRODUCTION_ENV: '1' },
    autoIncrement: true,
    credentialsSource: 'remote',
    android: { buildType: 'app-bundle' },
  });
});

test('provider socket uses polling in dev and websocket-only in production', () => {
  assert.deepEqual([...loadSocketWithDevFlag(true).opts.transports], ['polling', 'websocket']);
  assert.deepEqual([...loadSocketWithDevFlag(false).opts.transports], ['websocket']);
});

function paymentModules(key) {
  const calls = [];
  const client = { post: async (url) => { calls.push(url); return { data: {} }; } };
  const modules = { './client': client, './environment': { resolveEnvironment } };
  function load(file) {
    const source = readFileSync(path.join(repoRoot, 'src', file), 'utf8');
    const { outputText } = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true },
    });
    const exports = {};
    runInNewContext(outputText, {
      exports, require: id => modules[id], __DEV__: false,
      process: { env: {
        EXPO_PUBLIC_API_BASE_URL: 'https://api.example.com/api',
        EXPO_PUBLIC_SOCKET_URL: 'https://realtime.example.com',
        EXPO_PUBLIC_RZ_KEY_ID: key,
      } },
    });
    return exports;
  }
  modules['../config/env'] = load('utils/config/env.ts');
  modules['../utils/constant/razorzay.constant'] = load('utils/constant/razorzay.constant.ts');
  return {
    calls, booking: load('api/payment.api.ts'), commission: load('api/commission.api.ts'),
    wallet: load('api/wallet.api.ts').WalletAPI,
  };
}

test('missing key blocks new orders without posting or completing a legacy booking, but permits verification', async () => {
  const { calls, booking, commission, wallet } = paymentModules();
  await assert.rejects(booking.createOrder('legacy', 100), /unavailable/);
  await assert.rejects(commission.rechargeCommissionApi(), /unavailable/);
  await assert.rejects(wallet.createAddMoneyOrder(100), /unavailable/);
  await assert.rejects(wallet.withdrawMoney(500), /unavailable/);
  assert.deepEqual(calls, []);
  await booking.paymentSuccessApi({ bookingId: 'legacy', paymentMethod: 'RAZORPAY' });
  await commission.verifyCommissionPaymentApi({});
  await wallet.verifyAddMoney({});
  assert.deepEqual(calls, ['booking/payment/success', '/commission/verify-payment', '/wallet/verify']);
});

test('configured checkout retains the existing order endpoints', async () => {
  const { calls, booking, commission, wallet } = paymentModules('rzp_live_ExampleKey123');
  await booking.createOrder('legacy', 100);
  await commission.rechargeCommissionApi();
  await wallet.createAddMoneyOrder(100);
  assert.deepEqual(calls, ['booking/createorder/legacy', '/commission/recharge', '/wallet/add-money']);
});

test('direct payment routes render an unavailable message before checkout without a key', () => {
  for (const [file, name] of [
    ['RazorPayScreen', 'default'],
    ['Commission/PayCommissionScreen', 'default'],
    ['wallet/AddMoneyScreen', 'AddMoneyScreen'],
    ['wallet/WithdrawMoneyScreen', 'WithdrawMoneyScreen'],
  ]) {
    const source = readFileSync(path.join(repoRoot, 'src/screens', file + '.tsx'), 'utf8');
    const { outputText } = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, esModuleInterop: true },
    });
    const exports = {};
    const mocks = {
      react: { useEffect() {}, useState: value => [value], createElement: (type, props, ...children) => {
        assert.notEqual(type, 'WebView');
        return children;
      } },
      'react-native': { StyleSheet: { create: styles => styles } },
      'react-native-webview': { WebView: 'WebView' },
      '@react-navigation/native': { useRoute: () => ({}), useNavigation: () => ({}) },
      '@/context/ProviderBookingContext': { useProviderBooking: () => ({}) },
      '@/hooks/useWallet': { useWallet: () => ({}) },
      '../../hooks/useCommission': { useCommission: () => ({}) },
      '@/utils/constant/razorzay.constant': { RAZORPAY_ENABLED: false, PAYMENT_UNAVAILABLE: 'unavailable' },
    };
    const theme = new Proxy({}, { get: () => theme });
    runInNewContext(outputText, { exports, require: id => mocks[id] || { theme } });
    assert.ok(exports[name]().flat(Infinity).includes('unavailable'), file);
  }
});
