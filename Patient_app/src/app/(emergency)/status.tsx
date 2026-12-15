/**
 * RapidRescue Emergency Processing & Status Screen
 *
 * Requirements:
 * - Displays:
 *   🚨 EMERGENCY ACTIVE
 *   ✓ Location detected
 *   ✓ Front photo captured
 *   ✓ Rear photo captured
 *   Then: "Preparing ambulance request..."
 * - Patient does NOT press any manual button to dispatch
 * - Typed data model: EmergencyCaptureData (no `any`)
 * - Subscribes to live WebSocket telemetry:
 *   - DRIVER_ASSIGNED: Displays assigned driver name, phone, and vehicle registration
 *   - ETA_UPDATE: Displays live ETA and distance updates
 *   - EMERGENCY_COMPLETED / EMERGENCY_CANCELLED lifecycle transitions
 * - Direct contact with assigned responder via Call Driver button
 * - Safe cancellation
 */

import React, { useEffect, useState, useRef, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Image,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
  Linking,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/hooks/useTheme';
import { useLocation } from '@/hooks/useLocation';
import { locationService } from '@/services/location.service';
import {
  emergencyService,
  DispatchOutcome,
} from '@/services/emergency.service';
import { webSocketService } from '@/services/websocket.service';
import { storageService, STORAGE_KEYS } from '@/services/storage.service';
import { PulseDot } from '@/components/common/PulseDot';
import { StatusBadge } from '@/components/common/StatusBadge';
import { PatientLiveMapView } from '@/components/emergency/PatientLiveMapView';
import {
  EmergencyCaptureData,
  EmergencyRecord,
} from '@/types/emergency.types';
import {
  DriverAssignedPayload,
  EtaUpdatePayload,
  DriverLocationUpdatePayload,
  EmergencyCompletedPayload,
  EmergencyCancelledPayload,
} from '@/types/socket.types';

export default function EmergencyStatusScreen() {
  const router = useRouter();
  const { colors, borderRadius } = useTheme();
  const params = useLocalSearchParams<{ frontPhotoUri?: string; rearPhotoUri?: string }>();

  // Photos passed from automated camera screen
  const frontPhotoUri = params.frontPhotoUri ?? null;
  const rearPhotoUri = params.rearPhotoUri ?? null;

  // GPS Location Hook
  const {
    isFetching: isFetchingLocation,
    location,
    address,
    error: locationError,
    errorMessage: locationErrorMessage,
    requestAndCapture: captureLocation,
  } = useLocation();

  // Dispatch state
  const [dispatchStatus, setDispatchStatus] = useState<
    'preparing' | 'sending' | 'dispatched' | 'failed'
  >('preparing');
  const [dispatchRecord, setDispatchRecord] = useState<EmergencyRecord | null>(null);
  const [dispatchErrorMessage, setDispatchErrorMessage] = useState<string | null>(null);
  const [isServerWaking, setIsServerWaking] = useState(false);

  // Live Responder & Telemetry state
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
    'SEARCHING' | 'DRIVER_ASSIGNED' | 'EN_ROUTE' | 'COMPLETED' | 'CANCELLED'
  >('SEARCHING');

  // Guards to trigger auto-dispatch exactly once
  const dispatchAttempted = useRef(false);
  const isMounted = useRef(true);

  // 1. Kick off location if not already cached
  useEffect(() => {
    isMounted.current = true;
    const cached = emergencyService.getCachedLocation();

    if (!cached.location) {
      captureLocation();
    }

    return () => {
      isMounted.current = false;
    };
  }, [captureLocation]);

  // Read effective location (from cache or live hook)
  const cached = emergencyService.getCachedLocation();
  const effectiveLocation = cached.location ?? location;
  const effectiveAddress = cached.address ?? address;
  const locationResolved = effectiveLocation !== null || (!isFetchingLocation && locationError !== null);

  // 2. Trigger Automatic Dispatch once Location & Photos are ready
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
      frontPhotoUri: frontPhotoUri ?? '',
      rearPhotoUri: rearPhotoUri ?? '',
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
      triggerAutoDispatch();
    }
  }, [locationResolved, triggerAutoDispatch]);

  // Show cold-start "waking up server" indicator if dispatch takes > 4s
  useEffect(() => {
    if (dispatchStatus !== 'sending') {
      setIsServerWaking(false);
      return;
    }
    const timer = setTimeout(() => {
      if (isMounted.current) {
        setIsServerWaking(true);
      }
    }, 4000);
    return () => clearTimeout(timer);
  }, [dispatchStatus]);

  // 3. Connect to real-time WebSocket when emergency is dispatched
  useEffect(() => {
    if (dispatchStatus === 'dispatched' && dispatchRecord?.id) {
      storageService.getItem(STORAGE_KEYS.AUTH_TOKEN).then((token) => {
        webSocketService.connect(dispatchRecord.id, token || undefined);
      });

      const unsubAssigned = webSocketService.subscribe<DriverAssignedPayload>(
        'DRIVER_ASSIGNED',
        (msg) => {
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
        }
      );

      const unsubLocation = webSocketService.subscribe<DriverLocationUpdatePayload>(
        'DRIVER_LOCATION_UPDATE',
        (msg) => {
          setLifecycleStatus((prev) => (prev === 'COMPLETED' || prev === 'CANCELLED' ? prev : 'EN_ROUTE'));
          if (
            msg.payload &&
            typeof msg.payload.latitude === 'number' &&
            typeof msg.payload.longitude === 'number'
          ) {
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

      const unsubEta = webSocketService.subscribe<EtaUpdatePayload>(
        'ETA_UPDATE',
        (msg) => {
          if (msg.payload) {
            if (typeof msg.payload.etaMinutes === 'number') {
              setEtaMinutes(msg.payload.etaMinutes);
            }
            if (typeof msg.payload.distanceKm === 'number') {
              setDistanceKm(msg.payload.distanceKm);
            }
          }
        }
      );

      const unsubCompleted = webSocketService.subscribe<EmergencyCompletedPayload>(
        'EMERGENCY_COMPLETED',
        () => {
          setLifecycleStatus('COMPLETED');
        }
      );

      const unsubCancelled = webSocketService.subscribe<EmergencyCancelledPayload>(
        'EMERGENCY_CANCELLED',
        () => {
          setLifecycleStatus('CANCELLED');
        }
      );

      const unsubAck = webSocketService.subscribe('CONNECTION_ACK', () => {
        void emergencyService.getEmergencyStatus(dispatchRecord.id).then((res) => {
          const remoteStatus = res?.status || res?.data?.status;
          if (!isMounted.current || !remoteStatus) return;
          if (remoteStatus === 'COMPLETED') setLifecycleStatus('COMPLETED');
          else if (remoteStatus === 'CANCELLED') setLifecycleStatus('CANCELLED');
          else if (remoteStatus === 'ACCEPTED' || remoteStatus === 'ASSIGNED') {
            setLifecycleStatus((prev) => (prev === 'EN_ROUTE' ? prev : 'DRIVER_ASSIGNED'));
          }
        });
      });

      return () => {
        unsubAssigned();
        unsubLocation();
        unsubEta();
        unsubCompleted();
        unsubCancelled();
        unsubAck();
        webSocketService.disconnect();
      };
    }
  }, [dispatchStatus, dispatchRecord?.id]);

  // Controlled Retry if dispatch failed
  const handleManualRetry = async () => {
    dispatchAttempted.current = false;
    if (!effectiveLocation) {
      await captureLocation();
      return;
    }
    triggerAutoDispatch();
  };

  // Safe cancellation
  const handleCancelEmergency = () => {
    Alert.alert(
      'Cancel Emergency',
      'Are you sure you want to cancel this active emergency request?',
      [
        { text: 'No, Keep Active', style: 'cancel' },
        {
          text: 'Yes, Cancel Emergency',
          style: 'destructive',
          onPress: async () => {
            await emergencyService.cancelEmergency('User cancelled');
            router.replace('/(patient)/home');
          },
        },
      ]
    );
  };

  const handleCallDriver = () => {
    if (assignedDriver?.phone) {
      Linking.openURL(`tel:${assignedDriver.phone}`);
    } else {
      Alert.alert('Phone Not Available', 'Driver phone number is not available yet.');
    }
  };

  const handleCallEmergencyHelpline = () => {
    Linking.openURL('tel:108');
  };

  return (
    <SafeAreaView style={[styles.safeArea, { backgroundColor: colors.background }]}>
      {/* Top Emergency Active Header */}
      <View style={[styles.headerBanner, { backgroundColor: '#DC2626' }]}>
        <View style={styles.headerLeft}>
          <PulseDot color="#FFFFFF" size={10} />
          <Text style={styles.headerTitle}>EMERGENCY ACTIVE</Text>
        </View>
        {lifecycleStatus !== 'COMPLETED' && lifecycleStatus !== 'CANCELLED' && (
          <TouchableOpacity
            style={styles.cancelHeaderBtn}
            onPress={handleCancelEmergency}
          >
            <Text style={styles.cancelHeaderText}>Cancel</Text>
          </TouchableOpacity>
        )}
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {/* Main Status Announcement */}
        <Text style={[styles.headline, { color: colors.text }]}>
          {lifecycleStatus === 'COMPLETED'
            ? 'Emergency Care Completed'
            : lifecycleStatus === 'CANCELLED'
            ? 'Emergency Request Cancelled'
            : assignedDriver
            ? 'Ambulance Assigned & En Route'
            : dispatchStatus === 'dispatched'
            ? 'Ambulance Request Dispatched'
            : 'Preparing ambulance request...'}
        </Text>
        <Text style={[styles.subheadline, { color: colors.textSecondary }]}>
          {lifecycleStatus === 'COMPLETED'
            ? 'The medical responder has completed this incident protocol.'
            : lifecycleStatus === 'CANCELLED'
            ? 'This emergency incident has been cancelled.'
            : assignedDriver
            ? 'Your dedicated driver and ambulance unit have been dispatched to your exact GPS coordinates.'
            : dispatchStatus === 'dispatched'
            ? 'Emergency response coordinators have received your location and photos. Searching eligible ambulances...'
            : isServerWaking
            ? 'Waking up emergency server... Please stay on this screen.'
            : 'Gathering emergency data automatically. No action needed.'}
        </Text>

        {/* 🚑 ASSIGNED DRIVER & AMBULANCE CARD */}
        {assignedDriver && lifecycleStatus !== 'COMPLETED' && lifecycleStatus !== 'CANCELLED' && (
          <View
            style={[
              styles.assignedCard,
              {
                backgroundColor: colors.card,
                borderColor: '#10B981',
                borderRadius: borderRadius.lg,
              },
            ]}
          >
            <View style={styles.assignedHeader}>
              <View style={styles.assignedBadge}>
                <Ionicons name="medical" size={16} color="#FFFFFF" />
                <Text style={styles.assignedBadgeText}>DISPATCHED UNIT</Text>
              </View>
              {etaMinutes !== null && (
                <View style={styles.etaBadge}>
                  <Ionicons name="time" size={14} color="#10B981" />
                  <Text style={styles.etaText}>
                    {etaMinutes} min{etaMinutes === 1 ? '' : 's'}
                    {distanceKm !== null ? ` (${distanceKm.toFixed(1)} km)` : ''}
                  </Text>
                </View>
              )}
            </View>

            <View style={styles.driverInfoRow}>
              <View style={[styles.driverAvatar, { backgroundColor: colors.backgroundElement }]}>
                <Ionicons name="person" size={24} color={colors.primary} />
              </View>
              <View style={styles.driverMeta}>
                <Text style={[styles.driverName, { color: colors.text }]}>
                  {assignedDriver.name}
                </Text>
                <Text style={[styles.ambulanceNumber, { color: colors.textSecondary }]}>
                  {assignedDriver.ambulanceNumber || 'Rapid Ambulance Unit'} •{' '}
                  <Text style={{ color: colors.accent, fontWeight: '700' }}>
                    {assignedDriver.ambulanceType || 'BLS'}
                  </Text>
                </Text>
              </View>
            </View>

            <View style={styles.actionButtonsRow}>
              {assignedDriver.phone ? (
                <TouchableOpacity
                  style={[styles.callDriverBtn, { backgroundColor: '#10B981', borderRadius: borderRadius.md }]}
                  onPress={handleCallDriver}
                >
                  <Ionicons name="call" size={16} color="#FFFFFF" />
                  <Text style={styles.callDriverText}>Call Driver ({assignedDriver.phone})</Text>
                </TouchableOpacity>
              ) : null}
              <TouchableOpacity
                style={[styles.emergencyHelplineBtn, { borderRadius: borderRadius.md }]}
                onPress={handleCallEmergencyHelpline}
              >
                <Ionicons name="alert-circle" size={16} color="#DC2626" />
                <Text style={styles.emergencyHelplineText}>108 Helpline</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}

        {/* 🗺️ LIVE AMBULANCE MAP & TELEMETRY */}
        {assignedDriver &&
          effectiveLocation &&
          lifecycleStatus !== 'COMPLETED' &&
          lifecycleStatus !== 'CANCELLED' && (
            <PatientLiveMapView
              patientLat={effectiveLocation.latitude}
              patientLng={effectiveLocation.longitude}
              driverLocation={driverLocation}
              driverName={assignedDriver.name}
              ambulanceNumber={assignedDriver.ambulanceNumber}
              etaMinutes={etaMinutes}
              distanceKm={distanceKm}
            />
          )}

        {/* Status Checklist Cards */}
        <View style={styles.stepsContainer}>
          {/* STEP 1: GPS Location */}
          <View
            style={[
              styles.stepCard,
              {
                backgroundColor: colors.card,
                borderColor: colors.cardBorder,
                borderRadius: borderRadius.md,
              },
            ]}
          >
            <View style={styles.stepIconWrapper}>
              {isFetchingLocation && !effectiveLocation ? (
                <ActivityIndicator size="small" color={colors.primary} />
              ) : effectiveLocation ? (
                <Ionicons name="checkmark-circle" size={22} color={colors.success} />
              ) : (
                <Ionicons name="warning" size={22} color={colors.amber} />
              )}
            </View>
            <View style={styles.stepContent}>
              <Text style={[styles.stepTitle, { color: colors.text }]}>
                {isFetchingLocation && !effectiveLocation
                  ? 'Detecting GPS location…'
                  : effectiveLocation
                  ? 'Location detected'
                  : 'GPS location unavailable'}
              </Text>
              {effectiveLocation && (
                <Text style={[styles.stepDetail, { color: colors.textSecondary }]}>
                  {locationService.formatCoordinates(effectiveLocation.latitude, effectiveLocation.longitude)} (
                  {locationService.formatAccuracy(effectiveLocation.accuracy)})
                </Text>
              )}
              {effectiveAddress && (
                <Text style={[styles.stepDetailSub, { color: colors.textMuted }]}>
                  {effectiveAddress.formattedAddress}
                </Text>
              )}
              {locationErrorMessage && !effectiveLocation && (
                <Text style={[styles.stepWarning, { color: colors.primary }]}>
                  {locationErrorMessage}
                </Text>
              )}
            </View>
          </View>

          {/* STEP 2: Front Photo */}
          <View
            style={[
              styles.stepCard,
              {
                backgroundColor: colors.card,
                borderColor: colors.cardBorder,
                borderRadius: borderRadius.md,
              },
            ]}
          >
            <View style={styles.stepIconWrapper}>
              {frontPhotoUri ? (
                <Ionicons name="checkmark-circle" size={22} color={colors.success} />
              ) : (
                <Ionicons name="warning" size={22} color={colors.amber} />
              )}
            </View>
            <View style={styles.stepContent}>
              <Text style={[styles.stepTitle, { color: colors.text }]}>
                {frontPhotoUri ? 'Front photo captured' : 'Front photo unavailable'}
              </Text>
              {frontPhotoUri && (
                <Text style={[styles.stepDetail, { color: colors.textSecondary }]}>
                  Patient emergency portrait secured
                </Text>
              )}
            </View>
            {frontPhotoUri && (
              <Image
                source={{ uri: frontPhotoUri }}
                style={[styles.thumbnail, { borderRadius: borderRadius.sm }]}
              />
            )}
          </View>

          {/* STEP 3: Rear Photo */}
          <View
            style={[
              styles.stepCard,
              {
                backgroundColor: colors.card,
                borderColor: colors.cardBorder,
                borderRadius: borderRadius.md,
              },
            ]}
          >
            <View style={styles.stepIconWrapper}>
              {rearPhotoUri ? (
                <Ionicons name="checkmark-circle" size={22} color={colors.success} />
              ) : (
                <Ionicons name="warning" size={22} color={colors.amber} />
              )}
            </View>
            <View style={styles.stepContent}>
              <Text style={[styles.stepTitle, { color: colors.text }]}>
                {rearPhotoUri ? 'Rear photo captured' : 'Rear photo unavailable'}
              </Text>
              {rearPhotoUri && (
                <Text style={[styles.stepDetail, { color: colors.textSecondary }]}>
                  Surroundings evidence secured
                </Text>
              )}
            </View>
            {rearPhotoUri && (
              <Image
                source={{ uri: rearPhotoUri }}
                style={[styles.thumbnail, { borderRadius: borderRadius.sm }]}
              />
            )}
          </View>

          {/* STEP 4: Ambulance Request Status */}
          <View
            style={[
              styles.stepCard,
              {
                backgroundColor: colors.card,
                borderColor: colors.cardBorder,
                borderRadius: borderRadius.md,
              },
            ]}
          >
            <View style={styles.stepIconWrapper}>
              {dispatchStatus === 'sending' ? (
                <ActivityIndicator size="small" color="#DC2626" />
              ) : dispatchStatus === 'dispatched' ? (
                <Ionicons name="checkmark-circle" size={22} color={colors.success} />
              ) : dispatchStatus === 'failed' ? (
                <Ionicons name="alert-circle" size={22} color={colors.primary} />
              ) : (
                <Ionicons name="ellipse-outline" size={22} color={colors.textMuted} />
              )}
            </View>
            <View style={styles.stepContent}>
              <Text style={[styles.stepTitle, { color: colors.text }]}>
                {dispatchStatus === 'sending'
                  ? 'Preparing ambulance request…'
                  : dispatchStatus === 'dispatched'
                  ? 'Ambulance request sent to dispatch network'
                  : dispatchStatus === 'failed'
                  ? 'Dispatch request failed'
                  : 'Awaiting evidence compilation…'}
              </Text>
              {dispatchStatus === 'dispatched' && (
                <Text style={[styles.stepDetail, { color: colors.textSecondary }]}>
                  Emergency ID: {dispatchRecord?.id}
                </Text>
              )}
              {dispatchErrorMessage && (
                <Text style={[styles.stepWarning, { color: colors.primary }]}>
                  {dispatchErrorMessage}
                </Text>
              )}
            </View>
          </View>
        </View>

        {/* Live Search Card (Visible while searching before assignment) */}
        {dispatchStatus === 'dispatched' && !assignedDriver && lifecycleStatus !== 'COMPLETED' && lifecycleStatus !== 'CANCELLED' && (
          <View
            style={[
              styles.dispatchActiveCard,
              {
                backgroundColor: colors.card,
                borderColor: colors.cardBorder,
                borderRadius: borderRadius.lg,
              },
            ]}
          >
            <View style={styles.dispatchRow}>
              <PulseDot color={colors.primary} size={10} />
              <Text style={[styles.dispatchTitle, { color: colors.text }]}>
                Dispatching nearest eligible ambulance…
              </Text>
            </View>
            <Text style={[styles.dispatchSubtitle, { color: colors.textSecondary }]}>
              RapidRescue dispatch engine is searching online verified drivers in your vicinity and calculating arrival routes.
            </Text>
            <View style={styles.badgeRow}>
              <StatusBadge label="CRITICAL" variant="emergency" />
              <StatusBadge label="LIVE GPS ACTIVE" variant="success" />
            </View>
          </View>
        )}

        {/* Lifecycle Completion Banner */}
        {(lifecycleStatus === 'COMPLETED' || lifecycleStatus === 'CANCELLED') && (
          <View
            style={[
              styles.completedCard,
              {
                backgroundColor: colors.card,
                borderColor: lifecycleStatus === 'COMPLETED' ? colors.success : colors.amber,
                borderRadius: borderRadius.lg,
              },
            ]}
          >
            <Ionicons
              name={lifecycleStatus === 'COMPLETED' ? 'checkmark-circle' : 'close-circle'}
              size={36}
              color={lifecycleStatus === 'COMPLETED' ? colors.success : colors.amber}
            />
            <Text style={[styles.completedTitle, { color: colors.text }]}>
              {lifecycleStatus === 'COMPLETED'
                ? 'Ambulance Incident Completed'
                : 'Emergency Incident Cancelled'}
            </Text>
            <Text style={[styles.completedSubtitle, { color: colors.textSecondary }]}>
              {lifecycleStatus === 'COMPLETED'
                ? 'Thank you for using RapidRescue. Patient has been safely handled.'
                : 'The emergency ticket was cancelled.'}
            </Text>
            <TouchableOpacity
              style={[styles.returnHomeBtn, { backgroundColor: colors.primary, borderRadius: borderRadius.md }]}
              onPress={() => router.replace('/(patient)/home')}
            >
              <Text style={styles.returnHomeText}>Return to Home</Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Failed Dispatch Retry */}
        {dispatchStatus === 'failed' && (
          <TouchableOpacity
            style={[
              styles.retryButton,
              { backgroundColor: colors.primary, borderRadius: borderRadius.md },
            ]}
            onPress={handleManualRetry}
          >
            <Ionicons name="refresh" size={18} color="#FFFFFF" />
            <Text style={styles.retryButtonText}>RETRY DISPATCH</Text>
          </TouchableOpacity>
        )}
      </ScrollView>

      {/* Safety Notice Footer */}
      <View
        style={[
          styles.footerNotice,
          { backgroundColor: colors.backgroundElement, borderTopColor: colors.cardBorder },
        ]}
      >
        <Ionicons name="shield-checkmark" size={16} color={colors.success} />
        <Text style={[styles.footerNoticeText, { color: colors.textSecondary }]}>
          Your location and emergency photos are encrypted and transmitted directly to responders.
        </Text>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  headerBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  headerTitle: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '900',
    letterSpacing: 0.8,
  },
  cancelHeaderBtn: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
    backgroundColor: 'rgba(255,255,255,0.2)',
  },
  cancelHeaderText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 32,
  },
  headline: {
    fontSize: 22,
    fontWeight: '800',
    marginTop: 8,
    marginBottom: 4,
  },
  subheadline: {
    fontSize: 14,
    marginBottom: 16,
    lineHeight: 20,
  },
  assignedCard: {
    padding: 16,
    borderWidth: 2,
    marginBottom: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.1,
    shadowRadius: 8,
    elevation: 3,
  },
  assignedHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  assignedBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#10B981',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  assignedBadgeText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '800',
  },
  etaBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(16, 185, 129, 0.1)',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
  },
  etaText: {
    color: '#10B981',
    fontSize: 12,
    fontWeight: '800',
  },
  driverInfoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 14,
  },
  driverAvatar: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  driverMeta: {
    flex: 1,
  },
  driverName: {
    fontSize: 16,
    fontWeight: '800',
  },
  ambulanceNumber: {
    fontSize: 13,
    marginTop: 2,
  },
  actionButtonsRow: {
    flexDirection: 'row',
    gap: 10,
  },
  callDriverBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    paddingHorizontal: 12,
  },
  callDriverText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  emergencyHelplineBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderWidth: 1,
    borderColor: '#DC2626',
  },
  emergencyHelplineText: {
    color: '#DC2626',
    fontSize: 13,
    fontWeight: '700',
  },
  stepsContainer: {
    gap: 10,
  },
  stepCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 14,
    borderWidth: 1,
    gap: 12,
  },
  stepIconWrapper: {
    width: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepContent: {
    flex: 1,
  },
  stepTitle: {
    fontSize: 14,
    fontWeight: '700',
  },
  stepDetail: {
    fontSize: 12,
    marginTop: 2,
  },
  stepDetailSub: {
    fontSize: 11,
    marginTop: 2,
  },
  stepWarning: {
    fontSize: 11,
    fontWeight: '600',
    marginTop: 2,
  },
  thumbnail: {
    width: 44,
    height: 44,
  },
  dispatchActiveCard: {
    padding: 16,
    borderWidth: 1,
    marginTop: 16,
  },
  dispatchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 8,
  },
  dispatchTitle: {
    fontSize: 15,
    fontWeight: '800',
  },
  dispatchSubtitle: {
    fontSize: 13,
    lineHeight: 18,
    marginBottom: 12,
  },
  badgeRow: {
    flexDirection: 'row',
    gap: 8,
  },
  completedCard: {
    padding: 20,
    borderWidth: 2,
    alignItems: 'center',
    marginTop: 16,
  },
  completedTitle: {
    fontSize: 18,
    fontWeight: '800',
    marginTop: 10,
    marginBottom: 6,
  },
  completedSubtitle: {
    fontSize: 13,
    textAlign: 'center',
    marginBottom: 16,
    lineHeight: 18,
  },
  returnHomeBtn: {
    paddingVertical: 12,
    paddingHorizontal: 24,
  },
  returnHomeText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
  },
  retryButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    padding: 14,
    marginTop: 16,
  },
  retryButtonText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
  },
  footerNotice: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    gap: 8,
    borderTopWidth: 1,
  },
  footerNoticeText: {
    fontSize: 11,
    flex: 1,
    lineHeight: 16,
  },
});
