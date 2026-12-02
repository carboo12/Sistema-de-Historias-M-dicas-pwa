import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  ClipboardCheck,
  FileText,
  Mail,
  Lock,
  Plus,
  Printer,
  Save,
  Search,
  Share2,
  ShieldCheck,
  Stethoscope,
  Trash2
} from 'lucide-react';
import { useAuth } from '../auth/AuthProvider';
import {
  Avatar,
  Badge,
  Button,
  ErrorState,
  Field,
  Input,
  Modal,
  SkeletonRows,
  Textarea
} from '../components/ui';
import { api, ApiError } from '../lib/data';
import {
  buildEvolutionEmailBody,
  buildMailtoUrl,
  buildPrescriptionEmailBody
} from '../lib/clinical-email';
import { openClinicalPrintWindow, openPrescriptionPrintWindow, renderClinicalTextPrint, renderEvolutionPrint, renderPrescriptionPrint, renderReferralPrint } from '../lib/prescription-print';
import { printConsultation } from '../lib/consultation-print';
import { getOfflineConsultation, isNetworkUnavailable, registerOfflineConsultationSync, saveOfflineConsultation } from '../lib/offline-consultations';
import {
  ageFromBirthDate,
  consultationStatusLabel,
  formatDate,
  formatDateTime,
  sexLabel,
  statusBadgeClass
} from '../lib/format';
import type { Consultation, ConsultationOrder, ConsultationReferral, ConsultationSummary, PatientDetail } from '../types';

interface ConsultationForm {
  reason: string;
  evolutionText: string;
  studiesText: string;
  prescriptionText: string;
  studiesList: ConsultationOrder[];
  prescriptionsList: ConsultationOrder[];
  referralsList: ConsultationReferral[];
  referralSpecialty: string;
  referralNote: string;
  currentIllness: string;
  physicalExam: string;
  functionalExam: string;
  studies: string;
  diagnosisNotes: string;
  treatmentPlan: string;
  evolution: string;
  plan: string;
  notes: string;
  vitals: Record<string, string>;
}

function toForm(consultation: Consultation): ConsultationForm {
  let initialStudies: ConsultationOrder[] = [];
  if (Array.isArray(consultation.studiesList) && consultation.studiesList.length > 0) {
    initialStudies = consultation.studiesList.map((item, idx) => ({
      id: item.id || `study-${idx + 1}`,
      text: typeof item === 'string' ? item : (item.text ?? '')
    }));
  } else if (consultation.studiesText || consultation.studies) {
    initialStudies = [{ id: 'study-1', text: consultation.studiesText ?? consultation.studies ?? '' }];
  } else {
    initialStudies = [{ id: 'study-1', text: '' }];
  }

  let initialPrescriptions: ConsultationOrder[] = [];
  if (Array.isArray(consultation.prescriptionsList) && consultation.prescriptionsList.length > 0) {
    initialPrescriptions = consultation.prescriptionsList.map((item, idx) => ({
      id: item.id || `rx-${idx + 1}`,
      text: typeof item === 'string' ? item : (item.text ?? '')
    }));
  } else if (consultation.prescriptionText) {
    initialPrescriptions = [{ id: 'rx-1', text: consultation.prescriptionText }];
  } else if (consultation.prescriptionItems && consultation.prescriptionItems.length > 0) {
    const formatted = consultation.prescriptionItems
      .map((item) =>
        [item.medication, item.presentation, item.dose, item.frequency, item.route, item.duration, item.quantity, item.instructions]
          .filter(Boolean)
          .join(' · ')
      )
      .join('\n');
    initialPrescriptions = [{ id: 'rx-1', text: formatted }];
  } else {
    initialPrescriptions = [{ id: 'rx-1', text: '' }];
  }

  let initialReferrals: ConsultationReferral[] = [];
  if (Array.isArray(consultation.referralsList) && consultation.referralsList.length > 0) {
    initialReferrals = consultation.referralsList.map((item, idx) => ({
      id: item.id || `ref-${idx + 1}`,
      specialty: item.specialty ?? '',
      note: item.note ?? ''
    }));
  } else if (consultation.referralSpecialty || consultation.referralNote) {
    initialReferrals = [{
      id: 'ref-1',
      specialty: consultation.referralSpecialty ?? '',
      note: consultation.referralNote ?? ''
    }];
  } else {
    initialReferrals = [{ id: 'ref-1', specialty: '', note: '' }];
  }

  return {
    reason: consultation.reason ?? '',
    evolutionText: consultation.evolutionText ?? (consultation.status === 'borrador' ? '' : [consultation.reason, consultation.currentIllness, consultation.physicalExam, consultation.functionalExam, consultation.diagnosisNotes, consultation.treatmentPlan, consultation.evolution, consultation.plan].filter(Boolean).join('\n\n')),
    studiesText: consultation.studiesText ?? consultation.studies ?? '',
    prescriptionText: consultation.prescriptionText ?? '',
    studiesList: initialStudies,
    prescriptionsList: initialPrescriptions,
    referralsList: initialReferrals,
    referralSpecialty: consultation.referralSpecialty ?? '',
    referralNote: consultation.referralNote ?? '',
    currentIllness: consultation.currentIllness ?? '',
    physicalExam: consultation.physicalExam ?? '',
    functionalExam: consultation.functionalExam ?? '',
    studies: consultation.studies ?? '',
    diagnosisNotes: consultation.diagnosisNotes ?? '',
    treatmentPlan: consultation.treatmentPlan ?? '',
    evolution: consultation.evolution ?? '',
    plan: consultation.plan ?? '',
    notes: consultation.notes ?? '',
    vitals: Object.fromEntries(
      Object.entries(consultation.vitals ?? {}).map(([key, value]) => [key, String(value ?? '')])
    )
  };
}

function toDateInput(value: string | null) {
  return value ? value.slice(0, 10) : '';
}

function toConsultationSummary(consultation: Consultation, previous?: ConsultationSummary): ConsultationSummary {
  return {
    ...previous,
    id: consultation.id,
    consulted_at: consultation.consultedAt,
    status: consultation.status,
    reason: consultation.reason,
    current_illness: consultation.currentIllness,
    treatment_plan: consultation.treatmentPlan,
    signed_at: consultation.signedAt,
    updated_at: consultation.updatedAt,
    professional_name: consultation.professionalName,
    patient_name: consultation.patientName,
    record_number: consultation.recordNumber
  };
}

