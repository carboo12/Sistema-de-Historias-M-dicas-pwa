import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  Edit3,
  LockKeyhole,
  Printer,
  Save,
  Settings,
  Stethoscope,
  Trash2,
  User,
  UserPlus,
  Users
} from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/data';
import { useAuth } from '../auth/AuthProvider';
import { Avatar, Badge, Button, Field, Input, Modal, PasswordInput, Select, Textarea } from '../components/ui';
import type { DoctorAccount, PrintTemplateType } from '../types';
import {
  DEFAULT_PRINT_TEMPLATE,
  PRINT_TEMPLATE_OPTIONS,
  normalizePrintTemplate,
  printTemplateBadge
} from '../lib/print-template';

const STORAGE_KEY = 'historias-medicas:clinic-preferences:v1';

function templateBadgeClass(value?: string | null, professionalName?: string | null): string {
  const template = normalizePrintTemplate(value, professionalName);
  if (template === 'PRINCIPAL_DRX') {
    return 'bg-emerald-100 text-emerald-800 ring-1 ring-inset ring-emerald-200';
  }
  if (template === 'MEDICO_PERSONALIZADO') {
    return 'bg-blue-100 text-blue-800 ring-1 ring-inset ring-blue-200';
  }
  return 'bg-slate-100 text-slate-700 ring-1 ring-inset ring-slate-200';
}

interface ClinicPreferences {
  clinicName: string;
  doctorName: string;
  specialty: string;
  paperSize: 'letter' | 'a4';
  showClinicName: boolean;
  showDoctorName: boolean;
}

function readPreferences(): Partial<ClinicPreferences> {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Partial<ClinicPreferences>;
  } catch {
    return {};
  }
}

