-- Existing void workflow remains separate. Manual cash and destructive POS actions
-- are executed under the owner's identity, in the same transaction as the decision.
BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE public.held_orders ADD COLUMN IF NOT EXISTS archived_at timestamptz;
ALTER TABLE public.approval_requests DROP CONSTRAINT IF EXISTS approval_requests_request_type_check;
ALTER TABLE public.approval_requests ADD CONSTRAINT approval_requests_request_type_check
  CHECK (request_type IN ('void_order','refund_order','high_discount','stock_opname','price_override',
    'shift_cash','delete_table','clear_table','cancel_job','delete_held_order'));

-- Retain the existing journal, expense, drawer and vault posting logic.
DO $migration$
DECLARE
  cash_sql text := pg_get_functiondef('public.record_shift_cash_log(uuid,uuid,uuid,text,text,numeric,text,text)'::regprocedure);
  void_sql text := pg_get_functiondef('public.approve_void_refund(uuid,text,text)'::regprocedure);
  old_role text := $q$v_role NOT IN ('owner', 'co_owner_finance', 'outlet_manager', 'cashier')$q$;
  old_shift text := $q$AND cashier_id = public.current_app_user_id() AND status = 'open'$q$;
  guard text := $q$  IF p_decision = 'approved' AND v_req.request_type NOT IN ('void_order','refund_order') THEN
    RAISE EXCEPTION 'Jenis permintaan ini bukan pembatalan transaksi.';
  END IF;
$q$;
BEGIN
  IF strpos(cash_sql,'v_role IS DISTINCT FROM ''owner''') = 0 THEN
    IF strpos(cash_sql,old_role)=0 OR strpos(cash_sql,old_shift)=0 THEN
      RAISE EXCEPTION 'Periksa versi fungsi mutasi kas Tahap 2.';
    END IF;
    EXECUTE replace(replace(cash_sql,old_role,'v_role IS DISTINCT FROM ''owner'''),
      old_shift,'AND status = ''open''');
  END IF;
  IF strpos(void_sql,guard)=0 THEN
    IF strpos(void_sql,'  IF v_req.status = ''expired'' THEN')=0 THEN
      RAISE EXCEPTION 'Terapkan migrasi 09 terlebih dahulu.';
    END IF;
    EXECUTE replace(void_sql,'  IF v_req.status = ''expired'' THEN',guard || '  IF v_req.status = ''expired'' THEN');
  END IF;
END;
$migration$;

