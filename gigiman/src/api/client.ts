import axios, { CanceledError, type AxiosRequestConfig } from 'axios';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { API_BASE_URL } from '../utils/config/env';

const apiClient = axios.create({
  baseURL: API_BASE_URL,
  timeout: 600000, // 10 minutes timeout for long-running requests
  headers: { 'Content-Type': 'application/json' },
});

export type SessionBoundConfig = AxiosRequestConfig & { expectedSession: string };

// Attach JWT token to every request
apiClient.interceptors.request.use(async (config: any) => {
  const token = await AsyncStorage.getItem('userToken');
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
  (response) => response,
  (error) => {
    if (!/\/provider\/salary(?:\/|$)/.test(error.config?.url ?? '')) {
      console.error('API Error:', error.response?.data || error.message);
    }
    throw error;
  }
);

export default apiClient;
