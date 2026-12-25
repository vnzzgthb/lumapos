-- Apply after 08. Expiration is automatic, never a decision by a named employee.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.expire_due_approvals(p_business_id uuid, p_outlet_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  v_role text := public.get_staff_role(p_business_id);
BEGIN
  IF v_role IS NULL THEN
    RAISE EXCEPTION 'Akses usaha ditolak.';
  END IF;
  UPDATE public.approval_requests
     SET status = 'expired', decided_by = NULL, decided_at = expires_at,
         decision_notes = 'Kedaluwarsa otomatis'
   WHERE business_id = p_business_id AND (p_outlet_id IS NULL OR outlet_id = p_outlet_id)
     AND status = 'pending' AND expires_at <= statement_timestamp()
     AND (v_role IN ('owner','co_owner_finance') OR
          (requested_by = public.current_app_user_id() AND outlet_id = public.get_staff_outlet_id(p_business_id)));
END;
$$;

-- Keep the version 07 accounting and FIFO logic intact. Abort on an unexpected definition.
DO $migration$
DECLARE
  decision_sql text := pg_get_functiondef('public.approve_void_refund(uuid,text,text)'::regprocedure);
  dashboard_sql text := pg_get_functiondef('public.get_owner_dashboard_overview(uuid,uuid,date,date)'::regprocedure);
  old_check text := $old$  IF p_decision = 'approved' AND v_req.expires_at IS NOT NULL AND v_req.expires_at < NOW() THEN
    UPDATE public.approval_requests
    SET status = 'expired',
        decided_by = public.current_app_user_id(),
        decision_notes = COALESCE(p_notes, 'Kedaluwarsa otomatis'),
        decided_at = NOW()
    WHERE id = p_request_id;
    RAISE EXCEPTION 'Permintaan persetujuan sudah kedaluwarsa.';
  END IF;$old$;
  new_check text := $new$  IF v_req.status = 'expired' THEN
    RETURN jsonb_build_object('status', 'expired', 'request_id', p_request_id);
  END IF;
  -- Check wall time after the row lock, even if the transaction waited.
  IF v_req.expires_at <= clock_timestamp() THEN
    UPDATE public.approval_requests
       SET status = 'expired', decided_by = NULL, decided_at = expires_at,
           decision_notes = 'Kedaluwarsa otomatis'
     WHERE id = p_request_id;
    RETURN jsonb_build_object('status', 'expired', 'request_id', p_request_id);
  END IF;$new$;
  old_lock text := $old$WHERE id = p_request_id AND status = 'pending' FOR UPDATE;$old$;
  new_lock text := $new$WHERE id = p_request_id AND status IN ('pending','expired') FOR UPDATE;$new$;
  old_count text := $old$SELECT COUNT(*) FROM public.approval_requests
      WHERE business_id = p_business_id
        AND status = 'pending'$old$;
  new_count text := old_count || ' AND expires_at > statement_timestamp()';
BEGIN
  IF strpos(decision_sql,new_check) = 0 THEN
    IF strpos(decision_sql,old_check) = 0 OR strpos(decision_sql,old_lock) = 0 THEN
      RAISE EXCEPTION 'Definisi approve_void_refund berbeda dari migrasi 07.';
    END IF;
    EXECUTE replace(replace(decision_sql,old_check,new_check),old_lock,new_lock);
  END IF;
  IF strpos(dashboard_sql,new_count) = 0 THEN
    IF strpos(dashboard_sql,old_count) = 0 THEN
      RAISE EXCEPTION 'Definisi penghitung dashboard berbeda dari migrasi 07.';
    END IF;
    EXECUTE replace(dashboard_sql,old_count,new_count);
  END IF;
END;
$migration$;
COMMIT;
