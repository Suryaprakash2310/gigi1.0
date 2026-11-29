import { useContext, useEffect, useRef } from "react";
import { AppState } from "react-native";
import * as Notifications from "expo-notifications";
import { socket } from "@/socket/socket";
import { useProviderBooking } from "@/context/ProviderBookingContext";
import { UserRole } from "@/utils/enums/CommonEnum";
import { AuthContext } from "@/context/AuthContext";
import { useNavigation } from "@react-navigation/native";
import { AppStackParamList } from "@/navigation/EmployeeStack";
import { BottomTabNavigationProp } from "@react-navigation/bottom-tabs";
import { playBookingSound, stopBookingSound } from "@/utils/BookingSoundManager";
import { parseCoordinates } from "@/utils/location";
import { createOfferTracker, getOfferDeadline, isTerminalBooking } from "@/api/soloBooking";

type TabNavProp = BottomTabNavigationProp<AppStackParamList, "BookingStack">;

export default function BookingSocketListener() {
    const {
        addBookingRequest,
        removeBookingRequest,
        workingMode,
        setActiveBookingId,
        activeBookingId,
        assignmentVerified,
        reconcileAssignment,
        resetBookingState,
    } = useProviderBooking();
    const navigation = useNavigation<TabNavProp>();
    const { userRole, userToken } = useContext(AuthContext);

    // ✅ Keep refs in sync so socket handlers always read latest values
    //    without needing to re-subscribe on every workingMode/userRole change.
    const workingModeRef = useRef(workingMode);
    const userRoleRef = useRef(userRole);
    const solo = userRole === UserRole.SINGLE_EMPLOYEE;
    const openedBooking = useRef<string | null>(null);

    useEffect(() => {
        if (!activeBookingId) openedBooking.current = null;
        if (!solo || !assignmentVerified || !activeBookingId || openedBooking.current === activeBookingId) return;
        openedBooking.current = activeBookingId;
        (navigation as any).navigate("EmployeeTabs", {
            screen: "BookingStack",
            params: { screen: "Booking", params: { bookingId: activeBookingId } },
        });
    }, [activeBookingId, assignmentVerified, navigation, solo]);

    useEffect(() => {
        if (!solo || !activeBookingId) return;
        // Admin cancellation is not broadcast to the provider in the current backend.
        const interval = setInterval(() => {
            if (AppState.currentState === "active") void reconcileAssignment();
        }, 15_000);
        return () => clearInterval(interval);
    }, [activeBookingId, reconcileAssignment, solo]);

    useEffect(() => {
        if (!solo || !userToken) return;

        const reconcile = () => { void reconcileAssignment(); };
        const onConnect = reconcile;
        const cancel = (payload: { bookingId?: string }) => {
            if (!payload?.bookingId) return;
            const id = String(payload.bookingId);
            removeBookingRequest(id);
            resetBookingState(id);
            void stopBookingSound();
        };
        const onNotification = (notification: { data?: { bookingId?: string; status?: string }; title?: string }) => {
            if (notification?.data?.bookingId &&
                (isTerminalBooking(notification.data.status) || notification.title === "Booking Cancelled")) reconcile();
        };
        const onNotificationTap = (response: Notifications.NotificationResponse) => {
            if (response.notification.request.content.data?.bookingId) {
                Notifications.clearLastNotificationResponse();
                reconcile();
            }
        };
        const appState = AppState.addEventListener("change", state => {
            if (state === "active") reconcile();
        });
        const response = Notifications.addNotificationResponseReceivedListener(onNotificationTap);
        const lastResponse = Notifications.getLastNotificationResponse();
        if (lastResponse) onNotificationTap(lastResponse);

        socket.on("connect", onConnect);
        socket.on("booking-confirmed", reconcile);
        socket.on("booking-cancelled", cancel);
        socket.on("booking-status-updated", reconcile);
        socket.on("notification", onNotification);
        if (socket.connected) onConnect();

        return () => {
            appState.remove();
            response.remove();
            socket.off("connect", onConnect);
            socket.off("booking-confirmed", reconcile);
            socket.off("booking-cancelled", cancel);
            socket.off("booking-status-updated", reconcile);
            socket.off("notification", onNotification);
        };
    }, [solo, userToken, reconcileAssignment, resetBookingState, removeBookingRequest]);

    useEffect(() => { workingModeRef.current = workingMode; }, [workingMode]);
    useEffect(() => { userRoleRef.current = userRole; }, [userRole]);

    /* ======================================================
       BOOKING REQUEST LISTENERS
       Registered once — reads live values via refs.
     ====================================================== */
    useEffect(() => {
        const registerOffer = createOfferTracker();
        const handleNewBooking = async (payload: any) => {
            if (!workingModeRef.current) return;   // ✅ always fresh
            if (!payload || !payload.bookingId) return;
            if (payload.offerToken != null &&
                (typeof payload.offerToken !== "string" || !payload.offerToken)) return;
            const id = String(payload.bookingId);
            const offerToken = typeof payload.offerToken === "string" ? payload.offerToken : undefined;
            const expiresAt = getOfferDeadline({ ...payload, offerToken });
            if (!expiresAt || !registerOffer(id, expiresAt, offerToken)) return;

            const coords = parseCoordinates(payload);

            addBookingRequest({
                id,
                name: payload.user?.name,
                work: payload.service,
                serviceCategoryName: payload.service,
                cost: payload.totalPrice,
                address: payload.address,
                coordinates: coords ? [coords.longitude, coords.latitude] : (payload.coordinates || payload.location?.coordinates || payload.userLocation?.coordinates),
                employeeCount: payload.employeeCount,
                isScheduled: payload.isScheduled,
                scheduleDateTime: payload.scheduleDateTime,
                createdAt: payload.createdAt,
                expiresAt,
                offerToken,
            });

            await playBookingSound();
        };

        const handleJobAssigned = async (payload: any) => {
            if (!workingModeRef.current) return; // ✅ Guard added
            removeBookingRequest(payload.bookingId);
            await stopBookingSound();
        };

        const handleTeamBooking = async (payload: any) => {
            if (userRoleRef.current !== UserRole.MULTI_EMPLOYEE) return; // ✅ always fresh
            if (!workingModeRef.current) return;                         // ✅ always fresh

            const coords = parseCoordinates(payload);

            addBookingRequest({
                id: payload.bookingId,
                name: payload.user?.name,
                work: payload.service,
                serviceCategoryName: payload.service,
                address: payload.address,
                coordinates: coords ? [coords.longitude, coords.latitude] : (payload.coordinates || payload.location?.coordinates || payload.userLocation?.coordinates),
                employeeCount: payload.employeeCount,
                isTeam: true,
                teamMembers: payload.teamMembers,
                teamId: payload.teamId,
                cost: payload.totalPrice,
                isScheduled: payload.isScheduled,
                scheduleDateTime: payload.scheduleDateTime,
                createdAt: payload.createdAt,
                expiresAt: Date.now() + 50000,
            });

            await playBookingSound();
        };

        const handleBookingConfirmed = async (payload: any) => {
            if (userRoleRef.current === UserRole.SINGLE_EMPLOYEE) return;
            const bookingId = payload?.booking?._id || payload?.bookingId;
            if (!bookingId) return;

            await setActiveBookingId(bookingId);
            await stopBookingSound();

            try {
                (navigation as any).navigate("EmployeeTabs", {
                    screen: "BookingStack",
                    params: {
                        screen: "Booking",
                        params: { bookingId }
                    }
                });
            } catch {
                navigation.navigate("BookingStack", {
                    screen: "Booking",
                    params: { bookingId }
                });
            }
        };

        socket.on("new-booking-request", handleNewBooking);
        socket.on("job-assigned", handleJobAssigned);
        socket.on("team-booking-request", handleTeamBooking);
        socket.on("booking-confirmed", handleBookingConfirmed);

        return () => {
            socket.off("new-booking-request", handleNewBooking);
            socket.off("job-assigned", handleJobAssigned);
            socket.off("team-booking-request", handleTeamBooking);
            socket.off("booking-confirmed", handleBookingConfirmed);
        };
    }, [userToken]);

    /* ======================================================
       LEADER OTP READY
    ====================================================== */
    useEffect(() => {
        const onLeaderOtpReady = async ({ bookingId }: any) => {
            if (userRoleRef.current === UserRole.SINGLE_EMPLOYEE) {
                void reconcileAssignment();
                return;
            }
            await stopBookingSound();

            try {
                (navigation as any).navigate("EmployeeTabs", {
                    screen: "BookingStack",
                    params: {
                        screen: "Booking",
                        params: { bookingId }
                    }
                });
            } catch {
                navigation.navigate("BookingStack", {
                    screen: "Booking",
                    params: { bookingId }
                });
            }
        };

        socket.on("leader-otp-ready", onLeaderOtpReady);

        return () => {
            socket.off("leader-otp-ready", onLeaderOtpReady);
        };
    }, [reconcileAssignment]);

    /* ======================================================
       APP STATE — Stop sound when app goes to background
    ====================================================== */
    useEffect(() => {
        const subscription = AppState.addEventListener("change", async (nextState) => {
            if (nextState !== "active") {
                await stopBookingSound();
            }
        });

        return () => {
            subscription.remove();
        };
    }, []);

    return null;
}
