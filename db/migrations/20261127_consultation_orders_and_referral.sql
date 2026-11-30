-- Migration: Add multiple orders (studies_list, prescriptions_list) and referral fields to consultations
ALTER TABLE public.consultations
  ADD COLUMN IF NOT EXISTS referral_specialty text,
  ADD COLUMN IF NOT EXISTS referral_note text,
  ADD COLUMN IF NOT EXISTS studies_list jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS prescriptions_list jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS referrals_list jsonb NOT NULL DEFAULT '[]'::jsonb;
