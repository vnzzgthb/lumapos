-- Restored copies only, after migrations and before runtime grants.
-- Dumps omit ACLs. Reapply the explicit restrictions in db/init and end all old sessions.
BEGIN;
REVOKE ALL ON public.order_fifo_allocations FROM PUBLIC;
REVOKE ALL ON FUNCTION public.platform_counts(uuid,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.remove_staff_membership(uuid,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.retire_tenant(uuid,text,uuid,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.advance_kds_status(uuid,uuid,uuid,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.set_shift_variance_waived(uuid,uuid,boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.post_stock_receipt(uuid,bigint,text,boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.journal_stock_receipt() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.channel_exchange(text,text,text,jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.guard_closed_month() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.guard_payment_shift() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.guard_pending_payment() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.payment_scope(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.pos_catalog_json(uuid,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.resolve_shift_variance(uuid,uuid,text,text,numeric) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.issue_platform_invoices(text,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.owner_subscription(uuid) FROM PUBLIC;
DO $restore$ BEGIN IF to_regprocedure('public.provision_signup(uuid)') IS NOT NULL THEN
REVOKE ALL ON FUNCTION public.provision_signup(uuid) FROM PUBLIC;
END IF; END $restore$;
UPDATE public.active_sessions SET is_revoked=true, revoked_at=now() WHERE NOT is_revoked;
DO $clear$ BEGIN IF to_regclass('public.auth_devices') IS NOT NULL THEN
REVOKE ALL ON FUNCTION public.clear_auth_reset() FROM PUBLIC;
REVOKE ALL ON public.auth_factors,public.auth_devices,public.auth_limits,public.auth_resets FROM PUBLIC;
 DELETE FROM public.auth_devices;
 DELETE FROM public.auth_resets;
 UPDATE public.auth_factors SET pending=NULL,pending_session=NULL,pending_until=NULL;
END IF; END $clear$;
DO $monitor$ BEGIN IF to_regclass('public.security_events') IS NOT NULL THEN
REVOKE ALL ON public.security_events FROM PUBLIC;
REVOKE ALL ON FUNCTION public.capture_security_event() FROM PUBLIC;
END IF; END $monitor$;
DO $tickets$ BEGIN IF to_regclass('public.platform_tickets') IS NOT NULL THEN
REVOKE ALL ON public.platform_tickets FROM PUBLIC;
END IF; END $tickets$;
DO $subscriber$ BEGIN
IF to_regclass('public.platform_email_jobs') IS NOT NULL THEN
REVOKE ALL ON public.platform_promo_preferences,public.platform_campaigns,public.platform_email_jobs FROM PUBLIC;
END IF; END $subscriber$;
COMMIT;
