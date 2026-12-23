import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { salaryError, SalaryError, SalaryReport, salarySummary } from '@/api/salary.api';
import { socket } from '@/socket/socket';
import { AuthContext } from './AuthContext';
import { UserRole } from '@/utils/enums/CommonEnum';

type Summary = { report?: SalaryReport; error?: SalaryError; loading: boolean };
type SalarySessionValue = Summary & { refresh: (force?: boolean) => void; invalidate: () => void; revision: number };
const empty = { loading: false };
const noAction = () => {};
const SalaryContext = createContext<SalarySessionValue>({ ...empty, refresh: noAction, invalidate: noAction, revision: 0 });

export function SalarySession({ children }: { children: React.ReactNode }) {
  const { userRole, userToken } = useContext(AuthContext);
  return userRole === UserRole.SINGLE_EMPLOYEE && userToken
    ? <AuthenticatedSalarySession key={userToken} session={userToken}>{children}</AuthenticatedSalarySession>
    : <>{children}</>;
}

function AuthenticatedSalarySession({ children, session }: { children: React.ReactNode; session: string }) {
  const [summary, setSummary] = useState<Summary>(empty);
  const [revision, setRevision] = useState(0);
  const reading = useRef<AbortController | null>(null);
  const lastRead = useRef(0);
  const lastInvalidation = useRef(0);
  const hasRequested = useRef(false);
  const pendingFocusRefresh = useRef(false);

  const refresh = useCallback((force = false) => {
    const bypassCache = force || pendingFocusRefresh.current;
    if (reading.current || (!bypassCache && Date.now() - lastRead.current < 30_000)) return;
    if (!force) pendingFocusRefresh.current = false;
    hasRequested.current = true;
    const controller = new AbortController();
    reading.current = controller;
    setSummary(previous => ({ ...previous, loading: true, error: undefined }));
    void salarySummary(session, controller.signal).then(report => {
      if (!controller.signal.aborted) setSummary({ report, loading: false });
    }).catch(error => {
      if (!controller.signal.aborted) setSummary({ error: salaryError(error), loading: false });
    }).finally(() => {
      if (reading.current === controller) {
        lastRead.current = Date.now();
        reading.current = null;
      }
    });
  }, [session]);

  const invalidate = useCallback(() => {
    if (!hasRequested.current || Date.now() - lastInvalidation.current < 1500) return;
    lastInvalidation.current = Date.now();
    lastRead.current = 0;
    pendingFocusRefresh.current = true;
    reading.current?.abort();
    reading.current = null;
    setRevision(value => value + 1);
    refresh(true);
  }, [refresh]);

  useEffect(() => {
    const reconnect = () => { if (hasRequested.current) refresh(); };
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') reconnect();
    });
    socket.on('connect', reconnect);
    socket.on('booking-completed', invalidate);
    return () => {
      reading.current?.abort();
      reading.current = null;
      subscription.remove();
      socket.off('connect', reconnect);
      socket.off('booking-completed', invalidate);
    };
  }, [invalidate, refresh]);

  const value = useMemo(() => ({ ...summary, refresh, revision, invalidate }), [summary, refresh, revision, invalidate]);
  return <SalaryContext.Provider value={value}>{children}</SalaryContext.Provider>;
}

export function useSalarySummary() {
  const value = useContext(SalaryContext);
  const { refresh } = value;
  useFocusEffect(useCallback(() => { refresh(); }, [refresh]));
  return value;
}

export function useInvalidateSalarySummary() {
  return useContext(SalaryContext).invalidate;
}

export function hasSalaryExperience(summary: SalaryReport | undefined) {
  // Empty periods are the authoritative non-cohort shape. A cohort member can
  // have no current enrollment and still have accessible historical data.
  return Boolean(summary?.periods.day);
}
