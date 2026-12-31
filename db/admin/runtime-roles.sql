-- Run as schema owner, for three fresh, independent logins. Never grant ownership.
BEGIN;
DO $check$
DECLARE r record; n int:=0;
BEGIN
 FOR r IN SELECT * FROM pg_roles WHERE rolname IN ('lumapos_app','lumapos_auth','lumapos_platform') LOOP
   n:=n+1;
   IF NOT r.rolcanlogin OR r.rolsuper OR r.rolbypassrls OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication
      OR EXISTS (SELECT FROM pg_auth_members WHERE member=r.oid OR roleid=r.oid)
      OR EXISTS (SELECT FROM pg_class WHERE relowner=r.oid)
      OR EXISTS (SELECT FROM pg_database WHERE datdba=r.oid) THEN
     RAISE EXCEPTION 'Role runtime tidak terisolasi';
   END IF;
 END LOOP;
 IF n<>3 THEN RAISE EXCEPTION 'Perlu tiga role baru'; END IF;
END $check$;
GRANT USAGE ON SCHEMA public TO lumapos_app,lumapos_platform;
-- Only this release's RLS-protected tables, no defaults for future tables.
DO $grant$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY[
  'businesses','outlets','users_profile','staff_memberships','staff_invitations','active_sessions',
  'staff_payroll_adjustments','staff_commission_rules','staff_commissions','categories','units','products','product_variants',
  'product_uom_conversions','product_price_tiers','modifiers','recipes_bom','inventory_balances',
  'inventory_batches','stock_movements','suppliers','purchase_orders','po_items','stock_transfers',
  'stock_transfer_items','stock_opnames','stock_opname_items','cashier_shifts','shift_cash_logs',
  'outlet_tables','service_job_orders','held_orders','orders','order_items','order_payments',
  'refunds_voids','approval_requests','customers','loyalty_ledgers','promotions','vouchers',
  'chart_of_accounts','financial_accounts','journal_entries','journal_lines','expenses','fixed_assets',
  'ap_ar_ledgers','cart_cancellation_logs'
 ] LOOP
   IF NOT EXISTS (SELECT FROM pg_class WHERE relnamespace='public'::regnamespace AND relname=t AND relrowsecurity)
     THEN RAISE EXCEPTION 'RLS tidak aktif: %',t; END IF;
   EXECUTE format('GRANT SELECT,INSERT,UPDATE,DELETE ON public.%I TO lumapos_app',t);
 END LOOP;
END $grant$;
GRANT SELECT,INSERT ON public.audit_logs TO lumapos_app;
GRANT SELECT,INSERT ON public.order_financial_metrics TO lumapos_app;
GRANT USAGE ON SEQUENCE public.audit_logs_id_seq,public.cart_cancellation_logs_id_seq,public.stock_movements_id_seq,public.loyalty_ledgers_id_seq TO lumapos_app;
GRANT SELECT(id,full_name,email,last_login_at),
 UPDATE(password_hash,must_change_password,failed_login_attempts,locked_until,updated_at)
 ON public.app_users TO lumapos_app;
DROP POLICY IF EXISTS staff_identity ON public.app_users;
CREATE POLICY staff_identity ON public.app_users FOR SELECT TO lumapos_app USING (
 id=public.current_app_user_id() OR EXISTS (
 SELECT FROM public.staff_memberships m WHERE m.user_id=app_users.id AND
 public.get_staff_role(m.business_id) IN ('owner','co_owner_finance','outlet_manager')));
DROP POLICY IF EXISTS own_password ON public.app_users;
CREATE POLICY own_password ON public.app_users FOR UPDATE TO lumapos_app USING (id=public.current_app_user_id())
 WITH CHECK (id=public.current_app_user_id());
GRANT EXECUTE ON FUNCTION public.remove_staff_membership(uuid,uuid) TO lumapos_app;
ALTER TABLE public.platform_owner_whitelist ENABLE ROW LEVEL SECURITY;
-- Tenant administration, separate from both operational and auth connections.
GRANT SELECT(id,email,full_name,must_change_password,last_login_at),
 INSERT(email,full_name,password_hash,must_change_password,failed_login_attempts,locked_until,is_email_verified),
 UPDATE(password_hash,must_change_password,failed_login_attempts,locked_until,updated_at), DELETE
 ON public.app_users TO lumapos_platform;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.platform_owner_whitelist TO lumapos_platform;
