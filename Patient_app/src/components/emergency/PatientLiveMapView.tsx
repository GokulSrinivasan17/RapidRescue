import React, { useMemo, useRef, useEffect } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, Linking } from 'react-native';
import { WebView, type WebViewProps } from 'react-native-webview';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/hooks/useTheme';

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
}

export const PatientLiveMapView: React.FC<PatientLiveMapViewProps> = ({
  patientLat,
  patientLng,
  driverLocation,
  driverName,
  ambulanceNumber,
  etaMinutes,
  distanceKm,
}) => {
  const { colors, borderRadius } = useTheme();
  const webViewRef = useRef<WebView<WebViewProps>>(null);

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
      box-shadow: 0 0 0 6px rgba(220,38,38,0.28);
    }
    .amb-badge {
      width: 30px; height: 30px; border-radius: 50%;
      background: #10B981; border: 3px solid #FFFFFF;
      display: flex; align-items: center; justify-content: center;
      color: #FFFFFF; font-size: 15px; font-weight: bold;
      box-shadow: 0 2px 8px rgba(0,0,0,0.35);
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

    var ambIcon = L.divIcon({ className: '', html: '<div class="amb-badge">🚑</div>', iconSize: [30, 30], iconAnchor: [15, 15] });
    var ambMarker = null;
    var routeLine = null;

    window.updatePositions = function(pLat, pLng, dLat, dLng, hasDrv) {
      patientMarker.setLatLng([pLat, pLng]);
      if (hasDrv && typeof dLat === 'number' && typeof dLng === 'number') {
        if (!ambMarker) {
          ambMarker = L.marker([dLat, dLng], { icon: ambIcon }).addTo(map).bindPopup('Assigned Ambulance');
        } else {
          ambMarker.setLatLng([dLat, dLng]);
        }
        if (!routeLine) {
          routeLine = L.polyline([[dLat, dLng], [pLat, pLng]], { color: '#2563EB', weight: 4, dashArray: '8, 6' }).addTo(map);
        } else {
          routeLine.setLatLngs([[dLat, dLng], [pLat, pLng]]);
        }
        var bounds = L.latLngBounds([[pLat, pLng], [dLat, dLng]]);
        map.fitBounds(bounds, { padding: [42, 42], maxZoom: 16 });
      } else {
        map.setView([pLat, pLng], 15);
      }
    };

    window.updatePositions(${patientLat}, ${patientLng}, ${initDriverLat}, ${initDriverLng}, ${hasDriver});
  </script>
</body>
</html>`;
    // Intentionally initialize once; live updates use injectJavaScript below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!webViewRef.current) return;
    const hasDriver = Boolean(driverLocation);
    const dLat = driverLocation?.latitude ?? patientLat;
    const dLng = driverLocation?.longitude ?? patientLng;
    const js = `window.updatePositions && window.updatePositions(${patientLat}, ${patientLng}, ${dLat}, ${dLng}, ${hasDriver}); true;`;
    webViewRef.current.injectJavaScript(js);
  }, [patientLat, patientLng, driverLocation]);

  const handleOpenExternalMaps = () => {
    const url = driverLocation
      ? `https://www.google.com/maps/dir/?api=1&origin=${driverLocation.latitude},${driverLocation.longitude}&destination=${patientLat},${patientLng}&travelmode=driving`
      : `https://www.google.com/maps/search/?api=1&query=${patientLat},${patientLng}`;
    Linking.openURL(url).catch(() => {});
  };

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
      ]}
    >
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <Ionicons name="navigate-circle" size={18} color="#2563EB" />
          <Text style={[styles.title, { color: colors.text }]}>Live Ambulance Tracking</Text>
        </View>
        <TouchableOpacity onPress={handleOpenExternalMaps} style={styles.openMapBtn}>
          <Ionicons name="open-outline" size={14} color="#2563EB" />
          <Text style={styles.openMapText}>Maps</Text>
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
            <Text style={[styles.telemetryText, { color: colors.textSecondary }]}>
              {ambulanceNumber || driverName || 'Ambulance'}: {driverLocation.latitude.toFixed(5)},{' '}
              {driverLocation.longitude.toFixed(5)}
              {speedKmh !== null ? ` • ${speedKmh} km/h` : ''}
            </Text>
            {(etaMinutes !== null && etaMinutes !== undefined) ||
            (distanceKm !== null && distanceKm !== undefined) ? (
              <Text style={styles.etaHighlight}>
                {etaMinutes !== null && etaMinutes !== undefined ? `ETA ${etaMinutes} min` : ''}
                {distanceKm !== null && distanceKm !== undefined
                  ? ` • ${distanceKm.toFixed(1)} km away`
                  : ''}
              </Text>
            ) : null}
          </>
        ) : (
          <Text style={[styles.telemetryText, { color: colors.textSecondary }]}>
            Awaiting live GPS telemetry from assigned ambulance...
          </Text>
        )}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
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
    fontWeight: '600',
    color: '#2563EB',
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
    color: '#10B981',
  },
});

export default PatientLiveMapView;
