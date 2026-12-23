import { useEffect, useRef, useState } from "react";
import * as Location from "expo-location";
import { socket } from "@/socket/socket";
import { calculateBearing, getHaversineDistance } from "@/utils/navigation.utils";

export const useLiveTracking = (
    bookingId?: string,
    enabled: boolean = true
) => {
    const lastEmittedRef = useRef<{ lat: number; lng: number; heading: number | null; at: number } | null>(null);
    const activeBookingRef = useRef<string | undefined>(undefined);
    const [currentLocation, setCurrentLocation] = useState<{
        latitude: number;
        longitude: number;
        heading: number | null;
        speed?: number | null;
    } | null>(null);

    useEffect(() => {
        let subscription: Location.LocationSubscription | null = null;
        let isMounted = true;
        activeBookingRef.current = bookingId;

        const startTracking = async () => {
            try {
                const { status } = await Location.requestForegroundPermissionsAsync();
                if (status !== "granted" || !isMounted) return;

                // Seed immediate initial position so UI doesn't wait for first watch tick
                Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced })
                    .then((initial) => {
                        if (!isMounted || !initial?.coords) return;
                        const { latitude, longitude, heading, speed } = initial.coords;
                        setCurrentLocation((prev) => prev || { latitude, longitude, heading, speed });
                    })
                    .catch(() => {});

                subscription = await Location.watchPositionAsync(
                    {
                        accuracy: Location.Accuracy.BestForNavigation,
                        timeInterval: 3000,
                        distanceInterval: 5,
                    },
                    (location) => {
                        if (!isMounted) return;

                        const { latitude, longitude, heading, speed } = location.coords;
                        const now = Date.now();
                        const prev = lastEmittedRef.current;

                        const moved = prev
                            ? getHaversineDistance(prev.lat, prev.lng, latitude, longitude)
                            : Infinity;

                        // Adaptive throttle: skip micro-jitter (< 3m) unless 12s elapsed; faster interval when moving > 5 m/s
                        const minInterval = speed && speed > 5 ? 2000 : 3500;
                        if (prev && now - prev.at < minInterval && moved < 10) {
                            return;
                        }
                        if (prev && now - prev.at < 12000 && moved < 3) {
                            const headDiff =
                                heading != null && prev.heading != null
                                    ? Math.abs(heading - prev.heading)
                                    : 0;
                            if (headDiff < 12) return;
                        }

                        const resolvedHeading =
                            heading != null && Number.isFinite(heading) && heading >= 0
                                ? heading
                                : prev && moved >= 5
                                  ? calculateBearing(prev.lat, prev.lng, latitude, longitude)
                                  : prev?.heading ?? 0;

                        lastEmittedRef.current = { lat: latitude, lng: longitude, heading: resolvedHeading, at: now };
                        setCurrentLocation({ latitude, longitude, heading: resolvedHeading, speed });

                        if (socket.connected && activeBookingRef.current) {
                            socket.emit("send-location", {
                                bookingId: activeBookingRef.current,
                                location: {
                                    latitude,
                                    longitude,
                                    heading: resolvedHeading,
                                    speed,
                                    timestamp: now,
                                },
                            });
                        }
                    }
                );
            } catch (err) {
                // Ignore tracking error
            }
        };

        if (enabled && bookingId) {
            startTracking();
        }

        return () => {
            isMounted = false;

            if (subscription && typeof subscription.remove === "function") {
                try {
                    subscription.remove();
                } catch (err) {
                    // Ignore remove error
                }
            }
        };
    }, [bookingId, enabled]);

    return currentLocation;
};
