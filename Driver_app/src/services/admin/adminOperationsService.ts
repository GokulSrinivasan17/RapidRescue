import { apiClient } from '../api/apiClient';
import { API_CONFIG } from '../../config/apiConfig';
import { tokenStorage } from '../auth/tokenStorage';

export interface AdminKPIs {
  avgResponseMinutes: number;
  dispatchSuccessRate: number;
  cancellationRate: number;
  activeEmergenciesCount: number;
  onlineDriversCount: number;
}

export interface AdminActiveEmergencyItem {
  id: string;
  status: string;
  priority?: string | null;
  latitude: number;
  longitude: number;
  assignedDriverId?: string | null;
  createdAt?: string | null;
}

export interface AdminOnlineDriverItem {
  driverId: string;
  name: string;
  availability: string;
  latitude: number;
  longitude: number;
  recordedAt: string;
}

export interface AdminAmbulanceItem {
  id: string;
  driverId?: string | null;
  registrationNumber: string;
  ambulanceType: string;
  hospitalAffiliation?: string | null;
  availabilityStatus: string;
}

export interface AdminAuditLogItem {
  id: string;
  adminId?: string | null;
  driverId: string;
  action: string;
  previousStatus: string;
  newStatus: string;
  reason?: string | null;
  rejectedDocumentType?: string | null;
  createdAt?: string | null;
}

export const adminOperationsService = {
  async getLiveOverview(): Promise<{
    kpis: AdminKPIs;
    activeEmergencies: AdminActiveEmergencyItem[];
    onlineDrivers: AdminOnlineDriverItem[];
  }> {
    const res = await apiClient.get<{
      success: boolean;
      kpis: AdminKPIs;
      activeEmergencies: AdminActiveEmergencyItem[];
      onlineDrivers: AdminOnlineDriverItem[];
    }>('/api/v1/admin/live-overview');
    return {
      kpis: res.data.kpis,
      activeEmergencies: res.data.activeEmergencies || [],
      onlineDrivers: res.data.onlineDrivers || [],
    };
  },

  async listAmbulances(): Promise<AdminAmbulanceItem[]> {
    const res = await apiClient.get<{ success: boolean; ambulances: AdminAmbulanceItem[] }>(
      '/api/v1/admin/ambulances'
    );
    return res.data.ambulances || [];
  },

  async createAmbulance(payload: {
    registrationNumber: string;
    ambulanceType: string;
    driverId?: string;
    hospitalAffiliation?: string;
    availabilityStatus?: string;
  }): Promise<AdminAmbulanceItem> {
    const res = await apiClient.post<{ success: boolean; ambulance: AdminAmbulanceItem }>(
      '/api/v1/admin/ambulances',
      payload
    );
    return res.data.ambulance;
  },

  async updateAmbulance(
    id: string,
    payload: Partial<{
      registrationNumber: string;
      ambulanceType: string;
      driverId: string;
      hospitalAffiliation: string;
      availabilityStatus: string;
    }>
  ): Promise<AdminAmbulanceItem> {
    const res = await apiClient.patch<{ success: boolean; ambulance: AdminAmbulanceItem }>(
      `/api/v1/admin/ambulances/${id}`,
      payload
    );
    return res.data.ambulance;
  },

  async listAuditLogs(actionFilter?: string): Promise<AdminAuditLogItem[]> {
    const res = await apiClient.get<{ success: boolean; logs: AdminAuditLogItem[] }>(
      '/api/v1/admin/audit-logs',
      { params: actionFilter && actionFilter !== 'ALL' ? { action: actionFilter } : undefined }
    );
    return res.data.logs || [];
  },

  async fetchReportText(params: {
    type: 'emergencies' | 'drivers';
    format: 'csv' | 'pdf';
    from_date?: string;
    to_date?: string;
  }): Promise<string> {
    const token = await tokenStorage.getToken();
    const qs = new URLSearchParams({ type: params.type, format: params.format });
    if (params.from_date) qs.set('from_date', params.from_date);
    if (params.to_date) qs.set('to_date', params.to_date);
    const res = await fetch(`${API_CONFIG.baseUrl}/api/v1/admin/reports/export?${qs.toString()}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) {
      throw new Error(`Export failed (${res.status})`);
    }
    return res.text();
  },
};
