-- orders_select remains read-only. Only this transition can write the kitchen status.
CREATE OR REPLACE FUNCTION public.advance_kds_status(
  p_business_id uuid, p_outlet_id uuid, p_order_id uuid, p_next text
) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $kds$
DECLARE
  prior text;
BEGIN
  IF p_next IS NULL OR p_next NOT IN ('preparing', 'ready', 'served') THEN
    RETURN NULL;
  END IF;

  -- Check the live membership even for older clients that omit the selected outlet.
  SELECT COALESCE(o.kds_status, 'queued') INTO prior
  FROM public.orders o
  JOIN public.outlets a ON a.business_id = o.business_id AND a.id = o.outlet_id AND a.is_active
  WHERE o.id = p_order_id AND o.business_id = p_business_id
    AND (p_outlet_id IS NULL OR o.outlet_id = p_outlet_id)
    AND o.status = 'completed'
    AND o.order_type IN ('dine_in', 'takeaway', 'ojol', 'delivery')
    AND public.get_staff_role(o.business_id) IN ('owner','co_owner_finance','outlet_manager','cashier')
    AND public.outlet_in_scope(o.business_id, o.outlet_id)
  FOR UPDATE OF o;
  IF NOT FOUND THEN RETURN NULL; END IF;

  -- Bar and kitchen can both see a single ticket. Repeating the same step is harmless.
  IF prior = p_next THEN RETURN prior; END IF;
  IF NOT ((prior = 'queued' AND p_next = 'preparing')
       OR (prior = 'preparing' AND p_next = 'ready')
       OR (prior = 'ready' AND p_next = 'served')) THEN
    RETURN 'stale';
  END IF;

  UPDATE public.orders SET kds_status = p_next
  WHERE id = p_order_id AND business_id = p_business_id
  RETURNING kds_status INTO prior;
  RETURN prior;
END $kds$;

REVOKE ALL ON FUNCTION public.advance_kds_status(uuid,uuid,uuid,text) FROM PUBLIC;
DO $grant$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'lumapos_app') THEN
    GRANT EXECUTE ON FUNCTION public.advance_kds_status(uuid,uuid,uuid,text) TO lumapos_app;
  END IF;
END $grant$;