CREATE OR REPLACE FUNCTION public.pos_approval(
  b uuid, kind text, target uuid, reason_text text, details jsonb,
  request_id uuid DEFAULT NULL, decision text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
  actor uuid := public.current_app_user_id();
  actor_role text := public.get_staff_role(b);
  requester uuid := actor;
  req public.approval_requests%ROWTYPE;
  branch uuid;
  label text;
  version text;
  held_id uuid;
  result_id uuid;
  amount numeric(18,2);
  snapshot jsonb;
BEGIN
  IF actor_role IS NULL OR actor_role NOT IN ('owner','cashier','outlet_manager') THEN
    RAISE EXCEPTION 'Peran tidak diizinkan mengajukan tindakan POS.';
  END IF;
  IF request_id IS NOT NULL THEN
    IF actor_role <> 'owner' OR decision IS NULL OR decision NOT IN ('approved','rejected') THEN
      RAISE EXCEPTION 'Hanya Admin Utama yang dapat memutuskan pengajuan.';
    END IF;
    SELECT * INTO req FROM public.approval_requests a
      WHERE a.id=request_id AND a.business_id=b FOR UPDATE;
    IF NOT FOUND OR req.status NOT IN ('pending','expired') THEN
      RAISE EXCEPTION 'Pengajuan tidak ditemukan atau sudah diproses.';
    END IF;
    IF req.request_type IN ('void_order','refund_order') THEN
      RETURN public.approve_void_refund(req.id,decision,reason_text);
    END IF;
    IF req.status='expired' OR req.expires_at <= clock_timestamp() THEN
      UPDATE public.approval_requests SET status='expired',decided_at=expires_at,
        decision_notes='Kedaluwarsa otomatis' WHERE id=req.id AND status='pending';
      RETURN jsonb_build_object('status','expired','request_id',req.id);
    END IF;
    IF decision='rejected' THEN
      UPDATE public.approval_requests SET status='rejected',decided_at=clock_timestamp(),
        decision_notes=reason_text,decided_by=actor WHERE id=req.id;
      RETURN jsonb_build_object('status','rejected','request_id',req.id);
    END IF;
    kind:=req.request_type;
    target:=req.reference_id;
    requester:=req.requested_by;
    details:=req.payload;
  ELSIF decision IS NOT NULL OR NULLIF(trim(reason_text),'') IS NULL THEN
    RAISE EXCEPTION 'Alasan pengajuan wajib diisi.';
  END IF;

  -- Lock and revalidate the same resource on submission and execution.
  CASE kind
  WHEN 'shift_cash' THEN
    amount:=(details->>'amount')::numeric(18,2);
    IF amount IS NULL OR amount<=0 OR COALESCE(details->>'logType','') NOT IN ('cash_in','cash_drop','petty_cash_out') THEN
      RAISE EXCEPTION 'Jenis dan nominal kas wajib valid.';
    END IF;
    SELECT outlet_id, CASE details->>'logType' WHEN 'cash_in' THEN 'Kas masuk'
        WHEN 'cash_drop' THEN 'Setor laci' ELSE 'Kas keluar' END, id::text
      INTO branch,label,version FROM public.cashier_shifts
      WHERE business_id=b AND id=target AND status='open' AND cashier_id=requester FOR UPDATE;
  WHEN 'clear_table','delete_table' THEN
    SELECT outlet_id,'Meja '||table_number,active_held_order_id,xmin::text
      INTO branch,label,held_id,version FROM public.outlet_tables
      WHERE business_id=b AND id=target AND
        ((kind='delete_table' AND status='available' AND active_held_order_id IS NULL) OR
         (kind='clear_table' AND status<>'available')) FOR UPDATE;
    IF held_id IS NOT NULL THEN
      SELECT version||':'||xmin::text, estimated_total INTO version,amount
        FROM public.held_orders WHERE business_id=b AND outlet_id=branch AND id=held_id
        AND table_id=target AND archived_at IS NULL FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'Pesanan meja berubah.'; END IF;
    END IF;
  WHEN 'cancel_job' THEN
    SELECT outlet_id,job_number||' · '||object_label,xmin::text INTO branch,label,version
      FROM public.service_job_orders WHERE business_id=b AND id=target AND order_id IS NULL
        AND status IN ('queued','in_progress') FOR UPDATE;
  WHEN 'delete_held_order' THEN
    SELECT outlet_id,h.label,xmin::text,estimated_total INTO branch,label,version,amount
      FROM public.held_orders h WHERE business_id=b AND id=target AND table_id IS NULL
        AND archived_at IS NULL AND (cashier_id=requester OR actor_role='owner') FOR UPDATE;
    held_id:=target;
  ELSE RAISE EXCEPTION 'Jenis pengajuan belum didukung.';
  END CASE;
  IF branch IS NULL OR NOT public.outlet_in_scope(b,branch) OR
     NOT EXISTS (SELECT 1 FROM public.staff_memberships m WHERE m.user_id=requester AND m.business_id=b
        AND m.is_active AND (m.role='owner' OR (m.role IN ('cashier','outlet_manager') AND m.outlet_id=branch))) THEN
    RAISE EXCEPTION 'Data tidak tersedia, status berubah, atau cabang tidak sesuai.';
  END IF;
  IF request_id IS NULL THEN
    IF EXISTS (SELECT 1 FROM public.approval_requests a WHERE a.business_id=b AND a.outlet_id=branch
        AND a.reference_id=target AND a.request_type=kind AND a.status='pending' AND a.expires_at>clock_timestamp()) THEN
      RAISE EXCEPTION 'Pengajuan untuk data ini masih menunggu Admin Utama.';
    END IF;
    snapshot:=jsonb_build_object('label',label,'version',version,'amount',amount);
    IF kind='shift_cash' THEN
      snapshot:=snapshot||jsonb_build_object('logType',details->>'logType','coa',details->>'coa','receipt',details->>'receipt');
    END IF;
    INSERT INTO public.approval_requests(business_id,outlet_id,request_type,reference_id,payload,reason,requested_by)
      VALUES(b,branch,kind,target,snapshot,reason_text,actor) RETURNING * INTO req;
    IF actor_role<>'owner' THEN
      RETURN jsonb_build_object('status','pending','request_id',req.id,'expires_at',req.expires_at);
    END IF;
  ELSIF branch<>req.outlet_id OR version IS DISTINCT FROM (req.payload->>'version') THEN
    RAISE EXCEPTION 'Data berubah sejak pengajuan. Tolak dan ajukan ulang.';
  END IF;

  IF req.expires_at <= clock_timestamp() THEN
    UPDATE public.approval_requests SET status='expired',decided_at=expires_at,
      decision_notes='Kedaluwarsa otomatis' WHERE id=req.id;
    RETURN jsonb_build_object('status','expired','request_id',req.id);
  END IF;
  IF kind='shift_cash' THEN
    SELECT id INTO result_id FROM public.record_shift_cash_log(b,branch,target,details->>'logType',
      details->>'coa',amount,req.reason,details->>'receipt');
  ELSIF kind='delete_table' THEN
    DELETE FROM public.outlet_tables WHERE id=target AND business_id=b AND outlet_id=branch;
  ELSIF kind='clear_table' THEN
    UPDATE public.outlet_tables SET status='available',active_held_order_id=NULL
      WHERE id=target AND business_id=b AND outlet_id=branch;
  ELSIF kind='cancel_job' THEN
    UPDATE public.service_job_orders SET status='cancelled' WHERE id=target AND business_id=b AND outlet_id=branch;
  END IF;
  IF held_id IS NOT NULL THEN
    UPDATE public.held_orders SET archived_at=clock_timestamp() WHERE id=held_id AND business_id=b AND outlet_id=branch;
  END IF;
  UPDATE public.approval_requests SET status='approved',decided_by=actor,decided_at=clock_timestamp(),
    decision_notes=CASE WHEN request_id IS NOT NULL THEN reason_text END,
    payload=payload||jsonb_build_object('result_id',COALESCE(result_id,target)) WHERE id=req.id;
  RETURN jsonb_build_object('request_id',req.id,'status','approved','id',COALESCE(result_id,target));
END;
$$;

CREATE OR REPLACE FUNCTION public.audit_approval_status() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF TG_OP='UPDATE' AND NEW.status=OLD.status THEN RETURN NEW; END IF;
  INSERT INTO public.audit_logs(business_id,actor_id,actor_role,action,entity_name,entity_id,new_data)
  VALUES(NEW.business_id,CASE WHEN NEW.status<>'expired' THEN public.current_app_user_id() END,
    CASE WHEN NEW.status='expired' THEN 'system' ELSE public.get_staff_role(NEW.business_id)::text END,
    'APPROVAL_'||upper(NEW.status::text),'approval_requests',NEW.id::text,
    jsonb_build_object('outlet_id',NEW.outlet_id,'type',NEW.request_type,'reference_id',NEW.reference_id,
      'requested_by',NEW.requested_by,'decided_by',NEW.decided_by,'status',NEW.status,
      'amount',NEW.payload->'amount','result_id',NEW.payload->'result_id'));
  RETURN NEW;
END;
$$;
CREATE OR REPLACE TRIGGER audit_approval_status AFTER INSERT OR UPDATE OF status ON public.approval_requests
FOR EACH ROW EXECUTE FUNCTION public.audit_approval_status();
COMMIT;
