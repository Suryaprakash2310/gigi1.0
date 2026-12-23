import React, { useCallback, useEffect, useRef, useState } from "react";
import { View, Text, Modal, StyleSheet, TouchableOpacity, Linking, ActivityIndicator, ScrollView } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { theme } from "../../theme/theme";
import { parseCoordinates, getDirectionsUrl } from "@/utils/location";
import { NavigationStep, RouteNavigationInfo, getHaversineDistance } from "@/utils/navigation.utils";
import { getDirections, LatLngPoint, ParsedRoutePayload, TrafficSegment } from "@/api/route.api";
import { GoogleStyleNavMap, GoogleStyleNavMapHandle } from "@/components/navigation/GoogleStyleNavMap";
import { NavigationControls } from "@/components/navigation/NavigationControls";
import { TurnInstructionBanner } from "@/components/navigation/TurnInstructionBanner";
import { MapLoadingOverlay } from "@/components/navigation/MapLoadingOverlay";

export type { NavigationStep, RouteNavigationInfo };
export type RouteInfo = RouteNavigationInfo;

interface Location {
    latitude: number;
    longitude: number;
    heading: number;
    eta?: string;
}

interface LiveTrackerModalProps {
    visible: boolean;
    onClose: () => void;
    location: Location | null;
    destination?: { latitude: number; longitude: number };
    mode?: "tracking" | "navigation";
}

