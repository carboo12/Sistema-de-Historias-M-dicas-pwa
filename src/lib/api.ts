import type {
  AgendaResponse,
  Appointment,
  Catalogs,
  Consultation,
  ConsultationSummary,
  Patient,
  PatientDetail,
  ReportsDataset,
  Summary,
  DoctorAccount,
  PrintTemplateType,
  User
} from '../types';
import { firebaseAuth } from '../services/firebase/client';

const API_BASE = import.meta.env.VITE_API_URL ?? '';

export class ApiError extends Error {
  status: number;
  code: string;
  payload: unknown;

  constructor(message: string, status: number, code = 'error', payload: unknown = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.payload = payload;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');

  if (!headers.has('Authorization') && firebaseAuth?.currentUser) {
    try {
      const idToken = await firebaseAuth.currentUser.getIdToken();
      if (idToken) headers.set('Authorization', `Bearer ${idToken}`);
    } catch {
      // ignore
    }
  }

  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers,
    credentials: 'include'
  });

  if (response.status === 204) return undefined as T;

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = (data as { error?: { message?: string; code?: string } }).error;
    throw new ApiError(
      error?.message ?? 'No se pudo completar la solicitud',
      response.status,
      error?.code ?? 'error',
      data
    );
  }

  return data as T;
}

function queryString(params: Record<string, string | number | null | undefined>) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== null && value !== undefined && value !== '') search.set(key, String(value));
  }
  const value = search.toString();
  return value ? `?${value}` : '';
}

export const api = {
  auth: {
    login: (identifier: string, password: string) =>
      request<{ user: User }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ identifier, password })
      }),
    me: () => request<{ user: User }>('/api/auth/me'),
    logout: () => request<void>('/api/auth/logout', { method: 'POST' }),
    changePassword: (password: string) =>
      request<{ success: boolean; message: string }>('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ newPassword: password })
      })
  },
  patients: {
    list: (q = '', limit = 25, offset = 0) =>
      request<{ patients: Patient[]; total: number; limit: number; offset: number }>(
        `/api/patients${queryString({ q, limit, offset })}`
      ),
    get: (id: string) => request<PatientDetail>(`/api/patients/${id}`),
    create: (payload: Record<string, unknown>) =>
      request<{ patient: Patient }>('/api/patients', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    update: (id: string, payload: Record<string, unknown>) =>
      request<{ patient: Patient }>(`/api/patients/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(payload)
      }),
    delete: (id: string) => request<void>(`/api/patients/${id}`, { method: 'DELETE' })
  },
  agenda: {
    get: (date: string) => request<AgendaResponse>(`/api/agenda${queryString(date.length === 7 ? { month: date } : { date })}`),
    appointments: (patientId?: string) =>
      request<{ appointments: Appointment[] }>(`/api/appointments${queryString({ patientId })}`),
    create: (payload: Record<string, unknown>) =>
      request<{ appointment: Appointment }>('/api/appointments', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    updateStatus: (id: string, status: string) =>
      request<{ appointment: Pick<Appointment, 'id' | 'status' | 'startsAt' | 'endsAt'> }>(
        `/api/appointments/${id}/status`,
        { method: 'PATCH', body: JSON.stringify({ status }) }
      ),
    update: (id: string, payload: Record<string, unknown>) => request<{ appointment: Appointment }>(`/api/appointments/${id}`, {
      method: 'PATCH', body: JSON.stringify(payload)
    })
  },
  consultations: {
    list: (patientId?: string) =>
      request<{ consultations: ConsultationSummary[] }>(
        `/api/consultations${queryString({ patientId })}`
      ),
    get: (id: string) =>
      request<{
        consultation: Consultation;
      }>(`/api/consultations/${id}`),
    create: (payload: Record<string, unknown>) =>
      request<{ consultation: Consultation }>('/api/consultations', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    update: (id: string, payload: Record<string, unknown>) =>
      request<{ consultation: Consultation }>(`/api/consultations/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(payload)
      }),
    delete: (id: string) => request<void>(`/api/consultations/${id}`, { method: 'DELETE' }),
    sign: (id: string, payload?: Record<string, unknown>, appointmentId?: string | null) =>
      request<{ consultation: Consultation; signedAt: string }>(`/api/consultations/${id}/sign`, {
        method: 'POST',
        body: JSON.stringify({ ...(payload ?? {}), appointmentId: appointmentId ?? null })
      }),
  },
  catalogs: () => request<Catalogs>('/api/catalogs'),
  doctors: {
    list: () => request<DoctorAccount[]>('/api/doctors'),
    create: (payload: {
      email: string;
      password: string;
      fullName: string;
      specialties: string;
      templateType?: PrintTemplateType;
    }) =>
      request<void>('/api/doctors', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    updateProfile: (
      id: string,
      payload: {
        fullName: string;
        specialties: string;
        templateType: PrintTemplateType;
      }
    ) =>
      request<void>(`/api/doctors/${id}/profile`, {
        method: 'PATCH',
        body: JSON.stringify(payload)
      }),
    changePassword: (
      userId: string,
      payload: {
        password: string;
        firebaseUid?: string;
      }
    ) =>
      request<{ success: boolean; message: string }>(`/api/doctors/${userId}/password`, {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    delete: (doctor: {
      id: string;
      userId?: string;
      firebaseUid?: string;
      email?: string | null;
    }) => {
      const params = new URLSearchParams();
      if (doctor.firebaseUid) params.set('firebaseUid', doctor.firebaseUid);
      if (doctor.email) params.set('email', doctor.email);
      const qs = params.toString() ? `?${params.toString()}` : '';
      return request<{ success: boolean; message: string }>(
        `/api/doctors/${encodeURIComponent(doctor.userId || doctor.id)}${qs}`,
        { method: 'DELETE' }
      );
    }
  },
  reports: {
    get: (from: string, to: string) => request<ReportsDataset>(`/api/reports${queryString({ from, to })}`)
  },
  summary: () => request<Summary>('/api/summary')
};
