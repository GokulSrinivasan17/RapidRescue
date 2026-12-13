/**
 * RapidRescue Driver Mobile App - Verification Service Abstraction Layer
 * Interfaces driver credentials and ambulance compliance records with central review.
 * Conforms to RapidRescue FastAPI verification and document upload contracts.
 */

import {
  VerificationDocumentType,
  VerificationDocument,
  VerificationProfile,
  VerificationStatus,
  DocumentUploadPayload,
  VerificationSummaryStats,
  DriverVerificationSummary,
} from '../../types';
import { isMockEnabled, resolveBackendMediaUrl } from '../../config/apiConfig';
import { apiClient } from '../api/apiClient';
import { isApiError } from '../api/apiError';
import { tokenStorage } from '../auth/tokenStorage';
import { mockVerificationService } from './mockVerificationService';
import { driverService } from '../driver/driverService';
import { createInitialDocumentsMap } from '../../constants';

export interface IVerificationService {
  // Driver Operations
  getVerificationProfile(driverId: string): Promise<VerificationProfile>;
  uploadDocument(
    driverId: string,
    docType: VerificationDocumentType,
    payload: DocumentUploadPayload
  ): Promise<VerificationDocument>;
  removeDocument(driverId: string, docType: VerificationDocumentType): Promise<VerificationDocument>;
  submitForReview(driverId: string): Promise<VerificationProfile>;
  resubmit(driverId: string): Promise<VerificationProfile>;

  // Admin Review Operations
  getVerificationSummaryStats(): Promise<VerificationSummaryStats>;
  getPendingDrivers(): Promise<DriverVerificationSummary[]>;
  getAllDrivers(): Promise<DriverVerificationSummary[]>;
  startReview(driverId: string, adminId: string): Promise<VerificationProfile>;
  approveDriver(driverId: string, adminId: string): Promise<VerificationProfile>;
  rejectDriver(
    driverId: string,
    adminId: string,
    reason: string,
    rejectedDocType?: VerificationDocumentType
  ): Promise<VerificationProfile>;

  // Development simulator helper
  setMockVerificationStatus(
    driverId: string,
    status: VerificationStatus,
    rejectionReason?: string,
    rejectedDocType?: VerificationDocumentType
  ): Promise<VerificationProfile>;
}

function decodeJwtRole(token: string | null): string | null {
  if (!token) return null;
  if (token.startsWith('admin_session_')) return 'ADMIN';
  try {
    const parts = token.split('.');
    if (parts.length !== 3 || !parts[1] || typeof atob !== 'function') return null;
    const base64Url = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const pad = (4 - (base64Url.length % 4)) % 4;
    const parsed = JSON.parse(atob(base64Url + '='.repeat(pad)));
    return typeof parsed?.role === 'string' ? parsed.role.toUpperCase() : null;
  } catch {
    return null;
  }
}

function mapDocumentsList(rawDocList: any[]): Record<VerificationDocumentType, VerificationDocument> {
  const docs = { ...createInitialDocumentsMap() };
  rawDocList.forEach((d: any) => {
    const typeKey = String(d.documentType || d.document_type || d.type || '').toUpperCase() as VerificationDocumentType;
    if (typeKey && docs[typeKey]) {
      const rawUrl = d.fileUrl || d.file_url || d.url || d.uri;
      const isAmbulanceDoc = typeKey.startsWith('AMBULANCE') || typeKey === 'VEHICLE_INSURANCE';
      docs[typeKey] = {
        id: d.id || docs[typeKey].id,
        type: typeKey,
        name: d.fileName || d.file_name || docs[typeKey].name,
        category: (d.category as any) || (isAmbulanceDoc ? 'AMBULANCE' : 'DRIVER'),
        description: docs[typeKey].description,
        status: (String(d.status || 'UPLOADED').toUpperCase() as any),
        uri: rawUrl ? resolveBackendMediaUrl(rawUrl) : docs[typeKey].uri,
        fileName: d.fileName || d.file_name || docs[typeKey].fileName,
        mimeType: d.mimeType || d.mime_type || docs[typeKey].mimeType,
        size: d.fileSizeBytes ?? d.file_size_bytes ?? d.size ?? docs[typeKey].size,
        uploadedAt: d.uploadedAt || d.uploaded_at || docs[typeKey].uploadedAt,
        rejectionReason: d.rejectionReason || d.rejection_reason || undefined,
      };
    }
  });
  return docs;
}

