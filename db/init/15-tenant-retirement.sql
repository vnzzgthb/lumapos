-- Additive and safe to repeat on fresh installations. Keep the suspended
-- licence for any business: a missing licence can grant legacy access.
ALTER TABLE public.platform_owner_whitelist
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz,
  ADD COLUMN IF NOT EXISTS deleted_by_email text;
ALTER TABLE public.platform_owner_whitelist DROP CONSTRAINT IF EXISTS retired_requires_suspension;
ALTER TABLE public.platform_owner_whitelist ADD CONSTRAINT retired_requires_suspension
  CHECK (deleted_at IS NULL OR (status = 'suspended' AND deleted_by_email IS NOT NULL));

-- The platform role need not read operational shifts, approvals or staff.
CREATE OR REPLACE FUNCTION public.retire_tenant(licence uuid, expected_email text, business uuid, actor text)
RETURNS TABLE(result text, revoked uuid[])
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE
  w public.platform_owner_whitelist%ROWTYPE;
  u uuid;
BEGIN
  SELECT * INTO w FROM public.platform_owner_whitelist
    WHERE id=licence AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND OR lower(w.email) IS DISTINCT FROM lower(expected_email)
     OR nullif(trim(actor),'') IS NULL OR lower(w.email)=lower(actor) THEN
    RETURN QUERY SELECT 'stale', NULL::uuid[];
    RETURN;
  END IF;

  -- Reject conflicting identities, changed ownership and shared logins.
  SELECT id INTO u FROM public.app_users WHERE lower(email)=lower(w.email) FOR UPDATE;
  IF (w.user_id IS NOT NULL AND w.user_id IS DISTINCT FROM u)
     OR EXISTS (SELECT FROM public.app_users WHERE lower(email)=lower(w.email) AND id<>u)
     OR EXISTS (SELECT FROM public.platform_owner_whitelist WHERE id<>w.id AND (user_id=u OR lower(email)=lower(w.email)))
     OR EXISTS (SELECT FROM public.businesses WHERE owner_user_id=u AND id IS DISTINCT FROM business)
     OR EXISTS (SELECT FROM public.staff_memberships WHERE user_id=u AND business_id IS DISTINCT FROM business) THEN
    RETURN QUERY SELECT 'linked', NULL::uuid[];
    RETURN;
  END IF;

  IF business IS NULL THEN
    DELETE FROM public.platform_owner_whitelist WHERE id=w.id;
    DELETE FROM public.app_users WHERE id=u;
    RETURN QUERY SELECT 'deleted', NULL::uuid[];
    RETURN;
  END IF;

  PERFORM 1 FROM public.businesses WHERE id=business AND owner_user_id=u FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'stale', NULL::uuid[];
    RETURN;
  END IF;
  IF EXISTS (SELECT FROM public.cashier_shifts WHERE business_id=business AND status='open')
     OR EXISTS (SELECT FROM public.approval_requests WHERE business_id=business
                  AND status='pending' AND expires_at>statement_timestamp()) THEN
    RETURN QUERY SELECT 'busy', NULL::uuid[];
    RETURN;
  END IF;

  UPDATE public.platform_owner_whitelist
    SET status='suspended', deleted_at=now(), deleted_by_email=actor, updated_at=now()
    WHERE id=w.id;
  RETURN QUERY WITH closed AS (
    UPDATE public.active_sessions SET is_revoked=true, revoked_at=now()
      WHERE business_id=business AND NOT is_revoked RETURNING id
  ) SELECT 'archived'::text, array_agg(id) FROM closed;
END $$;
REVOKE ALL ON FUNCTION public.retire_tenant(uuid,text,uuid,text) FROM PUBLIC;
DO $grant$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='lumapos_platform') THEN
    GRANT EXECUTE ON FUNCTION public.retire_tenant(uuid,text,uuid,text) TO lumapos_platform;
  END IF;
END $grant$;
