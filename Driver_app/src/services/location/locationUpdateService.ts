/**
 * RapidRescue Driver Mobile App - Location Synchronization Service
 * Adaptive GPS telemetry frequency + persistent offline FIFO queue:
 * - Active trip: 5-second cadence
 * - Idle online: 15-second cadence (battery saving)
 * - Offline failures are queued in SecureStore and flushed in order on reconnect.
 */

import * as SecureStore from 'expo-secure-store';
import { DriverLocation, DriverLocationUpdatePayload } from '../../types';
import { driverService } from '../driver/driverService';

export interface ILocationUpdateService {
  updateDriverLocation(driverId: string, location: DriverLocation): Promise<void>;
  startPeriodicSync(driverId: string, getLocation: () => DriverLocation | null): void;
  stopPeriodicSync(): void;
  setTripMode(onTrip: boolean): void;
  flushQueue(): Promise<void>;
  getQueuedCount(): number;
  getLastSyncedPayload(): DriverLocationUpdatePayload | null;
}

const IDLE_INTERVAL_MS = 15000;
const ACTIVE_TRIP_INTERVAL_MS = 5000;
const OFFLINE_QUEUE_KEY = 'rr_offline_loc_queue';
const MAX_PERSISTED_QUEUE = 20;

let isOnTrip = false;
let lastSyncedPayload: DriverLocationUpdatePayload | null = null;
let syncIntervalId: ReturnType<typeof setInterval> | null = null;
let lastSyncTimestamp = 0;
let offlineQueue: DriverLocationUpdatePayload[] = [];
let isFlushing = false;
let activeDriverId: string | null = null;
let activeLocationGetter: (() => DriverLocation | null) | null = null;

async function persistQueue(): Promise<void> {
  try {
    const trimmed = offlineQueue.slice(-MAX_PERSISTED_QUEUE);
    await SecureStore.setItemAsync(OFFLINE_QUEUE_KEY, JSON.stringify(trimmed));
  } catch {
    // Non-fatal persistence error
  }
}

async function hydrateQueue(): Promise<void> {
  if (offlineQueue.length > 0) return;
  try {
    const raw = await SecureStore.getItemAsync(OFFLINE_QUEUE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as DriverLocationUpdatePayload[];
      if (Array.isArray(parsed)) {
        offlineQueue = parsed;
      }
    }
  } catch {
    // Ignore corrupt queue
  }
}

async function sendOrQueue(payload: DriverLocationUpdatePayload): Promise<void> {
  await hydrateQueue();

  // Flush older queued fixes first in FIFO order
  if (offlineQueue.length > 0 && !isFlushing) {
    isFlushing = true;
    try {
      while (offlineQueue.length > 0) {
        const next = offlineQueue[0];
        const res = await driverService.updateLocation(next);
        if (!res.success) break;
        offlineQueue.shift();
      }
      await persistQueue();
    } finally {
      isFlushing = false;
    }
  }

  const sent = await driverService.updateLocation(payload);
  if (!sent.success) {
    offlineQueue.push(payload);
    if (offlineQueue.length > 100) {
      offlineQueue.shift();
    }
    await persistQueue();
  }
}

function currentIntervalMs(): number {
  return isOnTrip ? ACTIVE_TRIP_INTERVAL_MS : IDLE_INTERVAL_MS;
}

export const locationUpdateService: ILocationUpdateService = {
  async updateDriverLocation(driverId: string, location: DriverLocation): Promise<void> {
    const payload: DriverLocationUpdatePayload = {
      driverId,
      latitude: location.latitude,
      longitude: location.longitude,
      accuracy: location.accuracy,
      altitude: location.altitude,
      heading: location.heading,
      speed: location.speed,
      timestamp: location.timestamp || Date.now(),
    };

    lastSyncedPayload = payload;

    const now = Date.now();
    if (now - lastSyncTimestamp >= currentIntervalMs()) {
      lastSyncTimestamp = now;
      await sendOrQueue(payload);
    }
  },

  setTripMode(onTrip: boolean): void {
    if (isOnTrip === onTrip) return;
    isOnTrip = onTrip;
    if (syncIntervalId && activeDriverId && activeLocationGetter) {
      this.startPeriodicSync(activeDriverId, activeLocationGetter);
    }
  },

  async flushQueue(): Promise<void> {
    await hydrateQueue();
    if (offlineQueue.length === 0 || isFlushing) return;
    isFlushing = true;
    try {
      while (offlineQueue.length > 0) {
        const next = offlineQueue[0];
        const res = await driverService.updateLocation(next);
        if (!res.success) break;
        offlineQueue.shift();
      }
      await persistQueue();
    } finally {
      isFlushing = false;
    }
  },

  getQueuedCount(): number {
    return offlineQueue.length;
  },

  startPeriodicSync(driverId: string, getLocation: () => DriverLocation | null): void {
    this.stopPeriodicSync();
    activeDriverId = driverId;
    activeLocationGetter = getLocation;

    const initialLoc = getLocation();
    if (initialLoc) {
      void this.updateDriverLocation(driverId, initialLoc);
    }

    syncIntervalId = setInterval(async () => {
      const currentLoc =
        getLocation() ||
        (lastSyncedPayload
          ? {
              latitude: lastSyncedPayload.latitude,
              longitude: lastSyncedPayload.longitude,
              accuracy: lastSyncedPayload.accuracy,
              altitude: lastSyncedPayload.altitude,
              heading: lastSyncedPayload.heading,
              speed: lastSyncedPayload.speed,
              timestamp: Date.now(),
            }
          : null);

      if (currentLoc) {
        const payload: DriverLocationUpdatePayload = {
          driverId,
          latitude: currentLoc.latitude,
          longitude: currentLoc.longitude,
          accuracy: currentLoc.accuracy,
          altitude: currentLoc.altitude,
          heading: currentLoc.heading,
          speed: currentLoc.speed,
          timestamp: Date.now(),
        };
        lastSyncedPayload = payload;
        lastSyncTimestamp = Date.now();
        await sendOrQueue(payload);
      }
    }, currentIntervalMs());
  },

  stopPeriodicSync(): void {
    if (syncIntervalId) {
      clearInterval(syncIntervalId);
      syncIntervalId = null;
    }
  },

  getLastSyncedPayload(): DriverLocationUpdatePayload | null {
    return lastSyncedPayload;
  },
};