export function SettingsPage() {
  const { user, refresh } = useAuth();
  const queryClient = useQueryClient();
  const isAdmin = user?.role === 'admin';

  type TabKey = 'perfil' | 'doctores' | 'clinica';
  const [activeTab, setActiveTab] = useState<TabKey>('perfil');

  // --- Catalogs & Preferences ---
  const catalogsQuery = useQuery({ queryKey: ['catalogs'], queryFn: () => api.catalogs() });
  const catalogSpecialties = useMemo(
    () => catalogsQuery.data?.specialties.map((item) => item.name) ?? [],
    [catalogsQuery.data]
  );
  const saved = useMemo(() => readPreferences(), []);
  const [preferences, setPreferences] = useState<ClinicPreferences>({
    clinicName: saved.clinicName ?? user?.clinicName ?? '',
    doctorName: saved.doctorName ?? user?.fullName ?? '',
    specialty: saved.specialty ?? '',
    paperSize: saved.paperSize ?? 'letter',
    showClinicName: saved.showClinicName ?? true,
    showDoctorName: saved.showDoctorName ?? true
  });
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    if (!preferences.specialty && catalogSpecialties.length) {
      setPreferences((current) => ({ ...current, specialty: catalogSpecialties[0] }));
    }
  }, [catalogSpecialties, preferences.specialty]);

  const updatePreference = <K extends keyof ClinicPreferences>(key: K, value: ClinicPreferences[K]) => {
    setSavedNotice(false);
    setPreferences((current) => ({ ...current, [key]: value }));
  };

  const savePreferences = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    localStorage.setItem(STORAGE_KEY, JSON.stringify(preferences));
    setSavedNotice(true);
  };

  // --- Doctor's Own Profile ---
  const [profileFullName, setProfileFullName] = useState(user?.profile?.fullName ?? user?.fullName ?? '');
  const [profileSpecialties, setProfileSpecialties] = useState(user?.profile?.specialties ?? '');
  const [profileTemplate, setProfileTemplate] = useState<PrintTemplateType>(
    normalizePrintTemplate(
      user?.profile?.templateType,
      user?.profile?.fullName ?? user?.fullName
    )
  );
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileNotice, setProfileNotice] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);

  useEffect(() => {
    if (user?.profile) {
      setProfileFullName(user.profile.fullName);
      setProfileSpecialties(user.profile.specialties);
      setProfileTemplate(normalizePrintTemplate(user.profile.templateType, user.profile.fullName));
    } else if (user) {
      setProfileFullName(user.fullName);
    }
  }, [user]);

  const saveMyProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user?.profile?.id) {
      setProfileError('No se encontró el ID de perfil vinculado para actualizar.');
      return;
    }
    setProfileSaving(true);
    setProfileError(null);
    setProfileNotice(false);
    try {
      await api.doctors.updateProfile(user.profile.id, {
        fullName: profileFullName,
        specialties: profileSpecialties,
        templateType: profileTemplate
      });
      await refresh();
      setProfileNotice(true);
    } catch (err: any) {
      setProfileError(err?.message || 'Error al guardar el perfil.');
    } finally {
      setProfileSaving(false);
    }
  };

  // --- Doctor's Own Password Change ---
  const [ownNewPassword, setOwnNewPassword] = useState('');
  const [ownConfirmPassword, setOwnConfirmPassword] = useState('');
  const [ownPasswordSaving, setOwnPasswordSaving] = useState(false);
  const [ownPasswordNotice, setOwnPasswordNotice] = useState(false);
  const [ownPasswordError, setOwnPasswordError] = useState<string | null>(null);

  // --- Admin: Delete Doctor (Cascade) ---
  const [deleteDoctorTarget, setDeleteDoctorTarget] = useState<DoctorAccount | null>(null);
  const [deletingDoctor, setDeletingDoctor] = useState(false);
  const [deleteDoctorError, setDeleteDoctorError] = useState<string | null>(null);

  const isProtectedPrincipalAdmin = (doc: DoctorAccount) => {
    const email = (doc.email || doc.username || '').trim().toLowerCase();
    const name = (doc.fullName || '').trim().toLowerCase();
    return doc.role !== 'medico' || email === 'karxelk@yahoo.com' || name.includes('jhaxel');
  };

  const handleConfirmDeleteDoctor = async () => {
    if (!deleteDoctorTarget) return;
    setDeletingDoctor(true);
    setDeleteDoctorError(null);
    try {
      await api.doctors.delete({
        id: deleteDoctorTarget.id,
        userId: deleteDoctorTarget.userId,
        firebaseUid: deleteDoctorTarget.firebaseUid,
        email: deleteDoctorTarget.email || deleteDoctorTarget.username
      });
      setDeleteDoctorTarget(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['doctors'] }),
        queryClient.invalidateQueries({ queryKey: ['patients'] }),
        queryClient.invalidateQueries({ queryKey: ['consultations'] }),
        queryClient.invalidateQueries({ queryKey: ['agenda'] }),
        queryClient.invalidateQueries({ queryKey: ['summary'] }),
        queryClient.invalidateQueries({ queryKey: ['catalogs'] })
      ]);
    } catch (err: any) {
      setDeleteDoctorError(err?.message || 'Error al eliminar el médico y sus registros.');
    } finally {
      setDeletingDoctor(false);
    }
  };

  const handleUpdateOwnPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setOwnPasswordError(null);
    setOwnPasswordNotice(false);

    if (!ownNewPassword || ownNewPassword.length < 6) {
      setOwnPasswordError('La nueva contraseña debe tener al menos 6 caracteres.');
      return;
    }

    if (ownNewPassword !== ownConfirmPassword) {
      setOwnPasswordError('Las contraseñas no coinciden. Por favor verifica ambos campos.');
      return;
    }

    setOwnPasswordSaving(true);
    try {
      await api.auth.changePassword(ownNewPassword.trim());
      setOwnPasswordNotice(true);
      setOwnNewPassword('');
      setOwnConfirmPassword('');
    } catch (err: any) {
      setOwnPasswordError(err?.message || 'Error al actualizar la contraseña.');
    } finally {
      setOwnPasswordSaving(false);
    }
  };

  // --- Admin Doctor Management ---
  const doctorsQuery = useQuery({
    queryKey: ['doctors'],
    queryFn: () => api.doctors.list(),
    enabled: isAdmin
  });

  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [createEmail, setCreateEmail] = useState('');
  const [createPassword, setCreatePassword] = useState('');
  const [createFullName, setCreateFullName] = useState('');
  const [createSpecialties, setCreateSpecialties] = useState('');
  const [createTemplate, setCreateTemplate] = useState<PrintTemplateType>(DEFAULT_PRINT_TEMPLATE);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [createSuccessNotice, setCreateSuccessNotice] = useState<string | null>(null);

  const handleCreateDoctor = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setCreateError(null);
    try {
      if (!createEmail.trim() || !createPassword.trim() || !createFullName.trim()) {
        throw new Error('Todos los campos marcados son obligatorios.');
      }
      if (createPassword.length < 6) {
        throw new Error('La contraseña debe tener al menos 6 caracteres.');
      }

      await api.doctors.create({
        email: createEmail,
        password: createPassword,
        fullName: createFullName,
        specialties: createSpecialties,
        templateType: createTemplate
      });

      await queryClient.invalidateQueries({ queryKey: ['doctors'] });
      setCreateModalOpen(false);
      setCreateEmail('');
      setCreatePassword('');
      setCreateFullName('');
      setCreateSpecialties('');
      setCreateTemplate(DEFAULT_PRINT_TEMPLATE);
      setCreateSuccessNotice(`Médico ${createFullName} registrado con éxito.`);
      setTimeout(() => setCreateSuccessNotice(null), 5000);
    } catch (err: any) {
      setCreateError(err?.message || 'Error al crear la cuenta de médico.');
    } finally {
      setCreating(false);
    }
  };

  // --- Edit Doctor Modal (Admin) ---
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [editingDoctor, setEditingDoctor] = useState<DoctorAccount | null>(null);
  const [editFullName, setEditFullName] = useState('');
  const [editSpecialties, setEditSpecialties] = useState('');
  const [editTemplate, setEditTemplate] = useState<PrintTemplateType>(DEFAULT_PRINT_TEMPLATE);
  const [editPassword, setEditPassword] = useState('');
  const [editing, setEditing] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  const openEditDoctor = (doc: DoctorAccount) => {
    setEditingDoctor(doc);
    setEditFullName(doc.fullName);
    setEditSpecialties(doc.specialties);
    setEditTemplate(normalizePrintTemplate(doc.templateType, doc.fullName));
    setEditPassword('');
    setEditError(null);
    setEditModalOpen(true);
  };

  const handleUpdateDoctor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingDoctor) return;
    setEditing(true);
    setEditError(null);
    try {
      await api.doctors.updateProfile(editingDoctor.id, {
        fullName: editFullName,
        specialties: editSpecialties,
        templateType: editTemplate
      });

      if (editPassword.trim()) {
        if (editPassword.trim().length < 6) {
          throw new Error('La nueva contraseña debe tener al menos 6 caracteres.');
        }
        await api.doctors.changePassword(editingDoctor.userId, {
          password: editPassword.trim(),
          firebaseUid: editingDoctor.firebaseUid
        });
      }

      await queryClient.invalidateQueries({ queryKey: ['doctors'] });
      if (editingDoctor.id === user?.profile?.id) {
        await refresh();
      }
      setEditModalOpen(false);
      setEditPassword('');
    } catch (err: any) {
      setEditError(err?.message || 'Error al actualizar el médico.');
    } finally {
      setEditing(false);
    }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex items-start gap-4">
        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-teal-50 text-teal-700 ring-1 ring-inset ring-teal-100">
          <Settings className="h-5 w-5" />
        </span>
        <div>
          <p className="text-[10px] font-extrabold uppercase tracking-[0.2em] text-teal-700/60">Configuración</p>
          <h2 className="mt-1 font-display text-3xl font-medium tracking-tight text-ink">Ajustes del Sistema</h2>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-ink/55">
            Administra tu perfil profesional para impresiones, los médicos del centro y las preferencias clínicas.
          </p>
        </div>
      </div>

      {createSuccessNotice ? (
        <div className="flex items-center gap-2 rounded-2xl border border-teal-200 bg-teal-50 p-4 text-sm font-semibold text-teal-800">
          <Check className="h-5 w-5 text-teal-600" />
          <span>{createSuccessNotice}</span>
        </div>
      ) : null}

      {/* Navigation Tabs */}
      <nav className="flex flex-wrap gap-2 border-b border-line pb-3" aria-label="Pestañas de configuración">
        <button
          type="button"
          onClick={() => setActiveTab('perfil')}
          className={`flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition ${
            activeTab === 'perfil'
              ? 'bg-teal-700 text-white shadow-sm'
              : 'text-ink/65 hover:bg-slate-100 hover:text-ink'
          }`}
        >
          <User className="h-4 w-4" />
          Mi Perfil Profesional
        </button>

        {isAdmin ? (
          <button
            type="button"
            onClick={() => setActiveTab('doctores')}
            className={`flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition ${
              activeTab === 'doctores'
                ? 'bg-teal-700 text-white shadow-sm'
                : 'text-ink/65 hover:bg-slate-100 hover:text-ink'
            }`}
          >
            <Users className="h-4 w-4" />
            Gestión de Médicos / Usuarios
            <span className="rounded-full bg-teal-800/20 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-teal-900">
              Admin
            </span>
          </button>
        ) : null}

        <button
          type="button"
          onClick={() => setActiveTab('clinica')}
          className={`flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition ${
            activeTab === 'clinica'
              ? 'bg-teal-700 text-white shadow-sm'
              : 'text-ink/65 hover:bg-slate-100 hover:text-ink'
          }`}
        >
          <Printer className="h-4 w-4" />
          Preferencias de Clínica
        </button>
      </nav>

      {/* TAB 1: Mi Perfil Profesional */}
      {activeTab === 'perfil' ? (
        <form onSubmit={saveMyProfile} className="space-y-6">
          <section className="card p-5 sm:p-7">
            <div className="mb-5 flex items-center gap-3">
              <Stethoscope className="h-5 w-5 text-teal-700" />
              <div>
                <h3 className="font-bold text-ink">Identificación y Credenciales Clínicas</h3>
                <p className="mt-0.5 text-xs text-ink/45">
                  Estos datos se imprimen automáticamente en el encabezado y pie de firma de tus recetas, evoluciones,
                  estudios y referencias.
                </p>
              </div>
            </div>

            {profileError ? (
              <div className="mb-4 flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{profileError}</span>
              </div>
            ) : null}

            <div className="grid gap-5 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <Field
                  label="Nombre completo con título"
                  required
                  hint="Ejemplo: Dr. Jhaxel Ameed García Rizo o Dra. Elena Silva"
                >
                  <Input
                    value={profileFullName}
                    onChange={(e) => {
                      setProfileNotice(false);
                      setProfileFullName(e.target.value);
                    }}
                    placeholder="Dr./Dra. Nombre Apellido"
                    required
                  />
                </Field>
              </div>

              <div className="sm:col-span-2">
                <Field
                  label="Especialidad(es) y credenciales (Multilínea)"
                  hint="Cada renglón se imprimirá como una línea elegante bajo tu nombre en el encabezado."
                >
                  <Textarea
                    rows={4}
                    value={profileSpecialties}
                    onChange={(e) => {
                      setProfileNotice(false);
                      setProfileSpecialties(e.target.value);
                    }}
                    placeholder={`Cirujano de Columna Vertebral\nOrtopedista y Traumatólogo\nAlta Especialidad en Cirugía de Columna`}
                  />
                </Field>
              </div>

              <div className="sm:col-span-2">
                <Field
                  label="Plantilla de impresión"
                  hint="Define la apariencia visual de los documentos impresos por este usuario."
                >
                  <Select
                    value={profileTemplate}
                    onChange={(e) => {
                      setProfileNotice(false);
                      setProfileTemplate(e.target.value as PrintTemplateType);
                    }}
                  >
                    {PRINT_TEMPLATE_OPTIONS.map((option) => (
                      <option
                        key={option.value}
                        value={option.value}
                        disabled={!isAdmin && option.value === 'PRINCIPAL_DRX'}
                      >
                        {option.label}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>
            </div>
          </section>

          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" loading={profileSaving} icon={<Save className="h-4 w-4" />}>
              Guardar mi perfil
            </Button>
            {profileNotice ? (
              <span role="status" className="inline-flex items-center gap-1.5 text-sm font-semibold text-teal-800">
                <Check className="h-4 w-4" />
                Perfil actualizado correctamente
              </span>
            ) : null}
          </div>

          {/* Seguridad y Cambio de Contraseña Propia */}
          <section className="card p-5 sm:p-7">
            <div className="mb-5 flex items-center gap-3">
              <LockKeyhole className="h-5 w-5 text-teal-700" />
              <div>
                <h3 className="font-bold text-ink">Seguridad de la Cuenta · Cambiar Contraseña</h3>
                <p className="mt-0.5 text-xs text-ink/45">
                  Actualiza tu contraseña de acceso a la plataforma directamente desde aquí sin usar la consola de Firebase.
                </p>
              </div>
            </div>

            {ownPasswordError ? (
              <div className="mb-4 flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{ownPasswordError}</span>
              </div>
            ) : null}

            <div className="grid gap-4 sm:grid-cols-2 max-w-2xl">
              <Field label="Nueva contraseña" required hint="Mínimo 6 caracteres">
                <PasswordInput
                  value={ownNewPassword}
                  onChange={(e) => {
                    setOwnPasswordNotice(false);
                    setOwnPasswordError(null);
                    setOwnNewPassword(e.target.value);
                  }}
                  placeholder="••••••••"
                  minLength={6}
                  autoComplete="new-password"
                />
              </Field>

              <Field label="Confirmar nueva contraseña" required hint="Vuelve a escribir la contraseña">
                <PasswordInput
                  value={ownConfirmPassword}
                  onChange={(e) => {
                    setOwnPasswordNotice(false);
                    setOwnPasswordError(null);
                    setOwnConfirmPassword(e.target.value);
                  }}
                  placeholder="••••••••"
                  minLength={6}
                  autoComplete="new-password"
                />
              </Field>
            </div>

            <div className="mt-5 flex flex-wrap items-center gap-3">
              <Button
                type="button"
                variant="secondary"
                loading={ownPasswordSaving}
                disabled={!ownNewPassword}
                onClick={handleUpdateOwnPassword}
                icon={<LockKeyhole className="h-4 w-4" />}
              >
                Actualizar mi contraseña
              </Button>
              {ownPasswordNotice ? (
                <span role="status" className="inline-flex items-center gap-1.5 text-sm font-semibold text-teal-800">
                  <Check className="h-4 w-4" />
                  Contraseña actualizada con éxito
                </span>
              ) : null}
            </div>
          </section>
        </form>
      ) : null}

      {/* TAB 2: Gestión de Médicos / Usuarios (Solo Admin) */}
      {activeTab === 'doctores' && isAdmin ? (
        <section className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h3 className="text-lg font-bold text-ink">Gestión de Médicos del Centro</h3>
              <p className="mt-0.5 text-xs text-ink/45">
                Crea cuentas médicas con aislamiento total de privacidad y plantillas personalizadas.
              </p>
            </div>
            <Button
              variant="primary"
              icon={<UserPlus className="h-4 w-4" />}
              onClick={() => {
                setCreateError(null);
                setCreateEmail('');
                setCreatePassword('');
                setCreateFullName('');
                setCreateSpecialties('');
                setCreateTemplate(DEFAULT_PRINT_TEMPLATE);
                setCreateModalOpen(true);
              }}
            >
              + Registrar nuevo médico
            </Button>
          </div>

          <div className="card overflow-hidden">
            {doctorsQuery.isLoading ? (
              <div className="p-8 text-center text-sm text-ink/50">Cargando directorio de médicos...</div>
            ) : (doctorsQuery.data ?? []).length === 0 ? (
              <div className="p-8 text-center text-sm text-ink/50">No hay médicos registrados aún.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-line bg-slate-50 text-[11px] font-extrabold uppercase tracking-wider text-ink/50">
                    <tr>
                      <th className="px-5 py-3.5">Médico</th>
                      <th className="px-5 py-3.5">Especialidades</th>
                      <th className="px-5 py-3.5">Plantilla</th>
                      <th className="px-5 py-3.5">Rol / Estado</th>
                      <th className="px-5 py-3.5 text-right">Acción</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line/70">
                    {(doctorsQuery.data ?? []).map((doc) => (
                      <tr key={doc.id} className="hover:bg-slate-50/50">
                        <td className="px-5 py-4">
                          <div className="flex items-center gap-3">
                            <Avatar name={doc.fullName} size="md" />
                            <div>
                              <p className="font-bold text-ink">{doc.fullName}</p>
                              <p className="text-xs text-ink/50">{doc.email || doc.username}</p>
                            </div>
                          </div>
                        </td>
                        <td className="px-5 py-4 max-w-xs">
                          <p className="line-clamp-2 text-xs text-ink/75 whitespace-pre-line">
                            {doc.specialties || 'Sin especialidades registradas'}
                          </p>
                        </td>
                        <td className="px-5 py-4 whitespace-nowrap">
                          <Badge className={templateBadgeClass(doc.templateType, doc.fullName)}>
                            {printTemplateBadge(doc.templateType, doc.fullName)}
                          </Badge>
                        </td>
                        <td className="px-5 py-4 whitespace-nowrap">
                          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
                            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                            {doc.isActive ? 'Activo' : 'Inactivo'} · {doc.role}
                          </span>
                        </td>
                        <td className="px-5 py-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center justify-end gap-1">
                            <Button
                              variant="ghost"
                              size="sm"
                              icon={<Edit3 className="h-3.5 w-3.5" />}
                              onClick={() => openEditDoctor(doc)}
                            >
                              Editar
                            </Button>
                            {!isProtectedPrincipalAdmin(doc) ? (
                              <Button
                                variant="ghost"
                                size="sm"
                                className="text-red-600 hover:bg-red-50 hover:text-red-700"
                                icon={<Trash2 className="h-3.5 w-3.5" />}
                                onClick={() => {
                                  setDeleteDoctorError(null);
                                  setDeleteDoctorTarget(doc);
                                }}
                              >
                                Eliminar
                              </Button>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>
      ) : null}

      {/* TAB 3: Preferencias de Clínica */}
      {activeTab === 'clinica' ? (
        <form onSubmit={savePreferences} className="space-y-5">
          <section className="card p-5 sm:p-7">
            <div className="mb-5 flex items-center gap-3">
              <Stethoscope className="h-5 w-5 text-teal-700" />
              <div>
                <h3 className="font-bold text-ink">Datos de la clínica</h3>
                <p className="mt-0.5 text-xs text-ink/45">Se usan como referencia en esta instalación.</p>
              </div>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Nombre de la clínica">
                <Input
                  value={preferences.clinicName}
                  onChange={(event) => updatePreference('clinicName', event.target.value)}
                  placeholder="Nombre de la clínica"
                />
              </Field>
              <Field label="Médico principal">
                <Input
                  value={preferences.doctorName}
                  onChange={(event) => updatePreference('doctorName', event.target.value)}
                  placeholder="Nombre del profesional"
                />
              </Field>
              <Field
                label="Especialidad"
                hint={
                  catalogSpecialties.length
                    ? 'Opciones tomadas del catálogo de la clínica.'
                    : 'Puedes escribir la especialidad principal.'
                }
              >
                {catalogSpecialties.length ? (
                  <Select
                    value={preferences.specialty}
                    onChange={(event) => updatePreference('specialty', event.target.value)}
                  >
                    <option value="">Seleccionar especialidad</option>
                    {catalogSpecialties.map((specialty) => (
                      <option key={specialty} value={specialty}>
                        {specialty}
                      </option>
                    ))}
                    {!catalogSpecialties.includes(preferences.specialty) && preferences.specialty ? (
                      <option value={preferences.specialty}>{preferences.specialty}</option>
                    ) : null}
                  </Select>
                ) : (
                  <Input
                    value={preferences.specialty}
                    onChange={(event) => updatePreference('specialty', event.target.value)}
                    placeholder="Ej. Medicina general"
                  />
                )}
              </Field>
            </div>
          </section>

          <section className="card p-5 sm:p-7">
            <div className="mb-5 flex items-center gap-3">
              <Printer className="h-5 w-5 text-teal-700" />
              <div>
                <h3 className="font-bold text-ink">Impresión de recetas</h3>
                <p className="mt-0.5 text-xs text-ink/45">Define el papel y los datos que quieres incluir al imprimir.</p>
              </div>
            </div>
            <div className="max-w-sm">
              <Field label="Tamaño del papel">
                <Select
                  value={preferences.paperSize}
                  onChange={(event) =>
                    updatePreference('paperSize', event.target.value as ClinicPreferences['paperSize'])
                  }
                >
                  <option value="letter">Carta</option>
                  <option value="a4">A4</option>
                </Select>
              </Field>
            </div>
            <div className="mt-5 grid gap-3 sm:grid-cols-2">
              <label className="flex cursor-pointer items-start gap-3 rounded-2xl border border-line/70 p-4">
                <input
                  className="mt-1 accent-teal-700"
                  type="checkbox"
                  checked={preferences.showClinicName}
                  onChange={(event) => updatePreference('showClinicName', event.target.checked)}
                />
                <span>
                  <span className="block text-sm font-semibold text-ink">Mostrar nombre de la clínica</span>
                  <span className="mt-1 block text-xs text-ink/45">Identifica el origen de la receta impresa.</span>
                </span>
              </label>
              <label className="flex cursor-pointer items-start gap-3 rounded-2xl border border-line/70 p-4">
                <input
                  className="mt-1 accent-teal-700"
                  type="checkbox"
                  checked={preferences.showDoctorName}
                  onChange={(event) => updatePreference('showDoctorName', event.target.checked)}
                />
                <span>
                  <span className="block text-sm font-semibold text-ink">Mostrar médico principal</span>
                  <span className="mt-1 block text-xs text-ink/45">Incluye el profesional en el encabezado.</span>
                </span>
              </label>
            </div>
          </section>

          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" icon={<Save className="h-4 w-4" />}>
              Guardar preferencias
            </Button>
            {savedNotice ? (
              <span role="status" className="inline-flex items-center gap-1.5 text-sm font-semibold text-teal-800">
                <Check className="h-4 w-4" />
                Preferencias guardadas en este dispositivo
              </span>
            ) : null}
          </div>
        </form>
      ) : null}

      {/* MODAL: Crear nuevo médico (Admin) */}
      <Modal
        open={createModalOpen}
        onClose={() => !creating && setCreateModalOpen(false)}
        title="Registrar Nuevo Médico"
        description="Crea la cuenta de acceso y perfil clínico para el nuevo profesional con aislamiento de privacidad."
        size="md"
        footer={
          <div className="flex items-center justify-end gap-3">
            <Button
              type="button"
              variant="ghost"
              disabled={creating}
              onClick={() => setCreateModalOpen(false)}
            >
              Cancelar
            </Button>
            <Button
              type="submit"
              form="create-doctor-form"
              loading={creating}
              icon={<UserPlus className="h-4 w-4" />}
            >
              Crear cuenta de médico
            </Button>
          </div>
        }
      >
        <form id="create-doctor-form" onSubmit={handleCreateDoctor} className="space-y-4 py-2">
          {createError ? (
            <div className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{createError}</span>
            </div>
          ) : null}

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Correo electrónico" required hint="Servirá como identificador de inicio de sesión.">
              <Input
                type="email"
                value={createEmail}
                onChange={(e) => setCreateEmail(e.target.value)}
                placeholder="doctor@orthospine.com"
                required
                autoComplete="off"
              />
            </Field>

            <Field label="Contraseña" required hint="Mínimo 6 caracteres.">
              <PasswordInput
                value={createPassword}
                onChange={(e) => setCreatePassword(e.target.value)}
                placeholder="••••••••"
                required
                minLength={6}
                autoComplete="new-password"
              />
            </Field>
          </div>

          <Field label="Nombre completo con título" required hint="Ej. Dr. Mario Mendoza Flores">
            <Input
              value={createFullName}
              onChange={(e) => setCreateFullName(e.target.value)}
              placeholder="Dr./Dra. Nombre Apellido"
              required
            />
          </Field>

          <Field
            label="Especialidad(es) y credenciales (Multilínea)"
            hint="Cada línea se imprimirá en el encabezado de sus recetas y evoluciones."
          >
            <Textarea
              rows={3}
              value={createSpecialties}
              onChange={(e) => setCreateSpecialties(e.target.value)}
              placeholder={`Médico Especialista en Neurocirugía\nCirugía Cerebrovascular y de Base de Cráneo`}
            />
          </Field>

          <Field label="Tipo de plantilla de impresión" required>
            <Select
              value={createTemplate}
              onChange={(e) => setCreateTemplate(e.target.value as PrintTemplateType)}
            >
              {PRINT_TEMPLATE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                  {option.value === DEFAULT_PRINT_TEMPLATE ? ' — Predeterminada' : ''}
                </option>
              ))}
            </Select>
          </Field>
        </form>
      </Modal>

      {/* MODAL: Editar médico existente (Admin) */}
      <Modal
        open={editModalOpen}
        onClose={() => !editing && setEditModalOpen(false)}
        title="Editar Perfil de Médico"
        description={`Modifica los datos clínicos de ${editingDoctor?.fullName ?? 'médico'}.`}
        size="md"
        footer={
          <div className="flex items-center justify-end gap-3">
            <Button
              type="button"
              variant="ghost"
              disabled={editing}
              onClick={() => setEditModalOpen(false)}
            >
              Cancelar
            </Button>
            <Button
              type="submit"
              form="edit-doctor-form"
              loading={editing}
              icon={<Save className="h-4 w-4" />}
            >
              Guardar cambios
            </Button>
          </div>
        }
      >
        <form id="edit-doctor-form" onSubmit={handleUpdateDoctor} className="space-y-4 py-2">
          {editError ? (
            <div className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{editError}</span>
            </div>
          ) : null}

          <Field label="Nombre completo con título" required>
            <Input
              value={editFullName}
              onChange={(e) => setEditFullName(e.target.value)}
              placeholder="Dr./Dra. Nombre Apellido"
              required
            />
          </Field>

          <Field label="Especialidad(es) y credenciales (Multilínea)">
            <Textarea
              rows={3}
              value={editSpecialties}
              onChange={(e) => setEditSpecialties(e.target.value)}
              placeholder="Especialidades multilínea"
            />
          </Field>

          <Field label="Tipo de plantilla de impresión">
            <Select
              value={editTemplate}
              onChange={(e) => setEditTemplate(e.target.value as PrintTemplateType)}
            >
              {PRINT_TEMPLATE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                  {option.value === DEFAULT_PRINT_TEMPLATE ? ' — Predeterminada' : ''}
                </option>
              ))}
            </Select>
          </Field>

          <Field
            label="Nueva contraseña (opcional)"
            hint="Déjalo en blanco para mantener la contraseña actual. Mínimo 6 caracteres si deseas actualizarla."
          >
            <PasswordInput
              value={editPassword}
              onChange={(e) => setEditPassword(e.target.value)}
              placeholder="•••••••• (dejar en blanco para no cambiar)"
              minLength={6}
              autoComplete="new-password"
            />
          </Field>
        </form>
      </Modal>

      {/* Modal: Confirmar eliminación en cascada de médico */}
      <Modal
        open={Boolean(deleteDoctorTarget)}
        onClose={() => {
          if (!deletingDoctor) setDeleteDoctorTarget(null);
        }}
        title="Eliminar médico y registros asociados"
        footer={
          <div className="flex justify-end gap-2">
            <Button
              variant="ghost"
              disabled={deletingDoctor}
              onClick={() => setDeleteDoctorTarget(null)}
            >
              Cancelar
            </Button>
            <Button
              variant="primary"
              className="bg-red-600 hover:bg-red-700 focus:ring-red-500"
              loading={deletingDoctor}
              icon={<Trash2 className="h-4 w-4" />}
              onClick={handleConfirmDeleteDoctor}
            >
              Eliminar permanentemente
            </Button>
          </div>
        }
      >
        <div className="space-y-4 text-sm text-ink/80">
          {deleteDoctorError ? (
            <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{deleteDoctorError}</span>
            </div>
          ) : null}

          <div className="rounded-xl border border-red-200 bg-red-50/70 p-4 text-red-900">
            <p className="font-bold text-red-800">Acción irreversible — Eliminación en cascada</p>
            <p className="mt-1.5 text-xs leading-relaxed">
              Estás a punto de eliminar al médico{' '}
              <span className="font-bold">{deleteDoctorTarget?.fullName}</span> (
              <span className="font-mono">{deleteDoctorTarget?.email || deleteDoctorTarget?.username}</span>).
            </p>
            <p className="mt-2 text-xs leading-relaxed">
              Se eliminarán de forma permanente y en cascada{' '}
              <span className="font-semibold">
                todos sus pacientes, consultas, evoluciones, recetas, estudios, referencias y citas de agenda
              </span>
              , así como su cuenta de acceso en Firebase Authentication.
            </p>
          </div>
        </div>
      </Modal>
    </div>
  );
}
