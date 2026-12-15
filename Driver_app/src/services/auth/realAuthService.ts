/**
 * RapidRescue Driver Mobile App - Real Backend Authentication Service
 * Production integration with Ravin's FastAPI Authentication Endpoints:
 * - POST /api/v1/auth/login
 * - POST /api/v1/auth/register
 * - GET  /api/v1/drivers/me
 *
 * Conforms strictly to backend contract:
 * - Emits credentials without client-side mock interception.
 * - Extracts real JWT bearer token and stores it in tokenStorage.
 * - Parses Driver and Admin role assignments.
 * - Handles 401, 422, timeouts, network disconnects, and malformed responses.
 */

import {
  AuthResponse,
  AuthSession,
  DriverSession,
  AdminSession,
  UserRole,
  LoginCredentials,
  DriverRegistrationData,
} from '../../types/index';
import { apiClient } from '../api/apiClient';
import { isApiError } from '../api/apiError';
import { tokenStorage } from './tokenStorage';
import { getBaseUrl } from '../../config/apiConfig';
import { IAuthService } from './authService';

/**
* Flexible payload interface supporting both direct FastAPI response objects
* and wrapped structures ({ success: true, session: { ... }, message: "..." }).
*/
interface RawAuthResponsePayload {
  userId?: string;
  id?: string;
  role?: string;
  driverId?: string;
  adminId?: string;
  name?: string;
  fullName?: string;
  displayName?: string;
  mobileNumber?: string;
  phone?: string;
  email?: string;
  yearsOfExperience?: number | string;
  token?: string;
  access_token?: string;
  createdAt?: string;
  created_at?: string;
  isMockSession?: boolean;

  // Wrapped structures
  success?: boolean;
  session?: Record<string, unknown>;
  data?: Record<string, unknown>;
  user?: Record<string, unknown>;
  driver?: Record<string, unknown>;
  message?: string;
}

/**
* Parses raw server response into a strongly-typed AuthSession.
* Validates that an authentic non-empty JWT is returned.
*/
function parseAuthSession(
  raw: unknown,
  fallbackMobile: string = '',
  fallbackToken?: string
): { session: AuthSession | null; error?: string } {
  if (!raw || typeof raw !== 'object') {
    return { session: null, error: 'Malformed response received from authentication server.' };
  }

  const payload = raw as RawAuthResponsePayload;

  // Resolve source object (either wrapped in session/data/user or root object)
  const source: Record<string, unknown> =
    (payload.session as Record<string, unknown>) ||
    (payload.data as Record<string, unknown>) ||
    (payload.user as Record<string, unknown>) ||
    (payload.driver as Record<string, unknown>) ||
    (payload as Record<string, unknown>);

  // Extract JWT token: must be a valid non-empty string
  const tokenCandidate =
    (typeof payload.token === 'string' && payload.token.trim()) ||
    (typeof source.token === 'string' && source.token.trim()) ||
    (typeof payload.access_token === 'string' && payload.access_token.trim()) ||
    (typeof source.access_token === 'string' && source.access_token.trim()) ||
    fallbackToken ||
    null;

  if (!tokenCandidate || tokenCandidate.length === 0) {
    return {
      session: null,
      error: 'Authentication succeeded on backend but no valid session token was provided.',
    };
  }

  // Extract Role
  const rawRole = String(source.role || payload.role || '').toUpperCase().trim();
  const role: UserRole = rawRole === 'ADMIN' ? 'ADMIN' : 'DRIVER';

  // Common identity fields
  const userId = String(
    source.userId || source.id || source.driverId || source.adminId || payload.userId || ''
  ).trim();
  const name = String(
    source.name || source.fullName || payload.name || payload.fullName || 'Emergency Responder'
  ).trim();
  const displayName = String(
    source.displayName || payload.displayName || name.split(' ')[0] || 'Responder'
  ).trim();
  const mobileNumber = String(
    source.mobileNumber || source.phone || payload.mobileNumber || payload.phone || fallbackMobile
  ).trim();
  const createdAt = String(
    source.createdAt || source.created_at || payload.createdAt || new Date().toISOString()
  );

  if (role === 'ADMIN') {
    const adminId = String(source.adminId || userId || 'RR-ADM-ROOT');
    const adminSession: AdminSession = {
      role: 'ADMIN',
      userId: userId || adminId,
      adminId,
      name,
      displayName,
      mobileNumber,
      token: tokenCandidate,
      createdAt,
      isMockSession: false,
    };
    return { session: adminSession };
  }

  // Driver role (default)
  const driverId = String(source.driverId || userId || 'RR-DRV-1001');
  const email = String(source.email || payload.email || '');
  const yearsExpRaw = source.yearsOfExperience ?? payload.yearsOfExperience;
  const yearsOfExperience =
    yearsExpRaw !== undefined && yearsExpRaw !== null && !isNaN(Number(yearsExpRaw))
      ? Number(yearsExpRaw)
      : undefined;

  const driverSession: DriverSession = {
    role: 'DRIVER',
    userId: userId || driverId,
    driverId,
    name,
    displayName,
    mobileNumber,
    email,
    yearsOfExperience,
    token: tokenCandidate,
    createdAt,
    isMockSession: false,
  };

  return { session: driverSession };
}

