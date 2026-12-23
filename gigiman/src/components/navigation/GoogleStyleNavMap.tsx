import React, { useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { View, StyleSheet } from 'react-native';
import { WebView } from 'react-native-webview';
import { LatLngPoint, ParsedRoutePayload, TrafficSegment } from '@/api/route.api';

export interface GoogleStyleNavMapHandle {
  zoomIn: () => void;
  zoomOut: () => void;
  fitAll: () => void;
  setFollowMode: (val: boolean) => void;
  set3DMode: (val: boolean) => void;
  setHeadingUpMode: (val: boolean) => void;
  resetRotation: () => void;
  setMapLayer: (mode: 'streets' | 'satellite') => void;
  setVoiceEnabled: (val: boolean) => void;
}

interface GoogleStyleNavMapProps {
  vehicleLocation: { latitude: number; longitude: number; heading?: number } | null;
  destination: LatLngPoint | null;
  traveledPath?: LatLngPoint[];
  routeCoordinates?: [number, number][];
  trafficSegments?: TrafficSegment[];
  alternatives?: ParsedRoutePayload[];
  onFollowModeChange?: (following: boolean) => void;
  onRotationChange?: (rotationDeg: number) => void;
  onWebViewReady?: () => void;
  style?: any;
}

export const GoogleStyleNavMap = React.forwardRef<GoogleStyleNavMapHandle, GoogleStyleNavMapProps>(
  (
    {
      vehicleLocation,
      destination,
      traveledPath,
      routeCoordinates,
      trafficSegments,
      alternatives,
      onFollowModeChange,
      onRotationChange,
      onWebViewReady,
      style,
    },
    ref
  ) => {
    const webViewRef = useRef<WebView>(null);
    const [webReady, setWebReady] = useState(false);

    useImperativeHandle(ref, () => ({
      zoomIn: () => webViewRef.current?.injectJavaScript('if(window.zoomIn) window.zoomIn(); true;'),
      zoomOut: () => webViewRef.current?.injectJavaScript('if(window.zoomOut) window.zoomOut(); true;'),
      fitAll: () => webViewRef.current?.injectJavaScript('if(window.fitAll) window.fitAll(); true;'),
      setFollowMode: (val) =>
        webViewRef.current?.injectJavaScript(`if(window.setFollowMode) window.setFollowMode(${!!val}); true;`),
      set3DMode: (val) =>
        webViewRef.current?.injectJavaScript(`if(window.set3DMode) window.set3DMode(${!!val}); true;`),
      setHeadingUpMode: (val) =>
        webViewRef.current?.injectJavaScript(`if(window.setHeadingUpMode) window.setHeadingUpMode(${!!val}); true;`),
      resetRotation: () =>
        webViewRef.current?.injectJavaScript('if(window.resetMapRotation) window.resetMapRotation(); true;'),
      setMapLayer: (mode) =>
        webViewRef.current?.injectJavaScript(`if(window.setMapLayer) window.setMapLayer('${mode}'); true;`),
      setVoiceEnabled: (val) =>
        webViewRef.current?.injectJavaScript(`if(window.setVoiceEnabled) window.setVoiceEnabled(${!!val}); true;`),
    }));

    const mapHtml = useMemo(() => {
      const initLat = vehicleLocation?.latitude || destination?.latitude || 20.5937;
      const initLng = vehicleLocation?.longitude || destination?.longitude || 78.9629;
      const initZoom = vehicleLocation || destination ? 16 : 5;

      return `
      <!DOCTYPE html>
      <html>
        <head>
          <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
          <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
          <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
          <style>
            * { box-sizing: border-box; }
            body { margin: 0; padding: 0; height: 100vh; width: 100vw; overflow: hidden; background: #E5E7EB; }
            #map-tilt-stage {
              height: 100%;
              width: 100%;
              transition: transform 0.55s cubic-bezier(0.22, 1, 0.36, 1);
              transform-origin: 50% 65%;
            }
            #map-tilt-stage.nav-tilted {
              transform: perspective(900px) rotateX(24deg) scale(1.14);
            }
            #map-rotate-stage {
              height: 136%;
              width: 136%;
              margin-left: -18%;
              margin-top: -18%;
              transition: transform 0.2s ease-out;
              transform-origin: 50% 50%;
            }
            #map-rotate-stage.rotating { transition: none; }
            #map { height: 100%; width: 100%; }
            @keyframes gmap-pulse {
              0% { transform: scale(0.75); opacity: 0.85; }
              70% { transform: scale(1.75); opacity: 0; }
              100% { transform: scale(1.75); opacity: 0; }
            }
            .gmap-pulse { animation: gmap-pulse 2s infinite ease-out; }
          </style>
        </head>
        <body>
          <div id="map-tilt-stage">
            <div id="map-rotate-stage">
              <div id="map"></div>
            </div>
          </div>
          <script>
            var map = L.map('map', { zoomControl: false, attributionControl: false }).setView([${initLat}, ${initLng}], ${initZoom});
            map.createPane('altRoutePane');
            map.getPane('altRoutePane').style.zIndex = 430;
            map.createPane('traveledPane');
            map.getPane('traveledPane').style.zIndex = 440;
            map.createPane('routePane');
            map.getPane('routePane').style.zIndex = 450;

            var streetsLayer = L.tileLayer(${JSON.stringify(
              process.env.EXPO_PUBLIC_MAPBOX_TOKEN
                ? `https://api.mapbox.com/styles/v1/mapbox/streets-v12/tiles/256/{z}/{x}/{y}@2x?access_token=${process.env.EXPO_PUBLIC_MAPBOX_TOKEN}`
                : 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'
            )}, {
              maxZoom: 20,
              tileSize: 256
            });
            var satelliteLayer = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
              maxZoom: 20
            });
            streetsLayer.addTo(map);

            window.setMapLayer = function(mode) {
              if (mode === 'satellite') {
                if (map.hasLayer(streetsLayer)) map.removeLayer(streetsLayer);
                if (!map.hasLayer(satelliteLayer)) satelliteLayer.addTo(map);
              } else {
                if (map.hasLayer(satelliteLayer)) map.removeLayer(satelliteLayer);
                if (!map.hasLayer(streetsLayer)) streetsLayer.addTo(map);
              }
            };

            var destIcon = L.divIcon({
              html: '<div id="dest-pin-upright" style="display:flex;flex-direction:column;align-items:center;transition:transform 0.2s ease-out;">' +
                    '<div style="width:36px;height:36px;background:#EA4335;border-radius:50% 50% 50% 0;transform:rotate(-45deg);border:3px solid #fff;box-shadow:0 6px 14px rgba(0,0,0,0.4);display:flex;align-items:center;justify-content:center;">' +
                    '<div style="width:12px;height:12px;background:#fff;border-radius:50%;"></div>' +
                    '</div>' +
                    '<div style="width:14px;height:5px;background:rgba(0,0,0,0.28);border-radius:50%;margin-top:2px;"></div>' +
                    '</div>',
              iconSize: [36, 44],
              iconAnchor: [18, 40],
              className: ''
            });

            var vehicleIcon = L.divIcon({
              html: '<div style="position:relative;width:54px;height:54px;display:flex;align-items:center;justify-content:center;">' +
                    '<div class="gmap-pulse" style="position:absolute;width:50px;height:50px;border-radius:50%;background:rgba(26,115,232,0.35);"></div>' +
                    '<div id="nav-arrow-puck" style="width:42px;height:42px;border-radius:50%;background:linear-gradient(135deg,#2563EB,#1D4ED8);border:3.5px solid #FFFFFF;box-shadow:0 6px 16px rgba(29,78,216,0.55);display:flex;align-items:center;justify-content:center;">' +
                    '<svg width="22" height="22" viewBox="0 0 24 24" fill="#FFFFFF"><path d="M12 2L4.5 20.29l.71.71L12 18l6.79 3 .71-.71z"/></svg>' +
                    '</div></div>',
              iconSize: [54, 54],
              iconAnchor: [27, 27],
              className: ''
            });

            var destMarker = null;
            var vehicleMarker = null;
            var traveledLayers = [];
            var routeLayers = [];
            var altRouteLayers = [];
            var hasFittedInitial = false;
            var followMode = true;
            var is3DMode = true;
            var headingUpMode = false;
            var mapRotationDeg = 0;
            var isProgrammaticMove = false;
            var animFrameId = null;
            var curLat = null, curLng = null, curHeading = 0;

            var CONGESTION_COLORS = {
              low: '#16A34A',
              moderate: '#F97316',
              heavy: '#EF4444',
              severe: '#991B1B',
              unknown: '#1A73E8'
            };

            function updateTiltClass() {
              var stage = document.getElementById('map-tilt-stage');
              if (!stage) return;
              if (is3DMode && followMode && vehicleMarker) {
                stage.classList.add('nav-tilted');
              } else {
                stage.classList.remove('nav-tilted');
              }
            }

            function applyMapRotation(deg, immediate) {
              mapRotationDeg = ((deg % 360) + 360) % 360;
              var rotStage = document.getElementById('map-rotate-stage');
              if (rotStage) {
                if (immediate) rotStage.classList.add('rotating');
                else rotStage.classList.remove('rotating');
                rotStage.style.transform = 'rotate(' + mapRotationDeg + 'deg)';
              }
              var destPin = document.getElementById('dest-pin-upright');
              if (destPin) {
                destPin.style.transform = 'rotate(' + (-mapRotationDeg) + 'deg)';
              }
              if (window.ReactNativeWebView) {
                window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'mapRotationChanged', rotation: Math.round(mapRotationDeg) }));
              }
            }

            var gestureStartAngle = null;
            var gestureBaseRotation = 0;
            function getTouchAngle(t1, t2) {
              return Math.atan2(t2.clientY - t1.clientY, t2.clientX - t1.clientX) * 180 / Math.PI;
            }
            var mapEl = document.getElementById('map');
            mapEl.addEventListener('touchstart', function(e) {
              if (e.touches && e.touches.length === 2) {
                gestureStartAngle = getTouchAngle(e.touches[0], e.touches[1]);
                gestureBaseRotation = mapRotationDeg;
                headingUpMode = false;
              }
            }, { passive: true });
            mapEl.addEventListener('touchmove', function(e) {
              if (e.touches && e.touches.length === 2 && gestureStartAngle !== null) {
                var angle = getTouchAngle(e.touches[0], e.touches[1]);
                applyMapRotation(gestureBaseRotation + (angle - gestureStartAngle), true);
              }
            }, { passive: true });
            mapEl.addEventListener('touchend', function(e) {
              if (!e.touches || e.touches.length < 2) {
                gestureStartAngle = null;
                var rotStage = document.getElementById('map-rotate-stage');
                if (rotStage) rotStage.classList.remove('rotating');
              }
            }, { passive: true });

            map.on('dragstart', function() {
              if (isProgrammaticMove) return;
              if (followMode) {
                followMode = false;
                updateTiltClass();
                if (window.ReactNativeWebView) {
                  window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'followModeChanged', following: false }));
                }
              }
            });

            function centerOnVehicle(lat, lng) {
              isProgrammaticMove = true;
              map.setView([lat, lng], Math.max(map.getZoom(), 17), { animate: true, duration: 0.45 });
              // Slight downward camera offset in 3D mode keeps vehicle in lower-middle & upcoming road visible
              if (is3DMode) {
                map.panBy([0, -55], { animate: true, duration: 0.35 });
              }
              setTimeout(function() { isProgrammaticMove = false; }, 500);
            }

            window.setFollowMode = function(val) {
              followMode = !!val;
              updateTiltClass();
              if (followMode && vehicleMarker) {
                var ll = vehicleMarker.getLatLng();
                centerOnVehicle(ll.lat, ll.lng);
              }
            };

            window.set3DMode = function(val) {
              is3DMode = !!val;
              updateTiltClass();
            };

            window.setHeadingUpMode = function(val) {
              headingUpMode = !!val;
              if (headingUpMode) {
                applyMapRotation(-curHeading, false);
              } else {
                applyMapRotation(0, false);
              }
            };

            window.resetMapRotation = function() {
              headingUpMode = false;
              applyMapRotation(0, false);
            };

            window.zoomIn = function() { map.zoomIn(); };
            window.zoomOut = function() { map.zoomOut(); };

            window.fitAll = function() {
              followMode = false;
              updateTiltClass();
              var items = [];
              if (destMarker) items.push(destMarker);
              if (vehicleMarker) items.push(vehicleMarker);
              traveledLayers.forEach(function(l) { items.push(l); });
              routeLayers.forEach(function(l) { items.push(l); });
              if (items.length > 0) {
                var group = new L.featureGroup(items);
                isProgrammaticMove = true;
                map.fitBounds(group.getBounds().pad(0.22));
                setTimeout(function() { isProgrammaticMove = false; }, 450);
              }
            };

            window.updateDestination = function(lat, lng) {
              if (!lat || !lng) return;
              var ll = new L.LatLng(lat, lng);
              if (!destMarker) {
                destMarker = L.marker(ll, { icon: destIcon, zIndexOffset: 500 }).addTo(map);
              } else {
                destMarker.setLatLng(ll);
              }
            };

            function applyHeading(deg) {
              var puck = document.getElementById('nav-arrow-puck');
              if (puck) puck.style.transform = 'rotate(' + deg + 'deg)';
            }

            window.updateVehicleLocation = function(lat, lng, heading) {
              if (!lat || !lng) return;
              var targetHeading = (heading !== undefined && heading !== null) ? Number(heading) : curHeading;

              if (!vehicleMarker) {
                curLat = lat;
                curLng = lng;
                curHeading = targetHeading;
                vehicleMarker = L.marker([lat, lng], { icon: vehicleIcon, zIndexOffset: 1000 }).addTo(map);
                applyHeading(curHeading);
                updateTiltClass();
                if (!hasFittedInitial) {
                  hasFittedInitial = true;
                  if (destMarker || routeLayers.length > 0) {
                    window.fitAll();
                    setTimeout(function() {
                      if (followMode && vehicleMarker) {
                        var ll = vehicleMarker.getLatLng();
                        centerOnVehicle(ll.lat, ll.lng);
                        updateTiltClass();
                      }
                    }, 1300);
                  } else {
                    centerOnVehicle(lat, lng);
                  }
                }
                return;
              }

              if (animFrameId) cancelAnimationFrame(animFrameId);
              var startLat = curLat !== null ? curLat : lat;
              var startLng = curLng !== null ? curLng : lng;
              var startHead = curHeading;
              var headDelta = ((targetHeading - startHead + 540) % 360) - 180;
              if (Math.abs(headDelta) < 4) headDelta = 0;

              var startTime = performance.now();
              var duration = 620;

              function step(now) {
                var t = Math.min(1, (now - startTime) / duration);
                var ease = 1 - Math.pow(1 - t, 3);
                curLat = startLat + (lat - startLat) * ease;
                curLng = startLng + (lng - startLng) * ease;
                curHeading = (startHead + headDelta * ease + 360) % 360;

                vehicleMarker.setLatLng([curLat, curLng]);
                applyHeading(curHeading);
                if (headingUpMode) {
                  applyMapRotation(-curHeading, false);
                }

                if (t < 1) {
                  animFrameId = requestAnimationFrame(step);
                } else {
                  animFrameId = null;
                  if (followMode) {
                    centerOnVehicle(curLat, curLng);
                  }
                }
              }
              animFrameId = requestAnimationFrame(step);
            };

            window.updateTraveledPath = function(points) {
              if (!Array.isArray(points) || points.length < 2) return;
              var latLngs = points.map(function(p) { return [p.latitude, p.longitude]; });
              var newLayers = [
                L.polyline(latLngs, {
                  pane: 'traveledPane', color: '#FFFFFF', weight: 9, opacity: 0.85, lineCap: 'round', lineJoin: 'round'
                }).addTo(map),
                L.polyline(latLngs, {
                  pane: 'traveledPane', color: '#64748B', weight: 6, opacity: 0.9, dashArray: '8, 8', lineCap: 'round', lineJoin: 'round'
                }).addTo(map)
              ];
              traveledLayers.forEach(function(l) { map.removeLayer(l); });
              traveledLayers = newLayers;
            };

            window.updateRoute = function(payload) {
              if (!payload) return;
              var coords = payload.coordinates || [];
              var segments = payload.trafficSegments || [];
              var alts = payload.alternatives || [];

              var newAltLayers = [];
              alts.forEach(function(alt) {
                var aCoords = alt && alt.geometry && alt.geometry.coordinates;
                if (Array.isArray(aCoords) && aCoords.length >= 2) {
                  var aLatLngs = aCoords.map(function(c) { return [c[1], c[0]]; });
                  newAltLayers.push(L.polyline(aLatLngs, {
                    pane: 'altRoutePane', color: '#94A3B8', weight: 7, opacity: 0.7, lineCap: 'round', lineJoin: 'round'
                  }).addTo(map));
                }
              });
              altRouteLayers.forEach(function(l) { map.removeLayer(l); });
              altRouteLayers = newAltLayers;

              if (coords.length < 2) return;
              var fullLatLngs = coords.map(function(c) { return [c[1], c[0]]; });
              var newLayers = [
                L.polyline(fullLatLngs, {
                  pane: 'routePane', color: '#0F172A', weight: 16, opacity: 0.34, lineCap: 'round', lineJoin: 'round'
                }).addTo(map),
                L.polyline(fullLatLngs, {
                  pane: 'routePane', color: '#FFFFFF', weight: 13, opacity: 0.92, lineCap: 'round', lineJoin: 'round'
                }).addTo(map)
              ];

              if (segments.length > 0) {
                segments.forEach(function(seg) {
                  if (!seg.coordinates || seg.coordinates.length < 2) return;
                  var segLatLngs = seg.coordinates.map(function(pt) { return [pt.latitude, pt.longitude]; });
                  var color = CONGESTION_COLORS[seg.congestion] || '#1A73E8';
                  newLayers.push(L.polyline(segLatLngs, {
                    pane: 'routePane', color: color, weight: 10.5, opacity: 0.98, lineCap: 'round', lineJoin: 'round'
                  }).addTo(map));
                });
              } else {
                newLayers.push(L.polyline(fullLatLngs, {
                  pane: 'routePane', color: '#1A73E8', weight: 10.5, opacity: 0.98, lineCap: 'round', lineJoin: 'round'
                }).addTo(map));
              }

              routeLayers.forEach(function(l) { map.removeLayer(l); });
              routeLayers = newLayers;

              if (!hasFittedInitial) {
                hasFittedInitial = true;
                window.fitAll();
              }
            };
          </script>
        </body>
      </html>
      `;
    }, []);

    useEffect(() => {
      if (!webReady || !webViewRef.current || !destination) return;
      webViewRef.current.injectJavaScript(
        `if(window.updateDestination) window.updateDestination(${destination.latitude}, ${destination.longitude}); true;`
      );
    }, [webReady, destination?.latitude, destination?.longitude]);

    useEffect(() => {
      if (!webReady || !webViewRef.current || !vehicleLocation) return;
      webViewRef.current.injectJavaScript(
        `if(window.updateVehicleLocation) window.updateVehicleLocation(${vehicleLocation.latitude}, ${vehicleLocation.longitude}, ${vehicleLocation.heading || 0}); true;`
      );
    }, [webReady, vehicleLocation?.latitude, vehicleLocation?.longitude, vehicleLocation?.heading]);

    useEffect(() => {
      if (!webReady || !webViewRef.current || !traveledPath || traveledPath.length < 2) return;
      const json = JSON.stringify(traveledPath);
      webViewRef.current.injectJavaScript(
        `if(window.updateTraveledPath) window.updateTraveledPath(${json}); true;`
      );
    }, [webReady, traveledPath]);

    useEffect(() => {
      if (!webReady || !webViewRef.current || !routeCoordinates || routeCoordinates.length < 2) return;
      const json = JSON.stringify({
        coordinates: routeCoordinates,
        trafficSegments: trafficSegments || [],
        alternatives: alternatives || [],
      });
      webViewRef.current.injectJavaScript(
        `if(window.updateRoute) window.updateRoute(${json}); true;`
      );
    }, [webReady, routeCoordinates, trafficSegments, alternatives]);

    return (
      <View style={[styles.container, style]}>
        <WebView
          ref={webViewRef}
          originWhitelist={['*']}
          source={{ html: mapHtml }}
          style={styles.webview}
          scrollEnabled={false}
          onLoadEnd={() => {
            setWebReady(true);
            onWebViewReady?.();
          }}
          onMessage={(event) => {
            try {
              const msg = JSON.parse(event.nativeEvent.data);
              if (msg?.type === 'followModeChanged') {
                onFollowModeChange?.(!!msg.following);
              } else if (msg?.type === 'mapRotationChanged') {
                onRotationChange?.(Number(msg.rotation) || 0);
              }
            } catch {}
          }}
        />
      </View>
    );
  }
);

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#E5E7EB' },
  webview: { flex: 1 },
});
