import axios, { CanceledError, type AxiosRequestConfig } from 'axios';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { API_BASE_URL, SALARY_LOCAL } from '../utils/config/env';

let localToken: string | null = null;
export function setLocalSalaryToken(value: string | null) { if (SALARY_LOCAL) localToken = value; }

const apiClient = axios.create({
  baseURL: API_BASE_URL,
  timeout: 600000, // 10 minutes timeout for long-running requests
  headers: { 'Content-Type': 'application/json' },
});

export type SessionBoundConfig = AxiosRequestConfig & { expectedSession: string };

// Attach JWT token to every request
apiClient.interceptors.request.use(async (config: any) => {
  if (SALARY_LOCAL && (config.baseURL !== API_BASE_URL ||
      !/^\/(auth\/(send|verify)-otp$|provider\/salary\/|profile\/getprofile(\?|$))/.test(config.url || ""))) {
    throw new CanceledError("Unavailable in salary development.");
  }
  if (SALARY_LOCAL && config.url.startsWith("/auth/")) config.url = "/salary-local" + config.url;
  const token = SALARY_LOCAL ? localToken : await AsyncStorage.getItem('userToken');
  if (config.expectedSession && config.expectedSession !== token) {
    throw new CanceledError('Session changed');
  }
  if (token) {
    if (!config.headers) config.headers = {};
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
}, (error: any) => Promise.reject(error));

// Global error handler
apiClient.interceptors.response.use(
  (response) => {
    if (SALARY_LOCAL && response.headers["x-salary-development"] !== "1") throw new CanceledError("Wrong backend.");
    return response;
  },
  (error) => {
    const url = error.config?.url ?? '';
    const status = error.response?.status;
    const isExpectedShift4xx =
      /\/shift\/v2\/(?:availability|occurrences|reservations)(?:\/|$)/.test(url) &&
      typeof status === 'number' &&
      status >= 400 &&
      status < 500;
    if (isExpectedShift4xx) {
      console.warn('API Notice:', {
        url,
        status,
        message: error.response?.data?.message || error.message,
      });
    } else if (!SALARY_LOCAL && !/\/provider\/salary(?:\/|$)/.test(url)) {
      console.error('API Error:', error.response?.data || error.message);
    }
    throw error;
  }
);

export default apiClient;
