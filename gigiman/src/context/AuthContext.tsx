import { SALARY_LOCAL } from "@/utils/config/env";
import { setLocalSalaryToken } from "@/api/client";
import AsyncStorage from '@react-native-async-storage/async-storage';
import React, { useState, useEffect, createContext, ReactNode } from 'react';
import axios from 'axios';
import { ProfileAPI } from '@/api/profile.api';
import { getAuth, signOut } from '@react-native-firebase/auth';
import { clearRegisteredPushToken } from '@/utils/notification.utils';
import { pendingDeliveryKey } from '@/api/providerCompletion';

async function clearStoredSession() {
  if (SALARY_LOCAL) { setLocalSalaryToken(null); return; }
  await AsyncStorage.multiRemove([
    'userToken', 'userRole', 'providerId', 'activeBookingId', 'otpVerified', 'token', 'employeeId', pendingDeliveryKey,
  ]);
  await clearRegisteredPushToken();
  try {
    await signOut(getAuth());
  } catch (error) {
    console.error('Firebase signout error:', error);
  }
}

// 👇 Define what data and functions are available in this context
interface AuthContextType {
  userToken: string | null;
  userRole: string | null;
  login: (role: string, token?: string, id?: string) => Promise<void>;
  logout: () => Promise<void>;
  isLoading: boolean;
}

// 👇 Default values (prevent undefined)
export const AuthContext = createContext<AuthContextType>({
  userToken: null,
  userRole: null,
  login: async () => { },
  logout: async () => { },
  isLoading: true,
});

interface AuthProviderProps {
  children: ReactNode;
}

export const AuthProvider = ({ children }: AuthProviderProps) => {
  const [userToken, setUserToken] = useState<string | null>(null);
  const [userRole, setUserRole] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  // Load stored user details when app starts
  useEffect(() => {
    if (SALARY_LOCAL) { setIsLoading(false); return; }
    const loadAuthData = async () => {
      const startTime = Date.now();
      try {
        const storedToken = await AsyncStorage.getItem('userToken');
        const storedRole = await AsyncStorage.getItem('userRole');
        if (storedToken && storedRole) {
          try {
            await ProfileAPI.getProfile(storedToken, 5_000);
          } catch (error) {
            const response = axios.isAxiosError<{ message?: string }>(error) ? error.response : undefined;
            if (response?.status === 401 ||
                (response?.status === 404 && response.data?.message === 'Employee not found')) {
              console.warn('Stored provider session rejected by the backend. Sign in again.');
              await clearStoredSession();
              return;
            }
            console.warn('Could not validate the stored session. Restoring it for offline use.',
              response?.status ?? (error instanceof Error ? error.message : 'Unknown error'));
          }
          setUserToken(storedToken);
          setUserRole(storedRole);
        }
      } catch (error) {
        console.error('Error loading auth data:', error);
      } finally {
        const elapsed = Date.now() - startTime;
        const minDisplayTime = 1200;
        if (elapsed < minDisplayTime) {
          setTimeout(() => {
            setIsLoading(false);
          }, minDisplayTime - elapsed);
        } else {
          setIsLoading(false);
        }
      }
    };
    loadAuthData();
  }, []);



  // Login → Save both token + role
  const login = async (role: string, token?: string, id?: string) => {
    try {
      if (!token || !role) {
        throw new Error("Invalid login data");
      }

      if (SALARY_LOCAL) {
        setLocalSalaryToken(token);
        setUserToken(token);
        setUserRole(role);
        return;
      }
      await AsyncStorage.setItem("userToken", token);
      await AsyncStorage.setItem("userRole", role);

      if (id) await AsyncStorage.setItem("providerId", id);
      else await AsyncStorage.removeItem("providerId");
      await AsyncStorage.removeItem(pendingDeliveryKey);

      setUserToken(token);
      setUserRole(role);
    } catch (error) {
      console.error("Login error:", error);
    }
  };


  // Logout → Clear all session data so shared devices don't leak state
  const logout = async () => {
    try {
      await clearStoredSession();
      setUserToken(null);
      setUserRole(null);
    } catch (error) {
      console.error('Logout error:', error);
    }
  };

  return (
    <AuthContext.Provider
      value={{ userToken, userRole, login, logout, isLoading }}
    >
      {children}
    </AuthContext.Provider>
  );
};
