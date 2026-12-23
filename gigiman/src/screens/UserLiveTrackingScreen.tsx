import React, { useEffect, useState, useRef, useCallback } from "react";
import { View, Text, StyleSheet, TouchableOpacity, Linking } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useNavigation, useRoute } from "@react-navigation/native";
import { socket } from "../socket/socket";
import { theme } from "../theme/theme";
import { useLiveTracking } from "../hooks/useLiveTracking";
import { useNavigationState } from "../hooks/useNavigationState";
import { parseCoordinates, getDirectionsUrl } from "@/utils/location";
import {
    getBookingTracking,
    getDirections,
    LatLngPoint,
    ParsedRoutePayload,
    TrafficSegment,
} from "../api/route.api";
import { getHaversineDistance, formatManeuverDistance } from "@/utils/navigation.utils";
import { GoogleStyleNavMap, GoogleStyleNavMapHandle } from "../components/navigation/GoogleStyleNavMap";
import { TurnInstructionBanner } from "../components/navigation/TurnInstructionBanner";
import { NavigationControls } from "../components/navigation/NavigationControls";
import { MapLoadingOverlay } from "../components/navigation/MapLoadingOverlay";

interface ServicerState {
    latitude: number;
    longitude: number;
    heading?: number;
    eta?: string | null;
    distance?: string | null;
    durationSeconds?: number | null;
    isEstimated?: boolean;
    progressPercent?: number;
    isNearDestination?: boolean;
    hasArrived?: boolean;
    currentStep?: any;
    nextStep?: any;
}

const formatArrivalClock = (durationSeconds?: number | null): string | null => {
    if (!durationSeconds || !Number.isFinite(durationSeconds) || durationSeconds <= 0) return null;
    const arrival = new Date(Date.now() + durationSeconds * 1000);
    return arrival.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
};

