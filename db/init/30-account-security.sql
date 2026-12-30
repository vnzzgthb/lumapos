-- Authentication state is inaccessible to the store and billing roles.
CREATE TABLE IF NOT EXISTS public.auth_factors (
 user_id uuid PRIMARY KEY, secret text, last_step bigint, recovery text[] NOT NULL DEFAULT '{}',
 pending text, pending_session uuid, pending_until timestamptz
);
CREATE TABLE IF NOT EXISTS public.auth_devices (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, device_name text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), revoked_at timestamptz
);
CREATE INDEX IF NOT EXISTS auth_devices_user ON public.auth_devices(user_id,created_at);
CREATE TABLE IF NOT EXISTS public.auth_limits (
 bucket text PRIMARY KEY, hits integer NOT NULL, until_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS auth_limits_expiry ON public.auth_limits(until_at);
CREATE TABLE IF NOT EXISTS public.auth_resets (
 user_id uuid PRIMARY KEY REFERENCES public.app_users(id) ON DELETE CASCADE,
 digest text UNIQUE NOT NULL, until_at timestamptz NOT NULL
);
ALTER TABLE public.auth_factors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.auth_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.auth_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.auth_resets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.auth_factors,public.auth_devices,public.auth_limits,public.auth_resets FROM PUBLIC;
-- Password changes, including manual resets, invalidate outstanding recovery links.
CREATE OR REPLACE FUNCTION public.clear_auth_reset() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 DELETE FROM public.auth_resets WHERE user_id=NEW.id;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.clear_auth_reset() FROM PUBLIC;
DROP TRIGGER IF EXISTS invalidate_auth_reset ON public.app_users;
CREATE TRIGGER invalidate_auth_reset AFTER UPDATE OF password_hash,email ON public.app_users
 FOR EACH ROW EXECUTE FUNCTION public.clear_auth_reset();
DO $account$
DECLARE t text;
BEGIN
 IF to_regclass('public.auth_factors') IS NOT NULL AND EXISTS (SELECT FROM pg_roles WHERE rolname='lumapos_auth') THEN
   FOREACH t IN ARRAY ARRAY['auth_factors','auth_limits','auth_devices','auth_resets'] LOOP
     EXECUTE format('DROP POLICY IF EXISTS identity_private ON public.%I',t);
     EXECUTE format('CREATE POLICY identity_private ON public.%I TO lumapos_auth USING (true) WITH CHECK (true)',t);
     EXECUTE format('GRANT SELECT,INSERT,UPDATE,DELETE ON public.%I TO lumapos_auth',t);
   END LOOP;
   GRANT SELECT(device_name,created_at,revoked_at) ON public.active_sessions TO lumapos_auth;
   GRANT SELECT(is_email_verified) ON public.app_users TO lumapos_auth;
 END IF;
END $account$;
