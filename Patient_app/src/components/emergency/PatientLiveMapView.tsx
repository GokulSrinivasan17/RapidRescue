import React, { useMemo, useRef, useEffect, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, Linking, ViewStyle } from 'react-native';
import { WebView, type WebViewProps } from 'react-native-webview';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/hooks/useTheme';
import { Config } from '@/config/env';

function approxMetersBetween(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

interface DriverCoords {
  latitude: number;
  longitude: number;
  speedMps?: number;
  headingDegrees?: number;
  recordedAt?: string;
}

interface PatientLiveMapViewProps {
  patientLat: number;
  patientLng: number;
  driverLocation: DriverCoords | null;
  driverName?: string;
  ambulanceNumber?: string;
  etaMinutes?: number | null;
  distanceKm?: number | null;
  fullBleed?: boolean;
  style?: ViewStyle;
}

export const PatientLiveMapView: React.FC<PatientLiveMapViewProps> = ({
  patientLat,
  patientLng,
  driverLocation,
  driverName,
  ambulanceNumber,
  etaMinutes,
  distanceKm,
  fullBleed = false,
  style,
}) => {
  const { colors, borderRadius } = useTheme();
  const webViewRef = useRef<WebView<WebViewProps>>(null);
  const lastRoutedOriginRef = useRef<{ lat: number; lng: number } | null>(null);
  const [routeCoords, setRouteCoords] = useState<number[][] | null>(null);

  const initialHtml = useMemo(() => {
    const initDriverLat = driverLocation?.latitude ?? patientLat;
    const initDriverLng = driverLocation?.longitude ?? patientLng;
    const hasDriver = Boolean(driverLocation);

    return `<!DOCTYPE html>
<html>
<head>
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
  <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
  <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
  <style>
    html, body, #map { margin: 0; padding: 0; width: 100%; height: 100%; background: #e5e7eb; }
    .patient-dot {
      width: 18px; height: 18px; border-radius: 50%;
      background: #DC2626; border: 3px solid #FFFFFF;
      box-shadow: 0 0 0 8px rgba(220,38,38,0.28);
    }
    .amb-badge {
      width: 34px; height: 34px; border-radius: 50%;
      background: #15803D; border: 3px solid #FFFFFF;
      display: flex; align-items: center; justify-content: center;
      color: #FFFFFF; font-size: 16px; font-weight: bold;
      box-shadow: 0 2px 10px rgba(0,0,0,0.35);
    }
  </style>
</head>
<body>
  <div id="map"></div>
  <script>
    var map = L.map('map', { zoomControl: true }).setView([${patientLat}, ${patientLng}], 15);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OSM'
    }).addTo(map);

    var patientIcon = L.divIcon({ className: '', html: '<div class="patient-dot"></div>', iconSize: [18, 18], iconAnchor: [9, 9] });
    var patientMarker = L.marker([${patientLat}, ${patientLng}], { icon: patientIcon }).addTo(map).bindPopup('Your Pickup Location');

    var ambIcon = L.divIcon({ className: '', html: '<div class="amb-badge">🚑</div>', iconSize: [34, 34], iconAnchor: [17, 17] });
    var ambMarker = null;
    var routeLine = null;
    var animFrame = null;
    var currentAmbPos = null;

    function animateMarker(targetLat, targetLng, pLat, pLng) {
      if (animFrame) cancelAnimationFrame(animFrame);
      if (!ambMarker) {
        ambMarker = L.marker([targetLat, targetLng], { icon: ambIcon }).addTo(map).bindPopup('Assigned Ambulance');
        currentAmbPos = [targetLat, targetLng];
        return;
      }
      var startPos = currentAmbPos || [targetLat, targetLng];
      var startTime = performance.now();
      var duration = 800;

      function step(now) {
        var t = Math.min(1, (now - startTime) / duration);
        var eased = t * (2 - t);
        var lat = startPos[0] + (targetLat - startPos[0]) * eased;
        var lng = startPos[1] + (targetLng - startPos[1]) * eased;
        currentAmbPos = [lat, lng];
        ambMarker.setLatLng(currentAmbPos);
        if (routeLine) {
          routeLine.setLatLngs(window._roadRoute && window._roadRoute.length > 1 ? window._roadRoute : [currentAmbPos, [pLat, pLng]]);
        }
        if (t < 1) {
          animFrame = requestAnimationFrame(step);
        }
      }
      animFrame = requestAnimationFrame(step);
    }

    window.updatePositions = function(pLat, pLng, dLat, dLng, hasDrv, roadCoords) {
      if (Array.isArray(roadCoords) && roadCoords.length > 1) {
        window._roadRoute = roadCoords;
      }
      patientMarker.setLatLng([pLat, pLng]);
      if (hasDrv && typeof dLat === 'number' && typeof dLng === 'number') {
        animateMarker(dLat, dLng, pLat, pLng);
        var linePts = (window._roadRoute && window._roadRoute.length > 1) ? window._roadRoute : [[dLat, dLng], [pLat, pLng]];
        if (!routeLine) {
          routeLine = L.polyline(linePts, { color: '#1D4ED8', weight: 4 }).addTo(map);
        } else {
          routeLine.setLatLngs(linePts);
        }
        var bounds = L.latLngBounds([[pLat, pLng], [dLat, dLng]]);
        map.fitBounds(bounds, { padding: [50, 50], maxZoom: 16 });
      } else {
        map.setView([pLat, pLng], 15);
      }
    };

    window.updatePositions(${patientLat}, ${patientLng}, ${initDriverLat}, ${initDriverLng}, ${hasDriver}, null);
  </script>
</body>
</html>`;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!driverLocation) return;
    const prev = lastRoutedOriginRef.current;
    const movedMeters = prev
      ? approxMetersBetween(prev.lat, prev.lng, driverLocation.latitude, driverLocation.longitude)
      : Infinity;
    if (movedMeters < 150) return;

    lastRoutedOriginRef.current = { lat: driverLocation.latitude, lng: driverLocation.longitude };
    const url = `${Config.apiBaseUrl}/routing/route?origin_lat=${driverLocation.latitude}&origin_lon=${driverLocation.longitude}&dest_lat=${patientLat}&dest_lon=${patientLng}`;
    fetch(url)
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (json?.geometry && Array.isArray(json.geometry)) {
          setRouteCoords(json.geometry as number[][]);
        }
      })
      .catch(() => {});
  }, [driverLocation, patientLat, patientLng]);

  useEffect(() => {
    if (!webViewRef.current) return;
    const hasDriver = Boolean(driverLocation);
    const dLat = driverLocation?.latitude ?? patientLat;
    const dLng = driverLocation?.longitude ?? patientLng;
    const serializedRoute = routeCoords ? JSON.stringify(routeCoords) : 'null';
    const js = `window.updatePositions && window.updatePositions(${patientLat}, ${patientLng}, ${dLat}, ${dLng}, ${hasDriver}, ${serializedRoute}); true;`;
    webViewRef.current.injectJavaScript(js);
  }, [patientLat, patientLng, driverLocation, routeCoords]);

  const handleOpenExternalMaps = () => {
    const url = driverLocation
      ? `https://www.google.com/maps/dir/?api=1&origin=${driverLocation.latitude},${driverLocation.longitude}&destination=${patientLat},${patientLng}&travelmode=driving`
      : `https://www.google.com/maps/search/?api=1&query=${patientLat},${patientLng}`;
    Linking.openURL(url).catch(() => {});
  };

  if (fullBleed) {
    return (
      <View style={[styles.fullBleedWrapper, style]}>
        <WebView<WebViewProps>
          ref={webViewRef}
          source={{ html: initialHtml }}
          style={styles.webview}
          javaScriptEnabled
          domStorageEnabled
        />
        <TouchableOpacity
          onPress={handleOpenExternalMaps}
          accessibilityRole="button"
          accessibilityLabel="Open route in external maps"
          style={styles.floatingMapBtn}
        >
          <Ionicons name="open-outline" size={16} color="#1D4ED8" />
          <Text allowFontScaling style={styles.openMapText}>Open Maps</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const speedKmh =
    typeof driverLocation?.speedMps === 'number' && driverLocation.speedMps > 0
      ? Math.round(driverLocation.speedMps * 3.6)
      : null;

  return (
    <View
      style={[
        styles.container,
        {
          backgroundColor: colors.card,
          borderColor: colors.cardBorder,
          borderRadius: borderRadius.lg,
        },
        style,
      ]}
    >
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <Ionicons name="navigate-circle" size={18} color="#2563EB" />
          <Text allowFontScaling style={[styles.title, { color: colors.text }]}>Live Ambulance Tracking</Text>
        </View>
        <TouchableOpacity onPress={handleOpenExternalMaps} style={styles.openMapBtn}>
          <Ionicons name="open-outline" size={14} color="#2563EB" />
          <Text allowFontScaling style={styles.openMapText}>Maps</Text>
        </TouchableOpacity>
      </View>

      <View style={styles.mapWrapper}>
        <WebView<WebViewProps>
          ref={webViewRef}
          source={{ html: initialHtml }}
          style={styles.webview}
          javaScriptEnabled
          domStorageEnabled
          scrollEnabled={false}
        />
      </View>

      <View style={styles.telemetryRow}>
        {driverLocation ? (
          <>
            <Text allowFontScaling style={[styles.telemetryText, { color: colors.textSecondary }]}>
              {ambulanceNumber || driverName || 'Ambulance'}: {driverLocation.latitude.toFixed(5)},{' '}
              {driverLocation.longitude.toFixed(5)}
              {speedKmh !== null ? ` • ${speedKmh} km/h` : ''}
            </Text>
            {(etaMinutes !== null && etaMinutes !== undefined) ||
            (distanceKm !== null && distanceKm !== undefined) ? (
              <Text allowFontScaling style={styles.etaHighlight}>
                {etaMinutes !== null && etaMinutes !== undefined ? `Ambulance is ${etaMinutes} min away` : ''}
                {distanceKm !== null && distanceKm !== undefined
                  ? ` • ${distanceKm.toFixed(1)} km`
                  : ''}
              </Text>
            ) : null}
          </>
        ) : (
          <Text allowFontScaling style={[styles.telemetryText, { color: colors.textSecondary }]}>
            Awaiting live GPS telemetry from assigned ambulance...
          </Text>
        )}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  fullBleedWrapper: {
    flex: 1,
    position: 'relative',
    backgroundColor: '#E5E7EB',
  },
  floatingMapBtn: {
    position: 'absolute',
    top: 12,
    right: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 8,
    minHeight: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.95)',
    elevation: 4,
  },
  container: {
    borderWidth: 1,
    padding: 12,
    marginBottom: 16,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  title: {
    fontSize: 15,
    fontWeight: '700',
  },
  openMapBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    backgroundColor: 'rgba(37, 99, 235, 0.1)',
  },
  openMapText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#1D4ED8',
  },
  mapWrapper: {
    height: 220,
    borderRadius: 10,
    overflow: 'hidden',
    backgroundColor: '#E5E7EB',
  },
  webview: {
    flex: 1,
  },
  telemetryRow: {
    marginTop: 8,
    gap: 2,
  },
  telemetryText: {
    fontSize: 12,
  },
  etaHighlight: {
    fontSize: 12,
    fontWeight: '700',
    color: '#15803D',
  },
});

export default PatientLiveMapView;
