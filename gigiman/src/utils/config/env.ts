import { resolveEnvironment } from './environment';

const config = resolveEnvironment({
  api: process.env.EXPO_PUBLIC_API_BASE_URL || (__DEV__ ? process.env.API_BASE_URL : undefined),
  socket: process.env.EXPO_PUBLIC_SOCKET_URL || (__DEV__ ? process.env.SOCKET_URL : undefined),
  salaryLocal: process.env.EXPO_PUBLIC_SALARY_LOCAL,
  rzKeyId: process.env.EXPO_PUBLIC_RZ_KEY_ID,
}, __DEV__);

export const SALARY_LOCAL = config.salaryLocal;
export const API_BASE_URL = config.api;
export const SOCKET_URL = config.socket;
export const RZ_KEY_ID = config.rzKeyId;
export const RAZORPAY_ENABLED = Boolean(RZ_KEY_ID);
