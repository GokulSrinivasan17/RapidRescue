/**
 * RapidRescue Driver Mobile App - Mock Admin Authentication Service
 * Handles administrator session management for local development.
 */

import { AdminCredentials, AdminAuthResponse, AdminSession } from '../../types';

// Non-secret session metadata. No pre-seeded administrator credentials.
export const MOCK_ADMIN_PROFILE = {
  adminId: 'RR-ADM-001',
  name: 'RapidRescue Dispatch Admin',
};

let currentAdminSession: AdminSession | null = null;

const delay = (ms: number = 600): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

export const mockAdminAuthService = {
  async login(_credentials: AdminCredentials): Promise<AdminAuthResponse> {
    await delay(650);

    return {
      success: false,
      error: 'Mock administrator login is disabled. Please use backend authentication.',
    };
  },

  async logout(): Promise<void> {
    await delay(200);
    currentAdminSession = null;
  },

  async getCurrentSession(): Promise<AdminSession | null> {
    return currentAdminSession;
  },

  setSession(session: AdminSession | null): void {
    currentAdminSession = session;
  },
};
