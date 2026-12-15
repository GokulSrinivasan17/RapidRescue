import { Config } from '@/config/env';
import { storageService, STORAGE_KEYS } from './storage.service';

export interface PatientProfileData {
  id: string;
  fullName: string;
  mobileNumber: string;
  email?: string | null;
  address?: string | null;
  bloodGroup?: string | null;
  allergies?: string | null;
  medicalConditions?: string | null;
  createdAt: string;
}

export interface PatientProfileUpdateInput {
  fullName?: string;
  address?: string;
  bloodGroup?: string;
  allergies?: string;
  medicalConditions?: string;
}

export interface EmergencyContactItem {
  id: string;
  name: string;
  relationship?: string | null;
  mobileNumber: string;
  notifyOnSos: boolean;
  createdAt: string;
}

export interface EmergencyHistoryItem {
  id: string;
  status: string;
  priority?: string | null;
  emergencyType?: string | null;
  latitude: number;
  longitude: number;
  pickupAddress?: string | null;
  assignedDriverId?: string | null;
  createdAt?: string | null;
  completedAt?: string | null;
}

class PatientService {
  private async authHeaders(): Promise<Record<string, string>> {
    const token = await storageService.getItem(STORAGE_KEYS.AUTH_TOKEN);
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    return headers;
  }

  private async requestJson<T>(path: string, init: RequestInit = {}): Promise<T> {
    const headers = await this.authHeaders();
    const res = await fetch(`${Config.apiBaseUrl}${path}`, {
      ...init,
      headers: { ...headers, ...(init.headers as Record<string, string> | undefined) },
    });
    const text = await res.text();
    let parsed: Record<string, unknown> = {};
    try {
      parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch {
      // ignore non-json
    }
    if (!res.ok) {
      const msg =
        (typeof parsed.message === 'string' && parsed.message) ||
        (typeof parsed.detail === 'string' && parsed.detail) ||
        `Request failed (${res.status})`;
      throw new Error(msg);
    }
    return parsed as unknown as T;
  }

  async getProfile(): Promise<PatientProfileData> {
    return this.requestJson<PatientProfileData>('/patients/me', { method: 'GET' });
  }

  async updateProfile(input: PatientProfileUpdateInput): Promise<PatientProfileData> {
    return this.requestJson<PatientProfileData>('/patients/me', {
      method: 'PATCH',
      body: JSON.stringify(input),
    });
  }

  async getContacts(): Promise<EmergencyContactItem[]> {
    return this.requestJson<EmergencyContactItem[]>('/patients/me/contacts', { method: 'GET' });
  }

  async addContact(input: {
    name: string;
    relationship?: string;
    mobileNumber: string;
    notifyOnSos?: boolean;
  }): Promise<EmergencyContactItem> {
    return this.requestJson<EmergencyContactItem>('/patients/me/contacts', {
      method: 'POST',
      body: JSON.stringify({
        name: input.name,
        relationship: input.relationship || undefined,
        mobileNumber: input.mobileNumber,
        notifyOnSos: input.notifyOnSos ?? true,
      }),
    });
  }

  async deleteContact(contactId: string): Promise<void> {
    await this.requestJson<{ success: boolean }>(`/patients/me/contacts/${contactId}`, {
      method: 'DELETE',
    });
  }

  async getEmergencyHistory(): Promise<EmergencyHistoryItem[]> {
    const res = await this.requestJson<{ success: boolean; emergencies: EmergencyHistoryItem[] }>(
      '/patients/me/emergencies',
      { method: 'GET' }
    );
    return res.emergencies || [];
  }
}

export const patientService = new PatientService();
