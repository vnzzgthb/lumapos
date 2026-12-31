-- Run under the operator account. Aggregate flags only, with a bounded read-only snapshot.
BEGIN READ ONLY;
SET LOCAL statement_timeout = '15s';
WITH protected AS (
  SELECT count(*)=32 AND bool_and(relrowsecurity) AS ok
  FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind='r' AND relname IN (
    'app_users','businesses','outlets','staff_memberships','active_sessions','orders','order_payments',
    'products','inventory_balances','financial_accounts','journal_entries','journal_lines',
    'order_financial_metrics','cashier_shifts','audit_logs','platform_owner_whitelist',
    'platform_promo_preferences','platform_campaigns','platform_email_jobs','platform_tickets','platform_invoices','platform_billing_runs','platform_pricing','platform_snap','platform_signups','platform_challenges','platform_mail','auth_limits','auth_resets','auth_factors','auth_devices','security_events')
), privileges AS (
  SELECT NOT has_column_privilege('lumapos_app','public.app_users','password_hash','SELECT')
    AND NOT has_any_column_privilege('lumapos_app','public.platform_owner_whitelist','SELECT,UPDATE')
    AND NOT has_any_column_privilege('lumapos_app','public.platform_invoices','SELECT,INSERT,UPDATE')
    AND NOT has_any_column_privilege('lumapos_app','public.platform_snap','SELECT,INSERT,UPDATE')
    AND NOT has_any_column_privilege('lumapos_app','public.platform_pricing','SELECT,UPDATE')
    AND NOT has_any_column_privilege('lumapos_auth','public.platform_invoices','SELECT,INSERT,UPDATE')
    AND NOT has_any_column_privilege('lumapos_platform','public.orders','SELECT,INSERT,UPDATE')
    AND NOT has_any_column_privilege('lumapos_app','public.security_events','SELECT,INSERT,UPDATE')
    AND NOT has_any_column_privilege('lumapos_auth','public.security_events','SELECT,UPDATE')
    AND has_column_privilege('lumapos_auth','public.security_events','kind','INSERT')
    AND has_table_privilege('lumapos_platform','public.security_events','SELECT')
    AND NOT has_any_column_privilege('lumapos_platform','public.security_events','INSERT,UPDATE')
    AND NOT EXISTS (SELECT FROM (VALUES ('lumapos_app'),('lumapos_auth'),('lumapos_platform')) a(role_name)
      WHERE has_table_privilege(role_name::name,'public.security_events','DELETE,TRUNCATE,TRIGGER')
         OR has_function_privilege(role_name::name,'public.capture_security_event()','EXECUTE'))
    AND NOT EXISTS (SELECT FROM (VALUES ('lumapos_app'),('lumapos_auth')) a(role_name)
      WHERE has_any_column_privilege(role_name::name,'public.platform_tickets','SELECT,INSERT,UPDATE,REFERENCES')
         OR has_table_privilege(role_name::name,'public.platform_tickets','DELETE,TRUNCATE,TRIGGER'))
    AND has_table_privilege('lumapos_platform','public.platform_tickets','SELECT')
    AND has_table_privilege('lumapos_platform','public.platform_tickets','INSERT')
    AND NOT has_table_privilege('lumapos_platform','public.platform_tickets','DELETE,TRUNCATE,TRIGGER')
    AND NOT EXISTS (SELECT FROM pg_attribute a
      WHERE a.attrelid='public.platform_tickets'::regclass AND a.attnum>0 AND NOT a.attisdropped
        AND has_column_privilege('lumapos_platform',a.attrelid,a.attnum,'UPDATE')
          <> (a.attname IN ('version','state','updated_at','messages')))
    AND (SELECT count(*)=1 AND bool_and(polname='ticket_scope' AND polcmd='*'
        AND polroles=ARRAY['lumapos_platform'::regrole::oid] AND polqual IS NOT NULL)
      FROM pg_policy WHERE polrelid='public.platform_tickets'::regclass)
    AND NOT has_table_privilege('lumapos_app','public.audit_logs','UPDATE,DELETE,TRUNCATE')
    AND NOT has_table_privilege('lumapos_platform','public.platform_invoices','DELETE,TRUNCATE')
    AND NOT has_function_privilege('lumapos_app','public.issue_platform_invoices(text,uuid)','EXECUTE')
    AND NOT has_function_privilege('lumapos_app','public.provision_signup(uuid)','EXECUTE')
    AND NOT EXISTS (SELECT FROM (VALUES ('lumapos_app'),('lumapos_platform')) a(role_name)
      CROSS JOIN (VALUES ('auth_factors'),('auth_devices'),('auth_limits'),('auth_resets')) s(tbl)
      WHERE has_any_column_privilege(role_name::name,'public.'||tbl,'SELECT,INSERT,UPDATE')
         OR has_table_privilege(role_name::name,'public.'||tbl,'DELETE,TRUNCATE'))
    AND NOT EXISTS (SELECT FROM (VALUES ('lumapos_app'),('lumapos_auth')) t(role_name)
      CROSS JOIN (VALUES ('platform_signups'),('platform_challenges'),('platform_mail'),('platform_promo_preferences'),('platform_campaigns'),('platform_email_jobs')) r(tbl)
      WHERE has_any_column_privilege(role_name::name,'public.'||tbl,'SELECT,INSERT,UPDATE'))
    AND NOT EXISTS (SELECT FROM (VALUES ('platform_promo_preferences'),('platform_campaigns'),('platform_email_jobs')) r(tbl)
      WHERE NOT has_table_privilege('lumapos_platform','public.'||tbl,'SELECT')
         OR NOT has_table_privilege('lumapos_platform','public.'||tbl,'INSERT')
         OR NOT has_any_column_privilege('lumapos_platform','public.'||tbl,'UPDATE')
         OR has_table_privilege('lumapos_platform','public.'||tbl,'DELETE,TRUNCATE,TRIGGER'))
    AND NOT EXISTS (
      SELECT FROM pg_proc WHERE pronamespace='public'::regnamespace
        AND proname IN ('provision_signup','platform_counts','remove_staff_membership','retire_tenant','advance_kds_status',
          'set_shift_variance_waived','post_stock_receipt','journal_stock_receipt','channel_exchange',
          'guard_closed_month','guard_payment_shift','guard_pending_payment','payment_scope','pos_catalog_json',
          'resolve_shift_variance','issue_platform_invoices','owner_subscription')
        AND has_function_privilege('lumapos_auth',oid,'EXECUTE')
    )
    AND has_function_privilege('lumapos_platform','public.issue_platform_invoices(text,uuid)','EXECUTE')
    AND has_function_privilege('lumapos_app','public.owner_subscription(uuid)','EXECUTE') AS ok
)
SELECT protected.ok AS rls, privileges.ok AS grants_ok,
  EXISTS (SELECT FROM public.platform_billing_runs WHERE source='worker'
    AND completed_at BETWEEN now()-interval '90 minutes' AND now()) AS worker_recent,
  NOT EXISTS (
    SELECT FROM public.platform_invoices i JOIN public.platform_owner_whitelist w ON i.license_id=w.id
    WHERE i.status='open' AND (w.deleted_at IS NOT NULL OR w.status<>'active'
      OR i.due_at IS DISTINCT FROM w.expires_at OR (i.pricing_snapshot IS NULL AND
      (NOT w.billing_enabled OR i.amount IS DISTINCT FROM w.billing_amount OR i.days IS DISTINCT FROM w.billing_days)) OR i.plan_name IS DISTINCT FROM w.plan_name)
  ) AND NOT EXISTS (SELECT FROM public.platform_snap WHERE state='review' AND reviewed_at IS NULL) AS billing_ok
FROM protected,privileges;
COMMIT;
