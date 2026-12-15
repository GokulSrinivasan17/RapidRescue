/**
 * RapidRescue Driver Mobile App - Background Location Task
 * Defines the module-scope Expo TaskManager task for Android background GPS tracking
 * and provides idempotent lifecycle controls.
 */

import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { Platform } from 'react-native';
import { tokenStorage } from '../auth/tokenStorage';
import { driverService } from '../driver/driverService';

export const BACKGROUND_LOCATION_TASK_NAME = 'RAPIDRESCUE_DRIVER_BACKGROUND_LOCATION';

const MIN_SEND_INTERVAL_MS = 10000;
const DUPLICATE_COORD_THRESHOLD_DEGREES = 0.00002; // ~2.2 meters
const HEARTBEAT_REFRESH_MS = 15000;

interface BackgroundTaskData {
  locations?: Location.LocationObject[];
}

interface LastSentFix {
  latitude: number;
  longitude: number;
  locationTimestamp: number;
  sentAtMs: number;
}

let lastSentFix: LastSentFix | null = null;
let isSendingInBackground = false;
let trackingEpoch = 0;

/**
 * Checks whether a fix is a redundant duplicate within the short throttle window,
 * while still allowing periodic ~15s heartbeats so backend staleness checks stay fresh.
 */
function shouldSkipLocationFix(loc: Location.LocationObject, nowMs: number): boolean {
  if (!lastSentFix) {
    return false;
  }

  const locTs = loc.timestamp || nowMs;
  if (locTs === lastSentFix.locationTimestamp && nowMs - lastSentFix.sentAtMs < HEARTBEAT_REFRESH_MS) {
    return true;
  }

  const elapsedMs = nowMs - lastSentFix.sentAtMs;
  const latDiff = Math.abs(loc.coords.latitude - lastSentFix.latitude);
  const lonDiff = Math.abs(loc.coords.longitude - lastSentFix.longitude);
  const isSameSpot =
    latDiff < DUPLICATE_COORD_THRESHOLD_DEGREES &&
    lonDiff < DUPLICATE_COORD_THRESHOLD_DEGREES;

  if (elapsedMs < MIN_SEND_INTERVAL_MS) {
    return true;
  }

  if (isSameSpot && elapsedMs < HEARTBEAT_REFRESH_MS) {
    return true;
  }

  return false;
}

/**
 * Resets in-memory deduplication state (called on OFFLINE / logout).
 */
export function clearBackgroundTrackingState(): void {
  trackingEpoch += 1;
  lastSentFix = null;
  isSendingInBackground = false;
}

/**
 * Safely stops background location updates if active.
 */