const LeafletMapView = ({
    location,
    destination,
    style,
    onRouteUpdated,
    showInMapHud = false,
    controlsBottomOffset = 18,
    hideControls = false,
}: {
    location: Location | null;
    destination?: { latitude: number; longitude: number };
    mode?: string;
    style?: any;
    onRouteUpdated?: (info: RouteNavigationInfo) => void;
    showInMapHud?: boolean;
    controlsBottomOffset?: number;
    hideControls?: boolean;
}) => {
    const mapRef = useRef<GoogleStyleNavMapHandle>(null);
    const lastFetchRef = useRef<{ lat: number; lng: number; at: number } | null>(null);
    const abortRef = useRef<AbortController | null>(null);

    const parsedLoc = parseCoordinates(location);
    const parsedDest = parseCoordinates(destination);

    const [traveledPath, setTraveledPath] = useState<LatLngPoint[]>([]);
    const [routeCoordinates, setRouteCoordinates] = useState<[number, number][]>([]);
    const [trafficSegments, setTrafficSegments] = useState<TrafficSegment[]>([]);
    const [alternatives, setAlternatives] = useState<ParsedRoutePayload[]>([]);
    const [currentStep, setCurrentStep] = useState<any>(null);
    const [nextStep, setNextStep] = useState<any>(null);
    const [loadingRoute, setLoadingRoute] = useState(false);
    const [routeError, setRouteError] = useState(false);

    const [isSatellite, setIsSatellite] = useState(false);
    const [isFollowMode, setIsFollowMode] = useState(true);
    const [is3D, setIs3D] = useState(true);
    const [isHeadingUp, setIsHeadingUp] = useState(false);
    const [mapRotation, setMapRotation] = useState(0);

    // Record local traveled path breadcrumbs ("the part I travel") when moved >= 12m
    useEffect(() => {
        if (!parsedLoc) return;
        setTraveledPath((prev) => {
            const last = prev[prev.length - 1];
            if (!last) return [{ latitude: parsedLoc.latitude, longitude: parsedLoc.longitude }];
            const moved = getHaversineDistance(last.latitude, last.longitude, parsedLoc.latitude, parsedLoc.longitude);
            if (moved < 12) return prev;
            const next = [...prev, { latitude: parsedLoc.latitude, longitude: parsedLoc.longitude }];
            return next.length > 500 ? next.slice(-500) : next;
        });
    }, [parsedLoc?.latitude, parsedLoc?.longitude]);

    const fetchRoute = useCallback(() => {
        if (!parsedLoc || !parsedDest) return;
        abortRef.current?.abort();
        const controller = new AbortController();
        abortRef.current = controller;
        setLoadingRoute(true);
        setRouteError(false);

        getDirections({
            startLat: parsedLoc.latitude,
            startLng: parsedLoc.longitude,
            destLat: parsedDest.latitude,
            destLng: parsedDest.longitude,
            profile: "driving-traffic",
            alternatives: true,
            signal: controller.signal,
        }).then((res) => {
            if (controller.signal.aborted) return;
            setLoadingRoute(false);
            if (!res) {
                setRouteError(true);
                return;
            }
            setRouteCoordinates(res.geometry?.coordinates || []);
            setTrafficSegments(res.trafficSegments || []);
            setAlternatives(res.alternatives || []);
            setCurrentStep(res.currentStep || null);
            setNextStep(res.nextStep || null);

            if (onRouteUpdated) {
                onRouteUpdated({
                    distance: res.summary?.totalDistance || "0 m",
                    duration: res.summary?.totalDuration || "1 min",
                    instruction: res.currentStep?.instruction || "Follow route",
                    keyword: res.currentStep?.keyword || "Go Straight",
                    distanceToTurn: res.currentStep?.distanceText || `In ${res.summary?.totalDistance || "0 m"}`,
                    streetName: res.currentStep?.streetName || "",
                    modifier: res.currentStep?.modifier || "straight",
                    icon: res.currentStep?.icon || "straight",
                    currentStep: res.currentStep,
                    nextStep: res.nextStep,
                    steps: res.steps,
                });
            }
        });
    }, [parsedLoc?.latitude, parsedLoc?.longitude, parsedDest?.latitude, parsedDest?.longitude, onRouteUpdated]);

    useEffect(() => {
        if (!parsedLoc || !parsedDest) return;
        const now = Date.now();
        const prev = lastFetchRef.current;
        if (prev && routeCoordinates.length > 0) {
            const moved = getHaversineDistance(prev.lat, prev.lng, parsedLoc.latitude, parsedLoc.longitude);
            if (now - prev.at < 15000 && moved < 80) return;
        }
        lastFetchRef.current = { lat: parsedLoc.latitude, lng: parsedLoc.longitude, at: now };
        fetchRoute();
    }, [parsedLoc?.latitude, parsedLoc?.longitude, parsedDest?.latitude, parsedDest?.longitude, routeCoordinates.length, fetchRoute]);

    useEffect(() => () => abortRef.current?.abort(), []);

    return (
        <View style={style || { flex: 1 }}>
            <GoogleStyleNavMap
                ref={mapRef}
                vehicleLocation={
                    parsedLoc
                        ? { latitude: parsedLoc.latitude, longitude: parsedLoc.longitude, heading: location?.heading || 0 }
                        : null
                }
                destination={parsedDest ? { latitude: parsedDest.latitude, longitude: parsedDest.longitude } : null}
                traveledPath={traveledPath}
                routeCoordinates={routeCoordinates}
                trafficSegments={trafficSegments}
                alternatives={alternatives}
                onFollowModeChange={setIsFollowMode}
                onRotationChange={setMapRotation}
            />

            {showInMapHud && (
                <View style={styles.inMapHudOverlay} pointerEvents="box-none">
                    <TurnInstructionBanner currentStep={currentStep} nextStep={nextStep} fallbackTitle="Navigation Ready" />
                </View>
            )}

            <MapLoadingOverlay
                visible={loadingRoute || routeError}
                message={routeError ? "Route unavailable" : "Finding optimal route..."}
                onRetry={routeError ? fetchRoute : undefined}
            />

            {!hideControls && (
            <NavigationControls
                bottomOffset={controlsBottomOffset}
                mapRotation={mapRotation}
                headingUp={isHeadingUp}
                followMode={isFollowMode}
                is3D={is3D}
                isSatellite={isSatellite}
                onCompassPress={() => {
                    if (Math.abs(mapRotation) > 2 && !isHeadingUp) {
                        setMapRotation(0);
                        mapRef.current?.resetRotation();
                        return;
                    }
                    const next = !isHeadingUp;
                    setIsHeadingUp(next);
                    mapRef.current?.setHeadingUpMode(next);
                }}
                onFollowPress={() => {
                    setIsFollowMode(true);
                    mapRef.current?.setFollowMode(true);
                }}
                onFitRoutePress={() => {
                    setIsFollowMode(false);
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
            )}
        </View>
    );
};

export const EmbeddedTrackingMap = ({
    location,
    destination,
    height,
    style,
    isFullScreen = false,
    onRouteUpdated,
    showInMapHud = false,
    controlsBottomOffset = 18,
    hideControls = false,
}: {
    location: Location | null;
    destination?: { latitude: number; longitude: number };
    height?: number | string;
    style?: any;
    isFullScreen?: boolean;
    onRouteUpdated?: (info: RouteNavigationInfo) => void;
    showInMapHud?: boolean;
    controlsBottomOffset?: number;
    hideControls?: boolean;
}) => {
    return (
        <View
            style={[
                isFullScreen
                    ? { flex: 1, width: "100%" }
                    : { height: height || 320, borderRadius: 20, overflow: "hidden", backgroundColor: "#E2E8F0", marginVertical: 8 },
                style,
            ]}
        >
            <LeafletMapView
                location={location}
                destination={destination}
                mode="navigation"
                style={{ flex: 1 }}
                onRouteUpdated={onRouteUpdated}
                showInMapHud={showInMapHud}
                controlsBottomOffset={controlsBottomOffset}
                hideControls={hideControls}
            />
        </View>
    );
};

export const LiveTrackerModal = ({ visible, onClose, location, destination, mode = "tracking" }: LiveTrackerModalProps) => {
    const parsedLoc = parseCoordinates(location);
    const parsedDest = parseCoordinates(destination);
    const targetCoord = parsedDest || parsedLoc;
    const [routeInfo, setRouteInfo] = useState<RouteNavigationInfo | null>(null);
    const [showAllSteps, setShowAllSteps] = useState(false);

    const openExternalMap = () => {
        if (!targetCoord) return;
        const url = getDirectionsUrl(targetCoord, parsedLoc);
        if (url) {
            Linking.openURL(url).catch(() => {
                const fallbackUrl = `https://www.google.com/maps/dir/?api=1&destination=${targetCoord.latitude},${targetCoord.longitude}`;
                Linking.openURL(fallbackUrl);
            });
        }
    };

    const getTurnIcon = (modifier?: string, type?: string) => {
        const mod = (modifier || "").toLowerCase();
        const typ = (type || "").toLowerCase();
        if (typ === "arrive") return "flag";
        if (mod === "uturn") return "refresh";
        if (mod.includes("left")) return "arrow-undo";
        if (mod.includes("right")) return "arrow-redo";
        return "arrow-up";
    };

    return (
        <Modal visible={visible} animationType="slide" presentationStyle="pageSheet">
            <View style={styles.container}>
                <View style={styles.header}>
                    <Text style={styles.title}>Live Navigation & Tracking</Text>
                    <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
                        <Ionicons name="close" size={24} color="#000" />
                    </TouchableOpacity>
                </View>

                {routeInfo ? (
                    <View style={styles.navHudCard}>
                        <View style={styles.hudHeaderRow}>
                            <View style={styles.maneuverIconBox}>
                                <Ionicons
                                    name={getTurnIcon(routeInfo.modifier, routeInfo.currentStep?.type) as any}
                                    size={24}
                                    color="#FFFFFF"
                                />
                            </View>

                            <View style={{ flex: 1 }}>
                                <View style={{ flexDirection: "row", alignItems: "baseline", gap: 6 }}>
                                    <Text style={styles.maneuverDistance}>{routeInfo.distanceToTurn || "In route"}</Text>
                                    <Text style={styles.maneuverKeyword}>{routeInfo.keyword || "Go Straight"}</Text>
                                </View>
                                <Text style={styles.maneuverStreet} numberOfLines={1}>
                                    {routeInfo.streetName ? `onto ${routeInfo.streetName}` : routeInfo.instruction}
                                </Text>
                            </View>

                            <View style={styles.etaBadge}>
                                <Text style={styles.etaText}>{routeInfo.duration}</Text>
                                <Text style={styles.etaSubText}>{routeInfo.distance}</Text>
                            </View>
                        </View>

                        {routeInfo.steps && routeInfo.steps.length > 0 && (
                            <TouchableOpacity
                                style={styles.stepsToggleRow}
                                onPress={() => setShowAllSteps(!showAllSteps)}
                                activeOpacity={0.8}
                            >
                                <Text style={styles.stepsToggleText}>
                                    {showAllSteps ? "Hide Turns" : `View All Turns (${routeInfo.steps.length})`}
                                </Text>
                                <Ionicons name={showAllSteps ? "chevron-up" : "chevron-down"} size={16} color="#0D9488" />
                            </TouchableOpacity>
                        )}

                        {showAllSteps && routeInfo.steps && (
                            <ScrollView style={styles.stepsScrollList} nestedScrollEnabled={true}>
                                {routeInfo.steps.map((step, idx) => (
                                    <View key={idx} style={styles.stepItemRow}>
                                        <View style={styles.stepSmallIcon}>
                                            <Ionicons name={getTurnIcon(step.modifier, step.type) as any} size={16} color="#0D9488" />
                                        </View>
                                        <View style={{ flex: 1 }}>
                                            <Text style={styles.stepItemKeyword}>
                                                {step.distanceText} • <Text style={{ color: theme.colors.primary, fontWeight: "700" }}>{step.keyword}</Text>
                                            </Text>
                                            <Text style={styles.stepItemStreet} numberOfLines={1}>
                                                {step.streetName || step.instruction}
                                            </Text>
                                        </View>
                                    </View>
                                ))}
                            </ScrollView>
                        )}
                    </View>
                ) : (
                    <View style={styles.infoCard}>
                        <View style={styles.infoRow}>
                            <ActivityIndicator size="small" color={theme.colors.primary} />
                            <Text style={styles.infoText}>Calculating Driving Route...</Text>
                        </View>
                    </View>
                )}

                <View style={styles.mapContainer}>
                    <LeafletMapView
                        location={location}
                        destination={destination}
                        mode={mode}
                        style={styles.webview}
                        onRouteUpdated={setRouteInfo}
                    />
                </View>

                <View style={styles.footer}>
                    <TouchableOpacity style={styles.fullMapBtn} onPress={openExternalMap}>
                        <Text style={styles.btnText}>Open External GPS App</Text>
                    </TouchableOpacity>
                </View>
            </View>
        </Modal>
    );
};

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: "#fff" },
    header: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", padding: 16, borderBottomWidth: 1, borderBottomColor: "#eee" },
    title: { fontSize: 18, fontWeight: "700", color: "#0F172A" },
    closeBtn: { padding: 8 },
    inMapHudOverlay: { position: "absolute", top: 14, left: 14, right: 14, zIndex: 55 },
    infoCard: { padding: 16, backgroundColor: "#F8FAFC", margin: 16, borderRadius: 12, borderLeftWidth: 4, borderLeftColor: theme.colors.primary, elevation: 2 },
    infoRow: { flexDirection: "row", alignItems: "center" },
    infoText: { marginLeft: 10, fontSize: 16, fontWeight: "500", color: "#334155" },
    mapContainer: { flex: 1, width: "100%" },
    webview: { flex: 1 },
    footer: { padding: 16, borderTopWidth: 1, borderTopColor: "#eee" },
    fullMapBtn: { backgroundColor: theme.colors.primary, padding: 14, borderRadius: 12, alignItems: "center" },
    btnText: { color: "#fff", fontSize: 16, fontWeight: "600" },
    navHudCard: {
        backgroundColor: "#0F172A",
        marginHorizontal: 16,
        marginTop: 12,
        marginBottom: 8,
        borderRadius: 16,
        padding: 14,
        shadowColor: "#000",
        shadowOpacity: 0.25,
        shadowOffset: { width: 0, height: 4 },
        shadowRadius: 10,
        elevation: 6,
    },
    hudHeaderRow: { flexDirection: "row", alignItems: "center", gap: 12 },
    maneuverIconBox: {
        width: 44,
        height: 44,
        borderRadius: 12,
        backgroundColor: "#0D9488",
        alignItems: "center",
        justifyContent: "center",
        elevation: 4,
    },
    maneuverDistance: { fontSize: 18, fontWeight: "800", color: "#2DD4BF" },
    maneuverKeyword: { fontSize: 15, fontWeight: "700", color: "#FFFFFF" },
    maneuverStreet: { fontSize: 13, color: "#94A3B8", marginTop: 2 },
    etaBadge: { alignItems: "flex-end", justifyContent: "center" },
    etaText: { fontSize: 15, fontWeight: "700", color: "#FFFFFF" },
    etaSubText: { fontSize: 12, color: "#2DD4BF", fontWeight: "500" },
    stepsToggleRow: {
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        marginTop: 10,
        paddingTop: 8,
        borderTopWidth: 1,
        borderTopColor: "rgba(255, 255, 255, 0.1)",
        gap: 4,
    },
    stepsToggleText: { color: "#2DD4BF", fontSize: 12, fontWeight: "600" },
    stepsScrollList: { maxHeight: 180, marginTop: 8 },
    stepItemRow: {
        flexDirection: "row",
        alignItems: "center",
        paddingVertical: 6,
        gap: 10,
        borderBottomWidth: 0.5,
        borderBottomColor: "rgba(255, 255, 255, 0.08)",
    },
    stepSmallIcon: {
        width: 28,
        height: 28,
        borderRadius: 8,
        backgroundColor: "rgba(13, 148, 136, 0.2)",
        alignItems: "center",
        justifyContent: "center",
    },
    stepItemKeyword: { fontSize: 13, fontWeight: "600", color: "#FFFFFF" },
    stepItemStreet: { fontSize: 12, color: "#94A3B8", marginTop: 1 },
});