import { driverService } from '../driver/driverService';



export class RealAuthService implements IAuthService {
private currentActiveSession: AuthSession | null = null;


async login(credentials: LoginCredentials): Promise<AuthResponse> {
  const mobile = credentials.mobileNumber.trim();
  const password = credentials.password;

  try {
    // Try Admin login first
    try {
      const adminResponse = await apiClient.post<any>(
        '/api/v1/auth/admin/login',
        { identifier: mobile, password },
        { requiresAuth: false }
      );

      const data = adminResponse.data;
console.log('ADMIN LOGIN CHECK:', {
  success: data?.success,
  role: data?.role,
  hasAdminId: Boolean(data?.adminId),
  hasToken: Boolean(data?.token),
});
      if (!data.success || !data.token || !data.adminId) {
        return { success: false, error: 'Invalid Admin response.' };
      }

      const session: AdminSession = {
        role: 'ADMIN',
        userId: data.adminId,
        adminId: data.adminId,
        name: data.fullName || 'Administrator',
        displayName: data.fullName || 'Administrator',
        mobileNumber: mobile,
        token: data.token,
        createdAt: data.createdAt || new Date().toISOString(),
        isMockSession: false,
      };

      await tokenStorage.setToken(session.token);
      this.currentActiveSession = session;

      return { success: true, session, message: 'Admin login successful.' };
    } catch (error) {
      if (!isApiError(error) || error.status !== 401) {
        throw error;
      }
    }

    // If Admin login is rejected, try Driver login
    const response = await apiClient.post<RawAuthResponsePayload>(
      '/api/v1/auth/login',
      { mobileNumber: mobile, password },
      { requiresAuth: false }
    );

    const parsed = parseAuthSession(response.data, mobile);

    if (!parsed.session || parsed.session.role !== 'DRIVER') {
      return { success: false, error: 'Invalid Driver login response.' };
    }

    await tokenStorage.setToken(parsed.session.token);

    const profile = await driverService.getProfile();

    const driverSession: DriverSession = {
      ...parsed.session,
      role: 'DRIVER',
      userId: profile.id || parsed.session.userId,
      driverId: profile.id || parsed.session.driverId,
      name: profile.fullName || parsed.session.name,
      displayName: (profile.fullName || parsed.session.name).split(' ')[0],
      fullName: profile.fullName || parsed.session.name,
      mobileNumber: profile.mobileNumber || mobile,
      email: profile.email || parsed.session.email || '',
      isVerified: profile.isVerified,
      verificationStatus: profile.verificationStatus,
      dutyStatus: profile.dutyStatus,
      availability: profile.availability,
      token: parsed.session.token,
      createdAt: parsed.session.createdAt,
      isMockSession: false,
    };

    this.currentActiveSession = driverSession;

    return { success: true, session: driverSession, message: 'Driver login successful.' };
  } catch (error) {
    if (isApiError(error) && error.status === 401) {
      return { success: false, error: 'Invalid mobile number or password.' };
    }

    return {
      success: false,
      error: error instanceof Error ? error.message : 'Login failed.',
    };
  }
}