function mapDriverSummaryItem(d: any): DriverVerificationSummary {
  const rawStatus = String(d.verificationStatus || d.status || 'NOT_SUBMITTED').toUpperCase() as VerificationStatus;
  return {
    driverId: String(d.driverId || d.id || ''),
    driverName: String(d.fullName || d.driverName || d.name || 'Ambulance Driver'),
    mobileNumber: String(d.mobileNumber || ''),
    status: rawStatus,
    documentsCount: Number(d.documentCount ?? d.documentsCount ?? 0),
    totalRequired: Number(d.requiredDocumentCount ?? d.totalRequired ?? 6),
    submittedAt: d.submittedAt,
    reviewedAt: d.reviewedAt,
    rejectionReason: d.rejectionReason,
  };
}

class VerificationService implements IVerificationService {
  async getVerificationProfile(driverId: string): Promise<VerificationProfile> {
    if (isMockEnabled()) {
      return mockVerificationService.getVerificationProfile(driverId);
    }

    const token = await tokenStorage.getToken();
    const isAdmin = decodeJwtRole(token) === 'ADMIN';

    if (isAdmin) {
      const response = await apiClient.get<any>(`/api/v1/admin/drivers/${driverId}/verification`);
      const data = response.data || {};
      const rawStatus = String(data?.verificationStatus || data?.status || 'NOT_SUBMITTED').toUpperCase() as VerificationStatus;
      const rawDocList: any[] = Array.isArray(data.documents) ? data.documents : [];
      return {
        driverId: String(data.driverId || driverId),
        driverName: String(data.fullName || 'Ambulance Driver'),
        mobileNumber: data.mobileNumber,
        email: data.email,
        yearsOfExperience: data.yearsOfExperience,
        status: rawStatus,
        documents: mapDocumentsList(rawDocList),
        submittedAt: data.submittedAt,
        reviewedAt: data.reviewedAt,
        reviewedBy: data.reviewedBy,
        rejectionReason: data.rejectionReason,
        rejectedDocumentType: data.rejectedDocumentType,
      };
    }

    const defaultDocs = createInitialDocumentsMap();

    try {
      // 1. Try GET /api/v1/drivers/me/verification
      const response = await apiClient.get<any>('/api/v1/drivers/me/verification');
      const data = response.data || {};

      const rawStatus = String(data?.verificationStatus || data?.status || '').toUpperCase();
      const status: VerificationStatus =
        rawStatus === 'VERIFIED' || rawStatus === 'PENDING' || rawStatus === 'UNDER_REVIEW' || rawStatus === 'REJECTED'
          ? (rawStatus as VerificationStatus)
          : data?.isVerified
          ? 'VERIFIED'
          : 'NOT_SUBMITTED';

      // Map backend documents (supports array or dictionary responses)
      const rawDocList: any[] = Array.isArray(data.documents)
        ? data.documents
        : data.documents && typeof data.documents === 'object'
        ? Object.values(data.documents)
        : [];
      const docs = rawDocList.length > 0 ? mapDocumentsList(rawDocList) : { ...defaultDocs };

      // Hydrate profile demographics
      let driverName = data?.fullName || data?.name || 'Ambulance Driver';
      let mobileNumber = data?.mobileNumber;
      let email = data?.email;
      let yearsOfExperience = data?.yearsOfExperience;

      try {
        const driverProfile = await driverService.getProfile(driverId);
        if (driverProfile) {
          driverName = driverProfile.fullName || driverName;
          mobileNumber = driverProfile.mobileNumber || mobileNumber;
          email = driverProfile.email || email;
          yearsOfExperience = driverProfile.yearsOfExperience ?? yearsOfExperience;
        }
      } catch {
        // Driver profile retrieval optional
      }

      return {
        driverId: data?.driverId || data?.id || driverId,
        driverName,
        mobileNumber,
        email,
        yearsOfExperience,
        status,
        documents: docs,
        submittedAt: data?.submittedAt || data?.submitted_at,
        reviewedAt: data?.reviewedAt || data?.reviewed_at,
        reviewedBy: data?.reviewedBy || data?.reviewed_by,
        rejectionReason: data?.rejectionReason || data?.rejection_reason,
        rejectedDocumentType: data?.rejectedDocumentType || data?.rejected_document_type,
      };
    } catch {
      // 2. Fall back to driverService.getProfile()
      try {
        const driverProfile = await driverService.getProfile(driverId);
        const status: VerificationStatus =
          driverProfile.verificationStatus || (driverProfile.isVerified ? 'VERIFIED' : 'NOT_SUBMITTED');

        return {
          driverId: driverProfile.id || driverId,
          driverName: driverProfile.fullName,
          mobileNumber: driverProfile.mobileNumber,
          email: driverProfile.email,
          yearsOfExperience: driverProfile.yearsOfExperience,
          status,
          documents: defaultDocs,
        };
      } catch (err: unknown) {
        throw new Error(
          err instanceof Error ? err.message : 'Failed to retrieve verification profile from dispatch server.'
        );
      }
    }
  }

