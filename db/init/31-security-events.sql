-- No credentials, addresses, free text or customer identifiers in the security feed.
CREATE TABLE IF NOT EXISTS public.security_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 kind text NOT NULL CHECK (kind IN ('limit_login','limit_recovery','limit_account','confirm_failed',
   'factor_enabled','factor_disabled','recovery_used','admin_login','admin_revoked',
   'tenant_status','tenant_retired','tenant_license','password_changed'))
);
CREATE INDEX IF NOT EXISTS security_recent ON public.security_events(occurred_at DESC,id);
ALTER TABLE public.security_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.security_events FROM PUBLIC;

-- Committed changes only. The trigger owner writes events on behalf of restricted roles.
CREATE OR REPLACE FUNCTION public.capture_security_event() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE event_kind text;
BEGIN
 IF TG_TABLE_SCHEMA <> 'public' THEN RETURN NULL; END IF;
 CASE TG_TABLE_NAME
 WHEN 'auth_factors' THEN
   IF NEW.secret IS DISTINCT FROM OLD.secret THEN
     event_kind:=CASE WHEN NEW.secret IS NULL THEN 'factor_disabled' ELSE 'factor_enabled' END;
   ELSIF cardinality(NEW.recovery)<cardinality(OLD.recovery) THEN event_kind:='recovery_used';
   END IF;
 WHEN 'app_users' THEN
   IF NEW.password_hash IS DISTINCT FROM OLD.password_hash THEN event_kind:='password_changed'; END IF;
 WHEN 'auth_devices' THEN
   IF NEW.user_id='00000000-0000-0000-0000-000000000001' THEN
     IF TG_OP='INSERT' THEN event_kind:='admin_login';
     ELSIF NEW.revoked_at IS NOT NULL AND OLD.revoked_at IS NULL THEN event_kind:='admin_revoked';
     END IF;
   END IF;
 WHEN 'platform_owner_whitelist' THEN
   IF TG_OP='DELETE' THEN event_kind:='tenant_retired';
   ELSIF NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN event_kind:='tenant_retired';
   ELSIF NEW.status IS DISTINCT FROM OLD.status THEN event_kind:='tenant_status';
   ELSIF NEW.expires_at IS DISTINCT FROM OLD.expires_at THEN event_kind:='tenant_license';
   END IF;
 ELSE RETURN NULL;
 END CASE;
 IF event_kind IS NOT NULL THEN INSERT INTO public.security_events(kind) VALUES(event_kind); END IF;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.capture_security_event() FROM PUBLIC;
DROP TRIGGER IF EXISTS monitor_factor ON public.auth_factors;
CREATE TRIGGER monitor_factor AFTER UPDATE OF secret,recovery ON public.auth_factors
 FOR EACH ROW EXECUTE FUNCTION public.capture_security_event();
DROP TRIGGER IF EXISTS monitor_password ON public.app_users;
CREATE TRIGGER monitor_password AFTER UPDATE OF password_hash ON public.app_users
 FOR EACH ROW EXECUTE FUNCTION public.capture_security_event();
DROP TRIGGER IF EXISTS monitor_admin ON public.auth_devices;
CREATE TRIGGER monitor_admin AFTER INSERT OR UPDATE OF revoked_at ON public.auth_devices
 FOR EACH ROW EXECUTE FUNCTION public.capture_security_event();
DROP TRIGGER IF EXISTS monitor_tenant ON public.platform_owner_whitelist;
CREATE TRIGGER monitor_tenant AFTER DELETE OR UPDATE OF status,deleted_at,expires_at ON public.platform_owner_whitelist
 FOR EACH ROW EXECUTE FUNCTION public.capture_security_event();

DO $monitor$
BEGIN
 IF EXISTS (SELECT FROM pg_roles WHERE rolname='lumapos_auth') THEN
   GRANT SELECT(business_id,outlet_id) ON public.active_sessions TO lumapos_auth;
   DROP POLICY IF EXISTS monitor_write ON public.security_events;
   CREATE POLICY monitor_write ON public.security_events FOR INSERT TO lumapos_auth
     WITH CHECK (kind IN ('limit_login','limit_recovery','limit_account','confirm_failed'));
   GRANT INSERT(kind) ON public.security_events TO lumapos_auth;
 END IF;
 IF EXISTS (SELECT FROM pg_roles WHERE rolname='lumapos_platform') THEN
   DROP POLICY IF EXISTS monitor_read ON public.security_events;
   CREATE POLICY monitor_read ON public.security_events FOR SELECT TO lumapos_platform USING(true);
   GRANT SELECT ON public.security_events TO lumapos_platform;
 END IF;
END $monitor$;
