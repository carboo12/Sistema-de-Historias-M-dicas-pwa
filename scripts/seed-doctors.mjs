import '../server/env.mjs';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { query, one, many, closeDatabase } from '../server/db.mjs';
import { getFirebaseAdminAuth } from '../server/firebase-admin.mjs';

const MIGRATION_PATH = resolve(
  process.cwd(),
  'db/migrations/20261202_patient_profession_referred_and_doctors.sql'
);

const PENDING_DOCTORS = [
  {
    email: 'claudia.cortes@orthospinecenternicaragua.com',
    username: 'claudia.cortes@orthospinecenternicaragua.com',
    defaultPassword: process.env.DEFAULT_DOCTOR_PASSWORD || 'OrthoSpine2026!',
    fullName: 'Dra. Claudia Lucía Cortés Raudes',
    specialties: 'Especialista en Fisiatría y Rehabilitación\nMedicina Física y Rehabilitación',
    employeeCode: 'LEGACY-01',
    phone: '22524048',
    specialtyCode: '01',
    templateType: 'MEDICO_PERSONALIZADO',
    role: 'medico'
  }
];

async function ensureFirebaseUser(adminAuth, doc) {
  if (!adminAuth) return null;
  try {
    const existing = await adminAuth.getUserByEmail(doc.email);
    if (!existing.emailVerified || existing.disabled) {
      await adminAuth.updateUser(existing.uid, {
        emailVerified: true,
        disabled: false,
        displayName: existing.displayName || doc.fullName
      });
    }
    return existing.uid;
  } catch (err) {
    if (err?.code === 'auth/user-not-found') {
      const created = await adminAuth.createUser({
        email: doc.email,
        password: doc.defaultPassword,
        displayName: doc.fullName,
        emailVerified: true,
        disabled: false
      });
      console.log(`[Seed] Cuenta Firebase Auth creada para ${doc.fullName} (${doc.email})`);
      return created.uid;
    }
    throw err;
  }
}

async function main() {
  console.log('[Seed] Aplicando migración SQL de pacientes y plantillas...');
  const sql = readFileSync(MIGRATION_PATH, 'utf8');
  await query(sql);
  console.log('[Seed] ✓ Migración SQL aplicada.');

  const clinic = await one('select id, code, name from public.clinics order by created_at asc limit 1');
  if (!clinic) {
    throw new Error('No se encontró ninguna clínica en public.clinics');
  }

  const adminAuth = await getFirebaseAdminAuth();

  // Asegurar emailVerified en médicos ya existentes en public.users
  const existingUsers = await many(
    'select id, firebase_uid, email, full_name, role from public.users where is_active = true'
  );
  for (const u of existingUsers) {
    if (adminAuth && u.firebase_uid) {
      try {
        const fb = await adminAuth.getUser(u.firebase_uid);
        if (!fb.emailVerified) {
          await adminAuth.updateUser(u.firebase_uid, { emailVerified: true });
        }
      } catch {}
    }
  }

  for (const doc of PENDING_DOCTORS) {
    const firebaseUid = await ensureFirebaseUser(adminAuth, doc);

    let userRow = await one(
      `select id, firebase_uid from public.users
       where clinic_id = $1
         and (lower(coalesce(email, '')) = lower($2) or lower(username) = lower($3) or lower(full_name) like '%claudia%cortes%')
       limit 1`,
      [clinic.id, doc.email, doc.username]
    );

    if (!userRow) {
      const inserted = await one(
        `insert into public.users (
           id, clinic_id, firebase_uid, username, email, full_name, role, permissions, is_active, must_change_password, created_at, updated_at
         ) values ($1, $2, $3, $4, $5, $6, $7, '{}'::jsonb, true, false, now(), now())
         returning id, firebase_uid`,
        [randomUUID(), clinic.id, firebaseUid, doc.username, doc.email, doc.fullName, doc.role]
      );
      userRow = inserted;
      console.log(`[Seed] Usuario creado en public.users: ${doc.fullName}`);
    } else {
      await query(
        `update public.users
         set firebase_uid = coalesce($2, firebase_uid),
             email = coalesce(email, $3),
             full_name = $4,
             is_active = true,
             must_change_password = false,
             updated_at = now()
         where id = $1`,
        [userRow.id, firebaseUid, doc.email, doc.fullName]
      );
    }

    const existingProf = await one(
      `select id from public.professionals
       where clinic_id = $1 and (user_id = $2 or employee_code = $3 or lower(full_name) like '%claudia%cortes%')
       limit 1`,
      [clinic.id, userRow.id, doc.employeeCode]
    );

    let professionalId = existingProf?.id;
    if (!professionalId) {
      const insertedProf = await one(
        `insert into public.professionals (
           id, clinic_id, user_id, employee_code, full_name, phone, email, is_active, metadata, created_at, updated_at
         ) values ($1, $2, $3, $4, $5, $6, $7, true, '{}'::jsonb, now(), now())
         returning id`,
        [randomUUID(), clinic.id, userRow.id, doc.employeeCode, doc.fullName, doc.phone, doc.email]
      );
      professionalId = insertedProf.id;
      console.log(`[Seed] Profesional creado en public.professionals: ${doc.fullName}`);
    } else {
      await query(
        `update public.professionals
         set user_id = $2,
             full_name = $3,
             phone = coalesce(phone, $4),
             email = coalesce(email, $5),
             is_active = true,
             updated_at = now()
         where id = $1`,
        [professionalId, userRow.id, doc.fullName, doc.phone, doc.email]
      );
    }

    const existingProfile = await one(
      `select id from public.user_profiles where user_id = $1 limit 1`,
      [userRow.id]
    );

    if (!existingProfile) {
      await query(
        `insert into public.user_profiles (
           id, clinic_id, user_id, firebase_uid, full_name, specialties, template_type, created_at, updated_at
         ) values ($1, $2, $3, $4, $5, $6, $7, now(), now())`,
        [
          randomUUID(),
          clinic.id,
          userRow.id,
          firebaseUid || userRow.firebase_uid,
          doc.fullName,
          doc.specialties,
          doc.templateType
        ]
      );
      console.log(`[Seed] Perfil de impresión creado en public.user_profiles: ${doc.fullName}`);
    } else {
      await query(
        `update public.user_profiles
         set firebase_uid = coalesce($2, firebase_uid),
             full_name = $3,
             specialties = case when btrim(specialties) = '' then $4 else specialties end,
             template_type = case when template_type = 'GENERICA_MEDICO' then $5 else template_type end,
             updated_at = now()
         where id = $1`,
        [existingProfile.id, firebaseUid || userRow.firebase_uid, doc.fullName, doc.specialties, doc.templateType]
      );
    }
  }

  const finalProfiles = await many(
    `select up.full_name, up.specialties, up.template_type, u.email, u.role, u.is_active
     from public.user_profiles up
     join public.users u on u.id = up.user_id
     order by up.created_at asc`
  );
  console.log('[Seed] ✓ Directorio activo de médicos:');
  console.table(finalProfiles);

  const referredCount = await one(
    `select count(*)::int as total_with_referred,
            count(*) filter (where occupation is not null and btrim(occupation) <> '')::int as total_with_profession
     from public.patients
     where deleted_at is null`
  );
  console.log('[Seed] ✓ Pacientes con datos migrados verificados:', referredCount);
}

main()
  .catch((err) => {
    console.error('[Seed] Error:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDatabase();
  });
