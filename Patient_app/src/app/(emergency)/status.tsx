import React, { useEffect, useState, useRef, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ActivityIndicator,
  Linking,
  Share,
  useColorScheme,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { useLocation } from '@/hooks/useLocation';
import { emergencyService, DispatchOutcome } from '@/services/emergency.service';
import { webSocketService } from '@/services/websocket.service';
import { storageService, STORAGE_KEYS } from '@/services/storage.service';
import { PatientLiveMapView } from '@/components/emergency/PatientLiveMapView';
import {
  useDesignTokens,
  DSButton,
  BottomSheet,
  StatusChip,
  Banner,
  ErrorState,
  ConfirmDialog,
  Stepper,
  StepperStep,
} from '@/design-system';
import { EmergencyCaptureData, EmergencyRecord } from '@/types/emergency.types';
import {
  DriverAssignedPayload,
  EtaUpdatePayload,
  DriverLocationUpdatePayload,
} from '@/types/socket.types';

const STATUS_STEPS: StepperStep[] = [
  { key: 'SEARCHING', label: 'Searching' },
  { key: 'DRIVER_ASSIGNED', label: 'Assigned' },
  { key: 'EN_ROUTE', label: 'En route' },
  { key: 'ARRIVED', label: 'Arrived' },
  { key: 'COMPLETED', label: 'Done' },
];

export default function EmergencyStatusScreen() {
  const router = useRouter();
  const { colors, spacing, typography } = useDesignTokens(useColorScheme());
  const params = useLocalSearchParams<{ frontPhotoUri?: string; rearPhotoUri?: string }>();

  const frontPhotoUri = params.frontPhotoUri ?? '';
  const rearPhotoUri = params.rearPhotoUri ?? '';

  const {
    isFetching: isFetchingLocation,
    location,
    address,
    error: locationError,
    errorMessage: locationErrorMessage,
    requestAndCapture: captureLocation,
  } = useLocation();

  const [dispatchStatus, setDispatchStatus] = useState<'preparing' | 'sending' | 'dispatched' | 'failed'>(
    'preparing'
  );
  const [dispatchRecord, setDispatchRecord] = useState<EmergencyRecord | null>(null);
  const [dispatchErrorMessage, setDispatchErrorMessage] = useState<string | null>(null);
  const [isServerWaking, setIsServerWaking] = useState(false);
  const [wsConnected, setWsConnected] = useState(false);
  const [showCancelConfirm, setShowCancelConfirm] = useState(false);

  const [assignedDriver, setAssignedDriver] = useState<{
    driverId: string;
    name: string;
    phone?: string;
    ambulanceNumber?: string;
    ambulanceType?: string;
  } | null>(null);
  const [etaMinutes, setEtaMinutes] = useState<number | null>(null);
  const [distanceKm, setDistanceKm] = useState<number | null>(null);
  const [driverLocation, setDriverLocation] = useState<{
    latitude: number;
    longitude: number;
    speedMps?: number;
    headingDegrees?: number;
    recordedAt?: string;
  } | null>(null);
  const [lifecycleStatus, setLifecycleStatus] = useState<
    'SEARCHING' | 'DRIVER_ASSIGNED' | 'EN_ROUTE' | 'ARRIVED' | 'COMPLETED' | 'CANCELLED'
  >('SEARCHING');

  const dispatchAttempted = useRef(false);
  const isMounted = useRef(true);

  useEffect(() => {
    isMounted.current = true;
    const cached = emergencyService.getCachedLocation();
    if (!cached.location) {
      void captureLocation();
    }
    return () => {
      isMounted.current = false;
    };
  }, [captureLocation]);

  const cached = emergencyService.getCachedLocation();
  const effectiveLocation = cached.location ?? location;
  const effectiveAddress = cached.address ?? address;
  const locationResolved = effectiveLocation !== null || (!isFetchingLocation && locationError !== null);

  useEffect(() => {
    if (dispatchStatus !== 'sending') {
      queueMicrotask(() => {
        if (isMounted.current) setIsServerWaking(false);
      });
      return;
    }
    const timer = setTimeout(() => {
      if (isMounted.current) setIsServerWaking(true);
    }, 4000);
    return () => clearTimeout(timer);
  }, [dispatchStatus]);

  const triggerAutoDispatch = useCallback(async () => {
    if (dispatchAttempted.current || !isMounted.current) return;
    dispatchAttempted.current = true;

    if (!effectiveLocation) {
      setDispatchStatus('failed');
      setDispatchErrorMessage(
        locationErrorMessage ||
          'Unable to acquire your real GPS location. Please enable Location Services and tap Retry.'
      );
      return;
    }

    setDispatchStatus('sending');
    setDispatchErrorMessage(null);

    const emergencyData: EmergencyCaptureData = {
      frontPhotoUri,
      rearPhotoUri,
      latitude: effectiveLocation.latitude,
      longitude: effectiveLocation.longitude,
      accuracy: effectiveLocation.accuracy ?? null,
      timestamp: effectiveLocation.timestamp
        ? new Date(effectiveLocation.timestamp).toISOString()
        : new Date().toISOString(),
      address: effectiveAddress?.formattedAddress,
    };

    const outcome: DispatchOutcome = await emergencyService.autoDispatchEmergency(emergencyData);
    if (!isMounted.current) return;

    if (outcome.success && outcome.emergencyRecord) {
      setDispatchRecord(outcome.emergencyRecord);
      setDispatchStatus('dispatched');
    } else {
      setDispatchStatus('failed');
      setDispatchErrorMessage(outcome.error ?? 'Emergency dispatch failed. Please retry.');
    }
  }, [frontPhotoUri, rearPhotoUri, effectiveLocation, effectiveAddress, locationErrorMessage]);

  useEffect(() => {
    if (locationResolved && !dispatchAttempted.current) {
      void triggerAutoDispatch();
    }
  }, [locationResolved, triggerAutoDispatch]);

  useEffect(() => {
    if (dispatchStatus !== 'dispatched' || !dispatchRecord?.id) return;

    storageService.getItem(STORAGE_KEYS.AUTH_TOKEN).then((token) => {
      webSocketService.connect(dispatchRecord.id, token || undefined);
    });

    const unsubAck = webSocketService.subscribe('CONNECTION_ACK', () => {
      setWsConnected(true);
      void emergencyService.getEmergencyStatus(dispatchRecord.id).then((res) => {
        const remoteStatus = res?.status || res?.data?.status;
        if (!isMounted.current || !remoteStatus) return;
        if (remoteStatus === 'COMPLETED') setLifecycleStatus('COMPLETED');
        else if (remoteStatus === 'CANCELLED') setLifecycleStatus('CANCELLED');
        else if (remoteStatus === 'ACCEPTED' || remoteStatus === 'ASSIGNED') {
          setLifecycleStatus((prev) => (prev === 'EN_ROUTE' || prev === 'ARRIVED' ? prev : 'DRIVER_ASSIGNED'));
        }
      });
    });

    const unsubAssigned = webSocketService.subscribe<DriverAssignedPayload>('DRIVER_ASSIGNED', (msg) => {
      if (msg.payload?.driver) {
        setAssignedDriver({
          driverId: msg.payload.driver.driverId,
          name: msg.payload.driver.name,
          phone: msg.payload.driver.phone,
          ambulanceNumber: msg.payload.ambulance?.registrationNumber,
          ambulanceType: msg.payload.ambulance?.ambulanceType,
        });
        setLifecycleStatus('DRIVER_ASSIGNED');
      }
    });

    const unsubLocation = webSocketService.subscribe<DriverLocationUpdatePayload>(
      'DRIVER_LOCATION_UPDATE',
      (msg) => {
        setLifecycleStatus((prev) =>
          prev === 'COMPLETED' || prev === 'CANCELLED' || prev === 'ARRIVED' ? prev : 'EN_ROUTE'
        );
        if (msg.payload && typeof msg.payload.latitude === 'number' && typeof msg.payload.longitude === 'number') {
          setDriverLocation({
            latitude: msg.payload.latitude,
            longitude: msg.payload.longitude,
            speedMps: msg.payload.speedMps,
            headingDegrees: msg.payload.headingDegrees,
            recordedAt: msg.payload.recordedAt,
          });
        }
      }
    );

    const unsubEta = webSocketService.subscribe<EtaUpdatePayload>('ETA_UPDATE', (msg) => {
      if (!msg.payload) return;
      if (typeof msg.payload.etaMinutes === 'number') setEtaMinutes(msg.payload.etaMinutes);
      if (typeof msg.payload.distanceKm === 'number') {
        setDistanceKm(msg.payload.distanceKm);
        if (msg.payload.distanceKm <= 0.1) {
          setLifecycleStatus((prev) => (prev === 'COMPLETED' || prev === 'CANCELLED' ? prev : 'ARRIVED'));
        }
      }
    });

    const unsubArrived = webSocketService.subscribe('AMBULANCE_ARRIVED', () => {
      setLifecycleStatus('ARRIVED');
    });

    const unsubCompleted = webSocketService.subscribe('EMERGENCY_COMPLETED', () => {
      setLifecycleStatus('COMPLETED');
    });

    const unsubCancelled = webSocketService.subscribe('EMERGENCY_CANCELLED', () => {
      setLifecycleStatus('CANCELLED');
    });

    const pollWs = setInterval(() => {
      setWsConnected(webSocketService.isConnected());
    }, 3000);

    return () => {
      clearInterval(pollWs);
      unsubAck();
      unsubAssigned();
      unsubLocation();
      unsubEta();
      unsubArrived();
      unsubCompleted();
      unsubCancelled();
      webSocketService.disconnect();
    };
  }, [dispatchStatus, dispatchRecord?.id]);

  const handleManualRetry = async () => {
    dispatchAttempted.current = false;
    if (!effectiveLocation) {
      await captureLocation();
      return;
    }
    await triggerAutoDispatch();
  };

  const handleShareLocation = async () => {
    if (!effectiveLocation) return;
    const mapsUrl = `https://www.google.com/maps/search/?api=1&query=${effectiveLocation.latitude},${effectiveLocation.longitude}`;
    await Share.share({
      message: `RapidRescue SOS active${
        assignedDriver ? ` — Ambulance ${assignedDriver.ambulanceNumber || assignedDriver.name} en route` : ''
      }. Live pickup location: ${mapsUrl}`,
    }).catch(() => {});
  };

  const handleConfirmCancel = async () => {
    setShowCancelConfirm(false);
    await emergencyService.cancelEmergency('Patient cancelled emergency');
    setLifecycleStatus('CANCELLED');
    router.replace('/(patient)/home');
  };

  const headlineText =
    lifecycleStatus === 'COMPLETED'
      ? 'Emergency Completed'
      : lifecycleStatus === 'CANCELLED'
      ? 'Emergency Cancelled'
      : lifecycleStatus === 'ARRIVED'
      ? 'Ambulance has arrived'
      : etaMinutes !== null
      ? `Ambulance is ${etaMinutes} min away`
      : assignedDriver
      ? 'Ambulance Assigned & En Route'
      : dispatchStatus === 'dispatched'
      ? 'Finding nearest ambulance...'
      : isServerWaking
      ? 'Waking up emergency server...'
      : 'Dispatching SOS...';

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.background }]}>
      {/* Full-Bleed Map Area */}
      <View style={styles.mapContainer}>
        {effectiveLocation ? (
          <PatientLiveMapView
            fullBleed
            patientLat={effectiveLocation.latitude}
            patientLng={effectiveLocation.longitude}
            driverLocation={driverLocation}
            driverName={assignedDriver?.name}
            ambulanceNumber={assignedDriver?.ambulanceNumber}
            etaMinutes={etaMinutes}
            distanceKm={distanceKm}
          />
        ) : (
          <View style={[styles.mapPlaceholder, { backgroundColor: colors.surfaceElevated }]}>
            <ActivityIndicator size="large" color={colors.primary} />
            <Text allowFontScaling style={[typography.bodySmall, { color: colors.textSecondary, marginTop: 8 }]}>
              Acquiring GPS coordinates...
            </Text>
          </View>
        )}

        {/* Top Overlay Status & Reconnect Banner */}
        <View style={[styles.topOverlay, { paddingHorizontal: spacing.md }]}>
          <StatusChip label={`SOS • ${lifecycleStatus}`} variant="danger" />
          {dispatchStatus === 'dispatched' && !wsConnected && lifecycleStatus !== 'COMPLETED' ? (
            <View style={{ marginTop: spacing.xs }}>
              <Banner
                variant="reconnecting"
                message="Live updates reconnecting..."
              />
            </View>
          ) : null}
        </View>
      </View>

      {/* Bottom Sheet Status & Actions */}
      <BottomSheet>
        <Text allowFontScaling style={[typography.h2, { color: colors.text }]}>
          {headlineText}
        </Text>
        {distanceKm !== null ? (
          <Text allowFontScaling style={[typography.bodySmall, { color: colors.success, fontWeight: '700', marginTop: 2 }]}>
            {distanceKm.toFixed(1)} km away
          </Text>
        ) : null}

        {dispatchStatus === 'failed' ? (
          <ErrorState
            title="Dispatch Failed"
            message={dispatchErrorMessage || 'Could not reach emergency server.'}
            onRetry={() => void handleManualRetry()}
          />
        ) : (
          <>
            <View style={{ marginTop: spacing.md }}>
              <Stepper
                steps={STATUS_STEPS}
                currentKey={lifecycleStatus === 'CANCELLED' ? 'SEARCHING' : lifecycleStatus}
              />
            </View>

            {assignedDriver ? (
              <View style={[styles.driverBox, { marginTop: spacing.md, borderColor: colors.border }]}>
                <View style={{ flex: 1 }}>
                  <Text allowFontScaling style={[typography.h3, { color: colors.text }]}>
                    {assignedDriver.name}
                  </Text>
                  <Text allowFontScaling style={[typography.bodySmall, { color: colors.textSecondary }]}>
                    {assignedDriver.ambulanceNumber || 'Rapid Ambulance'} • {assignedDriver.ambulanceType || 'BLS'}
                  </Text>
                </View>
                {assignedDriver.phone ? (
                  <DSButton
                    title="Call Driver"
                    onPress={() => void Linking.openURL(`tel:${assignedDriver.phone}`)}
                    accessibilityLabel={`Call driver ${assignedDriver.name}`}
                    style={{ minWidth: 112 }}
                  />
                ) : null}
              </View>
            ) : null}

            <View style={[styles.actionRow, { marginTop: spacing.md, gap: spacing.sm }]}>
              <DSButton
                title="Share Live Location"
                variant="ghost"
                onPress={() => void handleShareLocation()}
                style={{ flex: 1 }}
                accessibilityLabel="Share live location with family"
              />
              {lifecycleStatus !== 'COMPLETED' && lifecycleStatus !== 'CANCELLED' ? (
                <DSButton
                  title="Cancel SOS"
                  variant="danger"
                  onPress={() => setShowCancelConfirm(true)}
                  style={{ flex: 1 }}
                  accessibilityLabel="Cancel emergency request"
                />
              ) : (
                <DSButton
                  title="Return Home"
                  onPress={() => router.replace('/(patient)/home')}
                  style={{ flex: 1 }}
                />
              )}
            </View>
          </>
        )}
      </BottomSheet>

      <ConfirmDialog
        visible={showCancelConfirm}
        title="Cancel Emergency?"
        message="Are you sure you want to cancel this ambulance dispatch?"
        confirmLabel="Yes, Cancel"
        cancelLabel="Keep Active"
        destructive
        onConfirm={() => void handleConfirmCancel()}
        onCancel={() => setShowCancelConfirm(false)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  mapContainer: { flex: 1, position: 'relative' },
  mapPlaceholder: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  topOverlay: { position: 'absolute', top: 12, left: 0, right: 0 },
  driverBox: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    gap: 12,
  },
  actionRow: { flexDirection: 'row' },
});
