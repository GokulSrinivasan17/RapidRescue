/**
 * RapidRescue WebSocket Contract Types
 *
 * Real-time event contracts for bidirectional communication with FastAPI backend.
 */

import { EmergencyStatus } from './emergency.types';
import { LiveTelemetry } from './tracking.types';

export type WebSocketEventType =
  | 'CONNECTION_ACK'
  | 'EMERGENCY_SEARCHING'
  | 'STATUS_CHANGED'
  | 'DRIVER_ASSIGNED'
  | 'DRIVER_LOCATION_UPDATE'
  | 'ETA_UPDATE'
  | 'TELEMETRY_UPDATE'
  | 'AMBULANCE_ARRIVED'
  | 'EMERGENCY_COMPLETED'
  | 'EMERGENCY_CANCELLED'
  | 'REQUEST_UPDATE'
  | 'ERROR'
  | '*';

export interface WebSocketMessage<T = unknown> {
  event: WebSocketEventType;
  emergencyId: string;
  payload: T;
  timestamp: string;
}

export interface DriverAssignedPayload {
  emergencyId: string;
  driver: {
    driverId: string;
    name: string;
    phone?: string;
  };
  ambulance: {
    ambulanceId?: string;
    registrationNumber?: string;
    ambulanceType?: string;
  };
  assignedAt: string;
}

export interface DriverLocationUpdatePayload {
  emergencyId: string;
  driverId: string;
  ambulanceId?: string;
  latitude: number;
  longitude: number;
  accuracy?: number;
  speedMps?: number;
  headingDegrees?: number;
  recordedAt: string;
}

export interface EtaUpdatePayload {
  emergencyId: string;
  distanceKm: number;
  etaMinutes: number;
  updatedAt: string;
}

export interface EmergencyCompletedPayload {
  requestId?: string;
  emergencyId: string;
  status: string;
  completedAt: string;
}

export interface EmergencyCancelledPayload {
  emergencyId: string;
  status: string;
  cancelledAt: string;
}

export interface StatusChangedPayload {
  previousStatus: EmergencyStatus;
  newStatus: EmergencyStatus;
  message?: string;
}

export interface TelemetryUpdatePayload {
  telemetry: LiveTelemetry;
}

export interface SocketErrorPayload {
  code: string;
  message: string;
}
