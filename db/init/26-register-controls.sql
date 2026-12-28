-- Check the locked balance inside the existing checkout, including repeated
-- lines, packs and shared ingredients. Never rewrite historical deficits.
DO $migration$
DECLARE
  fn text := pg_get_functiondef('public.process_pos_checkout(jsonb)'::regprocedure);
  before_item text := $a$FOR UPDATE;

      IF FOUND THEN
        IF v_biz.costing_method = 'fifo' THEN$a$;
  before_component text := $a$FOR UPDATE;

        IF FOUND THEN
          IF v_biz.costing_method = 'fifo' THEN$a$;
BEGIN
  IF strpos(fn,'Stok produk tidak cukup')=0 THEN
    IF strpos(fn,'QRIS_MDR_OVERRIDE')=0 OR array_length(string_to_array(fn,before_item),1)<>2
       OR array_length(string_to_array(fn,before_component),1)<>2 THEN
      RAISE EXCEPTION 'Periksa versi checkout SQL 25.';
    END IF;
    fn := replace(fn,before_item,replace(before_item,'IF FOUND THEN',$a$IF NOT FOUND OR v_base_qty <= 0 OR v_inv.qty_on_hand < v_base_qty THEN
        RAISE EXCEPTION 'Stok produk tidak cukup untuk %. Periksa jumlah dan satuan.', v_prod.name;
      END IF;
      IF FOUND THEN$a$));
    fn := replace(fn,before_component,replace(before_component,'IF FOUND THEN',$a$IF NOT FOUND OR v_need_qty <= 0 OR v_inv.qty_on_hand < v_need_qty THEN
          RAISE EXCEPTION 'Stok bahan tidak cukup untuk %.', v_prod.name;
        END IF;
        IF FOUND THEN$a$));
    EXECUTE fn;
  END IF;
END $migration$;

ALTER TABLE public.cashier_shifts ADD COLUMN IF NOT EXISTS variance_resolution jsonb;

-- One final decision per shift. Reviewing a shortage suspends payroll deductions.
CREATE OR REPLACE FUNCTION public.resolve_shift_variance(
  biz uuid, target uuid, decision text, reason text, expected numeric
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  actor uuid := public.current_app_user_id();
  who text;
  sh public.cashier_shifts%ROWTYPE;
  drawer public.financial_accounts%ROWTYPE;
  entry_id uuid;
  delta numeric;
  result jsonb;
BEGIN
  SELECT role::text INTO who FROM public.staff_memberships
    WHERE business_id=biz AND user_id=actor AND is_active AND role IN ('owner','co_owner_finance') FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Akses penyesuaian ditolak.'; END IF;
  SELECT * INTO sh FROM public.cashier_shifts
    WHERE business_id=biz AND id=target AND status='closed' AND cash_variance<>0 FOR UPDATE;
  IF NOT FOUND OR sh.cash_variance IS DISTINCT FROM expected THEN
    RAISE EXCEPTION 'Periksa kembali shift dan selisih kas.';
  END IF;
  IF sh.variance_resolution IS NOT NULL AND sh.variance_resolution->>'action' <> 'review' THEN
    RAISE EXCEPTION 'Selisih shift sudah diselesaikan.';
  END IF;
  IF decision IS NULL OR reason IS NULL OR length(trim(reason)) NOT BETWEEN 3 AND 240
    OR NOT (decision IN ('review','recount')
      OR (expected>0 AND decision IN ('return','keep'))
      OR (expected<0 AND decision IN ('repay','absorb','payroll'))) THEN
    RAISE EXCEPTION 'Periksa tindakan dan alasan penyelesaian.';
  END IF;

  IF decision IN ('return','repay','recount') THEN
    IF NOT EXISTS (SELECT FROM public.journal_entries WHERE business_id=biz AND outlet_id=sh.outlet_id
         AND reference_type='shift_variance' AND reference_id=target) THEN
      RAISE EXCEPTION 'Jurnal penutupan tidak ditemukan. Periksa pembukuan.';
    END IF;
    SELECT * INTO drawer FROM public.financial_accounts
      WHERE business_id=biz AND outlet_id=sh.outlet_id AND account_type='cash_drawer'
        AND is_active AND coa_code='1101' ORDER BY created_at,id LIMIT 1 FOR UPDATE;
    delta := -expected;
    IF NOT FOUND OR (delta<0 AND drawer.current_balance+delta<0) THEN
      RAISE EXCEPTION 'Kas laci cabang tidak tersedia atau saldo tidak cukup.';
    END IF;
    INSERT INTO public.journal_entries(business_id,outlet_id,entry_date,reference_type,reference_id,description,created_by)
      VALUES(biz,sh.outlet_id,(statement_timestamp() AT TIME ZONE 'Asia/Jakarta')::date,
        'shift_resolution',target,'Penyelesaian selisih kas · '||trim(reason),actor) RETURNING id INTO entry_id;
    UPDATE public.financial_accounts SET current_balance=current_balance+delta WHERE id=drawer.id;
    -- track_drawer_posting accounts for the movement on the open shift, if any.
    INSERT INTO public.journal_lines(business_id,journal_entry_id,account_code,debit,credit,financial_account_id)
      VALUES(biz,entry_id,'1101',greatest(delta,0),greatest(-delta,0),drawer.id),
            (biz,entry_id,CASE WHEN expected>0 THEN '4201' ELSE '6108' END,greatest(-delta,0),greatest(delta,0),NULL);
  END IF;
  result := jsonb_build_object('action',decision,'reason',trim(reason),'actor',actor,
    'at',statement_timestamp(),'journal_id',entry_id,'amount',expected);
  UPDATE public.cashier_shifts SET variance_resolution=result,
    variance_waived=CASE WHEN expected<0 THEN decision<>'payroll' ELSE variance_waived END
    WHERE id=target;
  INSERT INTO public.audit_logs(business_id,actor_id,actor_role,action,entity_name,entity_id,old_data,new_data)
    VALUES(biz,actor,who,'SHIFT_VARIANCE_RESOLUTION','cashier_shifts',target::text,
      jsonb_build_object('resolution',sh.variance_resolution,'waived',sh.variance_waived),result);
  RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.resolve_shift_variance(uuid,uuid,text,text,numeric) FROM PUBLIC;
DO $grant$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='lumapos_app') THEN
    GRANT EXECUTE ON FUNCTION public.resolve_shift_variance(uuid,uuid,text,text,numeric) TO lumapos_app;
  END IF;
END $grant$;

-- Older clients must not re-enable a deduction after cash was repaid.
CREATE OR REPLACE FUNCTION public.protect_variance_resolution() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.variance_resolution IS NOT NULL AND
    (OLD.variance_resolution->>'action'<>'review' OR NEW.variance_resolution IS NOT DISTINCT FROM OLD.variance_resolution)
    AND (NEW.variance_waived IS DISTINCT FROM OLD.variance_waived OR NEW.variance_resolution IS DISTINCT FROM OLD.variance_resolution) THEN
    RAISE EXCEPTION 'Gunakan penyelesaian selisih kas untuk shift ini.';
  END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER protect_variance_resolution BEFORE UPDATE OF variance_waived,variance_resolution
ON public.cashier_shifts FOR EACH ROW EXECUTE FUNCTION public.protect_variance_resolution();
