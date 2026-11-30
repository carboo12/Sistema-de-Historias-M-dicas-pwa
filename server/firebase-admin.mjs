import { initializeApp, getApps, cert } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

let authInstance = null;

export function getFirebaseAdminAuth() {
  if (authInstance) return authInstance;

  try {
    if (!getApps().length) {
      const serviceAccountPath = resolve(process.cwd(), process.env.FIREBASE_SERVICE_ACCOUNT || 'servicekey.json');
      if (existsSync(serviceAccountPath)) {
        const sa = JSON.parse(readFileSync(serviceAccountPath, 'utf8'));
        initializeApp({
          credential: cert(sa),
          projectId: sa.project_id
        });
      } else {
        initializeApp();
      }
    }
    authInstance = getAuth();
    return authInstance;
  } catch (err) {
    console.error('[Firebase Admin] Initialization warning:', err.message);
    return null;
  }
}