export async function stopBackgroundLocationTracking(): Promise<void> {
  clearBackgroundTrackingState();
  try {
    const isDefined = TaskManager.isTaskDefined(BACKGROUND_LOCATION_TASK_NAME);
    if (!isDefined) {
      return;
    }
    const hasStarted = await Location.hasStartedLocationUpdatesAsync(BACKGROUND_LOCATION_TASK_NAME);
    if (hasStarted) {
      await Location.stopLocationUpdatesAsync(BACKGROUND_LOCATION_TASK_NAME);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unknown stop error';
    console.warn(`[BackgroundLocation] Failed to stop task cleanly: ${msg}`);
  }
}

/**
 * Module-scope TaskManager registration.
 * Runs even when the app is backgrounded on Android via the Foreground Service.
 */
if (!TaskManager.isTaskDefined(BACKGROUND_LOCATION_TASK_NAME)) {
  TaskManager.defineTask<BackgroundTaskData>(
    BACKGROUND_LOCATION_TASK_NAME,
    async ({ data, error }) => {
      if (error) {
        console.warn(`[BackgroundLocation] Task error: ${error.message || 'Unknown location error'}`);
        return;
      }

      const locations = data?.locations;
      if (!locations || locations.length === 0) {
        return;
      }

      // Take the most recent fix from the batch
      const latest = locations[locations.length - 1];
      if (
        !latest?.coords ||
        typeof latest.coords.latitude !== 'number' ||
        typeof latest.coords.longitude !== 'number'
      ) {
        return;
      }

      if (isSendingInBackground) {
        return;
      }

      const nowMs = Date.now();
      if (shouldSkipLocationFix(latest, nowMs)) {
        return;
      }

      // Acquire concurrency lock synchronously BEFORE any await to prevent race conditions
      isSendingInBackground = true;
      const currentEpoch = trackingEpoch;

      try {
        // Verify driver authentication token exists before transmitting
        const token = await tokenStorage.getToken();
        if (!token) {
          console.warn('[BackgroundLocation] Missing auth token; stopping background location updates.');
          await stopBackgroundLocationTracking();
          return;
        }

        // Abort if tracking was stopped/cleared while awaiting token
        if (currentEpoch !== trackingEpoch) {
          return;
        }

        const result = await driverService.updateLocation({
          driverId: 'current',
          latitude: latest.coords.latitude,
          longitude: latest.coords.longitude,
          accuracy: latest.coords.accuracy ?? undefined,
          altitude: latest.coords.altitude ?? undefined,
          heading: latest.coords.heading ?? undefined,
          speed: latest.coords.speed ?? undefined,
          timestamp: latest.timestamp || nowMs,
        });

        if (result.success && currentEpoch === trackingEpoch) {
          lastSentFix = {
            latitude: latest.coords.latitude,
            longitude: latest.coords.longitude,
            locationTimestamp: latest.timestamp || nowMs,
            sentAtMs: nowMs,
          };
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Network or telemetry error';
        console.warn(`[BackgroundLocation] Location sync error: ${msg}`);
      } finally {
        isSendingInBackground = false;
      }
    }
  );
}

/**
 * Starts background location tracking idempotently with an Android Foreground Service notification.
 */
export async function startBackgroundLocationTracking(): Promise<{
  started: boolean;
  error?: string;
}> {
  if (Platform.OS === 'web') {
    return { started: false, error: 'Background location is not supported on web.' };
  }

  try {
    if (!TaskManager.isTaskDefined(BACKGROUND_LOCATION_TASK_NAME)) {
      return {
        started: false,
        error: 'Background location task is not defined.',
      };
    }

    const fg = await Location.getForegroundPermissionsAsync();
    if (fg.status !== 'granted') {
      return {
        started: false,
        error: 'Foreground location permission is required.',
      };
    }

    const bg = await Location.getBackgroundPermissionsAsync();
    if (bg.status !== 'granted') {
      return {
        started: false,
        error: 'Background location permission ("Allow all the time") is required.',
      };
    }

    // Idempotent check: do not start duplicate background tasks
    const alreadyStarted = await Location.hasStartedLocationUpdatesAsync(BACKGROUND_LOCATION_TASK_NAME);
    if (alreadyStarted) {
      return { started: true };
    }

    await Location.startLocationUpdatesAsync(BACKGROUND_LOCATION_TASK_NAME, {
      accuracy: Location.Accuracy.Balanced,
      timeInterval: 15000,
      distanceInterval: 5,
      deferredUpdatesInterval: 15000,
      deferredUpdatesDistance: 5,
      pausesUpdatesAutomatically: false,
      showsBackgroundLocationIndicator: true,
      foregroundService: {
        notificationTitle: 'RapidRescue Driver Active',
        notificationBody: 'Sharing live ambulance location with emergency dispatch.',
        notificationColor: '#DC2626',
        killServiceOnDestroy: true,
      },
    });

    return { started: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to start background location service.';
    console.warn(`[BackgroundLocation] Start failed: ${msg}`);
    return { started: false, error: msg };
  }
}

/**
 * Returns whether the background location task is currently registered and active.
 */
export async function isBackgroundLocationTrackingActive(): Promise<boolean> {
  if (Platform.OS === 'web') {
    return false;
  }
  try {
    if (!TaskManager.isTaskDefined(BACKGROUND_LOCATION_TASK_NAME)) {
      return false;
    }
    return await Location.hasStartedLocationUpdatesAsync(BACKGROUND_LOCATION_TASK_NAME);
  } catch {
    return false;
  }
}

/**
 * Adjusts background GPS cadence: faster on active trip (5s / 5m) vs slower when idle (15s / 25m).
 */
export async function setBackgroundTripMode(onTrip: boolean): Promise<void> {
  if (Platform.OS === 'web') {
    return;
  }
  try {
    const started = await isBackgroundLocationTrackingActive();
    if (!started) {
      return;
    }
    await Location.startLocationUpdatesAsync(BACKGROUND_LOCATION_TASK_NAME, {
      accuracy: onTrip ? Location.Accuracy.High : Location.Accuracy.Balanced,
      timeInterval: onTrip ? 5000 : 15000,
      distanceInterval: onTrip ? 5 : 25,
      deferredUpdatesInterval: onTrip ? 5000 : 15000,
      deferredUpdatesDistance: onTrip ? 5 : 25,
      pausesUpdatesAutomatically: false,
      showsBackgroundLocationIndicator: true,
      foregroundService: {
        notificationTitle: onTrip ? 'RapidRescue Active Trip' : 'RapidRescue Driver Active',
        notificationBody: onTrip
          ? 'High-frequency GPS active for emergency response.'
          : 'Sharing live ambulance location with emergency dispatch.',
        notificationColor: '#DC2626',
        killServiceOnDestroy: true,
      },
    });
  } catch {
    // Non-fatal reconfiguration failure
  }
}
