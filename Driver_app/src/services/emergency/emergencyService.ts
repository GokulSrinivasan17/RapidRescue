/**
 * RapidRescue Driver Mobile App - Emergency Service Interface
 * Service implementation for dispatch response (ACCEPT, REJECT, TIMEOUT)
 * and incident completion using the finalized RapidRescue backend contract.
 *
 * Endpoints:
 * POST /api/v1/dispatch/respond
 * POST /api/v1/dispatch/complete
 */

import {
  EmergencyRequest,
  EmergencyRequestStatus,
  EmergencyPriority,
  EmergencyResponsePayload,
  EmergencyResponseResult,
  DispatchRespondPayload,
  DispatchCompletePayload,
} from '../../types';
import { isMockEnabled } from '../../config/apiConfig';
import { apiClient } from '../api/apiClient';
import { mockEmergencyService } from './mockEmergencyService';

export interface IEmergencyService {
  createSimulatedRequest(priority?: EmergencyPriority): EmergencyRequest;
  respondToRequest(payload: EmergencyResponsePayload): Promise<EmergencyResponseResult>;
  completeEmergency(requestId: string, driverId?: string): Promise<EmergencyResponseResult>;
  transitionTripStatus(
    requestId: string,
    nextStatus: 'IN_PROGRESS' | 'ARRIVED' | 'PATIENT_PICKED' | 'COMPLETED'
  ): Promise<{ success: boolean; status?: string; error?: string }>;
  getActiveEmergency(driverId?: string): Promise<EmergencyRequest | null>;
}

class EmergencyService implements IEmergencyService {
  createSimulatedRequest(priority?: EmergencyPriority): EmergencyRequest {
    return mockEmergencyService.createSimulatedRequest(priority);
  }

  /**
   * Responds to an incoming emergency call (ACCEPT, REJECT, TIMEOUT)
   * Uses POST /api/v1/dispatch/respond
   */
  async respondToRequest(payload: EmergencyResponsePayload): Promise<EmergencyResponseResult> {
    if (
      isMockEnabled() ||
      payload.requestId?.startsWith('EMG-') ||
      payload.requestId?.startsWith('sim-')
    ) {
      return mockEmergencyService.respondToRequest(payload);
    }

    try {
      await apiClient.post<unknown, DispatchRespondPayload>(
        '/api/v1/dispatch/respond',
        {
          requestId: payload.requestId,
          action: payload.action,
        }
      );

      return {
        success: true,
        requestId: payload.requestId,
        action: payload.action,
        timestamp: Date.now(),
      };
    } catch (err: unknown) {
      const isConflict =
        (err as any)?.status === 409 ||
        (err as any)?.code === 'CONFLICT' ||
        (err instanceof Error && (
          err.message.includes('409') ||
          err.message.toLowerCase().includes('already assigned') ||
          err.message.toLowerCase().includes('conflict')
        ));

      const errorMessage =
        isConflict
          ? 'This emergency has already been assigned to another driver.'
          : err instanceof Error
          ? err.message
          : 'Failed to transmit dispatch response.';

      return {
        success: false,
        isConflict,
        requestId: payload.requestId,
        action: payload.action,
        timestamp: Date.now(),
        error: errorMessage,
      };
    }
  }

  /**
   * Completes an active emergency incident
   * Uses POST /api/v1/dispatch/complete
   */
  async completeEmergency(
    requestId: string,
    driverId?: string
  ): Promise<EmergencyResponseResult> {
    if (
      isMockEnabled() ||
      requestId?.startsWith('EMG-') ||
      requestId?.startsWith('sim-')
    ) {
      return mockEmergencyService.completeEmergency(requestId, driverId || '');
    }

    try {
      await apiClient.post<unknown, DispatchCompletePayload>(
        '/api/v1/dispatch/complete',
        {
          requestId,
        }
      );

      return {
        success: true,
        requestId,
        action: 'ACCEPT',
        timestamp: Date.now(),
      };
    } catch (err: unknown) {
      const errorMessage =
        err instanceof Error ? err.message : 'Failed to complete emergency incident.';
      return {
        success: false,
        requestId,
        action: 'ACCEPT',
        timestamp: Date.now(),
        error: errorMessage,
      };
    }
  }

  /**
   * Advances trip state via server-side state machine:
   * ACCEPTED -> IN_PROGRESS -> ARRIVED -> PATIENT_PICKED -> COMPLETED
   */
  async transitionTripStatus(
    requestId: string,
    nextStatus: 'IN_PROGRESS' | 'ARRIVED' | 'PATIENT_PICKED' | 'COMPLETED'
  ): Promise<{ success: boolean; status?: string; error?: string }> {
    try {
      const res = await apiClient.post<{
        success: boolean;
        requestId: string;
        previousStatus: string;
        status: string;
      }>('/api/v1/dispatch/trip-status', {
        requestId,
        status: nextStatus,
      });
      return { success: true, status: res.data?.status || nextStatus };
    } catch (err: unknown) {
      const errorMessage =
        err instanceof Error ? err.message : 'Failed to transition trip status.';
      return { success: false, error: errorMessage };
    }
  }

  /**
   * Retrieves active assigned incident from database via GET /api/v1/dispatch/active
   */
  async getActiveEmergency(driverId?: string): Promise<EmergencyRequest | null> {
    if (isMockEnabled()) {
      return mockEmergencyService.getActiveEmergency(driverId);
    }
    try {
      const response = await apiClient.get<{
        success: boolean;
        hasActive: boolean;
        emergency?: {
          requestId: string;
          emergencyId: string;
          status: string;
          priority: EmergencyPriority;
          patientName?: string;
          patientPhone?: string;
          pickupAddress?: string;
          latitude: number;
          longitude: number;
          accuracy?: number;
          frontPhotoUrl?: string;
          createdAt?: string;
        } | null;
      }>('/api/v1/dispatch/active');

      if (response.data?.hasActive && response.data.emergency) {
        const em = response.data.emergency;
        const statusMap: Record<string, EmergencyRequestStatus> = {
          ACCEPTED: 'ACCEPTED',
          ASSIGNED: 'ACCEPTED',
          IN_PROGRESS: 'ACCEPTED',
          COMPLETED: 'COMPLETED',
        };
        const req: EmergencyRequest = {
          id: em.requestId,
          emergencyId: em.emergencyId,
          pickupLatitude: em.latitude,
          pickupLongitude: em.longitude,
          pickupLocation: {
            latitude: em.latitude,
            longitude: em.longitude,
          },
          priority: em.priority || 'CRITICAL',
          status: statusMap[em.status] || 'ACCEPTED',
          createdAt: em.createdAt || new Date().toISOString(),
          patientName: em.patientName,
          patientPhone: em.patientPhone,
          patientPhotoUrl: em.frontPhotoUrl,
          pickupAddress: em.pickupAddress,
          patient: {
            name: em.patientName,
            phone: em.patientPhone,
            photoUrl: em.frontPhotoUrl,
          },
        };
        return req;
      }
      return null;
    } catch {
      return null;
    }
  }
}

export const emergencyService: IEmergencyService = new EmergencyService();

