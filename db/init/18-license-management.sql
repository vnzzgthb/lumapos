-- Existing licenses retain their status, expiry and quotas. Contact details
-- remain on the platform-only side of the column grants in auth-role.sql.
ALTER TABLE public.platform_owner_whitelist
  ADD COLUMN IF NOT EXISTS plan_name varchar(60),
  ADD COLUMN IF NOT EXISTS contact_phone varchar(24),
  ADD COLUMN IF NOT EXISTS license_history jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(license_history) = 'array' AND jsonb_array_length(license_history) <= 20);
