-- Optional. A DBA provisions a dedicated login named lumapos_auth first.
-- Never grant this role to the runtime role in DATABASE_URL.
BEGIN;
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='lumapos_auth' AND rolcanlogin
      AND NOT rolsuper AND NOT rolbypassrls AND NOT rolcreaterole AND NOT rolcreatedb) THEN
    RAISE EXCEPTION 'Siapkan role login lumapos_auth khusus tanpa hak admin.';
  END IF;
END $$;

GRANT USAGE ON SCHEMA public TO lumapos_auth;
GRANT SELECT(id,email,full_name,password_hash,must_change_password,failed_login_attempts,locked_until),
      UPDATE(password_hash,must_change_password,failed_login_attempts,locked_until,last_login_at,updated_at)
  ON public.app_users TO lumapos_auth;
GRANT SELECT(id,business_id,user_id,outlet_id,role,is_active,pin_hash,pin_failed_attempts,pin_locked_until,created_at),
      UPDATE(pin_hash,pin_failed_attempts,pin_locked_until,updated_at)
  ON public.staff_memberships TO lumapos_auth;
GRANT SELECT(id,owner_user_id,store_code) ON public.businesses TO lumapos_auth;
GRANT SELECT(email,user_id,status,max_staff,max_outlets,expires_at) ON public.platform_owner_whitelist TO lumapos_auth;
GRANT SELECT(id,user_id,is_revoked), UPDATE(is_revoked,revoked_at),
      INSERT(business_id,user_id,outlet_id,device_fingerprint,device_name,ip_address,user_agent)
  ON public.active_sessions TO lumapos_auth;
GRANT INSERT(business_id,actor_id,actor_role,action,entity_name,entity_id,ip_address,new_data)
  ON public.audit_logs TO lumapos_auth;
GRANT USAGE ON SEQUENCE public.audit_logs_id_seq TO lumapos_auth;

-- RLS is still enabled. Limit each policy to the dedicated login and command.
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['app_users','businesses','platform_owner_whitelist','active_sessions'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS identity_read ON public.%I',t);
    EXECUTE format('CREATE POLICY identity_read ON public.%I FOR SELECT TO lumapos_auth USING (true)',t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['app_users','active_sessions'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS identity_update ON public.%I',t);
    EXECUTE format('CREATE POLICY identity_update ON public.%I FOR UPDATE TO lumapos_auth USING (true) WITH CHECK (true)',t);
  END LOOP;
END $$;
DROP POLICY IF EXISTS identity_read ON public.staff_memberships;
CREATE POLICY identity_read ON public.staff_memberships FOR SELECT TO lumapos_auth
  USING (user_id=public.current_app_user_id());
DROP POLICY IF EXISTS identity_update ON public.staff_memberships;
CREATE POLICY identity_update ON public.staff_memberships FOR UPDATE TO lumapos_auth
  USING (user_id=public.current_app_user_id()) WITH CHECK (user_id=public.current_app_user_id());
DROP POLICY IF EXISTS identity_session ON public.active_sessions;
CREATE POLICY identity_session ON public.active_sessions FOR INSERT TO lumapos_auth WITH CHECK (true);
DROP POLICY IF EXISTS identity_audit ON public.audit_logs;
CREATE POLICY identity_audit ON public.audit_logs FOR INSERT TO lumapos_auth
  WITH CHECK (action IN ('STAFF_LOGIN_SUCCESS','STAFF_LOGIN_LOCKOUT'));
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
 IF to_regclass('public.security_events') IS NOT NULL THEN
   GRANT SELECT(business_id,outlet_id) ON public.active_sessions TO lumapos_auth;
   DROP POLICY IF EXISTS monitor_write ON public.security_events;
   CREATE POLICY monitor_write ON public.security_events FOR INSERT TO lumapos_auth
     WITH CHECK (kind IN ('limit_login','limit_recovery','limit_account','confirm_failed'));
   GRANT INSERT(kind) ON public.security_events TO lumapos_auth;
 END IF;
END $account$;
COMMIT;
