import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import {
  availabilityFailure, type AvailabilityFailure, OperationalAvailability, operationalAvailabilityApi,
} from '@/api/operationalAvailability.api';
import { socket } from '@/socket/socket';
import { nextAvailabilityBoundary, registrationRetryDelays, ShiftWindow } from '@/utils/availabilityFreshness';

type Mode = 'unknown' | 'legacy' | 'v2';

export function useOperationalAvailability(
  session: string | null,
  applyIntent: (online: boolean) => void,
  syncLegacy: (online?: boolean) => Promise<void>,
) {
  const [mode, setMode] = useState<Mode>('unknown');
  const [availability, setAvailability] = useState<OperationalAvailability>();
  const [loading, setLoading] = useState(false);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string>();
  const [messageKey, setMessageKey] = useState<string>();
  const [needsReview, setNeedsReview] = useState(false);
  const [stale, setStale] = useState(false);
  const [windows, setWindows] = useState<ShiftWindow[]>([]);
  const modeRef = useRef<Mode>('unknown');
  const latest = useRef<OperationalAvailability | undefined>(undefined);
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const generation = useRef(0);
  const lifecycle = useRef(0);
  const freshness = useRef(0);
  const readFreshness = useRef(-1);
  const requirePresence = useRef(false);
  const legacyRestoreRequested = useRef(false);
  const locked = useRef(false);
  const refreshAfterWrite = useRef(false);
  const reviewRequired = useRef(false);
  const read = useRef<Promise<OperationalAvailability | undefined> | null>(null);
  const queuedRead = useRef<Promise<OperationalAvailability | undefined> | null>(null);

  const apply = useCallback((next: OperationalAvailability, invalidated = false) => {
    modeRef.current = 'v2';
    setMode('v2');
    latest.current = next;
    setAvailability(next);
    const presenceUnverified = requirePresence.current &&
      (socket.connected ? next.presence !== 'CONNECTED' : next.presence === 'CONNECTED');
    setStale(invalidated || presenceUnverified);
    if (!invalidated && !presenceUnverified) requirePresence.current = false;
    applyIntent(next.onlineIntent);
  }, [applyIntent]);

  const refresh = useCallback((restoreLegacy = false, reconcile = false): Promise<OperationalAvailability | undefined> => {
    if (!session) return Promise.resolve(undefined);
    if (restoreLegacy) legacyRestoreRequested.current = true;
    if (locked.current && !reconcile) {
      refreshAfterWrite.current = true;
      return Promise.resolve(undefined);
    }
    if (read.current) {
      if (readFreshness.current === freshness.current) return read.current;
      if (!queuedRead.current) {
        const owner = lifecycle.current;
        queuedRead.current = read.current.then(() => {
          if (sessionRef.current !== session || owner !== lifecycle.current) return undefined;
          queuedRead.current = null;
          return refresh(restoreLegacy, reconcile);
        });
      }
      return queuedRead.current;
    }
    const version = ++generation.current;
    const requestedFreshness = freshness.current;
    readFreshness.current = requestedFreshness;
    const current = () => sessionRef.current === session && version === generation.current;
    setLoading(true);
    const request = operationalAvailabilityApi.read().then(next => {
      if (!current() || requestedFreshness !== freshness.current) return undefined;
      legacyRestoreRequested.current = false;
      apply(next);
      reviewRequired.current = false;
      setNeedsReview(false);
      setMessage(undefined);
      setMessageKey(undefined);
      return next;
    }).catch(async cause => {
      if (!current() || requestedFreshness !== freshness.current) return undefined;
      const failure = availabilityFailure(cause);
      if (failure.disabled) {
        const shouldRestore = !reconcile && (legacyRestoreRequested.current || modeRef.current !== 'legacy');
        if (shouldRestore) legacyRestoreRequested.current = false;
        modeRef.current = 'legacy';
        setMode('legacy');
        latest.current = undefined;
        setAvailability(undefined);
        setStale(false);
        reviewRequired.current = false;
        setNeedsReview(false);
        setMessage(undefined);
        setMessageKey(undefined);
        if (shouldRestore) {
          try {
            await syncLegacy();
          } catch {
            if (current()) {
              setMessage('Could not sync the legacy working mode.');
              setMessageKey(undefined);
            }
          }
        }
      } else {
        if (failure.unauthorized) {
          latest.current = undefined;
          setAvailability(undefined);
        }
        setStale(true);
        setMessage(failure.message);
        setMessageKey(failure.messageKey);
      }
      return undefined;
    }).finally(() => {
      if (current()) {
        read.current = null;
        setLoading(false);
      }
    });
    read.current = request;
    return request;
  }, [apply, session, syncLegacy]);

  const invalidate = useCallback(() => {
    freshness.current++;
    setStale(true);
  }, []);

  const refreshAfterReservationChange = useCallback(() => {
    invalidate();
    return refresh(false, true);
  }, [invalidate, refresh]);

  useEffect(() => {
    modeRef.current = 'unknown';
    setMode('unknown');
    setAvailability(undefined);
    latest.current = undefined;
    setMessage(undefined);
    setMessageKey(undefined);
    setPending(false);
    setLoading(false);
    setStale(false);
    setNeedsReview(false);
    reviewRequired.current = false;
    locked.current = false;
    refreshAfterWrite.current = false;
    requirePresence.current = false;
    legacyRestoreRequested.current = false;
    if (!session) return;
    let disposed = false;
    let registrationTimer: ReturnType<typeof setTimeout> | undefined;
    let registration = 0;
    const cancelRegistration = () => {
      registration++;
      clearTimeout(registrationTimer);
    };
    const connect = () => {
      cancelRegistration();
      const attemptId = registration;
      requirePresence.current = true;
      invalidate();
      if (AppState.currentState === 'background' || AppState.currentState === 'inactive') return;
      // The server attaches presence asynchronously and exposes it through GET availability.
      // The legacy register-employee event has no acknowledgement in this backend.
      const confirmRegistration = async (attempt: number) => {
        if (disposed || attemptId !== registration || !socket.connected || !requirePresence.current) return;
        const result = await refresh(attempt === 0);
        if (disposed || attemptId !== registration || !socket.connected || !requirePresence.current ||
            modeRef.current === 'legacy' || result?.presence === 'CONNECTED') return;
        const delay = registrationRetryDelays[attempt];
        if (delay !== undefined) registrationTimer = setTimeout(() => void confirmRegistration(attempt + 1), delay);
      };
      void confirmRegistration(0);
    };
    const disconnect = () => {
      cancelRegistration();
      requirePresence.current = true;
      invalidate();
      void refresh();
    };
    const foreground = AppState.addEventListener('change', state => {
      if (state !== 'active') {
        cancelRegistration();
        return;
      }
      if (requirePresence.current && socket.connected) {
        connect();
        return;
      }
      invalidate();
      void refresh();
    });
    socket.on('connect', connect);
    socket.on('disconnect', disconnect);
    if (socket.connected) connect();
    else void refresh();
    return () => {
      disposed = true;
      lifecycle.current++;
      cancelRegistration();
      generation.current++;
      read.current = null;
      queuedRead.current = null;
      socket.off('connect', connect);
      socket.off('disconnect', disconnect);
      foreground.remove();
    };
  }, [invalidate, refresh, session]);

  useEffect(() => {
    if (!session || mode !== 'v2' || !windows.length) return;
    let timer: ReturnType<typeof setTimeout>;
    const schedule = () => {
      clearTimeout(timer);
      if (AppState.currentState !== 'active') return;
      const now = Date.now();
      const boundary = nextAvailabilityBoundary(windows, now);
      if (!Number.isFinite(boundary)) return;
      timer = setTimeout(() => {
        if (Date.now() >= boundary && AppState.currentState === 'active') {
          invalidate();
          void refresh();
        }
        schedule();
      }, Math.min(boundary - now, 2_147_483_647));
    };
    schedule();
    const appState = AppState.addEventListener('change', schedule);
    return () => {
      clearTimeout(timer);
      appState.remove();
    };
  }, [invalidate, mode, refresh, session, windows]);

  const update = async (online: boolean): Promise<{ ok: boolean; failure?: AvailabilityFailure }> => {
    if (!session || locked.current || read.current || reviewRequired.current || modeRef.current !== 'v2' ||
        !latest.current) {
      return { ok: false };
    }
    if (latest.current.onlineIntent === online) {
      if (online && !latest.current.eligible && latest.current.eligibilityReason) {
        const failure = availabilityFailure({
          response: { status: 409, data: { message: `Cannot go online: ${latest.current.eligibilityReason}` } },
        });
        setMessage(failure.message);
        setMessageKey(failure.messageKey);
        return { ok: false, failure };
      }
      return { ok: true };
    }
    locked.current = true;
    setPending(true);
    setMessage(undefined);
    setMessageKey(undefined);
    const writeFreshness = freshness.current;
    const owner = lifecycle.current;
    const isCurrent = () => sessionRef.current === session && owner === lifecycle.current;
    try {
      const next = await operationalAvailabilityApi.update(online);
      if (isCurrent()) apply(next, writeFreshness !== freshness.current);
      return { ok: true };
    } catch (cause) {
      if (!isCurrent()) return { ok: false };
      const failure = availabilityFailure(cause);
      const next = await refresh(false, true);
      if (!isCurrent()) return { ok: false };
      if (failure.uncertain) {
        if (modeRef.current === 'v2' && next?.onlineIntent !== online) {
          reviewRequired.current = true;
          setNeedsReview(true);
          setMessage('Online intent could not be confirmed. Refresh before trying again.');
          setMessageKey('availErrUncertainBody');
        }
      } else if (!failure.disabled) {
        setMessage(failure.message);
        setMessageKey(failure.messageKey);
      }
      return { ok: false, failure };
    } finally {
      if (isCurrent()) {
        locked.current = false;
        setPending(false);
        if (refreshAfterWrite.current) {
          refreshAfterWrite.current = false;
          void refresh();
        }
      }
    }
  };

  return { mode, availability, loading, pending, message, messageKey, needsReview, stale, refresh, refreshAfterReservationChange, update, setWindows };
}