  async uploadDocument(
    driverId: string,
    docType: VerificationDocumentType,
    payload: DocumentUploadPayload
  ): Promise<VerificationDocument> {
    if (isMockEnabled()) {
      return mockVerificationService.uploadDocument(driverId, docType, payload);
    }

    try {
      const formData = new FormData();
      formData.append('document_type', docType);

      const fileName = payload.fileName || `${docType.toLowerCase()}.jpg`;
      const mimeType = payload.mimeType || 'image/jpeg';

      if (payload.uri.startsWith('http://') || payload.uri.startsWith('https://')) {
        try {
          const resp = await fetch(payload.uri);
          const blob = await resp.blob();
          formData.append('file', blob, fileName);
        } catch {
          formData.append('file', {
            uri: payload.uri,
            name: fileName,
            type: mimeType,
          } as any);
        }
      } else {
        formData.append('file', {
          uri: payload.uri,
          name: fileName,
          type: mimeType,
        } as any);
      }

      const res = await apiClient.post<any>('/api/v1/drivers/me/documents', formData);
      const resData = res.data || {};

      const isAmbulanceDoc =
        docType.startsWith('AMBULANCE') || docType === 'VEHICLE_INSURANCE';

      const fileUrl = resData.fileUrl || resData.file_url;
      const resolvedUri = fileUrl ? resolveBackendMediaUrl(fileUrl) : payload.uri;

      return {
        id: resData.id || `DOC-${Date.now()}`,
        type: docType,
        name: resData.fileName || fileName,
        category: (resData.category as any) || (isAmbulanceDoc ? 'AMBULANCE' : 'DRIVER'),
        description: fileName,
        status: (String(resData.status || 'UPLOADED').toUpperCase() as any),
        uri: resolvedUri,
        fileName: resData.fileName || fileName,
        mimeType: resData.mimeType || mimeType,
        size: resData.fileSizeBytes ?? payload.size,
        uploadedAt: resData.uploadedAt || new Date().toISOString(),
      };
    } catch (err: unknown) {
      throw new Error(
        err instanceof Error ? err.message : 'Failed to upload document to dispatch server.'
      );
    }
  }

  async removeDocument(
    driverId: string,
    docType: VerificationDocumentType
  ): Promise<VerificationDocument> {
    if (isMockEnabled()) {
      return mockVerificationService.removeDocument(driverId, docType);
    }
    const defaultDocs = createInitialDocumentsMap();
    return defaultDocs[docType];
  }

  async submitForReview(driverId: string): Promise<VerificationProfile> {
    if (isMockEnabled()) {
      return mockVerificationService.submitForReview(driverId);
    }

    await apiClient.post('/api/v1/drivers/me/verification/submit');
    return this.getVerificationProfile(driverId);
  }

