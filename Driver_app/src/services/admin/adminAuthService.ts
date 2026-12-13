/**
 * RapidRescue Driver Mobile App - Admin Authentication Service Abstraction
 * Routes to real FastAPI /api/v1/auth/admin/login when EXPO_PUBLIC_USE_MOCK_SERVICES=false.
 */

import { AdminCredentials, AdminAuthResponse, AdminSession } from '../../types';
import { isMockEnabled } from '../../config/apiConfig';
import { mockAdminAuthService } from './mockAdminAuthService';
import { realAuthService } from '../auth/realAuthService';

export interface IAdminAuthService {
  login(credentials: AdminCredentials): Promise<AdminAuthResponse>;
  logout(): Promise<void>;
  getCurrentSession(): Promise<AdminSession | null>;
}

class RealAdminAuthService implements IAdminAuthService {
  async login(credentials: AdminCredentials): Promise<AdminAuthResponse> {
    if (isMockEnabled()) {
      return mockAdminAuthService.login(credentials);
    }

    const result = await realAuthService.login({
      mobileNumber: credentials.mobileNumber,
      password: credentials.password,
    });

    if (result.success && result.session?.role === 'ADMIN') {
      return {
        success: true,
        session: result.session,
        message: result.message,
      };
    }

    return {
      success: false,
      error: result.error || 'Admin authentication failed.',
    };
  }

  async logout(): Promise<void> {
    if (isMockEnabled()) {
      return mockAdminAuthService.logout();
    }
    return realAuthService.logout();
  }

  async getCurrentSession(): Promise<AdminSession | null> {
    if (isMockEnabled()) {
      return mockAdminAuthService.getCurrentSession();
    }
    const session = await realAuthService.getCurrentSession();
    return session?.role === 'ADMIN' ? session : null;
  }
}

export const adminAuthService: IAdminAuthService = new RealAdminAuthService();

export * from './mockAdminAuthService';
