-- Migration: three print templates for clinical documents
-- PRINCIPAL_DRX         -> Dr. Jhaxel Ameed García Rizo (logo + name + DRX 9000 watermark)
-- MEDICO_PERSONALIZADO  -> Ortho Spine Center + logged-in doctor data (no DRX 9000)
-- ORTHO_SPINE_GENERICA  -> Ortho Spine Center base template (no doctor name, no DRX 9000)
--
-- Existing GENERICA_MEDICO profiles already printed the doctor's own data, so they
-- are migrated to MEDICO_PERSONALIZADO to preserve their printed information.

ALTER TABLE public.user_profiles
  DROP CONSTRAINT IF EXISTS user_profiles_template_type_check;

-- The principal admin always keeps the DRX 9000 template.
UPDATE public.user_profiles
SET template_type = 'PRINCIPAL_DRX'
WHERE template_type = 'GENERICA_MEDICO'
  AND (lower(full_name) LIKE '%jhaxel%' OR lower(full_name) LIKE '%ameed%');

UPDATE public.user_profiles
SET template_type = 'MEDICO_PERSONALIZADO'
WHERE template_type = 'GENERICA_MEDICO';

ALTER TABLE public.user_profiles
  ALTER COLUMN template_type SET DEFAULT 'ORTHO_SPINE_GENERICA';