export const UserLiveTrackingScreen = () => {
    const navigation = useNavigation();
    const route = useRoute();
    const { bookingId } = route.params as { bookingId: string };

    const mapRef = useRef<GoogleStyleNavMapHandle>(null);
    const lastFallbackFetchRef = useRef<{ lat: number; lng: number; at: number } | null>(null);
    const abortRef = useRef<AbortController | null>(null);

    const { navState, fetchingRoute, startNavigation, markArrived } = useNavigationState("GETTING_LOCATION");
    const [socketConnected, setSocketConnected] = useState(socket.connected);
    const [servicerLocation, setServicerLocation] = useState<ServicerState | null>(null);
    const [destination, setDestination] = useState<LatLngPoint | null>(null);
    const [traveledPath, setTraveledPath] = useState<LatLngPoint[]>([]);
    const [routeData, setRouteData] = useState<{
        coordinates: [number, number][];
        trafficSegments: TrafficSegment[];
        alternatives?: ParsedRoutePayload[];
    } | null>(null);
    const [routeError, setRouteError] = useState(false);

    const [isSatellite, setIsSatellite] = useState(false);
    const [followProvider, setFollowProvider] = useState(true);
    const [is3D, setIs3D] = useState(true);
    const [headingUp, setHeadingUp] = useState(false);
    const [mapRotation, setMapRotation] = useState(0);

    const userLocation = useLiveTracking(bookingId, true);

    // Prefer user's live current location for calculation, fallback to booking destination
    const activeTarget = userLocation
        ? { latitude: userLocation.latitude, longitude: userLocation.longitude }
        : destination;

    const localMeters =
        servicerLocation && activeTarget
            ? Math.round(
                  getHaversineDistance(
                      servicerLocation.latitude,
                      servicerLocation.longitude,
                      activeTarget.latitude,
                      activeTarget.longitude
                  )
              )
            : null;
    const localEta =
        localMeters !== null
            ? localMeters < 25
                ? "1 min"
                : `${Math.max(1, Math.round(localMeters / 6.94 / 60))} mins`
            : null;
    const localDistance = localMeters !== null ? formatManeuverDistance(localMeters) : "";

    const eta = servicerLocation?.eta || localEta || "Calculating...";
    const distanceText = servicerLocation?.distance || localDistance;
    const isEstimated = Boolean(!servicerLocation?.eta && localEta) || Boolean(servicerLocation?.isEstimated);
    const arrivalClock = formatArrivalClock(
        servicerLocation?.durationSeconds ?? (localMeters !== null ? Math.max(60, Math.round(localMeters / 6.94)) : null)
    );
    const progressPercent = Math.min(100, Math.max(0, servicerLocation?.progressPercent ?? 0));

    const applyRoutePayload = useCallback(
        (routeObj: any, alts?: ParsedRoutePayload[]) => {
            if (!routeObj) return;
            const coords = routeObj.geometry?.coordinates;
            if (Array.isArray(coords) && coords.length > 0) {
                setRouteError(false);
                setRouteData((prev) => {
                    if (
                        prev &&
                        prev.coordinates.length === coords.length &&
                        prev.coordinates[0]?.[0] === coords[0]?.[0] &&
                        prev.coordinates[0]?.[1] === coords[0]?.[1] &&
                        prev.coordinates[prev.coordinates.length - 1]?.[0] === coords[coords.length - 1]?.[0]
                    ) {
                        return prev;
                    }
                    return {
                        coordinates: coords,
                        trafficSegments: Array.isArray(routeObj.trafficSegments) ? routeObj.trafficSegments : [],
                        alternatives: alts || prev?.alternatives,
                    };
                });
                startNavigation();
            }
        },
        [startNavigation]
    );

    /* ======================================================
       HYDRATE INITIAL TRACKING SNAPSHOT FROM BACKEND
    ====================================================== */
    useEffect(() => {
        if (!bookingId) return;
        const controller = new AbortController();

        getBookingTracking(bookingId, controller.signal).then((snapshot) => {
            if (controller.signal.aborted || !snapshot) return;
            if (snapshot.destination) {
                setDestination({
                    latitude: snapshot.destination.latitude,
                    longitude: snapshot.destination.longitude,
                });
            }
            if (Array.isArray(snapshot.traveledPath) && snapshot.traveledPath.length > 0) {
                setTraveledPath(snapshot.traveledPath);
            }
            if (snapshot.route) {
                applyRoutePayload(snapshot.route);
            }
            if (snapshot.providerLocation) {
                const p = snapshot.providerLocation;
                const display = p.snappedLocation || p;
                setServicerLocation({
                    latitude: display.latitude,
                    longitude: display.longitude,
                    heading: p.heading || 0,
                    eta: p.eta,
                    distance: p.distance,
                    durationSeconds: p.durationSeconds,
                    isEstimated: p.isEstimated,
                    progressPercent: p.progressPercent,
                    isNearDestination: p.isNearDestination,
                    hasArrived: p.hasArrived,
                    currentStep: snapshot.currentStep,
                    nextStep: snapshot.nextStep,
                });
                if (p.hasArrived) markArrived();
            }
        });

        return () => controller.abort();
    }, [bookingId, applyRoutePayload, markArrived]);

    /* ======================================================
       SOCKET LISTENERS + RECONNECTION HANDLING
    ====================================================== */
    useEffect(() => {
        if (!bookingId) return;
        if (!socket.connected) socket.connect();

        const joinRoom = () => {
            setSocketConnected(true);
            socket.emit("join-tracking", { bookingId });
        };

        const handleDisconnect = () => setSocketConnected(false);

        if (socket.connected) joinRoom();

        const handleTrackingState = (data: any) => {
            if (data?.bookingId && String(data.bookingId) !== String(bookingId)) return;
            if (data?.destination?.latitude && data?.destination?.longitude) {
                setDestination({
                    latitude: data.destination.latitude,
                    longitude: data.destination.longitude,
                });
            }
            if (Array.isArray(data?.traveledPath) && data.traveledPath.length > 0) {
                setTraveledPath(data.traveledPath);
            }
            if (data?.route) applyRoutePayload(data.route);
            if (data?.providerLocation) {
                const p = data.providerLocation;
                const display = p.snappedLocation || p;
                setServicerLocation({
                    latitude: display.latitude,
                    longitude: display.longitude,
                    heading: p.heading ?? data.heading ?? 0,
                    eta: p.eta || data.eta,
                    distance: p.distance,
                    durationSeconds: p.durationSeconds,
                    isEstimated: p.isEstimated,
                    progressPercent: p.progressPercent ?? data.progressPercent ?? 0,
                    isNearDestination: p.isNearDestination ?? data.isNearDestination ?? false,
                    hasArrived: p.hasArrived ?? data.hasArrived ?? false,
                    currentStep: p.currentStep || data.currentStep,
                    nextStep: p.nextStep || data.nextStep,
                });
                if (p.hasArrived || data.hasArrived) markArrived();
            }
        };

        const handleLocationUpdate = (data: any) => {
            const isMatch = !data.bookingId || String(data.bookingId) === String(bookingId);
            if (!isMatch) return;

            const coords = parseCoordinates(data.snappedLocation || data);
            if (coords) {
                setServicerLocation((prev) => ({
                    latitude: coords.latitude,
                    longitude: coords.longitude,
                    heading: data.heading ?? prev?.heading ?? 0,
                    eta: data.eta ?? prev?.eta,
                    distance: data.distance ?? prev?.distance,
                    durationSeconds: data.durationSeconds ?? prev?.durationSeconds,
                    isEstimated: data.isEstimated ?? prev?.isEstimated,
                    progressPercent: data.progressPercent ?? prev?.progressPercent ?? 0,
                    isNearDestination: data.isNearDestination ?? prev?.isNearDestination ?? false,
                    hasArrived: data.hasArrived ?? prev?.hasArrived ?? false,
                    currentStep: data.currentStep ?? prev?.currentStep,
                    nextStep: data.nextStep ?? prev?.nextStep,
                }));
                if (data.hasArrived) markArrived();
            }
            if (Array.isArray(data.traveledPath) && data.traveledPath.length > 0) {
                setTraveledPath(data.traveledPath);
            }
        };

        const handleRouteUpdate = (data: any) => {
            if (data?.bookingId && String(data.bookingId) !== String(bookingId)) return;
            if (data?.route) applyRoutePayload(data.route);
            if (data?.currentStep || data?.nextStep) {
                setServicerLocation((prev) =>
                    prev
                        ? {
                              ...prev,
                              currentStep: data.currentStep ?? prev.currentStep,
                              nextStep: data.nextStep ?? prev.nextStep,
                          }
                        : prev
                );
            }
        };

        socket.on("connect", joinRoom);
        socket.on("disconnect", handleDisconnect);
        socket.on("tracking-state", handleTrackingState);
        socket.on("servicer-location-update", handleLocationUpdate);
        socket.on("route-update", handleRouteUpdate);

        return () => {
            socket.off("connect", joinRoom);
            socket.off("disconnect", handleDisconnect);
            socket.off("tracking-state", handleTrackingState);
            socket.off("servicer-location-update", handleLocationUpdate);
            socket.off("route-update", handleRouteUpdate);
        };
    }, [bookingId, applyRoutePayload, markArrived]);

    const fetchRouteNow = useCallback(() => {
        if (!servicerLocation || !activeTarget) return;
        abortRef.current?.abort();
        const controller = new AbortController();
        abortRef.current = controller;
        fetchingRoute();

        getDirections({
            startLat: servicerLocation.latitude,
            startLng: servicerLocation.longitude,
            destLat: activeTarget.latitude,
            destLng: activeTarget.longitude,
            profile: "driving-traffic",
            alternatives: true,
            signal: controller.signal,
        }).then((res) => {
            if (controller.signal.aborted) return;
            if (res) {
                applyRoutePayload(res, res.alternatives);
                setServicerLocation((prevLoc) =>
                    prevLoc
                        ? {
                              ...prevLoc,
                              eta: prevLoc.eta || res.summary?.totalDuration,
                              distance: prevLoc.distance || res.summary?.totalDistance,
                              durationSeconds: prevLoc.durationSeconds ?? res.summary?.totalDurationSeconds,
                              currentStep: prevLoc.currentStep || res.currentStep,
                              nextStep: prevLoc.nextStep || res.nextStep,
                          }
                        : prevLoc
                );
            } else {
                setRouteError(true);
            }
        });
    }, [servicerLocation?.latitude, servicerLocation?.longitude, activeTarget?.latitude, activeTarget?.longitude, fetchingRoute, applyRoutePayload]);

    useEffect(() => {
        if (!servicerLocation || !activeTarget) return;
        const now = Date.now();
        const prev = lastFallbackFetchRef.current;
        if (prev && routeData) {
            const movedServicer = getHaversineDistance(
                prev.lat,
                prev.lng,
                servicerLocation.latitude,
                servicerLocation.longitude
            );
            if (now - prev.at < 15000 && movedServicer < 80) return;
        }
        lastFallbackFetchRef.current = {
            lat: servicerLocation.latitude,
            lng: servicerLocation.longitude,
            at: now,
        };
        fetchRouteNow();
    }, [servicerLocation?.latitude, servicerLocation?.longitude, activeTarget?.latitude, activeTarget?.longitude, routeData, fetchRouteNow]);

    useEffect(() => () => abortRef.current?.abort(), []);

    const openExternalMap = () => {
        if (!servicerLocation) return;
        const url = getDirectionsUrl(
            { latitude: servicerLocation.latitude, longitude: servicerLocation.longitude },
            activeTarget ? { latitude: activeTarget.latitude, longitude: activeTarget.longitude } : null
        );
        if (url) {
            Linking.openURL(url).catch(() => {
                const fallbackUrl = `https://www.google.com/maps/dir/?api=1&destination=${servicerLocation.latitude},${servicerLocation.longitude}`;
                Linking.openURL(fallbackUrl);
            });
        }
    };

    const statusLabel = servicerLocation?.hasArrived
        ? "Arrived"
        : servicerLocation?.isNearDestination
          ? "Arriving soon"
          : servicerLocation
            ? "On the way"
            : "Waiting...";

    return (
        <View style={styles.container}>
            <View style={styles.mapContainer}>
                {/* Render map immediately without blocking on route/GPS load */}
                <GoogleStyleNavMap
                    ref={mapRef}
                    vehicleLocation={servicerLocation}
                    destination={activeTarget}
                    traveledPath={traveledPath}
                    routeCoordinates={routeData?.coordinates}
                    trafficSegments={routeData?.trafficSegments}
                    alternatives={routeData?.alternatives}
                    onFollowModeChange={setFollowProvider}
                    onRotationChange={setMapRotation}
                />

                {/* Top Navigation Instruction Banner */}
                <View style={styles.topOverlay} pointerEvents="box-none">
                    <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backCircleBtn} activeOpacity={0.85}>
                        <Ionicons name="arrow-back" size={22} color="#1E293B" />
                    </TouchableOpacity>
                    <TurnInstructionBanner
                        currentStep={servicerLocation?.currentStep}
                        nextStep={servicerLocation?.nextStep}
                        fallbackTitle="Live Route Tracking"
                    />
                </View>

                <MapLoadingOverlay
                    visible={!socketConnected || navState === "FETCHING_ROUTE" || routeError}
                    message={
                        !socketConnected
                            ? "Reconnecting live updates..."
                            : routeError
                              ? "Route unavailable"
                              : "Finding optimal route..."
                    }
                    onRetry={routeError ? fetchRouteNow : undefined}
                />

                {!followProvider && servicerLocation && (
                    <TouchableOpacity
                        style={styles.recenterPill}
                        onPress={() => {
                            setFollowProvider(true);
                            mapRef.current?.setFollowMode(true);
                        }}
                        activeOpacity={0.85}
                    >
                        <Ionicons name="navigate" size={16} color="#1A73E8" />
                        <Text style={styles.recenterPillText}>Re-center</Text>
                    </TouchableOpacity>
                )}

                <NavigationControls
                    mapRotation={mapRotation}
                    headingUp={headingUp}
                    followMode={followProvider}
                    is3D={is3D}
                    isSatellite={isSatellite}
                    onCompassPress={() => {
                        if (Math.abs(mapRotation) > 2 && !headingUp) {
                            setMapRotation(0);
                            mapRef.current?.resetRotation();
                            return;
                        }
                        const next = !headingUp;
                        setHeadingUp(next);
                        mapRef.current?.setHeadingUpMode(next);
                    }}
                    onFollowPress={() => {
                        setFollowProvider(true);
                        mapRef.current?.setFollowMode(true);
                    }}
                    onFitRoutePress={() => {
                        setFollowProvider(false);
                        mapRef.current?.fitAll();
                    }}
                    onToggle3D={() => {
                        const next = !is3D;
                        setIs3D(next);
                        mapRef.current?.set3DMode(next);
                    }}
                    onToggleLayer={() => {
                        const next = !isSatellite;
                        setIsSatellite(next);
                        mapRef.current?.setMapLayer(next ? "satellite" : "streets");
                    }}
                    onZoomIn={() => mapRef.current?.zoomIn()}
                    onZoomOut={() => mapRef.current?.zoomOut()}
                />
            </View>

            {/* Bottom Information Panel */}
            <View style={styles.bottomSheet}>
                <View style={styles.handle} />

                <View style={styles.etaRow}>
                    <View style={{ flex: 1 }}>
                        <View style={{ flexDirection: "row", alignItems: "baseline", gap: 8 }}>
                            <Text style={styles.etaValue}>
                                {eta}
                                {isEstimated ? " (Est.)" : ""}
                            </Text>
                            {!!distanceText && <Text style={styles.distanceChip}>({distanceText})</Text>}
                        </View>
                        <Text style={styles.etaLabel}>
                            {servicerLocation?.hasArrived
                                ? "Partner has arrived at your location"
                                : arrivalClock
                                  ? `Estimated arrival at ${arrivalClock}`
                                  : "Live route in progress"}
                        </Text>
                    </View>
                    <View
                        style={[
                            styles.statusBadge,
                            servicerLocation?.hasArrived
                                ? { backgroundColor: "#DCFCE7" }
                                : servicerLocation?.isNearDestination
                                  ? { backgroundColor: "#DBEAFE" }
                                  : servicerLocation
                                    ? {}
                                    : { backgroundColor: "#FFF3E0" },
                        ]}
                    >
                        <Text
                            style={[
                                styles.statusText,
                                servicerLocation?.isNearDestination
                                    ? { color: "#1D4ED8" }
                                    : servicerLocation
                                      ? {}
                                      : { color: "#E65100" },
                            ]}
                        >
                            {statusLabel}
                        </Text>
                    </View>
                </View>

                <View style={styles.progressTrack}>
                    <View style={[styles.progressFill, { width: `${progressPercent}%` }]} />
                </View>
                <View style={styles.legendRow}>
                    <View style={styles.legendItem}>
                        <View style={[styles.legendDot, { backgroundColor: "#64748B" }]} />
                        <Text style={styles.legendText}>Traveled</Text>
                    </View>
                    <View style={styles.legendItem}>
                        <View style={[styles.legendDot, { backgroundColor: "#16A34A" }]} />
                        <Text style={styles.legendText}>Clear</Text>
                    </View>
                    <View style={styles.legendItem}>
                        <View style={[styles.legendDot, { backgroundColor: "#F97316" }]} />
                        <Text style={styles.legendText}>Moderate</Text>
                    </View>
                    <View style={styles.legendItem}>
                        <View style={[styles.legendDot, { backgroundColor: "#EF4444" }]} />
                        <Text style={styles.legendText}>Heavy</Text>
                    </View>
                    <Text style={styles.progressPctText}>{progressPercent}%</Text>
                </View>

                <View style={styles.actions}>
                    <TouchableOpacity style={styles.actionBtn} onPress={openExternalMap}>
                        <Ionicons name="navigate-outline" size={20} color="#fff" />
                        <Text style={styles.actionText}>Open Maps</Text>
                    </TouchableOpacity>

                    <TouchableOpacity style={[styles.actionBtn, { backgroundColor: "#16A34A" }]}>
                        <Ionicons name="call-outline" size={20} color="#fff" />
                        <Text style={styles.actionText}>Call</Text>
                    </TouchableOpacity>
                </View>
            </View>
        </View>
    );
};

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: theme.colors.background },
    mapContainer: { flex: 1, position: "relative" },
    topOverlay: {
        position: "absolute",
        top: 46,
        left: 14,
        right: 14,
        flexDirection: "row",
        alignItems: "flex-start",
        gap: 10,
        zIndex: 55,
    },
    backCircleBtn: {
        width: 44,
        height: 44,
        borderRadius: 22,
        backgroundColor: "#FFFFFF",
        justifyContent: "center",
        alignItems: "center",
        elevation: 6,
        shadowColor: "#000",
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: 0.18,
        shadowRadius: 6,
    },
    recenterPill: {
        position: "absolute",
        left: 14,
        bottom: 18,
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        backgroundColor: "#FFFFFF",
        paddingHorizontal: 14,
        paddingVertical: 10,
        borderRadius: 24,
        elevation: 6,
        shadowColor: "#000",
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: 0.2,
        shadowRadius: 5,
        zIndex: 55,
    },
    recenterPillText: { color: "#1A73E8", fontWeight: "700", fontSize: 13 },
    bottomSheet: {
        backgroundColor: "#fff",
        borderTopLeftRadius: 22,
        borderTopRightRadius: 22,
        paddingHorizontal: 20,
        paddingTop: 10,
        paddingBottom: 20,
        elevation: 20,
        shadowColor: "#000",
        shadowOffset: { width: 0, height: -3 },
        shadowOpacity: 0.12,
        shadowRadius: 10,
    },
    handle: {
        width: 40,
        height: 4,
        backgroundColor: "#CBD5E1",
        borderRadius: 2,
        alignSelf: "center",
        marginBottom: 10,
    },
    etaRow: {
        flexDirection: "row",
        justifyContent: "space-between",
        alignItems: "center",
        marginBottom: 10,
    },
    etaLabel: { fontSize: 13, color: "#64748B", marginTop: 2 },
    etaValue: { fontSize: 22, fontWeight: "800", color: "#15803D" },
    distanceChip: { fontSize: 15, fontWeight: "600", color: "#475569" },
    statusBadge: {
        backgroundColor: "#E8F5E9",
        paddingHorizontal: 12,
        paddingVertical: 6,
        borderRadius: 20,
    },
    statusText: { color: "#15803D", fontWeight: "700", fontSize: 12 },
    progressTrack: {
        height: 6,
        backgroundColor: "#E2E8F0",
        borderRadius: 3,
        overflow: "hidden",
    },
    progressFill: {
        height: "100%",
        backgroundColor: "#1A73E8",
        borderRadius: 3,
    },
    legendRow: {
        flexDirection: "row",
        alignItems: "center",
        marginTop: 7,
        marginBottom: 12,
        gap: 10,
    },
    legendItem: { flexDirection: "row", alignItems: "center", gap: 4 },
    legendDot: { width: 8, height: 8, borderRadius: 4 },
    legendText: { fontSize: 11, color: "#64748B", fontWeight: "500" },
    progressPctText: { marginLeft: "auto", fontSize: 11, fontWeight: "700", color: "#1A73E8" },
    actions: { flexDirection: "row", gap: 12 },
    actionBtn: {
        flex: 1,
        backgroundColor: "#1A73E8",
        borderRadius: 12,
        paddingVertical: 13,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: 8,
    },
    actionText: { color: "#fff", fontWeight: "700", fontSize: 15 },
});
