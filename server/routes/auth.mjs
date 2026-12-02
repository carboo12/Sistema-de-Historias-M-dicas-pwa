import { query, one } from '../db.mjs';
import { HttpError, text } from '../lib.mjs';
import { getFirebaseAdminAuth } from '../firebase-admin.mjs';

export const SESSION_COOKIE = 'hm_session';

function cookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 60 * 60 * 8
  };
}

function publicUser(row) {
  return {
    id: row.id,
    clinicId: row.clinic_id,
    clinicName: row.clinic_name,
    timezone: row.timezone,
    currency: row.currency,
    username: row.username,
    email: row.email,
    fullName: row.full_name,
    role: row.role,
    professionalId: row.professional_id ?? null,
    mustChangePassword: row.must_change_password
  };
}

export async function authRoutes(app) {
  app.post('/api/auth/login', async (request, reply) => {
    const identifier = text(request.body?.identifier, 320);
    const password = text(request.body?.password, 500);

    if (!identifier || !password) {
      throw new HttpError(400, 'validation_error', 'Usuario y contraseña son obligatorios');
    }

    const result = await query(
      `select
         u.id, u.clinic_id, u.username, u.email, u.full_name, u.role,
         u.must_change_password, u.password_hash, u.locked_until,
         c.name as clinic_name, c.timezone, c.currency,
         p.id as professional_id,
         case
           when u.password_hash like '$2%' then crypt($2, u.password_hash) = u.password_hash
           else false
         end as password_ok
       from public.users u
       join public.clinics c on c.id = u.clinic_id
       left join public.professionals p on p.user_id = u.id
       where u.is_active
         and (lower(u.username) = lower($1) or lower(coalesce(u.email, '')) = lower($1))
       limit 1`,
      [identifier, password]
    );

    const row = result.rows[0];
    if (!row || !row.password_ok) {
      throw new HttpError(401, 'invalid_credentials', 'Usuario o contraseña incorrectos');
    }

    if (row.locked_until && new Date(row.locked_until) > new Date()) {
      throw new HttpError(423, 'account_locked', 'La cuenta está bloqueada temporalmente');
    }

    await query('update public.users set last_login_at = now(), failed_login_attempts = 0 where id = $1', [row.id]);

    const token = app.jwt.sign(
      {
        sub: row.id,
        clinicId: row.clinic_id,
        role: row.role,
        name: row.full_name,
        timezone: row.timezone,
        currency: row.currency,
        professionalId: row.professional_id ?? null
      },
      { expiresIn: '8h' }
    );

    reply.setCookie(SESSION_COOKIE, token, cookieOptions());
    return { user: publicUser(row) };
  });

  app.get('/api/auth/me', { preHandler: [app.authenticate] }, async (request) => {
    const row = await one(
      `select
         u.id, u.clinic_id, u.username, u.email, u.full_name, u.role,
         u.must_change_password,
         c.name as clinic_name, c.timezone, c.currency,
         p.id as professional_id
       from public.users u
       join public.clinics c on c.id = u.clinic_id
       left join public.professionals p on p.user_id = u.id
       where u.id = $1 and u.is_active`,
      [request.user.sub]
    );

    if (!row) throw new HttpError(401, 'unauthorized', 'Sesión no válida');
    return { user: publicUser(row) };
  });

  app.post('/api/auth/logout', async (_request, reply) => {
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return reply.code(204).send();
  });

  // Cambiar contraseña propia (cualquier usuario logueado)
  app.post('/api/auth/change-password', { preHandler: [app.authenticate] }, async (request, reply) => {
    try {
      const newPassword = text(request.body?.newPassword || request.body?.password, 500);
      if (!newPassword || newPassword.length < 6) {
        throw new HttpError(400, 'validation_error', 'La nueva contraseña debe tener al menos 6 caracteres');
      }

      const adminAuth = await getFirebaseAdminAuth();
      let targetUid = request.user?.firebaseUid;
      let targetId = request.user?.sub;

      if (!targetUid && targetId) {
        try {
          const u = await one(
            `select firebase_uid, email from public.users where id::text = $1 or replace(id::text, '-', '') = replace($1, '-', '')`,
            [targetId]
          );
          targetUid = u?.firebase_uid;
          if (!targetUid && u?.email && adminAuth) {
            try {
              const fbUser = await adminAuth.getUserByEmail(u.email);
              targetUid = fbUser?.uid;
            } catch {}
          }
        } catch (dbErr) {
          request.log.warn({ msg: dbErr.message }, 'DB lookup skipped in change-password');
        }
      }

      if (adminAuth && targetUid) {
        try {
          await adminAuth.updateUser(targetUid, { password: newPassword });
        } catch (fbErr) {
          request.log.error({ err: fbErr }, 'Error actualizando contraseña propia en Firebase Auth');
          throw new HttpError(500, 'firebase_auth_error', 'No se pudo actualizar en Firebase Auth: ' + fbErr.message);
        }
      } else if (!adminAuth) {
        throw new HttpError(500, 'service_unavailable', 'Firebase Admin SDK no está disponible en el servidor');
      }

      if (targetId) {
        try {
          await query(
            `update public.users
             set must_change_password = false,
                 updated_at = now()
             where id::text = $1 or replace(id::text, '-', '') = replace($1, '-', '')`,
            [targetId]
          );
        } catch (dbErr) {
          request.log.warn({ msg: dbErr.message }, 'DB update skipped in change-password');
        }
      }

      return { success: true, message: 'Contraseña actualizada con éxito' };
    } catch (err) {
      request.log.error({ err }, 'Error en /api/auth/change-password');
      const statusCode = err.statusCode || (err.status >= 400 && err.status < 600 ? err.status : 500);
      return reply.code(statusCode).send({
        error: {
          code: err.code || 'password_update_error',
          message: err.message || 'Error al cambiar la contraseña'
        }
      });
    }
  });

  // Admin cambia contraseña de cualquier médico / usuario
  app.post(
    '/api/auth/admin/change-password',
    { preHandler: [app.authenticate, requireRole('admin')] },
    async (request, reply) => {
      try {
        const userId = text(request.body?.userId, 100);
        const firebaseUid = text(request.body?.firebaseUid, 200);
        const newPassword = text(request.body?.newPassword || request.body?.password, 500);

        if (!newPassword || newPassword.length < 6) {
          throw new HttpError(400, 'validation_error', 'La nueva contraseña debe tener al menos 6 caracteres');
        }

        if (!userId && !firebaseUid) {
          throw new HttpError(400, 'validation_error', 'Se requiere el identificador del usuario o médico');
        }

        const adminAuth = await getFirebaseAdminAuth();
        if (!adminAuth) {
          throw new HttpError(500, 'service_unavailable', 'Firebase Admin SDK no está disponible en el servidor');
        }

        let targetUser = null;
        try {
          if (userId) {
            targetUser = await one(
              `select id, firebase_uid, email, full_name
               from public.users
               where id::text = $1
                  or replace(id::text, '-', '') = replace($1, '-', '')
                  or firebase_uid = $1
                  or lower(coalesce(email, '')) = lower($1)
               limit 1`,
              [userId]
            );
          } else if (firebaseUid) {
            targetUser = await one(
              `select id, firebase_uid, email, full_name
               from public.users
               where firebase_uid = $1 or lower(coalesce(email, '')) = lower($1)
               limit 1`,
              [firebaseUid]
            );
          }
        } catch (dbErr) {
          request.log.warn({ msg: dbErr.message }, 'DB lookup skipped in admin/change-password');
        }

        let targetUid = targetUser?.firebase_uid || firebaseUid;

        if (!targetUid && targetUser?.email) {
          try {
            const fbUser = await adminAuth.getUserByEmail(targetUser.email);
            targetUid = fbUser?.uid;
          } catch {}
        }

        if (!targetUid && userId) {
          try {
            const fbUser = await adminAuth.getUser(userId);
            targetUid = fbUser?.uid;
          } catch {}
        }

        if (!targetUid) {
          throw new HttpError(404, 'not_found', 'No se encontró la cuenta de Firebase del médico especificado');
        }

        try {
          await adminAuth.updateUser(targetUid, { password: newPassword });
        } catch (fbErr) {
          request.log.error({ err: fbErr }, 'Error actualizando contraseña de médico en Firebase Auth');
          throw new HttpError(500, 'firebase_auth_error', 'No se pudo actualizar en Firebase Auth: ' + fbErr.message);
        }

        if (targetUser?.id) {
          try {
            await query(
              `update public.users
               set must_change_password = false,
                   updated_at = now()
               where id = $1`,
              [targetUser.id]
            );
          } catch (dbErr) {
            request.log.warn({ msg: dbErr.message }, 'DB update skipped in admin/change-password');
          }
        }

        return {
          success: true,
          message: `Contraseña de ${targetUser?.full_name || 'usuario'} actualizada con éxito`
        };
      } catch (err) {
        request.log.error({ err }, 'Error en /api/auth/admin/change-password');
        const statusCode = err.statusCode || (err.status >= 400 && err.status < 600 ? err.status : 500);
        return reply.code(statusCode).send({
          error: {
            code: err.code || 'password_update_error',
            message: err.message || 'Error al actualizar la contraseña del médico'
          }
        });
      }
    }
  );

  // Alias para /api/doctors/:id/password (Admin)
  app.post(
    '/api/doctors/:id/password',
    { preHandler: [app.authenticate, requireRole('admin')] },
    async (request, reply) => {
      try {
        const userId = request.params.id;
        const firebaseUid = text(request.body?.firebaseUid, 200);
        const newPassword = text(request.body?.password || request.body?.newPassword, 500);

        if (!newPassword || newPassword.length < 6) {
          throw new HttpError(400, 'validation_error', 'La nueva contraseña debe tener al menos 6 caracteres');
        }

        const adminAuth = await getFirebaseAdminAuth();
        if (!adminAuth) {
          throw new HttpError(500, 'service_unavailable', 'Firebase Admin SDK no está disponible en el servidor');
        }

        let targetUser = null;
        try {
          targetUser = await one(
            `select id, firebase_uid, email, full_name
             from public.users
             where id::text = $1
                or replace(id::text, '-', '') = replace($1, '-', '')
                or firebase_uid = $1
                or lower(coalesce(email, '')) = lower($1)
             limit 1`,
            [userId]
          );

          if (!targetUser && firebaseUid) {
            targetUser = await one(
              `select id, firebase_uid, email, full_name
               from public.users
               where firebase_uid = $1 or lower(coalesce(email, '')) = lower($1)
               limit 1`,
              [firebaseUid]
            );
          }
        } catch (dbErr) {
          request.log.warn({ msg: dbErr.message }, 'DB lookup skipped in doctors/:id/password');
        }

        let targetUid = targetUser?.firebase_uid || firebaseUid;
        if (!targetUid && targetUser?.email) {
          try {
            const fbUser = await adminAuth.getUserByEmail(targetUser.email);
            targetUid = fbUser?.uid;
          } catch {}
        }

        if (!targetUid && userId) {
          try {
            const fbUser = await adminAuth.getUser(userId);
            targetUid = fbUser?.uid;
          } catch {}
        }

        if (!targetUid) {
          throw new HttpError(404, 'not_found', 'No se encontró la cuenta de Firebase del médico especificado');
        }

        try {
          await adminAuth.updateUser(targetUid, { password: newPassword });
        } catch (fbErr) {
          request.log.error({ err: fbErr }, 'Error actualizando contraseña de médico en Firebase');
          throw new HttpError(500, 'firebase_auth_error', 'No se pudo actualizar en Firebase Auth: ' + fbErr.message);
        }

        if (targetUser?.id) {
          try {
            await query(
              `update public.users
               set must_change_password = false,
                   updated_at = now()
               where id = $1`,
              [targetUser.id]
            );
          } catch (dbErr) {
            request.log.warn({ msg: dbErr.message }, 'DB update skipped in doctors/:id/password');
          }
        }

        return {
          success: true,
          message: `Contraseña de ${targetUser?.full_name || 'médico'} actualizada con éxito`
        };
      } catch (err) {
        request.log.error({ err }, 'Error en /api/doctors/:id/password');
        const statusCode = err.statusCode || (err.status >= 400 && err.status < 600 ? err.status : 500);
        return reply.code(statusCode).send({
          error: {
            code: err.code || 'password_update_error',
            message: err.message || 'Error al actualizar la contraseña del médico'
          }
        });
      }
    }
  );
}

export function requireRole(...roles) {
  return async (request) => {
    if (!roles.includes(request.user?.role)) {
      throw new HttpError(403, 'forbidden', 'No tienes permiso para realizar esta acción');
    }
  };
}
