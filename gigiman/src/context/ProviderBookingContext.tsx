import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { stopBookingSound } from "@/utils/BookingSoundManager";
import AsyncStorage from "@react-native-async-storage/async-storage";
import apiClient from "@/api/client";
import { AuthContext } from "./AuthContext";
import { UserRole } from "@/utils/enums/CommonEnum";
import { createRecoveredOfferDeadline, createRecoveryRead, fetchActiveAssignment, fetchRecoverableOffer, isLegacyOfferOpen } from "@/api/soloBooking";
import { parseCoordinates } from "@/utils/location";
import { updateActiveStatus } from "@/api/activeStatus";
import { useOperationalAvailability } from "@/hooks/useOperationalAvailability";

export interface IncomingBooking {
  id: string;
  name: string;
  work: string;
  serviceCategoryName?: string;
  cost?: number;
  address: string;
  employeeCount?: number;
  isTeam?: boolean;
  teamMembers?: any[];
  teamId?: string;
  expiresAt?: number;
  offerToken?: string;
  recovered?: boolean;
  coordinates?: number[];
  isScheduled?: boolean;
  scheduleDateTime?: string;
  createdAt?: string;
  servicerName?: string;
  durationInMinutes?: number | string;
  hours?: number | string;
  timeSlot?: string;
  phoneNo?: string;
  distance?: string;
  distanceMeters?: number;
}

interface PickupDetails {
  requestId: string;
  otp: string;
  shop: any;
  parts: any[];
  totalCost: number;
}


interface ProviderBookingContextType {
  clientRequests: IncomingBooking[];
  workingMode: boolean;
  setWorkingMode: (val: boolean) => void;
  addBookingRequest: (booking: IncomingBooking) => void;
  removeBookingRequest: (bookingId: string, offer?: IncomingBooking) => void;

  // For runtime updates// Runtime booking state
  otpVerified: boolean;
  setOtpVerified: React.Dispatch<React.SetStateAction<boolean>>;

  pickupDetails: PickupDetails | null;
  setPickupDetails: React.Dispatch<
    React.SetStateAction<PickupDetails | null>
  >;

  waitingApproval: boolean;
  setWaitingApproval: React.Dispatch<
    React.SetStateAction<boolean>
  >;

  waitingServiceApproval: boolean;
  setWaitingServiceApproval: React.Dispatch<
    React.SetStateAction<boolean>
  >;

  activeBookingId: string | null;
  assignmentVerified: boolean;
  setActiveBookingId: (id: string | null) => void;
  partRequest: any;
  setPartRequest: React.Dispatch<React.SetStateAction<any>>;
  partsCollected: boolean;
  setPartsCollected: React.Dispatch<React.SetStateAction<boolean>>;
  resetBookingState: (matchingId?: string) => void;
  refreshBookingRecovery: () => Promise<{ offer: IncomingBooking | null | undefined; assignment: string | null | undefined } | undefined>;
  syncWorkingMode: (desired?: boolean) => Promise<void>;
  operationalAvailability: ReturnType<typeof useOperationalAvailability>;
}

const ProviderBookingContext =
  createContext<ProviderBookingContextType | null>(null);

