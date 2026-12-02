-- Migration: Multi-Doctor Isolation and User Profiles
-- 1. Add doctor_id (stores Firebase Auth UID / doctor identifier) to patients, appointments, consultations
ALTER TABLE public.patients
  ADD COLUMN IF NOT EXISTS doctor_id text;

ALTER TABLE public.appointments
  ADD COLUMN IF NOT EXISTS doctor_id text;

ALTER TABLE public.consultations
  ADD COLUMN IF NOT EXISTS doctor_id text;

-- Create index for fast doctor-based queries
CREATE INDEX IF NOT EXISTS idx_patients_doctor_id ON public.patients(doctor_id);
CREATE INDEX IF NOT EXISTS idx_appointments_doctor_id ON public.appointments(doctor_id);
CREATE INDEX IF NOT EXISTS idx_consultations_doctor_id ON public.consultations(doctor_id);

-- 2. Create user_profiles table for clinical printing and doctor template configuration
CREATE TABLE IF NOT EXISTS public.user_profiles (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  clinic_id uuid NOT NULL REFERENCES public.clinics(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE UNIQUE,
  firebase_uid text UNIQUE,
  full_name text NOT NULL,
  specialties text NOT NULL DEFAULT '',
  template_type text NOT NULL DEFAULT 'ORTHO_SPINE_GENERICA' CHECK (template_type IN ('PRINCIPAL_DRX', 'MEDICO_PERSONALIZADO', 'ORTHO_SPINE_GENERICA', 'GENERICA_MEDICO')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_user_profiles_clinic_id ON public.user_profiles(clinic_id);
CREATE INDEX IF NOT EXISTS idx_user_profiles_firebase_uid ON public.user_profiles(firebase_uid);

-- 3. Seed Dr. Jhaxel Ameed García Rizo's profile with PRINCIPAL_DRX template
INSERT INTO public.user_profiles (clinic_id, user_id, firebase_uid, full_name, specialties, template_type)
SELECT
  u.clinic_id,
  u.id,
  u.firebase_uid,
  'Dr. Jhaxel Ameed García Rizo',
  'Cirujano de Columna Vertebral
Ortopedista y Traumatólogo
Cirugía Mínimamente Invasiva de Columna / Alta Especialidad en Cirugía de Columna Vertebral
(INR / MÉXICO, STANFORD UNIVERSITY, / UMASS MEMORIAL MEDICAL CENTER, USA)',
  'PRINCIPAL_DRX'
FROM public.users u
WHERE u.role = 'admin' OR lower(u.full_name) LIKE '%jhaxel%'
ORDER BY u.created_at ASC
LIMIT 1
ON CONFLICT (user_id) DO UPDATE
SET
  full_name = 'Dr. Jhaxel Ameed García Rizo',
  template_type = 'PRINCIPAL_DRX';

-- 4. Assign all existing patients, appointments, and consultations to the principal admin doctor
DO $$
DECLARE
  v_admin_uid text;
  v_admin_id uuid;
BEGIN
  SELECT coalesce(firebase_uid, id::text), id
  INTO v_admin_uid, v_admin_id
  FROM public.users
  WHERE role = 'admin' OR lower(full_name) LIKE '%jhaxel%'
  ORDER BY created_at ASC
  LIMIT 1;

  IF v_admin_uid IS NOT NULL THEN
    UPDATE public.patients
    SET doctor_id = v_admin_uid
    WHERE doctor_id IS NULL OR doctor_id = '';

    UPDATE public.appointments
    SET doctor_id = v_admin_uid
    WHERE doctor_id IS NULL OR doctor_id = '';

    UPDATE public.consultations
    SET doctor_id = v_admin_uid
    WHERE doctor_id IS NULL OR doctor_id = '';
  END IF;
END $$;
