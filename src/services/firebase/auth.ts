import {
  signInWithEmailAndPassword,
  signOut,
  createUserWithEmailAndPassword,
  updatePassword,
  connectAuthEmulator,
  getAuth,
  type User as FirebaseUser
} from 'firebase/auth';
import {
  getSession,
  linkCurrentUser,
  type GetSessionData
} from '@historias/dataconnect';
import { QueryFetchPolicy } from 'firebase/data-connect';
import { ApiError } from '../../lib/api';
import type { Role, User } from '../../types';
import { normalizePrintTemplate } from '../../lib/print-template';
import { initializeApp, deleteApp } from 'firebase/app';
import { requireFirebase, firebaseConfig } from './client';

type SessionRecord = GetSessionData['users'][number];

function logAuthFailure(stage: string, cause: unknown) {
  const error = cause as { code?: string; message?: string; name?: string } | null;
  // Firebase error messages contain the provider's diagnostic but not the submitted password.
  console.error(`[Firebase] ${stage} failed`, {
    name: error?.name ?? 'Error',
    code: error?.code ?? 'unknown',
    message: error?.message ?? String(cause)
  });
}

function toApiError(cause: unknown): ApiError {
  const code = (cause as { code?: string } | null)?.code ?? '';
  const messages: Record<string, string> = {
    'auth/invalid-credential': 'Correo o contraseña incorrectos',
    'auth/invalid-email': 'El correo electrónico no es válido',
    'auth/user-disabled': 'Este usuario está deshabilitado',
    'auth/user-not-found': 'Correo o contraseña incorrectos',
    'auth/wrong-password': 'Correo o contraseña incorrectos',
    'auth/operation-not-allowed': 'El inicio de sesión con correo y contraseña no está habilitado en Firebase',
    'auth/api-key-not-valid': 'La clave de API de Firebase no es válida para este proyecto',
    'auth/too-many-requests': 'Demasiados intentos. Espera unos minutos e inténtalo de nuevo',
    'auth/network-request-failed': 'No hay conexión con Firebase. Revisa tu red'
  };
  return new ApiError(
    messages[code] ?? (code ? `Error de Firebase (${code})` : 'No se pudo iniciar sesión con Firebase'),
    401,
    code || 'firebase_auth_error',
    cause
  );
}

function mapSession(record: SessionRecord): User {
  return {
    id: record.id,
    clinicId: record.clinic.id,
    clinicName: record.clinic.name,
    timezone: record.clinic.timezone,
    currency: record.clinic.currency,
    username: record.username,
    email: record.email ?? null,
    fullName: record.fullName,
    role: record.role as Role,
    professionalId: record.professional_on_user?.id ?? null,
    mustChangePassword: record.mustChangePassword,
    profile: record.userProfile_on_user
      ? {
          id: record.userProfile_on_user.id,
          fullName: record.userProfile_on_user.fullName,
          specialties: record.userProfile_on_user.specialties,
          templateType: normalizePrintTemplate(
            record.userProfile_on_user.templateType,
            record.userProfile_on_user.fullName
          )
        }
      : null
  };
}

async function readSession(): Promise<User | null> {
  const { dataConnect } = requireFirebase();
  const { data } = await getSession(dataConnect, { fetchPolicy: QueryFetchPolicy.SERVER_ONLY });
  const record = data.users[0];
  return record ? mapSession(record) : null;
}

async function linkAndReadSession(firebaseUser: FirebaseUser): Promise<User | null> {
  const { dataConnect } = requireFirebase();

  if (!firebaseUser.emailVerified) {
    throw new ApiError(
      'Verifica tu correo electrónico antes de entrar. Revisa el mensaje que enviamos a tu bandeja.',
      403,
      'email_not_verified'
    );
  }

  await linkCurrentUser(dataConnect);
  return readSession();
}

export async function signInWithFirebase(identifier: string, password: string): Promise<User> {
  const { auth } = requireFirebase();
  const email = identifier.trim().toLowerCase();

  if (!email.includes('@')) {
    throw new ApiError(
      'Firebase Authentication requiere tu correo electrónico. Ingresa el correo asociado a tu cuenta.',
      400,
      'email_required'
    );
  }

  let stage = 'Authentication';
  try {
    const credential = await signInWithEmailAndPassword(auth, email, password);
    stage = 'Data Connect GetSession';
    const session = (await readSession()) ?? (await linkAndReadSession(credential.user));
    if (!session) {
      throw new ApiError(
        'No encontramos un usuario clínico activo asociado a este correo.',
        403,
        'user_not_linked'
      );
    }
    return session;
  } catch (cause) {
    logAuthFailure(stage, cause);
    if (cause instanceof ApiError) throw cause;
    throw toApiError(cause);
  }
}

