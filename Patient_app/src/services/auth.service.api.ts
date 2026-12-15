/**
 * RapidRescue FastAPI Authentication Service Adapter
 *
 * Real API integration communicating with the FastAPI backend.
 * Integrates directly with apiClient and handles standard HTTP/FastAPI errors.
 */

import { IAuthService } from './auth.service.interface';
import { storageService, STORAGE_KEYS } from './storage.service';
import { apiClient } from '@/api/client';
import { ENDPOINTS } from '@/api/endpoints';
import {
  LoginCredentials,
  RegisterPayload,
  AuthResponseData,
  PatientProfile,
  AuthTokens,
} from '@/types/auth.types';
import { ApiError } from '@/types/api.types';

export class ApiAuthService implements IAuthService {
  constructor() {
    // Hook up token provider so all authenticated apiClient calls automatically inject Bearer token
    apiClient.setTokenProvider(async () => {
      return await storageService.getItem(STORAGE_KEYS.AUTH_TOKEN);
    });
  }

  async login(credentials: LoginCredentials): Promise<AuthResponseData> {
    try {
      const response = await apiClient.post<any>(
        ENDPOINTS.AUTH.LOGIN,
        {
          identifier: credentials.identifier.trim(),
          password: credentials.password,
        },
        { requiresAuth: false }
      );

      const raw = response.data;
      const token = raw.token || raw.session?.token;
      const patientId = raw.patientId || raw.userId || raw.session?.patientId || raw.session?.userId;
      const fullName = raw.fullName || raw.session?.fullName || 'Patient';
      const mobileNumber = raw.mobileNumber || raw.session?.mobileNumber || credentials.identifier.trim();
      const email = raw.email || raw.session?.email;
      const createdAt = raw.createdAt || raw.session?.createdAt;

      const patient: PatientProfile = {
        id: patientId,
        name: fullName,
        phone: mobileNumber,
        email: email || undefined,
        createdAt,
      };

      const tokens: AuthTokens = {
        accessToken: token,
      };

      if (token) {
        await storageService.setItem(STORAGE_KEYS.AUTH_TOKEN, token);
      }
      await storageService.setItem(STORAGE_KEYS.PATIENT_PROFILE, JSON.stringify(patient));

      return {
        patient,
        tokens,
      };
    } catch (error: unknown) {
      const apiErr = error as ApiError;
      if (apiErr.statusCode === 401) {
        throw {
          ...apiErr,
          message: 'Invalid credentials. Please verify your mobile number or password.',
        } as ApiError;
      }
      throw error;
    }
  }

  async register(payload: RegisterPayload): Promise<AuthResponseData> {
    try {
      // Map to FastAPI PatientRegisterSchema
      const backendPayload = {
        fullName: payload.name.trim(),
        mobileNumber: payload.phone.trim(),
        password: payload.password?.trim(),
        email: payload.email?.trim() || undefined,
        bloodGroup: payload.bloodGroup || undefined,
        emergencyContactName: payload.emergencyContactName?.trim() || undefined,
        emergencyContactRelationship: payload.emergencyContactRelation?.trim() || undefined,
        emergencyContactMobile: payload.emergencyContactPhone?.trim() || undefined,
      };

      await apiClient.post<any>(
        ENDPOINTS.AUTH.REGISTER,
        backendPayload,
        { requiresAuth: false }
      );

      // Once created in DB, log in directly to establish active session & retrieve token
      return await this.login({
        identifier: payload.phone.trim(),
        password: payload.password?.trim(),
      });
    } catch (error: unknown) {
      throw error;
    }
  }

  async restoreSession(): Promise<PatientProfile | null> {
    const token = await storageService.getItem(STORAGE_KEYS.AUTH_TOKEN);
    if (!token) {
      return null;
    }

    try {
      // Validate session with backend /patients/me
      const response = await apiClient.get<any>(ENDPOINTS.AUTH.PROFILE);
      const raw = response.data;
      if (!raw || !raw.id) {
        return null;
      }

      const patient: PatientProfile = {
        id: raw.id,
        name: raw.fullName,
        phone: raw.mobileNumber,
        email: raw.email || undefined,
        bloodGroup: raw.bloodGroup || undefined,
        emergencyContact: raw.emergencyContactName ? {
          name: raw.emergencyContactName,
          relationship: raw.emergencyContactRelationship || '',
          phone: raw.emergencyContactMobile || '',
        } : undefined,
        createdAt: raw.createdAt,
      };

      await storageService.setItem(STORAGE_KEYS.PATIENT_PROFILE, JSON.stringify(patient));
      return patient;
    } catch (error: unknown) {
      const apiErr = error as ApiError;
      if (apiErr.statusCode === 401 || apiErr.statusCode === 403) {
        await storageService.clearAll();
        return null;
      }

      const cachedProfileJson = await storageService.getItem(STORAGE_KEYS.PATIENT_PROFILE);
      if (cachedProfileJson) {
        try {
          return JSON.parse(cachedProfileJson) as PatientProfile;
        } catch {
          return null;
        }
      }
      return null;
    }
  }

  async logout(): Promise<void> {
    try {
      await apiClient.post(ENDPOINTS.AUTH.LOGOUT, {}, { requiresAuth: true }).catch(() => {});
    } finally {
      await storageService.clearAll();
    }
  }
}

export const apiAuthService = new ApiAuthService();
export default apiAuthService;