GRANT SELECT(id,name,owner_user_id,store_code) ON public.businesses TO lumapos_platform;
GRANT SELECT(id,user_id,is_revoked),UPDATE(is_revoked,revoked_at) ON public.active_sessions TO lumapos_platform;
DO $identity$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['app_users','platform_owner_whitelist','businesses','active_sessions'] LOOP
  EXECUTE format('DROP POLICY IF EXISTS platform_identity ON public.%I',t);
  EXECUTE format('CREATE POLICY platform_identity ON public.%I TO lumapos_platform USING (true) WITH CHECK(true)',t);
 END LOOP;
END $identity$;
GRANT EXECUTE ON FUNCTION public.platform_counts(uuid,uuid) TO lumapos_platform;
DO $grant$
BEGIN
 IF to_regclass('public.native_qris') IS NOT NULL THEN
   GRANT SELECT,INSERT,UPDATE,DELETE ON public.native_qris TO lumapos_app;
 END IF;
 IF to_regprocedure('public.channel_exchange(text,text,text,jsonb)') IS NOT NULL THEN
   GRANT SELECT,INSERT,DELETE ON public.channel_links,public.period_closures TO lumapos_app;
   GRANT SELECT,UPDATE ON public.channel_orders TO lumapos_app;
   GRANT SELECT,INSERT,UPDATE ON public.payment_requests TO lumapos_app;
   GRANT EXECUTE ON FUNCTION public.pos_catalog_json(uuid,uuid) TO lumapos_app;
   GRANT EXECUTE ON FUNCTION public.payment_scope(uuid) TO lumapos_app;
   GRANT EXECUTE ON FUNCTION public.channel_exchange(text,text,text,jsonb) TO lumapos_app;
 END IF;
 IF to_regprocedure('public.post_stock_receipt(uuid,bigint,text,boolean)') IS NOT NULL THEN
   GRANT EXECUTE ON FUNCTION public.post_stock_receipt(uuid,bigint,text,boolean) TO lumapos_app;
   GRANT SELECT ON public.inventory_valued TO lumapos_app;
 END IF;
 IF to_regclass('public.platform_email_jobs') IS NOT NULL THEN
   DROP POLICY IF EXISTS mail_service ON public.platform_promo_preferences;
   CREATE POLICY mail_service ON public.platform_promo_preferences TO lumapos_platform USING (true) WITH CHECK (true);
   DROP POLICY IF EXISTS mail_service ON public.platform_campaigns;
   CREATE POLICY mail_service ON public.platform_campaigns TO lumapos_platform USING (true) WITH CHECK (true);
   DROP POLICY IF EXISTS mail_service ON public.platform_email_jobs;
   CREATE POLICY mail_service ON public.platform_email_jobs TO lumapos_platform USING (true) WITH CHECK (true);
   GRANT SELECT,INSERT,UPDATE(recipient,token,opted_in_at,opted_out_at) ON public.platform_promo_preferences TO lumapos_platform;
   GRANT SELECT,INSERT,UPDATE(cancelled_at) ON public.platform_campaigns TO lumapos_platform;
   GRANT SELECT,INSERT,UPDATE(state,retry_at,attempts,accepted_at) ON public.platform_email_jobs TO lumapos_platform;
 END IF;
 IF to_regclass('public.platform_tickets') IS NOT NULL THEN
   DROP POLICY IF EXISTS ticket_scope ON public.platform_tickets;
   CREATE POLICY ticket_scope ON public.platform_tickets TO lumapos_platform
     USING (current_setting('app.ticket_scope',true) IN ('admin',license_id::text));
   GRANT SELECT,INSERT,UPDATE(state,version,messages,updated_at) ON public.platform_tickets TO lumapos_platform;
 END IF;
 IF to_regclass('public.platform_signups') IS NOT NULL AND EXISTS(SELECT FROM pg_roles WHERE rolname='lumapos_platform') THEN
   DROP POLICY IF EXISTS signup_admin ON public.platform_signups;
   CREATE POLICY signup_admin ON public.platform_signups TO lumapos_platform USING(true) WITH CHECK(true);
   DROP POLICY IF EXISTS challenge_admin ON public.platform_challenges;
   CREATE POLICY challenge_admin ON public.platform_challenges TO lumapos_platform USING(true) WITH CHECK(true);
   DROP POLICY IF EXISTS mail_admin ON public.platform_mail;
   CREATE POLICY mail_admin ON public.platform_mail TO lumapos_platform USING(true) WITH CHECK(true);
   GRANT SELECT,INSERT,UPDATE,DELETE ON public.platform_challenges TO lumapos_platform;
   GRANT SELECT,INSERT,UPDATE(active,password_hash,email,full_name,shop,phone) ON public.platform_signups TO lumapos_platform;
   GRANT SELECT,INSERT,UPDATE ON public.platform_mail TO lumapos_platform;
   GRANT UPDATE(signup_open) ON public.platform_pricing TO lumapos_platform;
   GRANT UPDATE(qr_until,charge_ref,notifications,notified_at) ON public.platform_snap TO lumapos_platform;
   GRANT EXECUTE ON FUNCTION public.provision_signup(uuid) TO lumapos_platform;
 END IF;
 IF to_regclass('public.platform_snap') IS NOT NULL THEN
   DROP POLICY IF EXISTS pricing_admin ON public.platform_pricing;
   CREATE POLICY pricing_admin ON public.platform_pricing TO lumapos_platform USING(true) WITH CHECK(true);
   DROP POLICY IF EXISTS snap_admin ON public.platform_snap;
   CREATE POLICY snap_admin ON public.platform_snap TO lumapos_platform USING(true) WITH CHECK(true);
   GRANT SELECT, UPDATE(settings,revision,changed_at,changed_by) ON public.platform_pricing TO lumapos_platform;
   GRANT SELECT,INSERT,UPDATE(state,redirect_url,provider_ref,checked_at,review_note,reviewed_by,reviewed_at) ON public.platform_snap TO lumapos_platform;
 END IF;
 IF to_regclass('public.platform_invoices') IS NOT NULL THEN
    -- Backups omit ACLs. Restore the function boundaries before granting runtime access.
    REVOKE ALL ON FUNCTION public.owner_subscription(uuid),public.issue_platform_invoices(text,uuid) FROM PUBLIC;
    DROP POLICY IF EXISTS platform_bills ON public.platform_invoices;
    CREATE POLICY platform_bills ON public.platform_invoices TO lumapos_platform USING (true) WITH CHECK (true);
    DROP POLICY IF EXISTS platform_runs ON public.platform_billing_runs;
    CREATE POLICY platform_runs ON public.platform_billing_runs TO lumapos_platform USING (true) WITH CHECK (true);
    GRANT SELECT,INSERT ON public.platform_invoices TO lumapos_platform;
    GRANT UPDATE(status,closed_at,closed_by,payment_ref,void_reason,renewed_until) ON public.platform_invoices TO lumapos_platform;
    GRANT SELECT,INSERT,UPDATE ON public.platform_billing_runs TO lumapos_platform;
    GRANT EXECUTE ON FUNCTION public.issue_platform_invoices(text,uuid) TO lumapos_platform;
    GRANT EXECUTE ON FUNCTION public.owner_subscription(uuid) TO lumapos_app;
 END IF;
 IF to_regprocedure('public.resolve_shift_variance(uuid,uuid,text,text,numeric)') IS NOT NULL THEN
   GRANT EXECUTE ON FUNCTION public.resolve_shift_variance(uuid,uuid,text,text,numeric) TO lumapos_app;
 END IF;
 IF to_regprocedure('public.set_shift_variance_waived(uuid,uuid,boolean)') IS NOT NULL THEN
   GRANT EXECUTE ON FUNCTION public.set_shift_variance_waived(uuid,uuid,boolean) TO lumapos_app;
 END IF;
 IF to_regprocedure('public.advance_kds_status(uuid,uuid,uuid,text)') IS NOT NULL THEN
   GRANT EXECUTE ON FUNCTION public.advance_kds_status(uuid,uuid,uuid,text) TO lumapos_app;
 END IF;
 IF to_regprocedure('public.retire_tenant(uuid,text,uuid,text)') IS NOT NULL THEN
   GRANT EXECUTE ON FUNCTION public.retire_tenant(uuid,text,uuid,text) TO lumapos_platform;
 END IF;
 IF to_regclass('public.security_events') IS NOT NULL THEN
   DROP POLICY IF EXISTS monitor_read ON public.security_events;
   CREATE POLICY monitor_read ON public.security_events FOR SELECT TO lumapos_platform USING(true);
   GRANT SELECT ON public.security_events TO lumapos_platform;
 END IF;
END $grant$;
SET LOCAL ROLE lumapos_app;
DO $verify$
BEGIN
 IF (SELECT count(*) FROM pg_class WHERE relnamespace='public'::regnamespace AND row_security_active(oid)
     AND relname IN ('outlets','staff_memberships','orders','order_payments','financial_accounts','journal_entries',
                     'inventory_balances','purchase_orders','cashier_shifts','audit_logs'))<>10
    OR has_column_privilege(current_user,'public.app_users','password_hash','SELECT')
    OR has_function_privilege(current_user,'public.platform_counts(uuid,uuid)','EXECUTE')
    OR has_table_privilege(current_user,'public.platform_owner_whitelist','SELECT')
 THEN RAISE EXCEPTION 'Periksa isolasi role aplikasi'; END IF;
END $verify$;
RESET ROLE;
COMMIT;