  async resubmit(driverId: string): Promise<VerificationProfile> {
    return this.submitForReview(driverId);
  }

  async getVerificationSummaryStats(): Promise<VerificationSummaryStats> {
    if (isMockEnabled()) {
      return mockVerificationService.getVerificationSummaryStats();
    }
    const res = await apiClient.get<any>('/api/v1/admin/dashboard/summary');
    const data = res.data || {};
    const pendingCount = Number(data.pendingReview ?? 0);
    const underReviewCount = Number(data.underReview ?? 0);
    const verifiedCount = Number(data.verifiedDrivers ?? 0);
    const rejectedCount = Number(data.rejectedDrivers ?? 0);
    return {
      pendingCount,
      underReviewCount,
      verifiedCount,
      rejectedCount,
      totalDriversCount: pendingCount + underReviewCount + verifiedCount + rejectedCount,
    };
  }

  async getPendingDrivers(): Promise<DriverVerificationSummary[]> {
    if (isMockEnabled()) {
      return mockVerificationService.getPendingDrivers();
    }
    const res = await apiClient.get<any>('/api/v1/admin/drivers/verification');
    const list: any[] = Array.isArray(res.data?.drivers) ? res.data.drivers : [];
    return list.map(mapDriverSummaryItem);
  }

  async getAllDrivers(): Promise<DriverVerificationSummary[]> {
    if (isMockEnabled()) {
      return mockVerificationService.getAllDrivers();
    }
    const statuses: VerificationStatus[] = [
      'PENDING',
      'UNDER_REVIEW',
      'VERIFIED',
      'REJECTED',
      'NOT_SUBMITTED',
    ];
    const responses = await Promise.all(
      statuses.map((s) => apiClient.get<any>(`/api/v1/admin/drivers/verification?status=${s}`))
    );
    const combined: DriverVerificationSummary[] = [];
    const seen = new Set<string>();
    responses.forEach((res) => {
      const list: any[] = Array.isArray(res.data?.drivers) ? res.data.drivers : [];
      list.forEach((item) => {
        const mapped = mapDriverSummaryItem(item);
        if (mapped.driverId && !seen.has(mapped.driverId)) {
          seen.add(mapped.driverId);
          combined.push(mapped);
        }
      });
    });
    return combined;
  }

  async startReview(driverId: string, adminId: string): Promise<VerificationProfile> {
    if (isMockEnabled()) {
      return mockVerificationService.startReview(driverId, adminId);
    }

    await apiClient.post(`/api/v1/admin/drivers/${driverId}/verification/start-review`);
    return this.getVerificationProfile(driverId);
  }

  async approveDriver(driverId: string, adminId: string): Promise<VerificationProfile> {
    if (isMockEnabled()) {
      return mockVerificationService.approveDriver(driverId, adminId);
    }

    await apiClient.post(`/api/v1/admin/drivers/${driverId}/verification/approve`);
    return this.getVerificationProfile(driverId);
  }

  async rejectDriver(
    driverId: string,
    adminId: string,
    reason: string,
    rejectedDocType?: VerificationDocumentType
  ): Promise<VerificationProfile> {
    if (isMockEnabled()) {
      return mockVerificationService.rejectDriver(driverId, adminId, reason, rejectedDocType);
    }

    await apiClient.post(`/api/v1/admin/drivers/${driverId}/verification/reject`, {
      rejectionReason: reason,
      rejectedDocumentType: rejectedDocType || null,
    });
    return this.getVerificationProfile(driverId);
  }

  async setMockVerificationStatus(
    driverId: string,
    status: VerificationStatus,
    rejectionReason?: string,
    rejectedDocType?: VerificationDocumentType
  ): Promise<VerificationProfile> {
    return mockVerificationService.setMockVerificationStatus(
      driverId,
      status,
      rejectionReason,
      rejectedDocType
    );
  }
}

export const verificationService: IVerificationService = new VerificationService();

export * from './mockVerificationService';
