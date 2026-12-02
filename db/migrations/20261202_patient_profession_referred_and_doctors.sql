-- Migración: Profesión y "Quién lo refirió" en pacientes + plantillas e inclusión de doctores pendientes
BEGIN;

-- 1. Campo "Quién lo refirió" en public.patients y retrocompatibilidad con datos migrados (metadata->>'referral')
ALTER TABLE public.patients
  ADD COLUMN IF NOT EXISTS referred_by text;

UPDATE public.patients
SET referred_by = nullif(btrim(coalesce(metadata->>'referral', metadata->>'legacyReference')), '')
WHERE (referred_by IS NULL OR btrim(referred_by) = '')
  AND coalesce(nullif(btrim(metadata->>'referral'), ''), nullif(btrim(metadata->>'legacyReference'), '')) IS NOT NULL;

-- 2. Actualizar índice/texto de búsqueda para incluir profesión (occupation) y quién lo refirió (referred_by)
DO $$
DECLARE
  generated_state text;
BEGIN
  SELECT is_generated
    INTO generated_state
    FROM information_schema.columns
   WHERE table_schema = 'public'
     AND table_name = 'patients'
     AND column_name = 'search_text';

  IF generated_state = 'NEVER' THEN
    EXECUTE $function$
      CREATE OR REPLACE FUNCTION public.sync_patient_search_text()
      RETURNS trigger
      LANGUAGE plpgsql
      AS $body$
      BEGIN
        NEW.search_text := lower(public.immutable_unaccent(
          concat_ws(' ', NEW.full_name, NEW.occupation, NEW.referred_by, NEW.document_number, NEW.record_number)
        ));
        RETURN NEW;
      END;
      $body$
    $function$;

    EXECUTE 'DROP TRIGGER IF EXISTS patients_search_text_insert ON public.patients';
    EXECUTE 'DROP TRIGGER IF EXISTS patients_search_text_update ON public.patients';
    EXECUTE $trigger$
      CREATE TRIGGER patients_search_text_insert
      BEFORE INSERT ON public.patients
      FOR EACH ROW EXECUTE FUNCTION public.sync_patient_search_text()
    $trigger$;
    EXECUTE $trigger$
      CREATE TRIGGER patients_search_text_update
      BEFORE UPDATE OF full_name, occupation, referred_by, document_number, record_number ON public.patients
      FOR EACH ROW EXECUTE FUNCTION public.sync_patient_search_text()
    $trigger$;

    UPDATE public.patients
       SET search_text = lower(public.immutable_unaccent(
         concat_ws(' ', full_name, occupation, referred_by, document_number, record_number)
       ))
     WHERE search_text IS DISTINCT FROM lower(public.immutable_unaccent(
       concat_ws(' ', full_name, occupation, referred_by, document_number, record_number)
     ));
  END IF;
END;
$$;

-- 3. Asegurar plantillas de impresión en public.user_profiles (ORTHO_SPINE_GENERICA por defecto)
ALTER TABLE public.user_profiles
  DROP CONSTRAINT IF EXISTS user_profiles_template_type_check;

UPDATE public.user_profiles
SET template_type = 'PRINCIPAL_DRX'
WHERE (lower(full_name) LIKE '%jhaxel%' OR lower(full_name) LIKE '%ameed%');

UPDATE public.user_profiles
SET
  full_name = CASE
    WHEN upper(btrim(full_name)) = 'CARLOS REMIGIO LIRA SALAZAR' THEN 'Dr. Carlos Remigio Lira Salazar'
    ELSE full_name
  END,
  specialties = CASE
    WHEN upper(btrim(specialties)) = 'MEDICO GENERAL' THEN 'Médico General'
    ELSE specialties
  END,
  template_type = 'MEDICO_PERSONALIZADO',
  updated_at = now()
WHERE template_type = 'GENERICA_MEDICO'
  AND NOT (lower(full_name) LIKE '%jhaxel%' OR lower(full_name) LIKE '%ameed%');

ALTER TABLE public.user_profiles
  ALTER COLUMN template_type SET DEFAULT 'ORTHO_SPINE_GENERICA';

UPDATE public.clinics
SET name = 'Ortho Spine Center', updated_at = now()
WHERE lower(btrim(name)) IN ('clínica', 'clinica', 'clínica principal');

COMMIT;
