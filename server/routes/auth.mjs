import { randomUUID } from 'node:crypto';
import { many, query, one, transaction } from '../db.mjs';
import { HttpError, requiredText, text, uuid } from '../lib.mjs';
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
         p.id as professional_id,
         up.id as profile_id, up.full_name as profile_full_name, up.specialties as profile_specialties, up.template_type as profile_template_type
       from public.users u
       join public.clinics c on c.id = u.clinic_id
       left join public.professionals p on p.user_id = u.id
       left join public.user_profiles up on up.user_id = u.id
       where u.id = $1 and u.is_active`,
      [request.user.sub]
    );

    if (!row) throw new HttpError(401, 'unauthorized', 'Sesión no válida');
    return {
      user: {
        ...publicUser(row),
        profile: row.profile_id
          ? {
              id: row.profile_id,
              fullName: row.profile_full_name,
              specialties: row.profile_specialties ?? '',
              templateType: row.profile_template_type || 'ORTHO_SPINE_GENERICA'
            }
          : null
      }
    };
  });

  app.get(
    '/api/doctors',
    { preHandler: [app.authenticate, requireRole('admin')] },
    async () => {
      const rows = await many(
        `select
           up.id, up.user_id, up.firebase_uid, up.full_name, up.specialties, up.template_type, up.created_at,
           u.email, u.username, u.is_active, u.role
         from public.user_profiles up
         left join public.users u on u.id = up.user_id
         order by up.created_at asc`
      );
      return rows.map((row) => ({
        id: row.id,
        userId: row.user_id ?? '',
        firebaseUid: row.firebase_uid ?? '',
        fullName: row.full_name,
        specialties: row.specialties ?? '',
        templateType: row.template_type || 'ORTHO_SPINE_GENERICA',
        createdAt: row.created_at,
        email: row.email ?? null,
        username: row.username ?? '',
        isActive: row.is_active ?? true,
        role: row.role ?? 'medico'
      }));
    }
  );

  app.post(
    '/api/doctors',
    { preHandler: [app.authenticate, requireRole('admin')] },
    async (request, reply) => {
      const body = request.body ?? {};
      const email = requiredText(body.email, 'Correo electrónico', 200).toLowerCase();
      const password = requiredText(body.password, 'Contraseña', 500);
      if (password.length < 6) {
        throw new HttpError(400, 'validation_error', 'La contraseña debe tener al menos 6 caracteres');
      }
      const fullName = requiredText(body.fullName, 'Nombre completo', 240);
      const specialties = text(body.specialties, 4000) ?? '';
      const allowedTemplates = ['PRINCIPAL_DRX', 'MEDICO_PERSONALIZADO', 'ORTHO_SPINE_GENERICA'];
      const templateType = allowedTemplates.includes(body.templateType)
        ? body.templateType
        : 'ORTHO_SPINE_GENERICA';

      const adminAuth = await getFirebaseAdminAuth();
      let firebaseUid = null;
      if (adminAuth) {
        try {
          const createdFb = await adminAuth.createUser({
            email,
            password,
            displayName: fullName,
            emailVerified: true
          });
          firebaseUid = createdFb.uid;
        } catch (fbErr) {
          if (fbErr?.code === 'auth/email-already-exists') {
            throw new HttpError(409, 'duplicate', 'Ya existe una cuenta registrada con ese correo electrónico');
          }
          throw new HttpError(500, 'firebase_auth_error', fbErr.message || 'No se pudo crear la cuenta en Firebase');
        }
      }

      const clinic = request.user.clinicId
        ? { id: request.user.clinicId }
        : await one('select id from public.clinics order by created_at asc limit 1');
      if (!clinic?.id) throw new HttpError(400, 'invalid_clinic', 'No se encontró una clínica activa');

      const userId = randomUUID();
      const professionalId = randomUUID();
      const profileId = randomUUID();

      await transaction(async (client) => {
        await client.query(
          `insert into public.users (
             id, clinic_id, firebase_uid, username, email, password_hash, full_name, role, permissions, is_active, must_change_password, created_at, updated_at
           ) values ($1, $2, $3, $4, $5, crypt($6, gen_salt('bf')), $7, 'medico', '{}'::jsonb, true, false, now(), now())`,
          [userId, clinic.id, firebaseUid, email, email, password, fullName]
        );
        await client.query(
          `insert into public.professionals (
             id, clinic_id, user_id, full_name, email, is_active, metadata, created_at, updated_at
           ) values ($1, $2, $3, $4, $5, true, '{}'::jsonb, now(), now())`,
          [professionalId, clinic.id, userId, fullName, email]
        );
        await client.query(
          `insert into public.user_profiles (
             id, clinic_id, user_id, firebase_uid, full_name, specialties, template_type, created_at, updated_at
           ) values ($1, $2, $3, $4, $5, $6, $7, now(), now())`,
          [profileId, clinic.id, userId, firebaseUid, fullName, specialties, templateType]
        );
      });

      return reply.code(201).send({ id: profileId });
    }
  );

  app.patch(
    '/api/doctors/:id/profile',
    { preHandler: [app.authenticate] },
    async (request, reply) => {
      const profileId = uuid(request.params.id, 'perfil');
      const body = request.body ?? {};
      const fullName = requiredText(body.fullName, 'Nombre completo', 240);
      const specialties = text(body.specialties, 4000) ?? '';
      const allowedTemplates = ['PRINCIPAL_DRX', 'MEDICO_PERSONALIZADO', 'ORTHO_SPINE_GENERICA'];
      const templateType = allowedTemplates.includes(body.templateType)
        ? body.templateType
        : 'ORTHO_SPINE_GENERICA';

      const existing = await one('select id, user_id from public.user_profiles where id = $1', [profileId]);
      if (!existing) throw new HttpError(404, 'not_found', 'Perfil de médico no encontrado');
      if (request.user.role !== 'admin' && existing.user_id !== request.user.sub) {
        throw new HttpError(403, 'forbidden', 'No tienes permiso para editar este perfil');
      }

      await query(
        `update public.user_profiles
         set full_name = $2, specialties = $3, template_type = $4, updated_at = now()
         where id = $1`,
        [profileId, fullName, specialties, templateType]
      );
      return reply.code(204).send();
    }
  );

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

  // Admin elimina médico y todos sus registros asociados en cascada
  app.delete(
    '/api/doctors/:id',
    { preHandler: [app.authenticate, requireRole('admin')] },
    async (request, reply) => {
      try {
        const paramId = text(request.params?.id, 120);
        const queryFirebaseUid = text(request.query?.firebaseUid || request.body?.firebaseUid, 200);
        const queryEmail = text(request.query?.email || request.body?.email, 200);

        if (!paramId) {
          throw new HttpError(400, 'validation_error', 'Se requiere el identificador del médico');
        }

        // Buscar perfil y usuario en PostgreSQL
        let profile = null;
        let targetUser = null;

        try {
          profile = await one(
            `select id, user_id, firebase_uid, full_name
             from public.user_profiles
             where id::text = $1
                or replace(id::text, '-', '') = replace($1, '-', '')
                or user_id::text = $1
                or replace(user_id::text, '-', '') = replace($1, '-', '')
                or firebase_uid = $1
             limit 1`,
            [paramId]
          );

          const lookupUserId = profile?.user_id || paramId;
          targetUser = await one(
            `select id, firebase_uid, email, full_name, role
             from public.users
             where id::text = $1
                or replace(id::text, '-', '') = replace($1, '-', '')
                or firebase_uid = $2
                or ($3::text is not null and lower(coalesce(email, '')) = lower($3))
             limit 1`,
            [lookupUserId, queryFirebaseUid || profile?.firebase_uid || paramId, queryEmail]
          );
        } catch (dbErr) {
          request.log.warn({ msg: dbErr.message }, 'DB lookup warning in DELETE /api/doctors/:id');
        }

        const effectiveEmail = (targetUser?.email || queryEmail || '').toLowerCase();
        const effectiveName = (targetUser?.full_name || profile?.full_name || '').toLowerCase();
        if (
          targetUser?.role === 'admin' ||
          effectiveEmail === 'karxelk@yahoo.com' ||
          effectiveName.includes('jhaxel')
        ) {
          throw new HttpError(403, 'forbidden', 'No está permitido eliminar al administrador principal');
        }

        // 1. Eliminar en Firebase Authentication (sin detener el borrado en BD si no existe)
        const adminAuth = await getFirebaseAdminAuth();
        if (adminAuth) {
          let fbUid = targetUser?.firebase_uid || profile?.firebase_uid || queryFirebaseUid;
          if (!fbUid && effectiveEmail) {
            try {
              const fbUser = await adminAuth.getUserByEmail(effectiveEmail);
              fbUid = fbUser?.uid;
            } catch (err) {
              if (err?.code !== 'auth/user-not-found') {
                request.log.warn({ err }, 'Error buscando usuario en Firebase Auth por email');
              }
            }
          }
          if (fbUid) {
            try {
              await adminAuth.deleteUser(fbUid);
            } catch (err) {
              if (err?.code !== 'auth/user-not-found') {
                request.log.warn({ err }, 'Error eliminando usuario en Firebase Auth');
              }
            }
          }
        }

        // 2. Eliminación en cascada en PostgreSQL
        if (targetUser?.id || profile?.id) {
          try {
            await transaction(async (client) => {
            const userId = targetUser?.id || profile?.user_id || null;

            let professionalIds = [];
            if (userId) {
              const profRes = await client.query(
                'select id from public.professionals where user_id = $1',
                [userId]
              );
              professionalIds = profRes.rows.map((r) => r.id);
            }

            let patientIds = [];
            if (userId) {
              const patRes = await client.query(
                `select id from public.patients
                 where doctor_id = $1 or created_by = $1`,
                [userId]
              );
              patientIds = patRes.rows.map((r) => r.id);
            }

            // Eliminar hijos de consultas y pacientes en orden seguro
            if (patientIds.length > 0 || professionalIds.length > 0) {
              await client.query(
                `delete from public.prescription_items
                 where prescription_id in (
                   select id from public.prescriptions
                   where patient_id = any($1::uuid[]) or professional_id = any($2::uuid[])
                 )`,
                [patientIds, professionalIds]
              );
              await client.query(
                `delete from public.prescriptions
                 where patient_id = any($1::uuid[]) or professional_id = any($2::uuid[])`,
                [patientIds, professionalIds]
              );
              await client.query(
                `delete from public.vital_signs
                 where patient_id = any($1::uuid[])
                    or consultation_id in (
                      select id from public.consultations
                      where patient_id = any($1::uuid[]) or professional_id = any($2::uuid[])
                    )`,
                [patientIds, professionalIds]
              );
              await client.query(
                `delete from public.consultation_diagnoses
                 where patient_id = any($1::uuid[])
                    or consultation_id in (
                      select id from public.consultations
                      where patient_id = any($1::uuid[]) or professional_id = any($2::uuid[])
                    )`,
                [patientIds, professionalIds]
              );
              await client.query(
                `delete from public.lab_orders
                 where patient_id = any($1::uuid[]) or professional_id = any($2::uuid[])`,
                [patientIds, professionalIds]
              );
              await client.query(
                `delete from public.imaging_orders
                 where patient_id = any($1::uuid[]) or professional_id = any($2::uuid[])`,
                [patientIds, professionalIds]
              );
              await client.query(
                `delete from public.patient_studies
                 where patient_id = any($1::uuid[]) or professional_id = any($2::uuid[])`,
                [patientIds, professionalIds]
              );
              await client.query(
                `delete from public.referrals
                 where patient_id = any($1::uuid[]) or professional_id = any($2::uuid[])`,
                [patientIds, professionalIds]
              );
              if (patientIds.length > 0) {
                await client.query(
                  `delete from public.certificates where patient_id = any($1::uuid[])`,
                  [patientIds]
                );
              }
              await client.query(
                `delete from public.consultations
                 where patient_id = any($1::uuid[]) or professional_id = any($2::uuid[])`,
                [patientIds, professionalIds]
              );
              await client.query(
                `delete from public.appointments
                 where patient_id = any($1::uuid[]) or professional_id = any($2::uuid[])`,
                [patientIds, professionalIds]
              );
            }

            if (patientIds.length > 0) {
              await client.query(
                `delete from public.patients where id = any($1::uuid[])`,
                [patientIds]
              );
            }

            if (profile?.id) {
              await client.query('delete from public.user_profiles where id = $1', [profile.id]);
            }
            if (userId) {
              await client.query('delete from public.user_profiles where user_id = $1', [userId]);
              await client.query('delete from public.professionals where user_id = $1', [userId]);
              await client.query('delete from public.users where id = $1', [userId]);
            }
            });
          } catch (dbErr) {
            if (dbErr?.statusCode === 503 || dbErr?.code === 'db_unavailable') {
              request.log.warn({ msg: dbErr.message }, 'DB cascade skipped in DELETE /api/doctors/:id (DB unavailable)');
            } else {
              throw dbErr;
            }
          }
        }

        return {
          success: true,
          message: `Médico ${targetUser?.full_name || profile?.full_name || ''} y sus registros asociados eliminados en cascada`
        };
      } catch (err) {
        request.log.error({ err }, 'Error en DELETE /api/doctors/:id');
        const statusCode = err.statusCode || (err.status >= 400 && err.status < 600 ? err.status : 500);
        return reply.code(statusCode).send({
          error: {
            code: err.code || 'doctor_delete_error',
            message: err.message || 'Error al eliminar el médico'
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