export async function getFirebaseSession(): Promise<User> {
  const { auth } = requireFirebase();
  const firebaseUser = auth.currentUser;

  if (!firebaseUser) {
    throw new ApiError('Sesión no iniciada', 401, 'anonymous');
  }

  try {
    const session = (await readSession()) ?? (await linkAndReadSession(firebaseUser));
    if (!session) {
      throw new ApiError(
        'No encontramos un usuario clínico activo asociado a este correo.',
        403,
        'user_not_linked'
      );
    }
    return session;
  } catch (cause) {
    logAuthFailure('Data Connect GetSession', cause);
    if (cause instanceof ApiError) throw cause;
    throw toApiError(cause);
  }
}

export async function signOutFromFirebase(): Promise<void> {
  const { auth } = requireFirebase();
  await signOut(auth);
}

export async function createDoctorAuthAccount(email: string, password: string): Promise<string> {
  const secondaryAppName = `SecondaryAuth_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
  const secondaryApp = initializeApp(firebaseConfig, secondaryAppName);
  try {
    const secondaryAuth = getAuth(secondaryApp);
    if (import.meta.env.VITE_FIREBASE_USE_EMULATORS === 'true') {
      const host = import.meta.env.VITE_FIREBASE_EMULATOR_HOST || '127.0.0.1';
      connectAuthEmulator(secondaryAuth, `http://${host}:9099`, { disableWarnings: true });
    }
    const credential = await createUserWithEmailAndPassword(
      secondaryAuth,
      email.trim().toLowerCase(),
      password
    );
    const uid = credential.user.uid;
    await signOut(secondaryAuth);
    return uid;
  } catch (error) {
    throw toApiError(error);
  } finally {
    await deleteApp(secondaryApp).catch(() => {});
  }
}

export async function updateCurrentUserPassword(newPassword: string): Promise<void> {
  const { auth } = requireFirebase();
  const user = auth.currentUser;
  if (!user) throw new ApiError('No hay sesión activa', 401, 'unauthorized');

  let clientUpdated = false;
  try {
    await updatePassword(user, newPassword);
    clientUpdated = true;
  } catch (err: any) {
    if (err.code !== 'auth/requires-recent-login') {
      console.warn('[Firebase Auth] Client updatePassword failed, trying server fallback:', err.message);
    }
  }

  try {
    const idToken = await user.getIdToken();
    const res = await fetch('/api/auth/change-password', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`
      },
      body: JSON.stringify({ newPassword })
    });

    if (!res.ok && !clientUpdated) {
      const data = await res.json().catch(() => ({}));
      throw new ApiError(data.error?.message || 'Error al cambiar la contraseña en el servidor', res.status);
    }
  } catch (fetchErr) {
    if (!clientUpdated) {
      throw fetchErr instanceof ApiError ? fetchErr : new ApiError('Error al cambiar la contraseña', 500);
    }
  }
}

export async function adminChangeDoctorPassword(
  userId: string,
  newPassword: string,
  firebaseUid?: string
): Promise<void> {
  const { auth } = requireFirebase();
  const user = auth.currentUser;
  if (!user) throw new ApiError('No hay sesión activa', 401, 'unauthorized');

  const idToken = await user.getIdToken();
  const res = await fetch(`/api/doctors/${userId}/password`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`
    },
    body: JSON.stringify({
      password: newPassword,
      firebaseUid
    })
  });

  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new ApiError(data.error?.message || 'Error al actualizar la contraseña del médico en el servidor', res.status);
  }
}

export async function adminDeleteDoctor(
  id: string,
  firebaseUid?: string,
  email?: string | null
): Promise<void> {
  const { auth } = requireFirebase();
  const user = auth.currentUser;
  if (!user) throw new ApiError('No hay sesión activa', 401, 'unauthorized');

  const idToken = await user.getIdToken();
  const params = new URLSearchParams();
  if (firebaseUid) params.set('firebaseUid', firebaseUid);
  if (email) params.set('email', email);
  const qs = params.toString() ? `?${params.toString()}` : '';

  const res = await fetch(`/api/doctors/${encodeURIComponent(id)}${qs}`, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${idToken}`
    }
  });

  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new ApiError(data.error?.message || 'Error al eliminar el médico en el servidor', res.status);
  }
}