export function ProviderBookingProvider({ children }: any) {
  const { userRole, userToken, isLoading } = useContext(AuthContext);
  const [clientRequests, setClientRequests] = useState<IncomingBooking[]>([]);
  const requestsRef = useRef(clientRequests);
  requestsRef.current = clientRequests;
  const [workingMode, setWorkingMode] = useState(false);
  const [pickupDetails, setPickupDetails] = useState<PickupDetails | null>(null);
  const [waitingApproval, setWaitingApproval] = useState(false);
  const [waitingServiceApproval, setWaitingServiceApproval] = useState(false);
  const [activeBookingId, _setActiveBookingId] = useState<string | null>(null);
  const [assignmentVerified, setAssignmentVerified] = useState(false);
  const [_otpVerified, _setOtpVerified] = useState(false);
  const [partRequest, setPartRequest] = useState<any>(null);
  const [partsCollected, setPartsCollected] = useState(false);
  const activeIdRef = useRef<string | null>(null);
  const revision = useRef(0);
  const appliedSnapshot = useRef(0);
  const recovery = useRef<ReturnType<typeof createRecoveryRead<{
    offer: IncomingBooking | null | undefined;
    assignment: string | null | undefined;
  }>> | null>(null);
  const session = useRef(userToken);
  session.current = userToken;
  const applyOnlineIntent = useCallback((online: boolean) => {
    setWorkingMode(online);
    if (!online) {
      setClientRequests(previous => previous.filter(offer => offer.recovered));
      void stopBookingSound();
    }
  }, []);
  const availabilityQueue = useRef(Promise.resolve());
  const syncWorkingMode = useCallback((desired?: boolean) => {
    const update = availabilityQueue.current.then(async () => {
      if (!userToken || session.current !== userToken) return;
      const providerId = await AsyncStorage.getItem("providerId");
      if (!providerId || session.current !== userToken) return;
      const key = `providerWorkingMode:${providerId}`;
      const value = desired ?? ((await AsyncStorage.getItem(key)) === "true");
      if (session.current !== userToken) return;
      if (desired === undefined) applyOnlineIntent(value);
      await updateActiveStatus(value, 5000);
      if (session.current !== userToken || desired === undefined) return;
      applyOnlineIntent(value);
      await AsyncStorage.setItem(key, String(value));
    });
    availabilityQueue.current = update.catch(() => {});
    return update;
  }, [applyOnlineIntent, userToken]);
  const operationalAvailability = useOperationalAvailability(
    userRole === UserRole.SINGLE_EMPLOYEE ? userToken : null,
    applyOnlineIntent,
    syncWorkingMode,
  );

  // Persistence Logic for OTP
  const setOtpVerified = async (val: boolean) => {
    _setOtpVerified(val);
    await AsyncStorage.setItem("otpVerified", JSON.stringify(val));
  };

  // Persistence Logic for Booking ID
  const setActiveBookingId = useCallback(async (id: string | null) => {
    if (activeIdRef.current === id) return;
    revision.current++;
    activeIdRef.current = id;
    _setActiveBookingId(id);
    setAssignmentVerified(false);
    if (id) {
      await AsyncStorage.setItem("activeBookingId", id);
    } else {
      _setOtpVerified(false);
      await AsyncStorage.multiRemove(["activeBookingId", "otpVerified"]);
    }
  }, []);

  const resetBookingState = useCallback((matchingId?: string) => {
    if (matchingId && activeIdRef.current !== matchingId) return;
    revision.current++;
    if (activeIdRef.current) {
      void setActiveBookingId(null).catch(() => {});
    } else {
      void AsyncStorage.multiRemove(["activeBookingId", "otpVerified"]).catch(() => {});
    }
    _setOtpVerified(false);
    setPartRequest(null);
    setWaitingApproval(false);
    setWaitingServiceApproval(false);
    setPickupDetails(null);
    setPartsCollected(false);
  }, [setActiveBookingId]);

  // undefined means the server could not confirm the state.
  const reconcileAssignment = useCallback(async (isCurrent: () => boolean, signal: AbortSignal) => {
    const startedAt = revision.current;
    try {
      const booking = await fetchActiveAssignment(signal);
      if (!isCurrent() || startedAt !== revision.current) return;
      appliedSnapshot.current++;
      if (!booking) {
        if (activeIdRef.current) {
          resetBookingState(activeIdRef.current);
        } else {
          void AsyncStorage.multiRemove(["activeBookingId", "otpVerified"]).catch(() => {});
        }
        return null;
      }
      if (activeIdRef.current && activeIdRef.current !== booking._id) {
        resetBookingState(activeIdRef.current);
      }
      void setActiveBookingId(booking._id).catch(() => {});
      setAssignmentVerified(true);
      const verified = booking.status?.toLowerCase() === "in_progress";
      _setOtpVerified(verified);
      void AsyncStorage.setItem("otpVerified", JSON.stringify(verified)).catch(() => {});
      return booking._id;
    } catch {
      return undefined;
    }
  }, [resetBookingState, setActiveBookingId]);

  const refreshBookingRecovery = useCallback(() =>
    recovery.current?.refresh() ?? Promise.resolve(undefined), []);

  useEffect(() => {
    if (isLoading || !userToken || userRole !== UserRole.SINGLE_EMPLOYEE) return;
    const controller = new AbortController();
    const offerDeadline = createRecoveredOfferDeadline();
    const reads = createRecoveryRead(async isCurrent => {
      const current = () => isCurrent() && session.current === userToken;
      let payload: Awaited<ReturnType<typeof fetchRecoverableOffer>> | undefined;
      try {
        payload = await fetchRecoverableOffer(controller.signal);
      } catch {
        // An unavailable endpoint or interrupted read leaves the last offer until its deadline.
      }
      if (!current()) return;
      const assignment = await reconcileAssignment(current, controller.signal);
      if (!current()) return;
      const legacyOffer = requestsRef.current.find(item => !item.recovered);
      if (legacyOffer && (assignment === legacyOffer.id ||
          await isLegacyOfferOpen(legacyOffer.id, controller.signal) === false) && current()) {
        setClientRequests(previous => previous.filter(item => item !== legacyOffer));
      }
      if (!current()) return;
      if (payload === undefined && !assignment) return { offer: undefined, assignment };
      const coords = payload ? (parseCoordinates(payload) || parseCoordinates(payload.address)) : null;
      const expiresAt = payload ? offerDeadline(payload) : null;
      const offer: IncomingBooking | null = payload && expiresAt !== null && !activeIdRef.current ? {
        id: payload.bookingId,
        name: payload.user?.name || payload.user?.fullname || payload.userName || "",
        work: payload.service,
        serviceCategoryName: payload.service,
        address: payload.address,
        cost: payload.totalPrice,
        employeeCount: payload.employeeCount,
        createdAt: payload.createdAt,
        isScheduled: payload.isScheduled,
        scheduleDateTime: payload.scheduleDateTime,
        coordinates: coords ? [coords.longitude, coords.latitude] : undefined,
        expiresAt,
        offerToken: payload.offerToken,
        recovered: true,
        servicerName: payload.servicerName,
        durationInMinutes: payload.durationInMinutes,
        hours: payload.hours ?? payload.hrs ?? payload.durationHours,
        timeSlot: payload.timeSlot ?? payload.slot ?? payload.slotLabel,
        phoneNo: payload.user?.phoneNo || payload.user?.phone || payload.user?.phoneNumber || payload.user?.phoneMasked || payload.userPhone || payload.phoneNo,
        distance: typeof payload.distance === "string" ? payload.distance : undefined,
        distanceMeters: typeof payload.distanceMeters === "number"
          ? payload.distanceMeters
          : typeof payload.distanceKm === "number"
            ? payload.distanceKm * 1000
            : typeof payload.distance === "number"
              ? payload.distance * 1000
              : undefined,
      } : null;
      setClientRequests(previous => {
        const existing = previous.find(item => item.recovered);
        if (existing?.id === offer?.id && existing?.offerToken === offer?.offerToken &&
            existing?.expiresAt === offer?.expiresAt) return previous;
        const legacy = previous.filter(item => !item.recovered && item.id !== offer?.id);
        return offer ? [offer, ...legacy] : legacy;
      });
      return { offer, assignment };
    });
    recovery.current = reads;
    return () => {
      recovery.current = null;
      reads.stop();
      controller.abort();
    };
  }, [isLoading, reconcileAssignment, userRole, userToken]);

  useEffect(() => {
    if (isLoading || userToken) return;
    revision.current++;
    resetBookingState();
    setWorkingMode(false);
    setClientRequests([]);
  }, [isLoading, userToken, resetBookingState]);

  // Load from storage on mount — API is source of truth; AsyncStorage is offline fallback
  useEffect(() => {
    if (!userToken || isLoading) return;
    if (userRole === UserRole.SINGLE_EMPLOYEE) {
      const startedAt = revision.current;
      const applied = appliedSnapshot.current;
      void (async () => {
        const result = (await refreshBookingRecovery())?.assignment;
        if (result !== undefined || session.current !== userToken || startedAt !== revision.current) return;
        const saved = await AsyncStorage.multiGet(["activeBookingId", "otpVerified"]);
        const savedId = saved[0][1];
        if (savedId && session.current === userToken && startedAt === revision.current && applied === appliedSnapshot.current) {
          void setActiveBookingId(savedId).catch(() => {});
          _setOtpVerified(saved[1][1] === "true");
        }
      })().catch(() => {});
      return;
    }
    const loadPersistedBooking = async () => {
      try {
        const [savedId, savedOtp] = await Promise.all([
          AsyncStorage.getItem("activeBookingId"),
          AsyncStorage.getItem("otpVerified"),
        ]);

        if (savedId) {
          await setActiveBookingId(savedId);

          // ✅ Verify booking status and otpVerified against live API rather than trusting stale cache
          try {
            const res = await apiClient.get(`/booking/${savedId}`);
            const job = (res.data as any)?.booking ?? res.data;
            const status: string = job?.status ?? "";
            const normalizedStatus = status.toLowerCase();

            // Clear state if booking is already finished or cancelled
            if (
              normalizedStatus === "completed" ||
              normalizedStatus === "cancelled" ||
              normalizedStatus === "canceled" ||
              normalizedStatus === "rejected"
            ) {
              await setActiveBookingId(null);

              // Check backend for any other ongoing active booking
              try {
                const activeRes = await apiClient.get<{ success: boolean; booking: any }>("/booking/active/servicer");
                if (activeRes.data?.booking?._id) {
                  const activeId = activeRes.data.booking._id;
                  await setActiveBookingId(activeId);
                  const isProgress = (activeRes.data.booking.status || "").toLowerCase() === "in_progress";
                  _setOtpVerified(isProgress);
                  await AsyncStorage.setItem("otpVerified", JSON.stringify(isProgress));
                }
              } catch (activeErr) {}
              return;
            }

            const BOOKING_STATUS = { IN_PROGRESS: "in_progress" } as const;

            const realOtpVerified = normalizedStatus === BOOKING_STATUS.IN_PROGRESS;

            _setOtpVerified(realOtpVerified);
            await AsyncStorage.setItem("otpVerified", JSON.stringify(realOtpVerified));
          } catch (apiErr: any) {
            if (apiErr?.response?.status === 404 || apiErr?.response?.status === 403) {
              await setActiveBookingId(null);
              return;
            }
            // Network offline — fall back to cached value
            if (savedOtp) {
              try {
                _setOtpVerified(JSON.parse(savedOtp));
              } catch (e) {
                console.error("Failed to parse savedOtp", e);
              }
            }
          }
        } else {
          // Check backend for ongoing active booking if storage was empty
          try {
            const res = await apiClient.get<{ success: boolean; booking: any }>("/booking/active/servicer");
            if (res.data?.booking?._id) {
              const activeId = res.data.booking._id;
              await setActiveBookingId(activeId);
              const isProgress = (res.data.booking.status || "").toLowerCase() === "in_progress";
              _setOtpVerified(isProgress);
              await AsyncStorage.setItem("otpVerified", JSON.stringify(isProgress));
            }
          } catch (backendErr) {
            // Offline or no active booking
          }
        }
      } catch (e) {
        console.error("Failed to load booking state", e);
      }
    };
    loadPersistedBooking();
  }, [isLoading, userToken, userRole, refreshBookingRecovery, setActiveBookingId]);
  const addBookingRequest = useCallback((booking: IncomingBooking) => {
    setClientRequests(prev => {
      const existing = prev.find(r => r.id === booking.id);
      if (existing && (!booking.offerToken || existing.offerToken === booking.offerToken)) return prev;
      return [booking, ...prev.filter(r => r.id !== booking.id)];
    });
  }, []);

  const removeBookingRequest = useCallback((bookingId: string, offer?: IncomingBooking) => {
    setClientRequests(prev =>
      prev.filter(r => r.id !== bookingId || (!!offer && r !== offer))
    );
  }, []);

  useEffect(() => {
    const interval = setInterval(() => {
      const now = Date.now();

      setClientRequests(prev => {
        const filtered = prev.filter(job => {
          if (!job.expiresAt) return true;
          return job.expiresAt > now;
        });

        // 🔇 Stop sound when all requests have expired
        if (prev.length > 0 && filtered.length === 0) {
          stopBookingSound();
        }

        return filtered;
      });
    }, 1000);

    return () => clearInterval(interval);
  }, []);



  // useEffect(() => {
  //   if (!activeBookingId) return;

  //   const handleToolRequestCreated = (payload: any) => {
  //     if (payload.bookingId !== activeBookingId) return;

  //     setPartRequest({
  //       requestId: payload.requestId,
  //       totalCost: payload.totalCost,
  //       status: "REQUESTED",
  //     });

  //     setWaitingApproval(true);
  //   };

  //   const handleToolPermissionApproved = (payload: any) => {
  //     if (payload.bookingId !== activeBookingId) return;

  //     setPartRequest((prev: any) =>
  //       prev ? { ...prev, status: "APPROVED_BY_USER" } : prev
  //     );

  //     setWaitingApproval(false);
  //   };

  //   socket.on("tool-request-created", handleToolRequestCreated);
  //   socket.on("tool-permission-approved", handleToolPermissionApproved);

  //   return () => {
  //     socket.off("tool-request-created", handleToolRequestCreated);
  //     socket.off("tool-permission-approved", handleToolPermissionApproved);
  //   };
  // }, [activeBookingId]);

  return (
    <ProviderBookingContext.Provider
      value={{
        clientRequests,
        workingMode,
        setWorkingMode,
        addBookingRequest,
        removeBookingRequest,
        otpVerified: _otpVerified,
        setOtpVerified,
        pickupDetails,
        setPickupDetails,
        waitingApproval,
        setWaitingApproval,
        waitingServiceApproval,
        setWaitingServiceApproval,
        activeBookingId,
        assignmentVerified,
        setActiveBookingId,
        resetBookingState,
        refreshBookingRecovery,
        syncWorkingMode,
        operationalAvailability,
        setPartRequest,
        partRequest,
        partsCollected,
        setPartsCollected,
      }}
    >
      {children}
    </ProviderBookingContext.Provider>
  );
}

export const useProviderBooking = () => {
  const ctx = useContext(ProviderBookingContext);
  if (!ctx) throw new Error("Must use inside ProviderBookingProvider");
  return ctx;
};