export function ConsultationPage() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const timezone = user?.timezone ?? 'America/Managua';

  const [form, setForm] = useState<ConsultationForm | null>(null);
  const [nextVisitAt, setNextVisitAt] = useState('');
  const [savedSnapshot, setSavedSnapshot] = useState('');
  const [savedNextVisit, setSavedNextVisit] = useState('');
  const [initialized, setInitialized] = useState(false);
  const [justSigned, setJustSigned] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [signOpen, setSignOpen] = useState(false);
  const [signError, setSignError] = useState<string | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [editingHistorical, setEditingHistorical] = useState(() => Boolean((location.state as { startInEdit?: boolean } | null)?.startInEdit));
  const [activeSection, setActiveSection] = useState<'evolution' | 'studies' | 'prescription' | 'referral'>('evolution');
  const [emailDialog, setEmailDialog] = useState<'evolution' | 'prescription' | null>(null);
  const [emailPrescriptionIndex, setEmailPrescriptionIndex] = useState<number | null>(null);
  const [emailRecipient, setEmailRecipient] = useState('');
  const [emailError, setEmailError] = useState<string | null>(null);

  const detail = useQuery({
    queryKey: ['consultation', id],
    queryFn: async () => {
      const ownerId = user?.id;
      if (id?.startsWith('local-')) {
        const consultation = ownerId ? await getOfflineConsultation(ownerId, id) : null;
        if (!consultation) throw new Error('No encontramos el borrador guardado en este dispositivo.');
        return { consultation, offlineCopy: true };
      }
      if (typeof navigator !== 'undefined' && !navigator.onLine && ownerId) {
        const consultation = await getOfflineConsultation(ownerId, id as string);
        if (consultation) return { consultation, offlineCopy: true };
      }
      try {
        const response = await api.consultations.get(id as string);
        if (ownerId) void saveOfflineConsultation(ownerId, response.consultation, { pending: false }).catch(() => undefined);
        return { ...response, offlineCopy: false };
      } catch (cause) {
        if (ownerId && isNetworkUnavailable(cause)) {
          const consultation = await getOfflineConsultation(ownerId, id as string);
          if (consultation) return { consultation, offlineCopy: true };
        }
        throw cause;
      }
    },
    enabled: Boolean(id)
  });

  useEffect(() => {
    setInitialized(false);
    setForm(null);
    setNextVisitAt('');
    setSavedSnapshot('');
    setSavedNextVisit('');
  }, [id]);

  useEffect(() => {
    if (!detail.data || initialized) return;
    const nextForm = toForm(detail.data.consultation);
    const nextDate = toDateInput(detail.data.consultation.nextVisitAt);
    setForm(nextForm);
    setNextVisitAt(nextDate);
    setSavedSnapshot(JSON.stringify(nextForm));
    setSavedNextVisit(nextDate);
    setInitialized(true);
  }, [detail.data, initialized]);

  const isDirty = form !== null && (JSON.stringify(form) !== savedSnapshot || nextVisitAt !== savedNextVisit);

  useEffect(() => {
    if (navigator.onLine || !isDirty || !form || !detail.data || !user?.id) return;
    const timeout = window.setTimeout(() => {
      const consultation = {
        ...detail.data!.consultation,
        ...form,
        nextVisitAt: nextVisitAt ? `${nextVisitAt}T12:00:00.000Z` : null,
        updatedAt: new Date().toISOString()
      } as Consultation;
      void saveOfflineConsultation(user.id, consultation, { pending: true })
        .then(() => {
          void registerOfflineConsultationSync();
          queryClient.setQueryData(['consultation', id], { consultation, offlineCopy: true });
          setSaveMessage('Guardado en este dispositivo · pendiente de sincronización');
          setError(null);
        })
        .catch(() => setError('No se pudo guardar la copia local. Mantén esta pantalla abierta e inténtalo de nuevo.'));
    }, 450);
    return () => window.clearTimeout(timeout);
  }, [detail.data, form, id, isDirty, nextVisitAt, queryClient, user?.id]);

  useEffect(() => {
    const onSynced = (event: Event) => {
      const completed = (event as CustomEvent<{ completed: Array<{ fromId: string; toId: string }> }>).detail?.completed ?? [];
      if (completed.some((item) => item.fromId === id || item.toId === id)) setSaveMessage('Sincronizado con la base de datos');
    };
    window.addEventListener('offline-consultations-synced', onSynced);
    return () => {
      window.removeEventListener('offline-consultations-synced', onSynced);
    };
  }, [id]);

  const buildPayload = () => {
    const combinedStudies = (form?.studiesList ?? [])
      .map((item, idx) => ((form?.studiesList.length ?? 0) > 1 ? `Orden de Estudio #${idx + 1}:\n${item.text.trim()}` : item.text.trim()))
      .filter(Boolean)
      .join('\n\n');
    const combinedPrescriptions = (form?.prescriptionsList ?? [])
      .map((item, idx) => ((form?.prescriptionsList.length ?? 0) > 1 ? `Receta #${idx + 1}:\n${item.text.trim()}` : item.text.trim()))
      .filter(Boolean)
      .join('\n\n');
    const validReferrals = form?.referralsList ?? [];
    const combinedReferralNote = validReferrals
      .map((item, idx) => {
        const spec = item.specialty.trim() ? `Especialidad / Médico: ${item.specialty.trim()}\n` : '';
        const note = item.note.trim();
        if (!spec && !note) return '';
        return validReferrals.length > 1
          ? `Referencia Médica #${idx + 1}:\n${spec}${note}`
          : `${spec}${note}`;
      })
      .filter(Boolean)
      .join('\n\n');
    const firstSpecialty = validReferrals.find((r) => r.specialty.trim())?.specialty.trim() ?? form?.referralSpecialty?.trim() ?? '';

    return {
      ...(form ?? {}),
      studiesText: combinedStudies,
      prescriptionText: combinedPrescriptions,
      studiesList: (form?.studiesList ?? []).map((item) => ({ id: item.id, text: item.text })),
      prescriptionsList: (form?.prescriptionsList ?? []).map((item) => ({ id: item.id, text: item.text })),
      referralsList: (form?.referralsList ?? []).map((item) => ({
        id: item.id,
        specialty: item.specialty,
        note: item.note
      })),
      referralSpecialty: firstSpecialty,
      referralNote: combinedReferralNote,
      status: detail.data?.consultation.status ?? 'borrador',
      nextVisitAt: nextVisitAt ? `${nextVisitAt}T12:00:00.000Z` : null,
    };
  };

  const saveMutation = useMutation({
    mutationFn: async () => {
      const current = detail.data?.consultation;
      if (!current) throw new Error('La consulta aún no está disponible para guardar.');
      const saveLocally = async () => {
        if (!user?.id) throw new Error('No se encontró la sesión para proteger el borrador local.');
        const updated = { ...current, ...buildPayload(), updatedAt: new Date().toISOString() } as Consultation;
        await saveOfflineConsultation(user.id, updated, { pending: true });
        await registerOfflineConsultationSync();
        return { consultation: updated, offlineSaved: true as const };
      };
      if (id?.startsWith('local-') || !navigator.onLine) return saveLocally();
      try {
        return { ...(await api.consultations.update(id as string, { ...buildPayload(), allowHistoricalEdit: editingHistorical })), offlineSaved: false as const };
      } catch (cause) {
        if (isNetworkUnavailable(cause)) return saveLocally();
        throw cause;
      }
    },
    onSuccess: (response) => {
      const freshForm = toForm(response.consultation);
      const freshDate = toDateInput(response.consultation.nextVisitAt);
      setForm(freshForm);
      setNextVisitAt(freshDate);
      setSavedSnapshot(JSON.stringify(freshForm));
      setSavedNextVisit(freshDate);
      setEditingHistorical(false);
      setSaveMessage(response.offlineSaved ? 'Guardado en este dispositivo · pendiente de sincronización' : 'Guardado');
      setError(null);
      queryClient.setQueryData(['consultation', id], (previous: typeof detail.data) => previous
        ? { ...previous, consultation: response.consultation, offlineCopy: response.offlineSaved }
        : previous);
      if (response.offlineSaved) {
        queryClient.setQueryData(['consultation', id], { consultation: response.consultation, offlineCopy: true });
      } else {
        queryClient.setQueriesData<PatientDetail>({ queryKey: ['patient'] }, (previous) => previous
          ? { ...previous, consultations: previous.consultations.map((item) => item.id === response.consultation.id
            ? toConsultationSummary(response.consultation, item)
            : item) }
          : previous);
        queryClient.setQueriesData<{ consultations: ConsultationSummary[] }>({ queryKey: ['consultations'] }, (previous) => previous
          ? { ...previous, consultations: previous.consultations.map((item) => item.id === response.consultation.id
            ? toConsultationSummary(response.consultation, item)
            : item) }
          : previous);
        if (user?.id) void saveOfflineConsultation(user.id, response.consultation, { pending: false }).catch(() => undefined);
        void queryClient.invalidateQueries({ queryKey: ['consultation', id] });
        void queryClient.invalidateQueries({ queryKey: ['consultations'] });
        void queryClient.invalidateQueries({ queryKey: ['patient', response.consultation.patientId] });
        void queryClient.invalidateQueries({ queryKey: ['reports'] });
        void queryClient.invalidateQueries({ queryKey: ['summary'] });
      }
    },
    onError: (cause) => {
      const failure = cause as { code?: string; message?: string; details?: unknown } | null;
      console.error('Error al actualizar la consulta:', {
        consultationId: id,
        online: navigator.onLine,
        code: failure?.code,
        message: failure?.message ?? String(cause),
        details: failure?.details,
        cause
      });
      setError(cause instanceof ApiError ? cause.message : failure?.message || 'No se pudo guardar la consulta');
    }
  });

  const signMutation = useMutation({
    mutationFn: async () => {
      if (!detail.data?.consultation) throw new Error('La consulta aún no está disponible para firmar.');
      return api.consultations.sign(id as string, buildPayload(), detail.data.consultation.appointmentId);
    },
    onSuccess: (response) => {
      const freshForm = toForm(response.consultation);
      const freshDate = toDateInput(response.consultation.nextVisitAt);
      setForm(freshForm);
      setNextVisitAt(freshDate);
      setSavedSnapshot(JSON.stringify(freshForm));
      setSavedNextVisit(freshDate);
      setJustSigned(true);
      setSignOpen(false);
      setSignError(null);
      setSaveMessage('Consulta completada');
      setError(null);
      queryClient.setQueryData(['consultation', id], (previous: typeof detail.data) => previous
        ? { ...previous, consultation: response.consultation, offlineCopy: false }
        : previous);
      queryClient.setQueriesData<PatientDetail>({ queryKey: ['patient'] }, (previous) => previous
        ? { ...previous, consultations: previous.consultations.map((item) => item.id === response.consultation.id
          ? toConsultationSummary(response.consultation, item)
          : item) }
        : previous);
      queryClient.setQueriesData<{ consultations: ConsultationSummary[] }>({ queryKey: ['consultations'] }, (previous) => previous
        ? { ...previous, consultations: previous.consultations.map((item) => item.id === response.consultation.id
          ? toConsultationSummary(response.consultation, item)
          : item) }
        : previous);
      void queryClient.invalidateQueries({ queryKey: ['consultation', id] });
      void queryClient.invalidateQueries({ queryKey: ['consultations'] });
      void queryClient.invalidateQueries({ queryKey: ['patient'] });
      void queryClient.invalidateQueries({ queryKey: ['agenda'] });
      void queryClient.invalidateQueries({ queryKey: ['reports'] });
      void queryClient.invalidateQueries({ queryKey: ['summary'] });
    },
    onError: (cause) => {
      const failure = cause as { code?: string; message?: string; details?: unknown } | null;
      console.error('Error al guardar y firmar la consulta:', {
        consultationId: id,
        appointmentId: detail.data?.consultation.appointmentId,
        code: failure?.code,
        message: failure?.message ?? String(cause),
        details: failure?.details,
        cause
      });
      setSignError(cause instanceof ApiError ? cause.message : failure?.message || 'No se pudo firmar la consulta');
    }
  });

  const deleteConsultation = useMutation({
    mutationFn: () => api.consultations.delete(id as string),
    onMutate: async () => {
      await Promise.all([
        queryClient.cancelQueries({ queryKey: ['patient'] }),
        queryClient.cancelQueries({ queryKey: ['consultations'] })
      ]);
      const patientSnapshots = queryClient.getQueriesData<PatientDetail>({ queryKey: ['patient'] });
      const consultationSnapshots = queryClient.getQueriesData<{ consultations: ConsultationSummary[] }>({ queryKey: ['consultations'] });
      for (const [queryKey, cached] of patientSnapshots) {
        if (cached) queryClient.setQueryData(queryKey, { ...cached, consultations: cached.consultations.filter((item) => item.id !== id) });
      }
      for (const [queryKey, cached] of consultationSnapshots) {
        if (cached) queryClient.setQueryData(queryKey, { ...cached, consultations: cached.consultations.filter((item) => item.id !== id) });
      }
      return { snapshots: [...patientSnapshots, ...consultationSnapshots] };
    },
    onError: (cause, _variables, context) => {
      for (const [queryKey, cached] of context?.snapshots ?? []) queryClient.setQueryData(queryKey, cached);
      const failure = cause as { code?: string; message?: string; details?: unknown } | null;
      console.error('Error al eliminar la consulta:', {
        consultationId: id,
        clinicId: user?.clinicId,
        code: failure?.code,
        message: failure?.message ?? String(cause),
        details: failure?.details,
        cause
      });
      setError(cause instanceof ApiError ? cause.message : failure?.message || 'No se pudo eliminar la consulta');
    },
    onSuccess: () => {
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: ['consultations'] }),
        queryClient.invalidateQueries({ queryKey: ['patient'] }),
        queryClient.invalidateQueries({ queryKey: ['agenda'] }),
        queryClient.invalidateQueries({ queryKey: ['reports'] }),
        queryClient.invalidateQueries({ queryKey: ['summary'] })
      ]);
      navigate(`/pacientes/${consultation.patientId}`);
    }
  });

  if (detail.isLoading || (!detail.isError && !initialized)) {
    return (
      <div className="space-y-4">
        <div className="skeleton h-5 w-28" />
        <div className="skeleton h-24 w-full rounded-3xl" />
        <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_360px]">
          <SkeletonRows rows={5} />
          <SkeletonRows rows={3} />
        </div>
      </div>
    );
  }

  if (detail.isError || !detail.data || !form) {
    return (
      <ErrorState
        message={detail.error instanceof Error ? detail.error.message : 'No encontramos la consulta'}
        onRetry={() => void detail.refetch()}
      />
    );
  }

  const { consultation } = detail.data;
  const offlineCopy = detail.data.offlineCopy;
  const renderedForm = form;
  const readOnly = !editingHistorical && (justSigned || consultation.status !== 'borrador');
  const age = consultation.ageOverride ?? ageFromBirthDate(consultation.birthDate);
  const localCanSign = consultation.status === 'borrador' && !justSigned && Boolean(renderedForm.evolutionText.trim());

  function update<K extends keyof ConsultationForm>(key: K, value: ConsultationForm[K]) {
    setForm((current) => (current ? { ...current, [key]: value } : current));
    setSaveMessage(null);
    setError(null);
  }

  function addStudyOrder() {
    setForm((current) => {
      if (!current) return current;
      const next = [
        ...current.studiesList,
        { id: `study-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, text: '' }
      ];
      return { ...current, studiesList: next };
    });
    setSaveMessage(null);
    setError(null);
  }

  function removeStudyOrder(id: string) {
    setForm((current) => {
      if (!current) return current;
      if (current.studiesList.length <= 1) return current;
      const next = current.studiesList.filter((item) => item.id !== id);
      return { ...current, studiesList: next };
    });
    setSaveMessage(null);
    setError(null);
  }

  function updateStudyOrder(id: string, text: string) {
    setForm((current) => {
      if (!current) return current;
      const next = current.studiesList.map((item) => (item.id === id ? { ...item, text } : item));
      return { ...current, studiesList: next };
    });
    setSaveMessage(null);
    setError(null);
  }

  function addPrescriptionOrder() {
    setForm((current) => {
      if (!current) return current;
      const next = [
        ...current.prescriptionsList,
        { id: `rx-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, text: '' }
      ];
      return { ...current, prescriptionsList: next };
    });
    setSaveMessage(null);
    setError(null);
  }

  function removePrescriptionOrder(id: string) {
    setForm((current) => {
      if (!current) return current;
      if (current.prescriptionsList.length <= 1) return current;
      const next = current.prescriptionsList.filter((item) => item.id !== id);
      return { ...current, prescriptionsList: next };
    });
    setSaveMessage(null);
    setError(null);
  }

  function updatePrescriptionOrder(id: string, text: string) {
    setForm((current) => {
      if (!current) return current;
      const next = current.prescriptionsList.map((item) => (item.id === id ? { ...item, text } : item));
      return { ...current, prescriptionsList: next };
    });
    setSaveMessage(null);
    setError(null);
  }

  function addReferralOrder() {
    setForm((current) => {
      if (!current) return current;
      const next = [
        ...current.referralsList,
        { id: `ref-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, specialty: '', note: '' }
      ];
      return { ...current, referralsList: next };
    });
    setSaveMessage(null);
    setError(null);
  }

  function removeReferralOrder(id: string) {
    setForm((current) => {
      if (!current) return current;
      if (current.referralsList.length <= 1) return current;
      const next = current.referralsList.filter((item) => item.id !== id);
      return { ...current, referralsList: next };
    });
    setSaveMessage(null);
    setError(null);
  }

  function updateReferralOrder(id: string, field: 'specialty' | 'note', value: string) {
    setForm((current) => {
      if (!current) return current;
      const next = current.referralsList.map((item) => (item.id === id ? { ...item, [field]: value } : item));
      return { ...current, referralsList: next };
    });
    setSaveMessage(null);
    setError(null);
  }

  function cancelHistoricalEdit() {
    const original = toForm(consultation);
    const originalDate = toDateInput(consultation.nextVisitAt);
    setForm(original);
    setNextVisitAt(originalDate);
    setSavedSnapshot(JSON.stringify(original));
    setSavedNextVisit(originalDate);
    setEditingHistorical(false);
    setError(null);
  }

  function requestSign() {
    setSignError(null);
    if (!navigator.onLine) {
      setError('La firma requiere conexión. Guarda el borrador local y se sincronizará al volver internet.');
      return;
    }
    if (!form || !renderedForm.evolutionText.trim()) {
      setError('Agrega la evolución o nota médica antes de firmar');
      return;
    }
    setSignOpen(true);
  }

  const printDoctorName = user?.profile?.fullName || consultation.professionalName || user?.fullName || 'Médico Tratante';
  const printTemplateType = user?.profile?.templateType;
  const printSpecialties = user?.profile?.specialties;

  function printIndividualPrescription(index: number) {
    const rx = form?.prescriptionsList[index];
    if (!rx) return;
    const target = openPrescriptionPrintWindow();
    if (!target) { setError('Permite las ventanas emergentes para imprimir la receta.'); return; }
    renderPrescriptionPrint(target, {
      clinicName: user?.clinicName ?? 'Clínica',
      patientName: consultation.patientName,
      recordNumber: consultation.recordNumber,
      consultedAt: consultation.consultedAt,
      professionalName: printDoctorName,
      templateType: printTemplateType,
      specialtiesMultiline: printSpecialties,
      items: [],
      legacyText: rx.text,
      patientBirthDate: consultation.birthDate,
      nextVisitAt,
      timezone
    });
  }

  function printPrescription() {
    const target = openPrescriptionPrintWindow();
    if (!target) { setError('Permite las ventanas emergentes para imprimir la receta.'); return; }
    const combinedText = (form?.prescriptionsList ?? [])
      .map((item, idx) => ((form?.prescriptionsList.length ?? 0) > 1 ? `Receta #${idx + 1}:\n${item.text.trim()}` : item.text.trim()))
      .filter(Boolean)
      .join('\n\n') || form?.prescriptionText || '';
    renderPrescriptionPrint(target, {
      clinicName: user?.clinicName ?? 'Clínica',
      patientName: consultation.patientName,
      recordNumber: consultation.recordNumber,
      consultedAt: consultation.consultedAt,
      professionalName: printDoctorName,
      templateType: printTemplateType,
      specialtiesMultiline: printSpecialties,
      items: [],
      legacyText: combinedText,
      patientBirthDate: consultation.birthDate,
      nextVisitAt,
      timezone
    });
  }

  function printEvolution() {
    const target = openClinicalPrintWindow();
    if (!target) { setError('Permite las ventanas emergentes para imprimir la evolución.'); return; }
    renderEvolutionPrint(target, {
      clinicName: user?.clinicName ?? 'Clínica',
      professionalName: printDoctorName,
      templateType: printTemplateType,
      specialtiesMultiline: printSpecialties,
      patientName: consultation.patientName,
      consultedAt: consultation.consultedAt,
      nextVisitAt,
      timezone,
      evolutionText: renderedForm.evolutionText
    });
  }

  function printIndividualStudy(index: number) {
    const study = form?.studiesList[index];
    if (!study) return;
    const target = openClinicalPrintWindow();
    if (!target) { setError('Permite las ventanas emergentes para imprimir el estudio.'); return; }
    renderClinicalTextPrint(target, {
      clinicName: user?.clinicName ?? 'Clínica',
      professionalName: printDoctorName,
      templateType: printTemplateType,
      specialtiesMultiline: printSpecialties,
      patientName: consultation.patientName,
      consultedAt: consultation.consultedAt,
      nextVisitAt,
      timezone,
      sectionTitle: `Orden de Estudio #${index + 1}`,
      content: study.text
    });
  }

  function printStudies() {
    const target = openClinicalPrintWindow();
    if (!target) { setError('Permite las ventanas emergentes para imprimir los estudios.'); return; }
    const combinedText = (form?.studiesList ?? [])
      .map((item, idx) => ((form?.studiesList.length ?? 0) > 1 ? `Orden de Estudio #${idx + 1}:\n${item.text.trim()}` : item.text.trim()))
      .filter(Boolean)
      .join('\n\n') || form?.studiesText || '';
    renderClinicalTextPrint(target, {
      clinicName: user?.clinicName ?? 'Clínica',
      professionalName: printDoctorName,
      templateType: printTemplateType,
      specialtiesMultiline: printSpecialties,
      patientName: consultation.patientName,
      consultedAt: consultation.consultedAt,
      nextVisitAt,
      timezone,
      sectionTitle: 'Estudios clínicos',
      content: combinedText
    });
  }

  function printIndividualReferral(index: number) {
    const ref = form?.referralsList[index];
    if (!ref) return;
    const target = openClinicalPrintWindow();
    if (!target) { setError('Permite las ventanas emergentes para imprimir la referencia.'); return; }
    renderReferralPrint(target, {
      clinicName: user?.clinicName ?? 'Clínica',
      professionalName: printDoctorName,
      templateType: printTemplateType,
      specialtiesMultiline: printSpecialties,
      patientName: consultation.patientName,
      consultedAt: consultation.consultedAt,
      specialty: ref.specialty,
      note: ref.note,
      nextVisitAt,
      timezone
    });
  }

  function printReferral() {
    const target = openClinicalPrintWindow();
    if (!target) { setError('Permite las ventanas emergentes para imprimir la referencia.'); return; }
    const referrals = form?.referralsList ?? [];
    if (referrals.length === 1) {
      renderReferralPrint(target, {
        clinicName: user?.clinicName ?? 'Clínica',
        professionalName: printDoctorName,
        templateType: printTemplateType,
        specialtiesMultiline: printSpecialties,
        patientName: consultation.patientName,
        consultedAt: consultation.consultedAt,
        specialty: referrals[0].specialty,
        note: referrals[0].note,
        nextVisitAt,
        timezone
      });
      return;
    }
    const combinedContent = referrals
      .map((item, idx) => {
        const spec = item.specialty.trim() ? `Especialidad / Médico al que se refiere: ${item.specialty.trim()}\n` : '';
        const note = item.note.trim() || 'Sin motivo de referencia registrado.';
        return `Referencia Médica #${idx + 1}:\n${spec}${note}`;
      })
      .filter(Boolean)
      .join('\n\n') || form?.referralNote || '';
    renderReferralPrint(target, {
      clinicName: user?.clinicName ?? 'Clínica',
      professionalName: printDoctorName,
      templateType: printTemplateType,
      specialtiesMultiline: printSpecialties,
      patientName: consultation.patientName,
      consultedAt: consultation.consultedAt,
      specialty: null,
      note: combinedContent,
      nextVisitAt,
      timezone
    });
  }

  function printFullConsultation() {
    const combinedStudies = (form?.studiesList ?? [])
      .map((item, idx) => ((form?.studiesList.length ?? 0) > 1 ? `Orden de Estudio #${idx + 1}:\n${item.text.trim()}` : item.text.trim()))
      .filter(Boolean)
      .join('\n\n') || form?.studiesText || '';
    const combinedPrescriptions = (form?.prescriptionsList ?? [])
      .map((item, idx) => ((form?.prescriptionsList.length ?? 0) > 1 ? `Receta #${idx + 1}:\n${item.text.trim()}` : item.text.trim()))
      .filter(Boolean)
      .join('\n\n') || form?.prescriptionText || '';
    const opened = printConsultation({
      clinicName: user?.clinicName ?? 'Clínica',
      patientName: consultation.patientName,
      recordNumber: consultation.recordNumber,
      professionalName: printDoctorName,
      templateType: printTemplateType,
      specialtiesMultiline: printSpecialties,
      consultedAt: consultation.consultedAt,
      nextVisitAt,
      timezone,
      evolutionText: renderedForm.evolutionText,
      studiesText: combinedStudies,
      prescriptionText: combinedPrescriptions,
      referralSpecialty: renderedForm.referralSpecialty,
      referralNote: renderedForm.referralNote,
      referralsList: renderedForm.referralsList
    });
    if (!opened) setError('Permite las ventanas emergentes para imprimir la consulta.');
  }

  function openEmailDraft(kind: 'evolution' | 'prescription', rxIndex?: number) {
    setEmailRecipient(consultation.patientEmail ?? '');
    setEmailError(null);
    setEmailPrescriptionIndex(rxIndex !== undefined ? rxIndex : null);
    setEmailDialog(kind);
  }

  async function sendEmailDraft(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const currentForm = form;
    if (!emailDialog || !emailRecipient.trim() || !currentForm) return;
    if (isDirty) {
      try { await saveMutation.mutateAsync(); }
      catch { setEmailError('No se pudieron guardar los cambios. Corrígelos antes de preparar el correo.'); return; }
    }
    const emailConsultation = {
      ...consultation,
      reason: currentForm.reason,
      currentIllness: currentForm.currentIllness,
      physicalExam: currentForm.physicalExam,
      functionalExam: currentForm.functionalExam,
      studies: currentForm.studies,
      diagnosisNotes: currentForm.diagnosisNotes,
      treatmentPlan: currentForm.treatmentPlan,
      evolution: currentForm.evolution,
      plan: currentForm.plan,
      notes: currentForm.notes,
      vitals: currentForm.vitals,
      referralSpecialty: currentForm.referralSpecialty,
      referralNote: currentForm.referralNote,
      nextVisitAt: nextVisitAt ? `${nextVisitAt}T12:00:00.000Z` : null
    };

    let rxText = '';
    let rxTitle = 'Receta de medicamentos';
    if (emailDialog === 'prescription') {
      if (emailPrescriptionIndex !== null && currentForm.prescriptionsList[emailPrescriptionIndex]) {
        rxText = currentForm.prescriptionsList[emailPrescriptionIndex].text;
        rxTitle = `Receta médica #${emailPrescriptionIndex + 1}`;
      } else {
        rxText = currentForm.prescriptionsList
          .map((p, idx) => ((currentForm.prescriptionsList.length > 1 ? `Receta #${idx + 1}:\n${p.text.trim()}` : p.text.trim())))
          .filter(Boolean)
          .join('\n\n') || currentForm.prescriptionText;
      }
    }

    const subject = emailDialog === 'prescription'
      ? `${rxTitle} · ${consultation.patientName}`
      : `Nota médica · ${consultation.patientName}`;
    const body = emailDialog === 'prescription'
      ? buildPrescriptionEmailBody({
        clinicName: user?.clinicName ?? 'Clínica',
        consultation: emailConsultation,
        items: [],
        legacyText: rxText,
        prescriptionTitle: rxTitle,
        timezone
      })
      : buildEvolutionEmailBody({
        clinicName: user?.clinicName ?? 'Clínica',
        consultation: emailConsultation,
        timezone
      });
    window.location.href = buildMailtoUrl({ to: emailRecipient, subject, body });
    setEmailDialog(null);
  }

  return (
    <div className="space-y-6">
      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => navigate(`/pacientes/${consultation.patientId}`)}
          className="focus-ring inline-flex items-center gap-2 rounded-lg text-xs font-bold text-ink/45 transition hover:text-teal-800"
        >
          <ArrowLeft className="h-4 w-4" />
          Volver al expediente
        </button>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" onClick={printEvolution} icon={<Printer className="h-4 w-4" />}>Imprimir evolución</Button>
          <Button variant="secondary" onClick={printPrescription} icon={<Printer className="h-4 w-4" />}>Imprimir receta</Button>
          <Button variant="secondary" onClick={printStudies} icon={<Printer className="h-4 w-4" />}>Imprimir estudios</Button>
          <Button variant="secondary" onClick={printReferral} icon={<Printer className="h-4 w-4" />}>Imprimir referencia</Button>
          <Button variant="secondary" onClick={printFullConsultation} icon={<Printer className="h-4 w-4" />}>Imprimir consulta completa</Button>
          {!readOnly ? (
            isDirty ? (
              <Badge className="badge-amber" dot>
                Sin guardar
              </Badge>
            ) : (
              <Badge className="badge-teal" dot>
                {saveMessage || 'Guardado'}
              </Badge>
            )
          ) : null}
          {readOnly ? <Button variant="secondary" onClick={() => { setEditingHistorical(true); setError(null); }} icon={<Save className="h-4 w-4" />}>Editar consulta</Button> : null}
          {editingHistorical ? <Button variant="ghost" onClick={cancelHistoricalEdit}>Cancelar edición</Button> : null}
          <Button variant="danger" onClick={() => setDeleteOpen(true)} icon={<Trash2 className="h-4 w-4" />}>Eliminar consulta</Button>
          {!readOnly ? (
            <>
              <Button
                variant="secondary"
                icon={saveMessage === 'Guardado' && !isDirty ? <Check className="h-4 w-4" /> : <Save className="h-4 w-4" />}
                loading={saveMutation.isPending}
                disabled={!isDirty}
                onClick={() => saveMutation.mutate()}
              >
                Guardar
              </Button>
              <Button
                icon={<ClipboardCheck className="h-4 w-4" />}
                disabled={!localCanSign}
                onClick={requestSign}
              >
                Firmar consulta
              </Button>
            </>
          ) : null}
        </div>
      </div>

      {readOnly ? (
        <div className="flex items-start gap-3 rounded-2xl border border-teal-200 bg-teal-50 p-4 text-teal-900">
          <Lock className="mt-0.5 h-5 w-5 shrink-0" />
          <div>
            <p className="text-sm font-extrabold">Consulta completada e inmutable</p>
            <p className="mt-0.5 text-xs">
              Firmada {consultation.signedAt ? formatDateTime(consultation.signedAt, timezone) : ''} por{' '}
              {consultation.professionalName}. Para corregir, crea una nueva evolución.
            </p>
          </div>
        </div>
      ) : null}

      {error ? (
        <div className="no-print rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">
          {error}
        </div>
      ) : null}

      {offlineCopy || saveMessage?.includes('pendiente de sincronización') ? (
        <div className="no-print rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900" role="status">
          <p className="font-bold">Modo sin conexión</p>
          <p className="mt-1 text-xs leading-relaxed">Los cambios se guardan cifrados en este dispositivo y se enviarán a la base de datos cuando vuelva la conexión. Mantén tu sesión abierta hasta ver “Sincronizado con la base de datos”.</p>
        </div>
      ) : null}

      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <p className="eyebrow mb-1.5">
            Consulta clínica · {formatDate(consultation.consultedAt, timezone, { weekday: 'long' })}
          </p>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="font-display text-3xl font-medium tracking-tight text-ink sm:text-4xl">
              {consultation.patientName}
            </h1>
            <Badge className={statusBadgeClass(consultation.status)} dot>
              {consultationStatusLabel(consultation.status)}
            </Badge>
          </div>
          <p className="mt-1.5 text-sm text-ink/55">
            {consultation.recordNumber} · {consultation.professionalName} ·{' '}
            {formatDate(consultation.consultedAt, timezone, { weekday: 'long' })}
          </p>
        </div>
      </header>

      <nav className="no-print flex flex-wrap gap-2 rounded-2xl border border-line/70 bg-white p-2" aria-label="Secciones de consulta">
        {([
          ['evolution', 'Evolución / Nota médica'],
          ['studies', 'Estudios clínicos'],
          ['prescription', 'Receta de medicamentos'],
          ['referral', 'Referencia']
        ] as const).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setActiveSection(key)}
            className={`rounded-xl px-4 py-2.5 text-xs font-extrabold transition ${
              activeSection === key ? 'bg-teal-700 text-white shadow-sm' : 'text-ink/55 hover:bg-canvas'
            }`}
          >
            {label}
          </button>
        ))}
      </nav>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_370px]">
        <div className="space-y-5">
          {activeSection === 'evolution' ? (
            <section className="card p-5 sm:p-6 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line/60 pb-4">
                <SectionHeading
                  icon={<Stethoscope className="h-4 w-4" />}
                  title="Evolución / Nota médica"
                  description="Escribe libremente el detalle clínico y la evolución del paciente."
                />
                <Button className="no-print" variant="secondary" icon={<Printer className="h-4 w-4" />} onClick={printEvolution}>
                  Imprimir evolución
                </Button>
              </div>
              <Field label="Nota médica" required hint="Detalle de atención médica, anamnesis y exploración.">
                <Textarea
                  value={renderedForm.evolutionText}
                  onChange={(event) => update('evolutionText', event.target.value)}
                  readOnly={readOnly}
                  placeholder="Describe la atención y evolución clínica…"
                  className="mt-2 min-h-80"
                  maxLength={16000}
                />
              </Field>
              {!readOnly ? (
                <div className="no-print flex justify-end">
                  <Button
                    icon={<Save className="h-4 w-4" />}
                    loading={saveMutation.isPending}
                    disabled={!isDirty}
                    onClick={() => saveMutation.mutate()}
                  >
                    Guardar evolución
                  </Button>
                </div>
              ) : null}
            </section>
          ) : null}

          {activeSection === 'studies' ? (
            <section className="card p-5 sm:p-6 space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line/60 pb-4">
                <SectionHeading
                  icon={<Search className="h-4 w-4" />}
                  title="Estudios clínicos"
                  description="Gestiona órdenes independientes de exámenes de laboratorio e imagenología."
                />
                <Button className="no-print" variant="secondary" icon={<Printer className="h-4 w-4" />} onClick={printStudies}>
                  Imprimir todos los estudios
                </Button>
              </div>

              <div className="space-y-4">
                {renderedForm.studiesList.map((study, index) => (
                  <div key={study.id} className="rounded-2xl border border-line/80 bg-canvas/30 p-4 sm:p-5 transition hover:border-teal-300">
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-line/50 pb-3">
                      <div className="flex items-center gap-2">
                        <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-teal-100 text-xs font-black text-teal-800">
                          #{index + 1}
                        </span>
                        <h3 className="text-sm font-bold text-ink">
                          Orden de Estudio #{index + 1}
                        </h3>
                      </div>
                      <div className="flex items-center gap-2">
                        <Button
                          variant="secondary"
                          size="sm"
                          icon={<Printer className="h-3.5 w-3.5" />}
                          onClick={() => printIndividualStudy(index)}
                        >
                          Imprimir
                        </Button>
                        {!readOnly ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="text-red-600 hover:bg-red-50 hover:text-red-700 disabled:opacity-40"
                            icon={<Trash2 className="h-3.5 w-3.5" />}
                            disabled={renderedForm.studiesList.length <= 1}
                            onClick={() => removeStudyOrder(study.id)}
                            title={renderedForm.studiesList.length <= 1 ? 'Debe haber al menos un estudio disponible' : 'Eliminar esta orden'}
                          >
                            Eliminar
                          </Button>
                        ) : null}
                      </div>
                    </div>
                    <Field label={`Detalle de orden #${index + 1}`} hint="Anota exámenes, indicaciones técnicas y región corporal solicitada.">
                      <Textarea
                        value={study.text}
                        onChange={(event) => updateStudyOrder(study.id, event.target.value)}
                        readOnly={readOnly}
                        placeholder={`Anota aquí los estudios y exámenes solicitados para la orden #${index + 1}…`}
                        className="min-h-36"
                        maxLength={12000}
                      />
                    </Field>
                  </div>
                ))}
              </div>

              {!readOnly ? (
                <div className="no-print flex flex-wrap items-center justify-between gap-3 pt-2">
                  <Button
                    variant="secondary"
                    icon={<Plus className="h-4 w-4" />}
                    onClick={addStudyOrder}
                  >
                    + Agregar otro estudio
                  </Button>
                  <Button
                    icon={<Save className="h-4 w-4" />}
                    loading={saveMutation.isPending}
                    disabled={!isDirty}
                    onClick={() => saveMutation.mutate()}
                  >
                    Guardar estudios
                  </Button>
                </div>
              ) : null}
            </section>
          ) : null}

          {activeSection === 'prescription' ? (
            <section className="card p-5 sm:p-6 space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line/60 pb-4">
                <SectionHeading
                  icon={<FileText className="h-4 w-4" />}
                  title="Receta de medicamentos"
                  description="Prescribe recetas farmacológicas independientes con formato e impresión institucional."
                />
                <Button className="no-print" variant="secondary" icon={<Printer className="h-4 w-4" />} onClick={printPrescription}>
                  Imprimir todas las recetas
                </Button>
              </div>

              <div className="space-y-4">
                {renderedForm.prescriptionsList.map((prescription, index) => (
                  <div key={prescription.id} className="rounded-2xl border border-line/80 bg-canvas/30 p-4 sm:p-5 transition hover:border-teal-300">
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-line/50 pb-3">
                      <div className="flex items-center gap-2">
                        <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-teal-100 text-xs font-black text-teal-800">
                          #{index + 1}
                        </span>
                        <h3 className="text-sm font-bold text-ink">
                          Receta #{index + 1}
                        </h3>
                      </div>
                      <div className="flex items-center gap-2">
                        <Button
                          variant="secondary"
                          size="sm"
                          icon={<Mail className="h-3.5 w-3.5" />}
                          onClick={() => openEmailDraft('prescription', index)}
                        >
                          Enviar por correo
                        </Button>
                        <Button
                          variant="secondary"
                          size="sm"
                          icon={<Printer className="h-3.5 w-3.5" />}
                          onClick={() => printIndividualPrescription(index)}
                        >
                          Imprimir
                        </Button>
                        {!readOnly ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="text-red-600 hover:bg-red-50 hover:text-red-700 disabled:opacity-40"
                            icon={<Trash2 className="h-3.5 w-3.5" />}
                            disabled={renderedForm.prescriptionsList.length <= 1}
                            onClick={() => removePrescriptionOrder(prescription.id)}
                            title={renderedForm.prescriptionsList.length <= 1 ? 'Debe haber al menos una receta disponible' : 'Eliminar esta receta'}
                          >
                            Eliminar
                          </Button>
                        ) : null}
                      </div>
                    </div>
                    <Field label={`Medicamentos e indicaciones (Receta #${index + 1})`} hint="Medicamentos, dosis, frecuencia, duración e instrucciones para el paciente.">
                      <Textarea
                        value={prescription.text}
                        onChange={(event) => updatePrescriptionOrder(prescription.id, event.target.value)}
                        readOnly={readOnly}
                        placeholder={`Escribe aquí los medicamentos e indicaciones para la Receta #${index + 1}…`}
                        className="min-h-48"
                        maxLength={12000}
                      />
                    </Field>
                  </div>
                ))}
              </div>

              {!readOnly ? (
                <div className="no-print flex flex-wrap items-center justify-between gap-3 pt-2">
                  <Button
                    variant="secondary"
                    icon={<Plus className="h-4 w-4" />}
                    onClick={addPrescriptionOrder}
                  >
                    + Agregar otra receta
                  </Button>
                  <Button
                    icon={<Save className="h-4 w-4" />}
                    loading={saveMutation.isPending}
                    disabled={!isDirty}
                    onClick={() => saveMutation.mutate()}
                  >
                    Guardar recetas
                  </Button>
                </div>
              ) : null}
            </section>
          ) : null}

          {activeSection === 'referral' ? (
            <section className="card p-5 sm:p-6 space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line/60 pb-4">
                <SectionHeading
                  icon={<Share2 className="h-4 w-4" />}
                  title="Referencia médica"
                  description="Interconsulta médica a especialista o centro de atención externa."
                />
                <Button className="no-print" variant="secondary" icon={<Printer className="h-4 w-4" />} onClick={printReferral}>
                  {renderedForm.referralsList.length > 1 ? 'Imprimir todas las referencias' : 'Imprimir referencia'}
                </Button>
              </div>

              <div className="space-y-4">
                {renderedForm.referralsList.map((ref, index) => (
                  <div key={ref.id} className="rounded-2xl border border-line/80 bg-canvas/30 p-4 sm:p-5 transition hover:border-teal-300">
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-line/50 pb-3">
                      <div className="flex items-center gap-2">
                        <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-teal-100 text-xs font-black text-teal-800">
                          #{index + 1}
                        </span>
                        <h3 className="text-sm font-bold text-ink">
                          Referencia Médica #{index + 1}
                        </h3>
                      </div>
                      <div className="flex items-center gap-2">
                        <Button
                          variant="secondary"
                          size="sm"
                          icon={<Printer className="h-3.5 w-3.5" />}
                          onClick={() => printIndividualReferral(index)}
                        >
                          Imprimir
                        </Button>
                        {!readOnly ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="text-red-600 hover:bg-red-50 hover:text-red-700 disabled:opacity-40"
                            icon={<Trash2 className="h-3.5 w-3.5" />}
                            disabled={renderedForm.referralsList.length <= 1}
                            onClick={() => removeReferralOrder(ref.id)}
                            title={renderedForm.referralsList.length <= 1 ? 'Debe haber al menos una referencia disponible' : 'Eliminar esta referencia'}
                          >
                            Eliminar
                          </Button>
                        ) : null}
                      </div>
                    </div>
                    <div className="space-y-4">
                      <Field
                        label="Especialidad / Médico al que se refiere"
                        hint="Opcional. Ej: Neurocirugía, Fisioterapia, Medicina Interna, Reumatología…"
                      >
                        <Input
                          value={ref.specialty}
                          onChange={(event) => updateReferralOrder(ref.id, 'specialty', event.target.value)}
                          readOnly={readOnly}
                          placeholder="Ej: Neurocirugía, Fisioterapia, Medicina Interna…"
                        />
                      </Field>
                      <Field
                        label="Resumen clínico, hallazgos y motivo de la referencia"
                        hint="Detalla el diagnóstico, evolución, estudios pertinentes y motivo específico de la interconsulta."
                      >
                        <Textarea
                          value={ref.note}
                          onChange={(event) => updateReferralOrder(ref.id, 'note', event.target.value)}
                          readOnly={readOnly}
                          placeholder="Redacta el resumen clínico, hallazgos relevantes y motivo de la referencia o interconsulta…"
                          className="min-h-56"
                          maxLength={16000}
                        />
                      </Field>
                    </div>
                  </div>
                ))}
              </div>

              {!readOnly ? (
                <div className="no-print flex flex-wrap items-center justify-between gap-3 pt-2">
                  <Button
                    variant="secondary"
                    icon={<Plus className="h-4 w-4" />}
                    onClick={addReferralOrder}
                  >
                    + Agregar otra referencia
                  </Button>
                  <Button
                    icon={<Save className="h-4 w-4" />}
                    loading={saveMutation.isPending}
                    disabled={!isDirty}
                    onClick={() => saveMutation.mutate()}
                  >
                    Guardar referencias
                  </Button>
                </div>
              ) : null}
            </section>
          ) : null}
        </div>

        <aside className="no-print space-y-4 xl:sticky xl:top-24 xl:self-start">
          <section className="card p-5">
            <div className="flex items-center gap-3">
              <Avatar name={consultation.patientName} size="lg" />
              <div className="min-w-0">
                <p className="truncate text-sm font-extrabold text-ink">{consultation.patientName}</p>
                <p className="mt-0.5 text-[11px] font-semibold text-ink/40">{consultation.recordNumber}</p>
                <p className="mt-0.5 text-[11px] font-semibold text-ink/40">
                  {age !== null ? `${age} años` : 'Edad no registrada'} · {sexLabel(consultation.sex)}
                </p>
              </div>
            </div>
            {consultation.allergiesNotes ? (
              <div className="mt-4 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-900">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <p className="text-[10px] font-extrabold uppercase tracking-[0.12em]">Alergias</p>
                  <p className="mt-0.5 text-xs font-bold">{consultation.allergiesNotes}</p>
                </div>
              </div>
            ) : null}
            <Button
              variant="secondary"
              className="mt-4 w-full"
              icon={<FileText className="h-4 w-4" />}
              onClick={() => navigate(`/pacientes/${consultation.patientId}`)}
            >
              Ver expediente
            </Button>
          </section>

          <section className="card p-5">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-teal-700" />
              <h2 className="text-sm font-extrabold uppercase tracking-[0.14em] text-ink/45">
                {readOnly ? 'Firma clínica' : 'Cierre de consulta'}
              </h2>
            </div>

            {consultation.status !== 'borrador' || justSigned ? (
              <div className="mt-4 rounded-xl bg-teal-50 p-4">
                <div className="flex items-center gap-2 text-teal-800">
                  <CheckCircle2 className="h-4 w-4" />
                  <p className="text-xs font-extrabold">Consulta completada</p>
                </div>
                <p className="mt-1.5 text-[11px] font-semibold text-teal-800/60">
                  {consultation.signedAt ? formatDateTime(consultation.signedAt, timezone) : ''}
                </p>
              </div>
            ) : (
              <>
                <ul className="mt-4 space-y-2 text-[11px] font-semibold">
                  <li className={renderedForm.reason.trim() ? 'flex items-center gap-2 text-teal-700' : 'flex items-center gap-2 text-ink/40'}>
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Motivo de consulta
                  </li>
                  <li className="flex items-center gap-2 text-ink/40">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Guardado automático al firmar
                  </li>
                </ul>
                <Button
                  className="mt-4 w-full"
                  icon={<ClipboardCheck className="h-4 w-4" />}
                  disabled={!localCanSign || !navigator.onLine}
                  onClick={requestSign}
                >
                  Firmar consulta
                </Button>
                <p className="mt-2 text-center text-[10px] leading-relaxed text-ink/35">
                  Al firmar, la nota queda inmutable y la cita se marca como atendida.
                </p>
              </>
            )}
          </section>
        </aside>
      </div>

      <Modal
        open={signOpen}
        onClose={() => setSignOpen(false)}
        title="Firmar consulta"
        description="La nota quedará inmutable y la cita asociada se marcará como atendida."
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setSignOpen(false)}>
              Cancelar
            </Button>
            <Button
              loading={signMutation.isPending}
              icon={<CheckCircle2 className="h-4 w-4" />}
              onClick={() => signMutation.mutate()}
            >
              Firmar ahora
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="rounded-xl border border-line/70 bg-canvas/50 p-4">
            <p className="text-[10px] font-extrabold uppercase tracking-[0.12em] text-ink/35">Paciente</p>
            <p className="mt-1 text-sm font-extrabold text-ink">{consultation.patientName}</p>
            <p className="mt-1 text-xs font-semibold text-ink/45">{renderedForm.reason || 'Sin motivo registrado'}</p>
          </div>
          {isDirty ? (
            <p className="text-xs font-semibold text-amber-700">
              Se guardarán los cambios pendientes antes de firmar.
            </p>
          ) : null}
          {signError ? (
            <p className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">
              {signError}
            </p>
          ) : null}
        </div>
      </Modal>
      <Modal open={deleteOpen} onClose={() => setDeleteOpen(false)} title="Eliminar consulta" description="La consulta y su información clínica dejarán de aparecer en el historial del paciente." footer={<><Button variant="secondary" onClick={() => setDeleteOpen(false)}>Cancelar</Button><Button variant="danger" loading={deleteConsultation.isPending} onClick={() => deleteConsultation.mutate()}>Eliminar definitivamente</Button></>}>
        <p className="rounded-xl bg-red-50 p-3 text-sm text-red-800">¿Deseas eliminar esta consulta definitivamente?</p>
      </Modal>
      <Modal
        open={emailDialog !== null}
        onClose={() => setEmailDialog(null)}
        title={
          emailDialog === 'prescription'
            ? (emailPrescriptionIndex !== null ? `Enviar Receta #${emailPrescriptionIndex + 1} por correo` : 'Enviar receta por correo')
            : 'Enviar evolución por correo'
        }
        description="Revisa el destinatario y el contenido en tu aplicación de correo antes de enviarlo."
        footer={null}
      >
        <form className="space-y-4" onSubmit={sendEmailDraft}>
          <Field label="Destinatario" required><Input type="email" required value={emailRecipient} onChange={(event) => setEmailRecipient(event.target.value)} placeholder="correo@ejemplo.com" /></Field>
          <p className="text-xs text-ink/50">Se abrirá la aplicación de correo configurada en este dispositivo. La PWA no envía correos automáticamente.</p>
          {emailError ? <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{emailError}</p> : null}
          <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={() => setEmailDialog(null)}>Cancelar</Button><Button type="submit" loading={saveMutation.isPending} icon={<Mail className="h-4 w-4" />}>Preparar correo</Button></div>
        </form>
      </Modal>
    </div>
  );
}

function SectionHeading({
  icon,
  title,
  description
}: {
  icon: ReactNode;
  title: string;
  description: string;
}) {
  return (
    <div className="flex items-center gap-3 border-b border-line/60 pb-4">
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-teal-50 text-teal-700 ring-1 ring-inset ring-teal-100">
        {icon}
      </span>
      <div>
        <h2 className="text-sm font-extrabold uppercase tracking-[0.14em] text-ink/45">{title}</h2>
        <p className="mt-0.5 text-xs text-ink/40">{description}</p>
      </div>
    </div>
  );
}




