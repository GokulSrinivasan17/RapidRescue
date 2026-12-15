import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, useColorScheme } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { WebView, type WebViewProps } from 'react-native-webview';
import {
  useDesignTokens,
  DSButton,
  DSCard,
  StatusChip,
  Skeleton,
  ErrorState,
  Banner,
} from '../../src/design-system';
import {
  adminOperationsService,
  AdminKPIs,
  AdminActiveEmergencyItem,
  AdminOnlineDriverItem,
} from '../../src/services/admin/adminOperationsService';
import { API_CONFIG } from '../../src/config/apiConfig';
import { tokenStorage } from '../../src/services/auth/tokenStorage';

export default function AdminLiveMapScreen() {
  const router = useRouter();
  const { colors, spacing, typography } = useDesignTokens(useColorScheme());
  const webViewRef = useRef<WebView<WebViewProps>>(null);

  const [kpis, setKpis] = useState<AdminKPIs | null>(null);
  const [emergencies, setEmergencies] = useState<AdminActiveEmergencyItem[]>([]);
  const [drivers, setDrivers] = useState<AdminOnlineDriverItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [wsLive, setWsLive] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const data = await adminOperationsService.getLiveOverview();
      setKpis(data.kpis);
      setEmergencies(data.activeEmergencies);
      setDrivers(data.onlineDrivers);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to load live overview.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    let ws: WebSocket | null = null;
    let active = true;
    void tokenStorage.getToken().then((token) => {
      if (!active || !token) return;
      const baseWs = API_CONFIG.baseUrl.replace(/^http/i, 'ws').replace(/\/+$/, '');
      ws = new WebSocket(`${baseWs}/ws/admin?token=${encodeURIComponent(token)}`);
      ws.onopen = () => setWsLive(true);
      ws.onclose = () => setWsLive(false);
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(String(ev.data)) as { event?: string; data?: Record<string, unknown> };
          if (msg.event === 'DRIVER_LOCATION_UPDATE' && msg.data) {
            const dId = String(msg.data.driverId || '');
            const lat = Number(msg.data.latitude);
            const lng = Number(msg.data.longitude);
            setDrivers((prev) => {
              const idx = prev.findIndex((d) => d.driverId === dId);
              if (idx >= 0) {
                const copy = [...prev];
                copy[idx] = { ...copy[idx], latitude: lat, longitude: lng };
                return copy;
              }
              return [
                ...prev,
                {
                  driverId: dId,
                  name: dId,
                  availability: 'AVAILABLE',
                  latitude: lat,
                  longitude: lng,
                  recordedAt: new Date().toISOString(),
                },
              ];
            });
          } else if (msg.event === 'EMERGENCY_UNASSIGNED') {
            void load();
          }
        } catch {
          // ignore malformed WS frame
        }
      };
    });
    return () => {
      active = false;
      ws?.close();
    };
  }, [load]);

  const mapHtml = useMemo(
    () => `<!DOCTYPE html>
<html>
<head>
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
  <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
  <style>html, body, #map { margin:0; padding:0; width:100%; height:100%; }</style>
</head>
<body>
  <div id="map"></div>
  <script>
    var map = L.map('map').setView([12.9716, 77.5946], 12);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19 }).addTo(map);
    var layerGroup = L.layerGroup().addTo(map);
    window.renderAdminMarkers = function(ems, drvs) {
      layerGroup.clearLayers();
      var pts = [];
      ems.forEach(function(e) {
        pts.push([e.latitude, e.longitude]);
        L.circleMarker([e.latitude, e.longitude], { radius: 9, color: '#DC2626', fillColor: '#EF4444', fillOpacity: 0.9 })
          .bindPopup('SOS ' + e.status + ' (' + (e.priority || 'CRITICAL') + ')')
          .addTo(layerGroup);
      });
      drvs.forEach(function(d) {
        pts.push([d.latitude, d.longitude]);
        L.circleMarker([d.latitude, d.longitude], { radius: 8, color: '#15803D', fillColor: '#22C55E', fillOpacity: 0.9 })
          .bindPopup('Driver ' + d.name + ' (' + d.availability + ')')
          .addTo(layerGroup);
      });
      if (pts.length > 0) {
        map.fitBounds(L.latLngBounds(pts), { padding: [36, 36], maxZoom: 14 });
      }
    };
  </script>
</body>
</html>`,
    []
  );

  useEffect(() => {
    if (!webViewRef.current) return;
    const js = `window.renderAdminMarkers && window.renderAdminMarkers(${JSON.stringify(emergencies)}, ${JSON.stringify(drivers)}); true;`;
    webViewRef.current.injectJavaScript(js);
  }, [emergencies, drivers]);

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.background }]}>
      <ScrollView contentContainerStyle={{ padding: spacing.md, gap: spacing.md }}>
        <View style={styles.headerRow}>
          <DSButton title="← Back" variant="ghost" onPress={() => router.back()} style={{ minWidth: 84 }} />
          <Text allowFontScaling style={[typography.h2, { color: colors.text }]}>
            Live Operations
          </Text>
          <StatusChip label={wsLive ? 'WS LIVE' : 'POLL'} variant={wsLive ? 'success' : 'warning'} />
        </View>

        {error ? <Banner variant="error" message={error} actionLabel="Retry" onAction={load} /> : null}

        {loading ? (
          <DSCard>
            <Skeleton height={24} width="60%" />
            <Skeleton height={220} style={{ marginTop: 12 }} />
          </DSCard>
        ) : error && !kpis ? (
          <ErrorState message={error} onRetry={load} />
        ) : (
          <>
            <View style={[styles.kpiGrid, { gap: spacing.sm }]}>
              <DSCard style={styles.kpiCard}>
                <Text allowFontScaling style={[typography.caption, { color: colors.textMuted }]}>Avg Response</Text>
                <Text allowFontScaling style={[typography.h2, { color: colors.text }]}>{kpis?.avgResponseMinutes ?? 0}m</Text>
              </DSCard>
              <DSCard style={styles.kpiCard}>
                <Text allowFontScaling style={[typography.caption, { color: colors.textMuted }]}>Dispatch Rate</Text>
                <Text allowFontScaling style={[typography.h2, { color: colors.success }]}>{kpis?.dispatchSuccessRate ?? 0}%</Text>
              </DSCard>
              <DSCard style={styles.kpiCard}>
                <Text allowFontScaling style={[typography.caption, { color: colors.textMuted }]}>Cancellations</Text>
                <Text allowFontScaling style={[typography.h2, { color: colors.danger }]}>{kpis?.cancellationRate ?? 0}%</Text>
              </DSCard>
            </View>

            <View style={styles.mapBox}>
              <WebView<WebViewProps>
                ref={webViewRef}
                source={{ html: mapHtml }}
                style={{ flex: 1 }}
                javaScriptEnabled
                onLoadEnd={() => {
                  const js = `window.renderAdminMarkers && window.renderAdminMarkers(${JSON.stringify(emergencies)}, ${JSON.stringify(drivers)}); true;`;
                  webViewRef.current?.injectJavaScript(js);
                }}
              />
            </View>

            <DSCard>
              <Text allowFontScaling style={[typography.h3, { color: colors.text }]}>
                Active Emergencies ({emergencies.length}) • Online Drivers ({drivers.length})
              </Text>
              <DSButton title="Refresh Overview" variant="ghost" onPress={load} style={{ marginTop: spacing.sm }} />
            </DSCard>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  kpiGrid: { flexDirection: 'row' },
  kpiCard: { flex: 1, alignItems: 'center' },
  mapBox: { height: 300, borderRadius: 16, overflow: 'hidden', backgroundColor: '#E5E7EB' },
});
