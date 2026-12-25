-- Run after 01–12. Only new owner/PO journal lines carry this account link.
-- Checkout, POS installments, approved manual cash and closing variance already
-- have their own settlement paths and must never be counted a second time.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.journal_lines ADD COLUMN IF NOT EXISTS financial_account_id uuid
  REFERENCES public.financial_accounts(id);
ALTER TABLE public.shift_cash_logs ADD COLUMN IF NOT EXISTS journal_line_id uuid
  REFERENCES public.journal_lines(id);
CREATE UNIQUE INDEX IF NOT EXISTS shift_log_posting_once
  ON public.shift_cash_logs(journal_line_id) WHERE journal_line_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.track_drawer_posting() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog,public AS $$
DECLARE
  branch uuid;
  posting public.journal_entries%ROWTYPE;
  active uuid[];
BEGIN
  -- A tenant import supplies its own shift logs, including the original dates.
  IF current_setting('app.importing_shift_logs',true)='on'
    AND public.get_staff_role(NEW.business_id)='owner' THEN RETURN NEW; END IF;
  SELECT outlet_id INTO branch FROM public.financial_accounts
    WHERE id=NEW.financial_account_id AND business_id=NEW.business_id
      AND account_type='cash_drawer';
  IF NOT FOUND THEN RETURN NEW; END IF;
  SELECT * INTO posting FROM public.journal_entries
    WHERE id=NEW.journal_entry_id AND business_id=NEW.business_id AND outlet_id=branch;
  IF NOT FOUND OR posting.created_by IS DISTINCT FROM public.current_app_user_id()
    OR NOT public.outlet_in_scope(NEW.business_id,branch) THEN
    RAISE EXCEPTION 'Mutasi laci harus sesuai dengan cabang dan petugas jurnal.';
  END IF;

  -- The posting already owns an account lock. Never wait on a closing shift
  -- holding the other lock, and never guess which cashier handled the money.
  SELECT array_agg(id) INTO active FROM (
    SELECT id FROM public.cashier_shifts
    WHERE business_id=NEW.business_id AND outlet_id=branch AND status='open'
    ORDER BY id LIMIT 2 FOR UPDATE NOWAIT
  ) s;
  IF active IS NULL THEN RETURN NEW; END IF;
  IF cardinality(active)>1 THEN
    RAISE EXCEPTION 'Ada beberapa shift aktif di cabang ini. Gunakan rekening selain laci atau selesaikan shift lain dahulu.';
  END IF;
  IF posting.entry_date <> (statement_timestamp() AT TIME ZONE 'Asia/Jakarta')::date THEN
    RAISE EXCEPTION 'Saat shift aktif, mutasi laci harus memakai tanggal hari ini (WIB).';
  END IF;
  INSERT INTO public.shift_cash_logs
    (business_id,outlet_id,shift_id,log_type,category_coa_code,amount,notes,created_by,journal_line_id)
  VALUES (NEW.business_id,branch,active[1],
    CASE WHEN NEW.debit>0 THEN 'cash_in' WHEN posting.reference_type='transfer' THEN 'cash_drop' ELSE 'petty_cash_out' END,
    NULL,NEW.debit+NEW.credit,COALESCE(posting.description,posting.reference_type),posting.created_by,NEW.id);
  RETURN NEW;
EXCEPTION WHEN lock_not_available THEN
  RAISE EXCEPTION 'Shift sedang diproses. Coba lagi setelah transaksi selesai.';
END;
$$;
CREATE OR REPLACE TRIGGER track_drawer_posting
  AFTER INSERT ON public.journal_lines FOR EACH ROW
  WHEN (NEW.financial_account_id IS NOT NULL) EXECUTE FUNCTION public.track_drawer_posting();

-- Tag only the payment leg of a cash purchase. Credit POs have no account.
DO $migration$
DECLARE
  fn text := pg_get_functiondef('public.receive_purchase_order(uuid,numeric,uuid)'::regprocedure);
  original text := $old$INSERT INTO public.journal_lines (journal_entry_id, business_id, account_code, debit, credit) VALUES
    (v_journal_id, v_po.business_id, '1201', v_grand_total, 0.00),
    (v_journal_id, v_po.business_id, v_credit_coa, 0.00, v_grand_total);$old$;
  tagged text := $new$INSERT INTO public.journal_lines (journal_entry_id, business_id, account_code, debit, credit, financial_account_id) VALUES
    (v_journal_id, v_po.business_id, '1201', v_grand_total, 0.00, NULL),
    (v_journal_id, v_po.business_id, v_credit_coa, 0.00, v_grand_total, v_fin_acc.id);$new$;
BEGIN
  IF strpos(fn,tagged)=0 THEN
    IF strpos(fn,original)=0 THEN RAISE EXCEPTION 'Periksa versi receive_purchase_order pada migrasi 04.'; END IF;
    EXECUTE replace(fn,original,tagged);
  END IF;
END;
$migration$;

CREATE OR REPLACE FUNCTION public.check_shift_pending_cash() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog,public AS $$
BEGIN
  IF EXISTS (SELECT FROM public.approval_requests WHERE business_id=OLD.business_id
    AND outlet_id=OLD.outlet_id AND reference_id=OLD.id AND request_type='shift_cash'
    AND status='pending' AND expires_at>clock_timestamp()) THEN
    RAISE EXCEPTION 'Selesaikan pengajuan kas yang menunggu persetujuan Admin Utama sebelum menutup shift.';
  END IF;
  RETURN NEW;
END;
$$;
CREATE OR REPLACE TRIGGER check_shift_pending_cash
  BEFORE UPDATE OF status ON public.cashier_shifts FOR EACH ROW
  WHEN (OLD.status='open' AND NEW.status='closed') EXECUTE FUNCTION public.check_shift_pending_cash();

-- A cash void must serialize with blind closing, including a split tender.
CREATE OR REPLACE FUNCTION public.check_cash_void_shift() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog,public AS $$
BEGIN
  IF EXISTS (SELECT FROM public.order_payments WHERE order_id=NEW.id AND method='cash')
    OR NOT EXISTS (SELECT FROM public.order_payments WHERE order_id=NEW.id) THEN
    PERFORM 1 FROM public.cashier_shifts WHERE id=NEW.shift_id AND business_id=NEW.business_id
      AND outlet_id=NEW.outlet_id AND status='open' FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Shift sudah ditutup. Void tunai ditolak. Hubungi Admin Utama untuk rekonsiliasi.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE OR REPLACE TRIGGER check_cash_void_shift
  BEFORE UPDATE OF status ON public.orders FOR EACH ROW
  WHEN (OLD.status='completed' AND NEW.status='voided') EXECUTE FUNCTION public.check_cash_void_shift();
COMMIT;
