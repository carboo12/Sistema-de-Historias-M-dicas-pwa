import './env.mjs';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import { HttpError } from './lib.mjs';

const { Pool } = pg;

let activePool = null;
let activeConnector = null;
let poolPromise = null;

export function isDatabaseConfigured() {
  if (process.env.DATABASE_URL) return true;
  if (process.env.CLOUD_SQL_CONNECTION_NAME || process.env.ENABLE_CLOUD_SQL_IAM === 'true') return true;
  const serviceAccountPath = resolve(
    process.cwd(),
    process.env.FIREBASE_SERVICE_ACCOUNT || 'servicekey.json'
  );
  return existsSync(serviceAccountPath);
}

async function createPool() {
  const connectionString = process.env.DATABASE_URL;

  if (connectionString) {
    const directPool = new Pool({
      connectionString,
      max: Number(process.env.PG_POOL_MAX || 10),
      connectionTimeoutMillis: Number(process.env.PG_CONNECT_TIMEOUT_MS || 10000),
      ssl: process.env.PGSSLMODE === 'require' ? { rejectUnauthorized: false } : undefined
    });
    directPool.on('error', (error) => {
      console.error('[DB] PostgreSQL pool error:', error.message);
    });
    activePool = directPool;
    return directPool;
  }

  const serviceAccountPath = resolve(
    process.cwd(),
    process.env.FIREBASE_SERVICE_ACCOUNT || 'servicekey.json'
  );
  const hasServiceAccountFile = existsSync(serviceAccountPath);
  const useCloudSqlIam =
    hasServiceAccountFile ||
    Boolean(process.env.CLOUD_SQL_CONNECTION_NAME) ||
    process.env.ENABLE_CLOUD_SQL_IAM === 'true';

  if (!useCloudSqlIam) {
    throw new HttpError(
      503,
      'database_unavailable',
      'Base de datos PostgreSQL directa no configurada en este entorno'
    );
  }

  let localConnector = null;
  try {
    const [{ Connector }, { GoogleAuth }] = await Promise.all([
      import('@google-cloud/cloud-sql-connector'),
      import('google-auth-library')
    ]);

    let projectId =
      process.env.FIREBASE_PROJECT_ID ||
      process.env.GOOGLE_CLOUD_PROJECT ||
      process.env.GCLOUD_PROJECT ||
      process.env.VITE_FIREBASE_PROJECT_ID ||
      'studio-9955473018-e374d';
    let iamUser = process.env.CLOUD_SQL_USER || '';
    let auth;

    if (hasServiceAccountFile) {
      const serviceAccount = JSON.parse(readFileSync(serviceAccountPath, 'utf8'));
      projectId = serviceAccount.project_id || projectId;
      iamUser = iamUser || serviceAccount.client_email.replace(/\.gserviceaccount\.com$/, '');
      auth = new GoogleAuth({
        credentials: serviceAccount,
        scopes: ['https://www.googleapis.com/auth/cloud-platform']
      });
    } else {
      auth = new GoogleAuth({
        scopes: ['https://www.googleapis.com/auth/cloud-platform']
      });
      if (!iamUser) {
        const credentials = await auth.getCredentials();
        if (credentials.client_email) {
          iamUser = credentials.client_email.replace(/\.gserviceaccount\.com$/, '');
        }
      }
    }

    localConnector = new Connector({ auth });
    const instanceConnectionName =
      process.env.CLOUD_SQL_CONNECTION_NAME ||
      `${projectId}:${process.env.CLOUD_SQL_REGION || 'us-east4'}:${process.env.CLOUD_SQL_INSTANCE || 'studio-9955473018-e374d-service-fdc'}`;

    const options = await localConnector.getOptions({
      instanceConnectionName,
      authType: 'IAM',
      ipType: process.env.CLOUD_SQL_IP_TYPE || 'PUBLIC'
    });

    const iamPool = new Pool({
      ...options,
      user: iamUser || undefined,
      database: process.env.CLOUD_SQL_DATABASE || 'fdcdb',
      max: Number(process.env.PG_POOL_MAX || 5),
      connectionTimeoutMillis: Number(process.env.PG_CONNECT_TIMEOUT_MS || 15000)
    });

    iamPool.on('error', (error) => {
      console.error('[DB] PostgreSQL pool error:', error.message);
    });

    activeConnector = localConnector;
    activePool = iamPool;
    return iamPool;
  } catch (error) {
    localConnector?.close();
    console.error(
      `[DB] No se pudo inicializar PostgreSQL bajo demanda: ${error.message}`
    );
    if (error instanceof HttpError) throw error;
    throw new HttpError(
      503,
      'database_unavailable',
      'No se pudo conectar a PostgreSQL en este momento'
    );
  }
}

export async function getPool() {
  if (activePool) return activePool;
  if (!poolPromise) {
    poolPromise = createPool().catch((error) => {
      poolPromise = null;
      throw error;
    });
  }
  return poolPromise;
}

export const pool = {
  async query(text, params) {
    const currentPool = await getPool();
    return currentPool.query(text, params);
  },
  async connect() {
    const currentPool = await getPool();
    return currentPool.connect();
  },
  async end() {
    await closeDatabase();
  },
  on(event, listener) {
    if (activePool) {
      activePool.on(event, listener);
    }
  }
};

export async function closeDatabase() {
  const poolToClose = activePool;
  const connectorToClose = activeConnector;
  activePool = null;
  activeConnector = null;
  poolPromise = null;

  try {
    if (poolToClose) {
      await poolToClose.end();
    }
  } catch (error) {
    console.error('[DB] Error cerrando pool PostgreSQL:', error.message);
  }

  try {
    connectorToClose?.close();
  } catch (error) {
    console.error('[DB] Error cerrando Cloud SQL Connector:', error.message);
  }
}

export async function query(text, params = []) {
  const currentPool = await getPool();
  return currentPool.query(text, params);
}

export async function one(text, params = []) {
  const currentPool = await getPool();
  const result = await currentPool.query(text, params);
  return result.rows[0] ?? null;
}

export async function many(text, params = []) {
  const currentPool = await getPool();
  const result = await currentPool.query(text, params);
  return result.rows;
}

export async function transaction(callback) {
  const currentPool = await getPool();
  const client = await currentPool.connect();
  try {
    await client.query('begin');
    const result = await callback(client);
    await client.query('commit');
    return result;
  } catch (error) {
    await client.query('rollback').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
