import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { AuthContext } from '@/context/AuthContext';
import { socket } from '@/socket/socket';
import {
  AttendanceAction, AttendanceRecord, describeAttendanceError, shiftAttendanceApi,
} from '@/api/shiftAttendance.api';
import { attendanceActionRecorded, isRecoveredRecord } from '@/utils/shiftAttendance';

export function useShiftAttendance(enabled = true) {
  const { userToken } = useContext(AuthContext);
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [loading, setLoading] = useState(enabled);
  const [disabled, setDisabled] = useState(false);
  const [error, setError] = useState<string>();
  const [feedback, setFeedback] = useState<string>();
  const [feedbackKey, setFeedbackKey] = useState<string>();
  const [pending, setPending] = useState<AttendanceAction>();
  const [needsReview, setNeedsReview] = useState(false);
  const focused = useRef(false);
  const actionLock = useRef(false);
  const actionVersion = useRef(0);
  const epoch = useRef(0);
  const latestRecords = useRef<AttendanceRecord[]>([]);
  const read = useRef<Promise<AttendanceRecord[] | null> | null>(null);

  useEffect(() => {
    setRecords([]);
    latestRecords.current = [];
    setDisabled(false);
    setError(undefined);
    setFeedback(undefined);
    setFeedbackKey(undefined);
    setPending(undefined);
    setNeedsReview(false);
    actionLock.current = false;
    return () => { epoch.current++; actionVersion.current++; read.current = null; };
  }, [userToken, enabled]);

  const refresh = useCallback((force = false, silent = false) => {
    if (!enabled || !userToken || !focused.current) return Promise.resolve(null);
    if (actionLock.current && !force) return Promise.resolve(null);
    if (!force && read.current) return read.current;
    const version = ++epoch.current;
    if (!silent) setLoading(true);
    setError(undefined);
    const request = shiftAttendanceApi.list().then(next => {
      if (version !== epoch.current) return null;
      latestRecords.current = next;
      setRecords(next);
      setDisabled(false);
      return next;
    }).catch(cause => {
      if (version === epoch.current) {
        const failure = describeAttendanceError(cause);
        setDisabled(failure.disabled);
        if (failure.disabled || failure.blocked) {
          latestRecords.current = [];
          setRecords([]);
        }
        if (!failure.disabled) setError(failure.message);
      }
      return null;
    }).finally(() => {
      if (version === epoch.current) {
        read.current = null;
        if (!silent) setLoading(false);
      }
    });
    read.current = request;
    return request;
  }, [enabled, userToken]);

  useFocusEffect(useCallback(() => {
    if (!enabled || !userToken) return;
    focused.current = true;
    const reload = () => { if (!actionLock.current) void refresh(); };
    reload();
    const foreground = AppState.addEventListener('change', state => {
      if (state === 'active') reload();
    });
    const reconnect = () => { if (AppState.currentState === 'active') reload(); };
    socket.on('connect', reconnect);
    return () => {
      focused.current = false;
      foreground.remove();
      socket.off('connect', reconnect);
    };
  }, [enabled, refresh, userToken]));

  const reload = async () => {
    if (await refresh(true)) {
      const wasReview = needsReview;
      setNeedsReview(false);
      if (wasReview) {
        setFeedback('Attendance refreshed. Check the current status before trying again.');
        setFeedbackKey('attendanceRefreshedToast');
      }
    }
  };

  const submit = async (before: AttendanceRecord, action: AttendanceAction): Promise<AttendanceRecord | undefined> => {
    if (actionLock.current || !focused.current || loading || disabled || error || needsReview ||
        !latestRecords.current.includes(before)) return undefined;
    actionLock.current = true;
    const operation = ++actionVersion.current;
    setPending(action);
    setFeedback(undefined);
    setFeedbackKey(undefined);
    const version = ++epoch.current;
    read.current = null;
    setLoading(false);
    try {
      const next = await shiftAttendanceApi.record(before.reservationId, action);
      if (version !== epoch.current) return undefined;
      latestRecords.current = latestRecords.current.map(item => item.reservationId === next.reservationId ? next : item);
      setRecords(latestRecords.current);
      if (action === 'check-out' && isRecoveredRecord(next)) {
        setFeedback('Attendance closed for review.');
        setFeedbackKey('attendanceClosedForReviewToast');
      }
      await refresh(true, true);
    } catch (cause) {
      if (version !== epoch.current) return undefined;
      const failure = describeAttendanceError(cause);
      if (failure.disabled) {
        latestRecords.current = [];
        setRecords([]);
        setDisabled(true);
        return undefined;
      }
      const latest = await refresh(true);
      if (operation !== actionVersion.current) return undefined;
      const actual = latest?.find(item => item.reservationId === before.reservationId);
      if (failure.uncertain) {
        const confirmed = !!actual && attendanceActionRecorded(before, actual, action);
        setNeedsReview(!confirmed);
        if (confirmed && action === 'check-out' && actual && isRecoveredRecord(actual)) {
          setFeedback('Attendance closed for review.');
          setFeedbackKey('attendanceClosedForReviewToast');
        } else {
          setFeedback(confirmed ? 'The server confirmed your attendance update.'
            : 'Attendance update could not be confirmed. Refresh before trying again.');
          setFeedbackKey(confirmed ? 'attendanceConfirmedToast' : 'attendanceUncertainToast');
        }
      } else {
        setFeedback(failure.message);
        setFeedbackKey(failure.expired ? 'attendanceExpiredErr' : failure.messageKey);
      }
      return undefined;
    } finally {
      if (operation === actionVersion.current) {
        actionLock.current = false;
        setPending(undefined);
      }
    }
  };

  return { records, loading, disabled, error, feedback, feedbackKey, pending, needsReview, refresh, reload, submit };
}
