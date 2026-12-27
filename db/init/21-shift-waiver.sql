-- Waiving a payroll deduction does not reverse the closing variance or reopen the shift.
CREATE OR REPLACE FUNCTION public.set_shift_variance_waived(
  p_business_id uuid, p_shift_id uuid, p_waived boolean
) RETURNS TABLE (id uuid, cash_variance numeric, variance_waived boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $waiver$
DECLARE
  actor uuid := public.current_app_user_id();
  actor_role_name text;
  target public.cashier_shifts%ROWTYPE;
BEGIN
  SELECT m.role::text INTO actor_role_name
  FROM public.staff_memberships m
  WHERE m.business_id = p_business_id AND m.user_id = actor AND m.is_active
    AND m.role IN ('owner', 'co_owner_finance')
  FOR SHARE;
  IF NOT FOUND OR p_waived IS NULL THEN RETURN; END IF;

  SELECT s.* INTO target FROM public.cashier_shifts s
  WHERE s.id = p_shift_id AND s.business_id = p_business_id
    AND s.status = 'closed' AND s.cash_variance < 0
  FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;

  IF target.variance_waived IS DISTINCT FROM p_waived THEN
    UPDATE public.cashier_shifts s SET variance_waived = p_waived
    WHERE s.id = target.id AND s.business_id = p_business_id;

    INSERT INTO public.audit_logs
      (business_id, actor_id, actor_role, action, entity_name, entity_id, old_data, new_data)
    VALUES (p_business_id, actor, actor_role_name, 'SHIFT_VARIANCE_WAIVER_CHANGED',
      'cashier_shifts', target.id::text,
      jsonb_build_object('variance_waived', target.variance_waived),
      jsonb_build_object('variance_waived', p_waived, 'outlet_id', target.outlet_id,
                         'cashier_id', target.cashier_id, 'cash_variance', target.cash_variance));
  END IF;

  RETURN QUERY SELECT target.id, target.cash_variance, p_waived;
END $waiver$;

REVOKE ALL ON FUNCTION public.set_shift_variance_waived(uuid,uuid,boolean) FROM PUBLIC;
DO $grant$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'lumapos_app') THEN
    GRANT EXECUTE ON FUNCTION public.set_shift_variance_waived(uuid,uuid,boolean) TO lumapos_app;
  END IF;
END $grant$;
