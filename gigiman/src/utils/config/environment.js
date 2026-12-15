const DEV_API = 'http://127.0.0.1:5000/api';
const dnsName = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,62}$/i;
const privateSuffix = /\.(?:localhost|local|localdomain|internal|lan|home|test|invalid|example|onion)$/i;
const razorpayLiveKey = /^rzp_live_[A-Za-z0-9]+$/;
const razorpayTestKey = /^rzp_test_[A-Za-z0-9]+$/;

/** @param {string} value @param {string} name @param {boolean} development @param {boolean} api */
function endpoint(value, name, development, api) {
  const parts = /^(https?):\/\/([a-z0-9.-]+)(?::([1-9]\d{0,4}))?(\/api)?\/?$/i.exec(String(value || '').trim());
  const port = parts?.[3];
  if (!parts || Boolean(parts[4]) !== api || (port && Number(port) > 65535) ||
    (!development && (parts[1].toLowerCase() !== 'https' || !dnsName.test(parts[2]) || privateSuffix.test(parts[2])))) {
    throw new Error(name + (api ? ' must be an HTTP(S) URL ending in /api' : ' must be an HTTP(S) origin') +
      (development ? '.' : ' with public DNS and HTTPS in release builds.'));
  }
  return String(value).trim().replace(/\/$/, '');
}

/**
 * @param {{api?: string, socket?: string, salaryLocal?: string, rzKeyId?: string}} values
 * @param {boolean} development
 */
function resolveEnvironment(values, development) {
  const salaryFlag = String(values?.salaryLocal || '').trim().toLowerCase() === 'true';
  const salaryLocal = Boolean(development && salaryFlag);
  if (!development && salaryFlag) {
    throw new Error('Salary development requires Metro development mode.');
  }

  const rzKeyId = String(values?.rzKeyId || '').trim();
  if (!development) {
    const missing = [];
    if (!values?.api) missing.push('EXPO_PUBLIC_API_BASE_URL');
    if (!values?.socket) missing.push('EXPO_PUBLIC_SOCKET_URL');
    if (missing.length) {
      throw new Error('Missing release configuration: ' + missing.join(', '));
    }
    if (rzKeyId && !razorpayLiveKey.test(rzKeyId)) {
      throw new Error('EXPO_PUBLIC_RZ_KEY_ID must be a live Razorpay public key (rzp_live_...) in release builds.');
    }
  } else if (rzKeyId && !razorpayTestKey.test(rzKeyId)) {
    throw new Error('EXPO_PUBLIC_RZ_KEY_ID must be a Razorpay test public key (rzp_test_...) in development builds.');
  }

  if (salaryLocal) {
    return {
      salaryLocal: true,
      api: DEV_API,
      socket: DEV_API.slice(0, -4),
      rzKeyId,
    };
  }

  const rawApi = values?.api || (development ? DEV_API : '');
  const api = endpoint(rawApi, 'EXPO_PUBLIC_API_BASE_URL', development, true);
  const rawSocket = values?.socket || api.slice(0, -4);
  const socket = endpoint(rawSocket, 'EXPO_PUBLIC_SOCKET_URL', development, false);

  return { salaryLocal: false, api, socket, rzKeyId };
}

module.exports = { resolveEnvironment };
