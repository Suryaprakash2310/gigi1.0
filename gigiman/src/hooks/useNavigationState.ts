import { useCallback, useState } from 'react';

export type NavigationLifecycleState =
  | 'IDLE'
  | 'REQUESTING_PERMISSION'
  | 'GETTING_LOCATION'
  | 'FETCHING_ROUTE'
  | 'READY'
  | 'NAVIGATING'
  | 'REROUTING'
  | 'ARRIVED'
  | 'COMPLETED';

export type NavigationErrorType =
  | null
  | 'PERMISSION_DENIED'
  | 'GPS_UNAVAILABLE'
  | 'NETWORK_ERROR'
  | 'INVALID_DESTINATION';

export function useNavigationState(initialState: NavigationLifecycleState = 'IDLE') {
  const [navState, setNavState] = useState<NavigationLifecycleState>(initialState);
  const [navError, setNavError] = useState<NavigationErrorType>(null);

  const transition = useCallback((next: NavigationLifecycleState, error: NavigationErrorType = null) => {
    setNavState(next);
    setNavError(error);
  }, []);

  const resetNavigation = useCallback(() => transition('IDLE', null), [transition]);
  const requestPermission = useCallback(() => transition('REQUESTING_PERMISSION', null), [transition]);
  const gettingLocation = useCallback(() => transition('GETTING_LOCATION', null), [transition]);
  const fetchingRoute = useCallback(() => transition('FETCHING_ROUTE', null), [transition]);
  const markReady = useCallback(() => transition('READY', null), [transition]);
  const startNavigation = useCallback(() => transition('NAVIGATING', null), [transition]);
  const markRerouting = useCallback(() => transition('REROUTING', null), [transition]);
  const markArrived = useCallback(() => transition('ARRIVED', null), [transition]);
  const markCompleted = useCallback(() => transition('COMPLETED', null), [transition]);
  const failNavigation = useCallback((error: NavigationErrorType) => {
    setNavError(error);
  }, []);

  return {
    navState,
    navError,
    transition,
    resetNavigation,
    requestPermission,
    gettingLocation,
    fetchingRoute,
    markReady,
    startNavigation,
    markRerouting,
    markArrived,
    markCompleted,
    failNavigation,
  };
}
