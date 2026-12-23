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
import { createOfferTracker, getOfferDeadline, isRecoveryOfferSignal } from "@/api/soloBooking";

type TabNavProp = BottomTabNavigationProp<AppStackParamList, "BookingStack">;

export default function BookingSocketListener() {
    const {
        addBookingRequest,
        removeBookingRequest,
        clientRequests,
        workingMode,
        setActiveBookingId,
        activeBookingId,
        assignmentVerified,
        refreshBookingRecovery,
    } = useProviderBooking();
    const navigation = useNavigation<TabNavProp>();
    const { userRole, userToken } = useContext(AuthContext);

    // ✅ Keep refs in sync so socket handlers always read latest values
    //    without needing to re-subscribe on every workingMode/userRole change.
    const workingModeRef = useRef(workingMode);
    const userRoleRef = useRef(userRole);
    const solo = userRole === UserRole.SINGLE_EMPLOYEE;
    const openedBooking = useRef<string | null>(null);
    const recoveredOffer = clientRequests.find(offer => offer.recovered);
    const hasOffers = clientRequests.length > 0;

    useEffect(() => {
        if (!recoveredOffer) return;
        if (AppState.currentState === "active") void playBookingSound();
        return () => { void stopBookingSound(); };
    }, [recoveredOffer]);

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
        if (!solo || (!activeBookingId && !hasOffers)) return;
        // Admin changes can happen without a Provider socket event.
        const interval = setInterval(() => {
            if (AppState.currentState === "active") void refreshBookingRecovery();
        }, 15_000);
        return () => clearInterval(interval);
    }, [activeBookingId, hasOffers, refreshBookingRecovery, solo]);

    useEffect(() => {
        if (!solo || !userToken) return;

        const reconcile = () => { void refreshBookingRecovery(); };
        const onNotification = (notification: { data?: { bookingId?: string } }) => {
            if (notification?.data?.bookingId) reconcile();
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
        const received = Notifications.addNotificationReceivedListener(notification =>
            onNotification(notification.request.content));
        const lastResponse = Notifications.getLastNotificationResponse();
        if (lastResponse) onNotificationTap(lastResponse);

        socket.on("connect", reconcile);
        socket.on("booking-confirmed", reconcile);
        socket.on("booking-cancelled", reconcile);
        socket.on("booking-status-updated", reconcile);
        socket.on("notification", onNotification);
        return () => {
            appState.remove();
            response.remove();
            received.remove();
            socket.off("connect", reconcile);
            socket.off("booking-confirmed", reconcile);
            socket.off("booking-cancelled", reconcile);
            socket.off("booking-status-updated", reconcile);
            socket.off("notification", onNotification);
        };
    }, [solo, userToken, refreshBookingRecovery]);

    useEffect(() => { workingModeRef.current = workingMode; }, [workingMode]);
    useEffect(() => { userRoleRef.current = userRole; }, [userRole]);

    /* ======================================================
       BOOKING REQUEST LISTENERS
       Registered once — reads live values via refs.
     ====================================================== */
    useEffect(() => {
        const registerOffer = createOfferTracker();
        const handleNewBooking = async (payload: any) => {
            if (userRoleRef.current === UserRole.SINGLE_EMPLOYEE && isRecoveryOfferSignal(payload)) {
                void refreshBookingRecovery();
                return;
            }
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
                name: payload.user?.name || payload.user?.fullname || payload.userName || payload.name || "",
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
                servicerName: payload.servicerName || payload.servicer?.fullname || payload.servicer?.name,
                durationInMinutes: payload.durationInMinutes ?? payload.duration,
                hours: payload.hours ?? payload.hrs ?? payload.durationHours,
                timeSlot: payload.timeSlot ?? payload.slot,
                phoneNo: payload.user?.phoneNo || payload.user?.phone || payload.user?.phoneNumber || payload.user?.phoneMasked || payload.userPhone || payload.phoneNo || payload.phone,
                distance: typeof payload.distance === "string" ? payload.distance : undefined,
                distanceMeters: typeof payload.distanceMeters === "number"
                    ? payload.distanceMeters
                    : typeof payload.distanceKm === "number"
                        ? payload.distanceKm * 1000
                        : typeof payload.distance === "number"
                            ? payload.distance * 1000
                            : undefined,
            });

            await playBookingSound();
        };

        const handleJobAssigned = async (payload: any) => {
            if (userRoleRef.current === UserRole.SINGLE_EMPLOYEE) {
                void refreshBookingRecovery();
                return;
            }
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
                name: payload.user?.name || payload.user?.fullname || payload.userName || payload.name || "",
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
                servicerName: payload.servicerName || payload.servicer?.fullname || payload.servicer?.name,
                durationInMinutes: payload.durationInMinutes ?? payload.duration,
                hours: payload.hours ?? payload.hrs ?? payload.durationHours,
                timeSlot: payload.timeSlot ?? payload.slot,
                phoneNo: payload.user?.phoneNo || payload.user?.phone || payload.user?.phoneNumber || payload.user?.phoneMasked || payload.userPhone || payload.phoneNo || payload.phone,
                distance: typeof payload.distance === "string" ? payload.distance : undefined,
                distanceMeters: typeof payload.distanceMeters === "number"
                    ? payload.distanceMeters
                    : typeof payload.distanceKm === "number"
                        ? payload.distanceKm * 1000
                        : typeof payload.distance === "number"
                            ? payload.distance * 1000
                            : undefined,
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
            void stopBookingSound();
        };
    }, [addBookingRequest, navigation, refreshBookingRecovery, removeBookingRequest, setActiveBookingId, userToken]);

    /* ======================================================
       LEADER OTP READY
    ====================================================== */
    useEffect(() => {
        const onLeaderOtpReady = async ({ bookingId }: any) => {
            if (userRoleRef.current === UserRole.SINGLE_EMPLOYEE) {
                void refreshBookingRecovery();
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
    }, [navigation, refreshBookingRecovery]);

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
