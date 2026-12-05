import './env.mjs';
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import jwt from '@fastify/jwt';
import fastifyStatic from '@fastify/static';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { closeDatabase, one } from './db.mjs';
import { HttpError } from './lib.mjs';
import { authRoutes, SESSION_COOKIE } from './routes/auth.mjs';
import { getFirebaseAdminAuth } from './firebase-admin.mjs';
import { patientRoutes } from './routes/patients.mjs';
import { agendaRoutes } from './routes/agenda.mjs';
import { consultationRoutes } from './routes/consultations.mjs';
import { catalogRoutes } from './routes/catalogs.mjs';
import { reportRoutes } from './routes/reports.mjs';

process.on('unhandledRejection', (reason) => {
  console.error('[Server] Unhandled promise rejection:', reason);
});

process.on('uncaughtException', (error) => {
  console.error('[Server] Uncaught exception:', error);
});

const app = Fastify({
  logger: {
    level: process.env.LOG_LEVEL || 'info',
    redact: ['req.headers.authorization', 'req.headers.cookie', 'req.body.password']
  },
  trustProxy: true
});

await app.register(cookie);
await app.register(jwt, {
  secret: process.env.JWT_SECRET || 'dev-only-change-me',
  cookie: {
    cookieName: SESSION_COOKIE,
    signed: false
  }
});

const allowedOrigins = process.env.APP_ORIGIN
  ? process.env.APP_ORIGIN.split(',').map((origin) => origin.trim()).filter(Boolean)
  : null;

await app.register(cors, {
  origin: allowedOrigins && allowedOrigins.length > 0 ? allowedOrigins : true,
  credentials: true
});

app.decorate('authenticate', async (request, reply) => {
  try {
    await request.jwtVerify();
    return;
  } catch {
    // Continue to check Firebase ID token
  }

  const authHeader = request.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const bearerToken = authHeader.slice(7).trim();
    const adminAuth = await getFirebaseAdminAuth();
    if (adminAuth) {
      try {
        const decoded = await adminAuth.verifyIdToken(bearerToken);
        let userRow = null;
        try {
          userRow = await one(
            `select id, clinic_id, username, email, full_name, role
             from public.users
             where is_active
               and (firebase_uid = $1 or lower(coalesce(email, '')) = lower($2))
             limit 1`,
            [decoded.uid, decoded.email || '']
          );
        } catch (dbError) {
          request.log.warn({ msg: dbError.message }, 'DB user lookup unavailable during auth');
        }

        const emailLower = (decoded.email || userRow?.email || '').trim().toLowerCase();
        const isPrincipalAdmin = emailLower === 'karxelk@yahoo.com';
        const resolvedRole =
          userRow?.role ||
          decoded.role ||
          (decoded.admin || isPrincipalAdmin ? 'admin' : 'medico');

        request.user = {
          sub: userRow?.id || decoded.uid,
          clinicId: userRow?.clinic_id || null,
          role: resolvedRole,
          name: userRow?.full_name || decoded.name || decoded.email || 'Usuario',
          email: decoded.email || userRow?.email,
          firebaseUid: decoded.uid
        };
        return;
      } catch (fbError) {
        request.log.warn({ msg: fbError.message }, 'Firebase token verification failed');
      }
    }
  }

  return reply.code(401).send({
    error: { code: 'unauthorized', message: 'Inicia sesión para continuar' }
  });
});

app.get('/healthz', async () => ({
  status: 'ok',
  service: 'historias-medicas-api',
  time: new Date().toISOString()
}));

app.get('/api/health', async () => ({
  status: 'ok',
  service: 'historias-medicas-api',
  time: new Date().toISOString()
}));

app.setErrorHandler((error, request, reply) => {
  if (error instanceof HttpError) {
    return reply.code(error.statusCode).send({
      error: { code: error.code, message: error.message }
    });
  }

  if (error.code === '23P01') {
    return reply.code(409).send({
      error: { code: 'appointment_overlap', message: 'El horario se solapa con otra cita' }
    });
  }

  if (error.code === '23505') {
    return reply.code(409).send({
      error: { code: 'duplicate', message: 'Ya existe un registro con esos datos' }
    });
  }

  if (error.code === '23503') {
    return reply.code(400).send({
      error: { code: 'invalid_reference', message: 'Una referencia relacionada no existe' }
    });
  }

  if (error.code === '22P02') {
    return reply.code(400).send({
      error: { code: 'invalid_format', message: 'Formato de dato inválido' }
    });
  }

  request.log.error({ err: error }, 'Unhandled API error');
  return reply.code(500).send({
    error: {
      code: error.code || 'internal_error',
      message: error.message || 'Ocurrió un error inesperado'
    }
  });
});

await app.register(authRoutes);
await app.register(patientRoutes);
await app.register(agendaRoutes);
await app.register(consultationRoutes);
await app.register(catalogRoutes);
await app.register(reportRoutes);

const distRoot = resolve(process.cwd(), 'dist');
const shouldServeStatic =
  process.env.NODE_ENV === 'production' ||
  Boolean(process.env.K_SERVICE) ||
  process.env.SERVE_STATIC === 'true';

if (shouldServeStatic && existsSync(resolve(distRoot, 'index.html'))) {
  await app.register(fastifyStatic, {
    root: distRoot,
    wildcard: false,
    index: false,
    setHeaders(response, filePath) {
      const normalized = filePath.replace(/\\/g, '/');
      if (
        normalized.endsWith('.html') ||
        normalized.endsWith('/sw.js') ||
        normalized.endsWith('/registerSW.js') ||
        normalized.endsWith('/manifest.webmanifest')
      ) {
        response.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        response.setHeader('Pragma', 'no-cache');
        response.setHeader('Expires', '0');
        return;
      }
      if (normalized.includes('/assets/') && /\.(?:js|css|svg|png|woff2)$/.test(normalized)) {
        response.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      }
    }
  });
  app.setNotFoundHandler((request, reply) => {
    const rawUrl = request.raw.url || '/';
    const pathname = rawUrl.split('?')[0] || '/';

    if (pathname.startsWith('/api/')) {
      return reply.code(404).send({
        error: { code: 'not_found', message: 'Ruta no encontrada' }
      });
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return reply.code(404).send({
        error: { code: 'not_found', message: 'Ruta no encontrada' }
      });
    }
    if (pathname !== '/' && pathname !== '/index.html' && /\.[a-z0-9]{1,12}$/i.test(pathname)) {
      return reply.code(404).send({
        error: { code: 'not_found', message: 'Recurso no encontrado' }
      });
    }
    return reply.sendFile('index.html');
  });
} else {
  app.get('/', async () => ({
    status: 'ok',
    service: 'historias-medicas-api',
    staticBundle: existsSync(resolve(distRoot, 'index.html')) ? 'available' : 'missing'
  }));
}

app.addHook('onClose', async () => {
  await closeDatabase();
});

const parsedPort = Number.parseInt(process.env.PORT ?? '', 10);
const port = Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : 8080;
const host = process.env.HOST || '0.0.0.0';

await app.listen({ port, host });

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, async () => {
    try {
      await app.close();
    } finally {
      process.exit(0);
    }
  });
}