  /**
  * Driver Registration via POST /api/v1/auth/register
  */
  async register(data: DriverRegistrationData): Promise<AuthResponse> {
    const payload = {
      fullName: data.fullName.trim(),
      mobileNumber: data.mobileNumber.trim(),
      email: data.email.trim(),
      dateOfBirth: data.dateOfBirth?.trim() || null,
      address: data.address?.trim() || null,
      emergencyContact: data.emergencyContact?.trim() || null,
      password: data.password,
      confirmPassword: data.confirmPassword || data.password,
      driverIdPlaceholder: data.driverIdPlaceholder?.trim() || null,
      yearsOfExperience: Number(data.yearsOfExperience) || 0,
    };

    try {
      const response = await apiClient.post<RawAuthResponsePayload>(
        '/api/v1/auth/register',
        payload,
        {
          requiresAuth: false,
        }
      );

      // Check if registration response directly provided a token/session
      const parsed = parseAuthSession(response.data, payload.mobileNumber);
      if (parsed.session && !parsed.error) {
        this.currentActiveSession = parsed.session;
        await tokenStorage.setToken(parsed.session.token);
        return {
          success: true,
          session: parsed.session,
          message: 'Driver registration submitted successfully.',
        };
      }

      // If backend registration succeeded (HTTP 201) without returning a direct token,
      // perform automatic login using the newly registered credentials
      try {
        const loginResult = await this.login({
          mobileNumber: payload.mobileNumber,
          password: payload.password,
        });
        if (loginResult.success && loginResult.session) {
          return {
            success: true,
            session: loginResult.session,
            message: 'Driver registered and signed in successfully.',
          };
        }
      } catch {
        // Auto-login failed (e.g. pending admin approval) but registration itself was successful
      }

      return {
        success: true,
        message: 'Driver registered successfully. Please sign in with your credentials.',
      };
    } catch (err: unknown) {
      if (isApiError(err)) {
        if (err.status === 409) {
          return {
            success: false,
            error: err.message || 'An account with this mobile number or email already exists.',
          };
        }

        if (err.status === 422) {
          let validationMsg = 'Registration form format is invalid. Please check your entries.';
          if (Array.isArray(err.details)) {
            const formatted = (err.details as Array<{ loc?: unknown[]; msg?: string }>)
              .map((d) => {
                const field = Array.isArray(d.loc) ? d.loc[d.loc.length - 1] : '';
                return field ? `${field}: ${d.msg}` : d.msg;
              })
              .filter(Boolean)
              .join('; ');
            if (formatted) {
              validationMsg = `Registration validation failed: ${formatted}`;
            }
          } else if (err.message) {
            validationMsg = err.message;
          }
          return {
            success: false,
            error: validationMsg,
          };
        }

        if (err.code === 'TIMEOUT_ERROR' || err.status === 408) {
          return {
            success: false,
            error: 'Registration request timed out. Please check your connection and retry.',
          };
        }

        if (err.code === 'NETWORK_ERROR' || err.status === 0) {
          const backendUrl = getBaseUrl() || 'https://web-production-2c3bd.up.railway.app';
          return {
            success: false,
            error: `Unable to connect to dispatch server (${backendUrl}). Please check network connectivity.`,
          };
        }

        if (err.status >= 500) {
          return {
            success: false,
            error: `Registration service temporarily unavailable (HTTP ${err.status}). Please retry shortly.`,
          };
        }

        return {
          success: false,
          error: err.message || 'Driver registration failed.',
        };
      }

      return {
        success: false,
        error:
          err instanceof Error
            ? err.message
            : 'An unexpected error occurred during registration.',
      };
    }
  }

  /**
  * Driver / Admin Logout
  */
  async logout(): Promise<void> {
    this.currentActiveSession = null;
    await tokenStorage.clearToken();
  }

  /**
  * Retrieves active session or attempts to rehydrate via GET /api/v1/drivers/me
  */async getCurrentSession(): Promise<AuthSession | null> {
  if (this.currentActiveSession) {
    return this.currentActiveSession;
  }

  const token = await tokenStorage.getToken();

  if (!token) {
    return null;
  }

  // First, check whether the saved token belongs to an Admin
  try {
    const response = await apiClient.get<any>(
      '/api/v1/admin/me',
      { requiresAuth: true }
    );

    const profile = response.data;

    const adminSession: AdminSession = {
      role: 'ADMIN',
      userId: profile.adminId,
      adminId: profile.adminId,
      name: profile.fullName,
      displayName: profile.fullName || 'Administrator',
      mobileNumber: profile.mobileNumber,
      token,
      createdAt: new Date().toISOString(),
      isMockSession: false,
    };

    this.currentActiveSession = adminSession;
    return adminSession;
  } catch (adminError) {
    if (isApiError(adminError) && adminError.status !== 401) {
      return null;
    }
  }

  // If not an Admin, check whether the token belongs to a Driver
  try {
    const profile = await driverService.getProfile();

    const driverSession: DriverSession = {
      role: 'DRIVER',
      userId: profile.id,
      driverId: profile.id,
      name: profile.fullName,
      displayName: profile.fullName.split(' ')[0] || profile.fullName,
      fullName: profile.fullName,
      mobileNumber: profile.mobileNumber,
      email: profile.email,
      yearsOfExperience: profile.yearsOfExperience,
      isVerified: profile.isVerified,
      verificationStatus: profile.verificationStatus,
      dutyStatus: profile.dutyStatus,
      availability: profile.availability,
      dateOfBirth: profile.dateOfBirth,
      address: profile.address,
      emergencyContact: profile.emergencyContact,
      token,
      createdAt: new Date().toISOString(),
      isMockSession: false,
    };

    this.currentActiveSession = driverSession;
    return driverSession;
  } catch {
    await tokenStorage.clearToken();
    this.currentActiveSession = null;
    return null;
  }
}

}

export const realAuthService = new RealAuthService();
