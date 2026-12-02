import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

let authInstance = null;

function resolveProjectId() {
  return (
    process.env.FIREBASE_PROJECT_ID ||
    process.env.GOOGLE_CLOUD_PROJECT ||
    process.env.GCLOUD_PROJECT ||
    process.env.VITE_FIREBASE_PROJECT_ID ||
    'studio-9955473018-e374d'
  );
}

export async function getFirebaseAdminAuth() {
  if (authInstance) return authInstance;

  try {
    const [{ initializeApp, getApps, cert }, { getAuth }] = await Promise.all([
      import('firebase-admin/app'),
      import('firebase-admin/auth')
    ]);

    if (!getApps().length) {
      const serviceAccountJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
      const serviceAccountPath = resolve(
        process.cwd(),
        process.env.FIREBASE_SERVICE_ACCOUNT || 'servicekey.json'
      );

      if (serviceAccountJson) {
        const sa = JSON.parse(serviceAccountJson);
        initializeApp({
          credential: cert(sa),
          projectId: sa.project_id || resolveProjectId()
        });
      } else if (existsSync(serviceAccountPath)) {
        const sa = JSON.parse(readFileSync(serviceAccountPath, 'utf8'));
        initializeApp({
          credential: cert(sa),
          projectId: sa.project_id || resolveProjectId()
        });
      } else if (process.env.FIREBASE_CONFIG) {
        initializeApp();
      } else {
        initializeApp({ projectId: resolveProjectId() });
      }
    }
    authInstance = getAuth();
    return authInstance;
  } catch (err) {
    console.error('[Firebase Admin] Initialization warning:', err.message);
    return null;
  }
}
