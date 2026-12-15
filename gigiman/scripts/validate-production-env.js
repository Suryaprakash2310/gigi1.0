const { resolveEnvironment } = require('../src/utils/config/environment');

function assertNoExposedRazorpaySecret(env) {
  const exposed = Object.keys(env).find((key) => /^EXPO_PUBLIC_.*(?:RAZORPAY|RZ).*SECRET/i.test(key));
  if (exposed) {
    throw new Error(`Remove sensitive variable ${exposed}; never embed Razorpay secrets in the mobile app.`);
  }
}

if (process.argv.includes('--production') || process.env.EAS_BUILD_PROFILE === 'production' ||
  process.env.GIGIMAN_REQUIRE_PRODUCTION_ENV === '1') {
  try {
    assertNoExposedRazorpaySecret(process.env);
    resolveEnvironment({
      api: process.env.EXPO_PUBLIC_API_BASE_URL,
      socket: process.env.EXPO_PUBLIC_SOCKET_URL,
      salaryLocal: process.env.EXPO_PUBLIC_SALARY_LOCAL,
      rzKeyId: process.env.EXPO_PUBLIC_RZ_KEY_ID,
    }, false);
    console.log('GIGIMAN Provider production environment configuration is valid.');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
