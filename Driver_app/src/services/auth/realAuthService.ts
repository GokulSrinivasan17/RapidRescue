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

/**
 * Safely decodes a JWT payload without verifying signature (client-side claim inspection only).
 * Used for role-aware session restoration so Admin tokens are not sent to Driver endpoints.
 */
function decodeJwtPayload(token: string): Record<string, unknown> | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3 || !parts[1]) {
      return null;
    }
    const base64Url = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padLength = (4 - (base64Url.length % 4)) % 4;
    const base64 = base64Url + '='.repeat(padLength);
    if (typeof atob !== 'function') {
      return null;
    }
    const jsonStr = atob(base64);
    const parsed = JSON.parse(jsonStr);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

interface BackendAdminProfilePayload {
  adminId?: string;
  fullName?: string;
  email?: string;
  mobileNumber?: string;
  role?: string;
  isActive?: boolean;
  createdAt?: string;
}

export class RealAuthService implements IAuthService {
  private currentActiveSession: AuthSession | null = null;

  /**
   * Unified Admin + Driver Login:
   * 1. Attempt Admin authentication via POST /api/v1/auth/admin/login.
   * 2. If Admin login returns HTTP 401 (or 403/404), fall back to Driver login via POST /api/v1/auth/login.
   * 3. Store JWT securely and hydrate role-appropriate session.
   */
  async login(credentials: LoginCredentials): Promise<AuthResponse> {
    const cleanMobile = credentials.mobileNumber.trim();
    const cleanPassword = credentials.password;

    // Step 1: Attempt Admin authentication first
    try {
      const adminResp = await apiClient.post<RawAuthResponsePayload & BackendAdminProfilePayload>(
        '/api/v1/auth/admin/login',
        {
          identifier: cleanMobile,
          password: cleanPassword,
        },
        {
          requiresAuth: false,
        }
      );

      const adminData = adminResp.data;
      const adminToken =
        typeof adminData?.token === 'string' && adminData.token.trim()
          ? adminData.token.trim()
          : null;

      if (!adminToken) {
        return {
          success: false,
          error: 'Admin authentication succeeded on backend but no valid session token was provided.',
        };
      }

      const adminId = String(adminData.adminId || 'ADM-1001').trim();
      const fullName = String(adminData.fullName || adminData.name || 'System Administrator').trim();
      const adminSession: AdminSession = {
        role: 'ADMIN',
        userId: adminId,
        adminId,
        name: fullName,
        displayName: fullName.split(' ')[0] || 'Admin',
        mobileNumber: cleanMobile,
        token: adminToken,
        createdAt: String(adminData.createdAt || new Date().toISOString()),
        isMockSession: false,
      };

      await tokenStorage.setToken(adminToken);
      this.currentActiveSession = adminSession;

      return {
        success: true,
        session: adminSession,
        message: 'Admin login successful.',
      };
    } catch (adminErr: unknown) {
      if (isApiError(adminErr)) {
        // 401/403/404 from admin login means identifier/password is not an active Admin — proceed to Driver login
        if (adminErr.status !== 401 && adminErr.status !== 403 && adminErr.status !== 404) {
          if (adminErr.code === 'TIMEOUT_ERROR' || adminErr.status === 408) {
            return {
              success: false,
              error: 'Authentication request timed out. Please check your network and retry.',
            };
          }
          if (adminErr.code === 'NETWORK_ERROR' || adminErr.status === 0) {
            const backendUrl = getBaseUrl();
            return {
              success: false,
              error: `Unable to connect to dispatch server (${backendUrl}). Please verify the server is running and reachable.`,
            };
          }
          if (adminErr.status >= 500) {
            return {
              success: false,
              error: `Dispatch server unavailable (HTTP ${adminErr.status}). Please try again shortly.`,
            };
          }
        }
      }
    }

    // Step 2: Attempt Driver authentication via POST /api/v1/auth/login
    try {
      const response = await apiClient.post<RawAuthResponsePayload>(
        '/api/v1/auth/login',
        {
          mobileNumber: cleanMobile,
          password: cleanPassword,
        },
        {
          requiresAuth: false,
        }
      );

      const parsed = parseAuthSession(response.data, cleanMobile);
      if (parsed.error || !parsed.session) {
        return {
          success: false,
          error: parsed.error || 'Unable to parse valid driver session from backend.',
        };
      }

      await tokenStorage.setToken(parsed.session.token);

      // If Driver, immediately hydrate full driver profile via GET /api/v1/drivers/me
      if (parsed.session.role === 'DRIVER') {
        try {
          const profile = await driverService.getProfile();
          const driverSession: DriverSession = {
            role: 'DRIVER',
            userId: profile.id || parsed.session.userId,
            driverId: profile.id || parsed.session.driverId,
            name: profile.fullName || parsed.session.name,
            displayName: (profile.fullName || parsed.session.name).split(' ')[0] || parsed.session.displayName,
            fullName: profile.fullName || parsed.session.name,
            mobileNumber: profile.mobileNumber || cleanMobile,
            email: profile.email || parsed.session.email || '',
            yearsOfExperience: profile.yearsOfExperience ?? parsed.session.yearsOfExperience,
            isVerified: profile.isVerified,
            verificationStatus: profile.verificationStatus,
            dutyStatus: profile.dutyStatus,
            availability: profile.availability,
            dateOfBirth: profile.dateOfBirth,
            address: profile.address,
            emergencyContact: profile.emergencyContact,
            token: parsed.session.token,
            createdAt: parsed.session.createdAt,
            isMockSession: false,
          };
          this.currentActiveSession = driverSession;
          return {
            success: true,
            session: driverSession,
            message: 'Login successful.',
          };
        } catch (profileErr: unknown) {
          // If profile fetch fails, rollback token and fail login cleanly
          await tokenStorage.clearToken();
          this.currentActiveSession = null;
          const msg = profileErr instanceof Error ? profileErr.message : 'Failed to retrieve driver profile.';
          return {
            success: false,
            error: msg,
          };
        }
      }

      this.currentActiveSession = parsed.session;
      return {
        success: true,
        session: parsed.session,
        message: 'Login successful.',
      };
    } catch (err: unknown) {
      if (isApiError(err)) {
        // 1. Invalid credentials (401 Unauthorized)
        if (err.status === 401) {
          const detailMsg =
            err.message && err.message !== 'Your session has expired. Please log in again.'
              ? err.message
              : 'Invalid mobile number or password. Please verify your credentials.';
          return {
            success: false,
            error: detailMsg,
          };
        }

        // 2. Request body validation failure (422 Unprocessable Entity)
        if (err.status === 422) {
          let validationMsg = 'Invalid request parameters. Please verify your mobile number format.';
          if (Array.isArray(err.details)) {
            const formatted = (err.details as Array<{ loc?: unknown[]; msg?: string }>)
              .map((d) => {
                const field = Array.isArray(d.loc) ? d.loc[d.loc.length - 1] : '';
                return field ? `${field}: ${d.msg}` : d.msg;
              })
              .filter(Boolean)
              .join('; ');
            if (formatted) {
              validationMsg = `Validation failed: ${formatted}`;
            }
          } else if (err.message) {
            validationMsg = err.message;
          }
          return {
            success: false,
            error: validationMsg,
          };
        }

        // 3. Network timeout
        if (err.code === 'TIMEOUT_ERROR' || err.status === 408) {
          return {
            success: false,
            error: 'Authentication request timed out. Please check your network and retry.',
          };
        }

        // 4. Backend server offline / unreachable
        if (err.code === 'NETWORK_ERROR' || err.status === 0) {
          const backendUrl = getBaseUrl() || 'https://web-production-2c3bd.up.railway.app';
          return {
            success: false,
            error: `Unable to connect to dispatch server (${backendUrl}). Please verify the server is running and reachable.`,
          };
        }

        // 5. Server errors (500, 502, 503, 504)
        if (err.status >= 500) {
          return {
            success: false,
            error: `Dispatch server unavailable (HTTP ${err.status}). Please try again shortly.`,
          };
        }

        return {
          success: false,
          error: err.message || 'Authentication failed. Please verify credentials.',
        };
      }

      return {
        success: false,
        error:
          err instanceof Error
            ? err.message
            : 'An unexpected error occurred during authentication.',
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
   * Role-aware session restoration via GET /api/v1/admin/me (for ADMIN) or GET /api/v1/drivers/me (for DRIVER).
   * Never clears a valid token merely because it belongs to the other role.
   */
  async getCurrentSession(): Promise<AuthSession | null> {
    if (this.currentActiveSession) {
      return this.currentActiveSession;
    }

    const token = await tokenStorage.getToken();
    if (!token) {
      return null;
    }

    const claims = decodeJwtPayload(token);
    const tokenRole = String(claims?.role || '').toUpperCase().trim();

    if (tokenRole === 'ADMIN') {
      try {
        const adminResp = await apiClient.get<BackendAdminProfilePayload>('/api/v1/admin/me');
        const profile = adminResp.data || {};
        const adminId = String(profile.adminId || claims?.admin_id || 'ADM-1001');
        const fullName = String(profile.fullName || 'System Administrator');
        const adminSession: AdminSession = {
          role: 'ADMIN',
          userId: adminId,
          adminId,
          name: fullName,
          displayName: fullName.split(' ')[0] || 'Admin',
          mobileNumber: String(profile.mobileNumber || ''),
          token,
          createdAt: new Date().toISOString(),
          isMockSession: false,
        };
        this.currentActiveSession = adminSession;
        return this.currentActiveSession;
      } catch (err: unknown) {
        if (isApiError(err) && err.status === 401) {
          await tokenStorage.clearToken();
          this.currentActiveSession = null;
        }
        return null;
      }
    }

    // Default to DRIVER session rehydration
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
        token: token,
        createdAt: new Date().toISOString(),
        isMockSession: false,
      };
      this.currentActiveSession = driverSession;
      return this.currentActiveSession;
    } catch (err: unknown) {
      // Only clear token on 401 Unauthorized (expired/invalid), never on 403 role mismatch or transient network error
      if (isApiError(err) && err.status === 401) {
        await tokenStorage.clearToken();
        this.currentActiveSession = null;
      }
      return null;
    }
  }
}

export const realAuthService = new RealAuthService();

