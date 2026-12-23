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
      const initZoom = vehicleLocation || destination ? 15.5 : 4.5;
      const mapboxToken = (process.env.EXPO_PUBLIC_MAPBOX_TOKEN || '').trim();

      return `
      <!DOCTYPE html>
      <html>
        <head>
          <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
          <link href="https://api.mapbox.com/mapbox-gl-js/v3.9.4/mapbox-gl.css" rel="stylesheet" />
          <script src="https://api.mapbox.com/mapbox-gl-js/v3.9.4/mapbox-gl.js"></script>
          <style>
            * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
            html, body {
              margin: 0;
              padding: 0;
              height: 100%;
              width: 100%;
              overflow: hidden;
              background: #E5E7EB;
              touch-action: none;
              -webkit-user-select: none;
              user-select: none;
            }
            #map {
              position: absolute;
              top: 0;
              bottom: 0;
              left: 0;
              right: 0;
              width: 100%;
              height: 100%;
              touch-action: none;
            }
            .mapboxgl-ctrl-attrib, .mapboxgl-ctrl-logo {
              opacity: 0.55;
              transform: scale(0.8);
              transform-origin: bottom left;
            }
            @keyframes gmap-pulse {
              0% { transform: scale(0.75); opacity: 0.85; }
              70% { transform: scale(1.75); opacity: 0; }
              100% { transform: scale(1.75); opacity: 0; }
            }
            .gmap-pulse { animation: gmap-pulse 2s infinite ease-out; }
          </style>
        </head>
        <body>
          <div id="map"></div>
          <script>
            mapboxgl.accessToken = ${JSON.stringify(mapboxToken)};

            var STREETS_STYLE = 'mapbox://styles/mapbox/streets-v12';
            var SATELLITE_STYLE = 'mapbox://styles/mapbox/satellite-streets-v12';

            var CONGESTION_COLORS = {
              low: '#16A34A',
              moderate: '#F97316',
              heavy: '#EF4444',
              severe: '#991B1B',
              unknown: '#1A73E8'
            };

            var map = new mapboxgl.Map({
              container: 'map',
              style: STREETS_STYLE,
              center: [${initLng}, ${initLat}],
              zoom: ${initZoom},
              pitch: 0,
              bearing: 0,
              maxPitch: 70,
              dragRotate: true,
              touchZoomRotate: true,
              touchPitch: true,
              attributionControl: false
            });

            if (map.touchZoomRotate && map.touchZoomRotate.enableRotation) {
              map.touchZoomRotate.enableRotation();
            }

            var styleReady = false;
            var destMarker = null;
            var vehicleMarker = null;
            var hasFittedInitial = false;
            var followMode = true;
            var is3DMode = true;
            var headingUpMode = false;
            var userInteracting = false;
            var animFrameId = null;
            var curLat = null, curLng = null, curHeading = 0;

            var lastDest = null;
            var lastVehicle = null;
            var lastTraveledPoints = null;
            var lastRoutePayload = null;

            function createDestElement() {
              var el = document.createElement('div');
              el.innerHTML =
                '<div style="display:flex;flex-direction:column;align-items:center;">' +
                '<div style="width:36px;height:36px;background:#EA4335;border-radius:50% 50% 50% 0;transform:rotate(-45deg);border:3px solid #fff;box-shadow:0 6px 14px rgba(0,0,0,0.4);display:flex;align-items:center;justify-content:center;">' +
                '<div style="width:12px;height:12px;background:#fff;border-radius:50%;"></div>' +
                '</div>' +
                '<div style="width:14px;height:5px;background:rgba(0,0,0,0.28);border-radius:50%;margin-top:2px;"></div>' +
                '</div>';
              return el;
            }

            function createVehicleElement() {
              var el = document.createElement('div');
              el.style.width = '54px';
              el.style.height = '54px';
              el.style.display = 'flex';
              el.style.alignItems = 'center';
              el.style.justifyContent = 'center';
              el.innerHTML =
                '<div class="gmap-pulse" style="position:absolute;width:50px;height:50px;border-radius:50%;background:rgba(26,115,232,0.35);"></div>' +
                '<div id="nav-arrow-puck" style="width:42px;height:42px;border-radius:50%;background:linear-gradient(135deg,#2563EB,#1D4ED8);border:3.5px solid #FFFFFF;box-shadow:0 6px 16px rgba(29,78,216,0.55);display:flex;align-items:center;justify-content:center;">' +
                '<svg width="22" height="22" viewBox="0 0 24 24" fill="#FFFFFF"><path d="M12 2L4.5 20.29l.71.71L12 18l6.79 3 .71-.71z"/></svg>' +
                '</div>';
              return el;
            }

            function ensureRouteSourcesAndLayers() {
              if (!map.getSource('alt-routes')) {
                map.addSource('alt-routes', {
                  type: 'geojson',
                  data: { type: 'FeatureCollection', features: [] }
                });
                map.addLayer({
                  id: 'alt-routes-line',
                  type: 'line',
                  source: 'alt-routes',
                  layout: { 'line-cap': 'round', 'line-join': 'round' },
                  paint: { 'line-color': '#94A3B8', 'line-width': 6, 'line-opacity': 0.7 }
                });
              }

              if (!map.getSource('traveled-path')) {
                map.addSource('traveled-path', {
                  type: 'geojson',
                  data: { type: 'FeatureCollection', features: [] }
                });
                map.addLayer({
                  id: 'traveled-path-casing',
                  type: 'line',
                  source: 'traveled-path',
                  layout: { 'line-cap': 'round', 'line-join': 'round' },
                  paint: { 'line-color': '#FFFFFF', 'line-width': 9, 'line-opacity': 0.85 }
                });
                map.addLayer({
                  id: 'traveled-path-line',
                  type: 'line',
                  source: 'traveled-path',
                  layout: { 'line-cap': 'round', 'line-join': 'round' },
                  paint: { 'line-color': '#64748B', 'line-width': 5, 'line-opacity': 0.9, 'line-dasharray': [2, 2] }
                });
              }

              if (!map.getSource('main-route-base')) {
                map.addSource('main-route-base', {
                  type: 'geojson',
                  data: { type: 'FeatureCollection', features: [] }
                });
                map.addLayer({
                  id: 'main-route-shadow',
                  type: 'line',
                  source: 'main-route-base',
                  layout: { 'line-cap': 'round', 'line-join': 'round' },
                  paint: { 'line-color': '#0F172A', 'line-width': 14, 'line-opacity': 0.28 }
                });
                map.addLayer({
                  id: 'main-route-casing',
                  type: 'line',
                  source: 'main-route-base',
                  layout: { 'line-cap': 'round', 'line-join': 'round' },
                  paint: { 'line-color': '#FFFFFF', 'line-width': 11, 'line-opacity': 0.94 }
                });
              }

              if (!map.getSource('main-route-segments')) {
                map.addSource('main-route-segments', {
                  type: 'geojson',
                  data: { type: 'FeatureCollection', features: [] }
                });
                map.addLayer({
                  id: 'main-route-segments-line',
                  type: 'line',
                  source: 'main-route-segments',
                  layout: { 'line-cap': 'round', 'line-join': 'round' },
                  paint: {
                    'line-color': ['coalesce', ['get', 'color'], '#1A73E8'],
                    'line-width': 8,
                    'line-opacity': 0.98
                  }
                });
              }
            }

            map.on('style.load', function() {
              styleReady = true;
              ensureRouteSourcesAndLayers();
              if (lastTraveledPoints) renderTraveledPath(lastTraveledPoints);
              if (lastRoutePayload) renderRoute(lastRoutePayload);
              if (lastDest) window.updateDestination(lastDest.lat, lastDest.lng);
              if (lastVehicle) window.updateVehicleLocation(lastVehicle.lat, lastVehicle.lng, lastVehicle.heading);
            });

            var mapEl = document.getElementById('map');
            mapEl.addEventListener('touchstart', function() {
              userInteracting = true;
            }, { passive: true });
            mapEl.addEventListener('touchend', function() {
              userInteracting = false;
            }, { passive: true });
            mapEl.addEventListener('touchcancel', function() {
              userInteracting = false;
            }, { passive: true });

            map.on('dragstart', function() {
              if (followMode) {
                followMode = false;
                if (window.ReactNativeWebView) {
                  window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'followModeChanged', following: false }));
                }
              }
            });

            map.on('rotatestart', function() {
              headingUpMode = false;
            });

            map.on('rotate', function() {
              if (window.ReactNativeWebView) {
                var deg = ((-map.getBearing() % 360) + 360) % 360;
                window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'mapRotationChanged', rotation: Math.round(deg) }));
              }
            });

            function centerOnVehicle(lat, lng) {
              if (userInteracting) return;
              map.easeTo({
                center: [lng, lat],
                zoom: Math.max(map.getZoom(), 16.5),
                pitch: is3DMode ? 50 : 0,
                bearing: headingUpMode ? curHeading : map.getBearing(),
                duration: 450
              });
            }

            window.setMapLayer = function(mode) {
              styleReady = false;
              map.setStyle(mode === 'satellite' ? SATELLITE_STYLE : STREETS_STYLE);
            };

            window.setFollowMode = function(val) {
              followMode = !!val;
              if (followMode && vehicleMarker) {
                var ll = vehicleMarker.getLngLat();
                centerOnVehicle(ll.lat, ll.lng);
              }
            };

            window.set3DMode = function(val) {
              is3DMode = !!val;
              map.easeTo({ pitch: is3DMode ? 50 : 0, duration: 400 });
            };

            window.setHeadingUpMode = function(val) {
              headingUpMode = !!val;
              if (headingUpMode) {
                map.easeTo({ bearing: curHeading, pitch: is3DMode ? 50 : 0, duration: 400 });
              } else {
                map.easeTo({ bearing: 0, duration: 400 });
              }
            };

            window.resetMapRotation = function() {
              headingUpMode = false;
              map.easeTo({ bearing: 0, duration: 350 });
            };

            window.zoomIn = function() { map.zoomIn({ duration: 250 }); };
            window.zoomOut = function() { map.zoomOut({ duration: 250 }); };

            window.fitAll = function() {
              followMode = false;
              var bounds = new mapboxgl.LngLatBounds();
              var hasPoints = false;

              if (destMarker) {
                bounds.extend(destMarker.getLngLat());
                hasPoints = true;
              }
              if (vehicleMarker) {
                bounds.extend(vehicleMarker.getLngLat());
                hasPoints = true;
              }
              if (Array.isArray(lastTraveledPoints)) {
                lastTraveledPoints.forEach(function(p) {
                  bounds.extend([p.longitude, p.latitude]);
                  hasPoints = true;
                });
              }
              if (lastRoutePayload && Array.isArray(lastRoutePayload.coordinates)) {
                lastRoutePayload.coordinates.forEach(function(c) {
                  bounds.extend([c[0], c[1]]);
                  hasPoints = true;
                });
              }

              if (hasPoints) {
                map.fitBounds(bounds, { padding: 70, maxZoom: 17, duration: 600 });
              }
            };

            window.updateDestination = function(lat, lng) {
              if (!lat || !lng) return;
              lastDest = { lat: lat, lng: lng };
              if (!destMarker) {
                destMarker = new mapboxgl.Marker({ element: createDestElement(), anchor: 'bottom' })
                  .setLngLat([lng, lat])
                  .addTo(map);
              } else {
                destMarker.setLngLat([lng, lat]);
              }
            };

            function applyHeading(deg) {
              if (vehicleMarker && vehicleMarker.setRotation) {
                vehicleMarker.setRotation(deg);
              }
            }

            window.updateVehicleLocation = function(lat, lng, heading) {
              if (!lat || !lng) return;
              var targetHeading = (heading !== undefined && heading !== null) ? Number(heading) : curHeading;
              lastVehicle = { lat: lat, lng: lng, heading: targetHeading };

              if (!vehicleMarker) {
                curLat = lat;
                curLng = lng;
                curHeading = targetHeading;
                vehicleMarker = new mapboxgl.Marker({
                  element: createVehicleElement(),
                  rotationAlignment: 'map',
                  pitchAlignment: 'map'
                })
                  .setLngLat([lng, lat])
                  .addTo(map);
                applyHeading(curHeading);

                if (!hasFittedInitial) {
                  hasFittedInitial = true;
                  if (destMarker || (lastRoutePayload && lastRoutePayload.coordinates && lastRoutePayload.coordinates.length >= 2)) {
                    window.fitAll();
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

                vehicleMarker.setLngLat([curLng, curLat]);
                applyHeading(curHeading);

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

            function renderTraveledPath(points) {
              if (!styleReady || !map.getSource('traveled-path')) return;
              if (!Array.isArray(points) || points.length < 2) return;
              var coords = points.map(function(p) { return [p.longitude, p.latitude]; });
              map.getSource('traveled-path').setData({
                type: 'FeatureCollection',
                features: [{
                  type: 'Feature',
                  geometry: { type: 'LineString', coordinates: coords }
                }]
              });
            }

            window.updateTraveledPath = function(points) {
              lastTraveledPoints = points;
              renderTraveledPath(points);
            };

            function renderRoute(payload) {
              if (!styleReady || !payload) return;
              var coords = payload.coordinates || [];
              var segments = payload.trafficSegments || [];
              var alts = payload.alternatives || [];

              if (map.getSource('alt-routes')) {
                var altFeatures = [];
                alts.forEach(function(alt) {
                  var aCoords = alt && alt.geometry && alt.geometry.coordinates;
                  if (Array.isArray(aCoords) && aCoords.length >= 2) {
                    altFeatures.push({
                      type: 'Feature',
                      geometry: { type: 'LineString', coordinates: aCoords }
                    });
                  }
                });
                map.getSource('alt-routes').setData({
                  type: 'FeatureCollection',
                  features: altFeatures
                });
              }

              if (coords.length < 2) return;

              if (map.getSource('main-route-base')) {
                map.getSource('main-route-base').setData({
                  type: 'FeatureCollection',
                  features: [{
                    type: 'Feature',
                    geometry: { type: 'LineString', coordinates: coords }
                  }]
                });
              }

              if (map.getSource('main-route-segments')) {
                var segFeatures = [];
                if (segments.length > 0) {
                  segments.forEach(function(seg) {
                    if (!seg.coordinates || seg.coordinates.length < 2) return;
                    segFeatures.push({
                      type: 'Feature',
                      properties: { color: CONGESTION_COLORS[seg.congestion] || '#1A73E8' },
                      geometry: {
                        type: 'LineString',
                        coordinates: seg.coordinates.map(function(pt) { return [pt.longitude, pt.latitude]; })
                      }
                    });
                  });
                } else {
                  segFeatures.push({
                    type: 'Feature',
                    properties: { color: '#1A73E8' },
                    geometry: { type: 'LineString', coordinates: coords }
                  });
                }
                map.getSource('main-route-segments').setData({
                  type: 'FeatureCollection',
                  features: segFeatures
                });
              }
            }

            window.updateRoute = function(payload) {
              if (!payload) return;
              lastRoutePayload = payload;
              renderRoute(payload);

              if (!hasFittedInitial && payload.coordinates && payload.coordinates.length >= 2) {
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
          source={{ html: mapHtml, baseUrl: 'https://localhost' }}
          style={styles.webview}
          scrollEnabled={false}
          bounces={false}
          overScrollMode="never"
          javaScriptEnabled={true}
          domStorageEnabled={true}
          mixedContentMode="always"
          allowsInlineMediaPlayback={true}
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
