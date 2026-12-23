-- ============================================================================
-- LumaPOS SaaS Multi-Tenant Hardening Migration (Tahap 1 — Username/Password)
-- 1. Kolom password_hash, must_change_password, & lockout pada app_users
-- 2. Platform Owner Whitelist (Akun UMKM dibuat Super Admin + durasi/lifetime)
-- 3. Kode Toko Unik (store_code) pada businesses untuk login kasir anti-bentrok
-- 4. Penyusutan Aset Tetap terisolasi per business_id
-- ============================================================================

BEGIN;

-- 1. Password Owner & proteksi brute-force di app_users
ALTER TABLE public.app_users
  ADD COLUMN IF NOT EXISTS password_hash TEXT,
  ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS failed_login_attempts INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS locked_until TIMESTAMPTZ;

-- 2. Whitelist & Lisensi Pemilik UMKM (dikelola Super Admin / Pemilik Tools)
CREATE TABLE IF NOT EXISTS public.platform_owner_whitelist (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES public.app_users(id) ON DELETE SET NULL,
  email TEXT NOT NULL UNIQUE,
  business_label TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  max_outlets INTEGER NOT NULL DEFAULT 1 CHECK (max_outlets >= 1),
  max_staff INTEGER NOT NULL DEFAULT 3 CHECK (max_staff >= 1),
  expires_at TIMESTAMPTZ,
  notes TEXT,
  created_by_email TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.platform_owner_whitelist
  ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES public.app_users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_platform_owner_whitelist_email_lower
  ON public.platform_owner_whitelist (LOWER(email));

-- 3. Kode Toko Unik pada businesses untuk isolasi login kasir lintas UMKM
ALTER TABLE public.businesses
  ADD COLUMN IF NOT EXISTS store_code TEXT;

UPDATE public.businesses
SET store_code = UPPER(SUBSTRING(REPLACE(id::text, '-', ''), 1, 6))
WHERE store_code IS NULL OR BTRIM(store_code) = '';

CREATE UNIQUE INDEX IF NOT EXISTS idx_businesses_store_code_upper
  ON public.businesses (UPPER(store_code));

-- 3b. Foto QRIS statis & logo atas struk per cabang (opsional)
ALTER TABLE public.outlets
  ADD COLUMN IF NOT EXISTS qris_image_path TEXT,
  ADD COLUMN IF NOT EXISTS receipt_logo_path TEXT;

-- 4. RPC Penyusutan Aset Tetap terisolasi khusus 1 business_id (anti lintas tenant)
CREATE OR REPLACE FUNCTION public.run_monthly_asset_depreciation_for_business(
  p_business_id UUID,
  p_run_month DATE DEFAULT DATE_TRUNC('month', CURRENT_DATE)::DATE
)
RETURNS INTEGER AS $$
DECLARE
  v_run_month DATE := DATE_TRUNC('month', p_run_month)::DATE;
  v_asset public.fixed_assets%ROWTYPE;
  v_dep_amt NUMERIC(18,2);
  v_journal_id UUID;
  v_count INTEGER := 0;
BEGIN
  IF NOT public.is_owner_or_finance(p_business_id) THEN
    RAISE EXCEPTION 'AKSES DITOLAK: Penyusutan aset hanya untuk Owner/Finance usaha terkait.';
  END IF;

  FOR v_asset IN
    SELECT * FROM public.fixed_assets
    WHERE business_id = p_business_id
      AND status = 'active'
      AND (last_depreciated_month IS NULL OR last_depreciated_month < v_run_month)
      AND DATE_TRUNC('month', purchase_date)::DATE <= v_run_month
    FOR UPDATE
  LOOP
    v_dep_amt := LEAST(
      v_asset.monthly_depreciation,
      (v_asset.acquisition_cost - v_asset.salvage_value) - v_asset.accumulated_depreciation
    );
    IF v_dep_amt > 0 THEN
      INSERT INTO public.journal_entries
        (business_id, outlet_id, entry_date, reference_type, reference_id, description)
      VALUES
        (v_asset.business_id, v_asset.outlet_id, v_run_month, 'depreciation', v_asset.id, 'Penyusutan Bulanan: ' || v_asset.asset_name)
      RETURNING id INTO v_journal_id;

      INSERT INTO public.journal_lines (journal_entry_id, business_id, account_code, debit, credit)
      VALUES
        (v_journal_id, v_asset.business_id, '6106', v_dep_amt, 0.00),
        (v_journal_id, v_asset.business_id, '1309', 0.00, v_dep_amt);

      UPDATE public.fixed_assets
      SET accumulated_depreciation = accumulated_depreciation + v_dep_amt,
          last_depreciated_month = v_run_month,
          status = CASE
            WHEN (accumulated_depreciation + v_dep_amt) >= (acquisition_cost - salvage_value)
              THEN 'fully_depreciated'
            ELSE 'active'
          END
      WHERE id = v_asset.id;

      v_count := v_count + 1;
    END IF;
  END LOOP;
  RETURN v_count;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- 5. Fix PL/pgSQL trigger notify_lumapos_event() agar tidak membaca NEW.is_revoked pada tabel products/orders
CREATE OR REPLACE FUNCTION public.notify_lumapos_event()
RETURNS TRIGGER AS $$
DECLARE
  v_payload JSONB;
BEGIN
  IF TG_TABLE_NAME = 'orders' THEN
    v_payload := jsonb_build_object(
      'event', 'order_created',
      'business_id', NEW.business_id,
      'outlet_id', NEW.outlet_id,
      'order_id', NEW.id,
      'invoice_number', NEW.invoice_number,
      'net_amount', NEW.net_amount
    );
  ELSIF TG_TABLE_NAME = 'approval_requests' THEN
    v_payload := jsonb_build_object(
      'event', 'approval_updated',
      'business_id', NEW.business_id,
      'request_id', NEW.id,
      'status', NEW.status,
      'request_type', NEW.request_type
    );
  ELSIF TG_TABLE_NAME = 'active_sessions' THEN
    IF COALESCE(NEW.is_revoked, FALSE) = FALSE THEN
      RETURN NEW;
    END IF;
    v_payload := jsonb_build_object(
      'event', 'session_revoked',
      'business_id', NEW.business_id,
      'user_id', NEW.user_id,
      'session_id', NEW.id
    );
  ELSIF TG_TABLE_NAME = 'products' THEN
    v_payload := jsonb_build_object(
      'event', 'catalog_updated',
      'business_id', NEW.business_id,
      'product_id', NEW.id
    );
  ELSE
    RETURN NEW;
  END IF;

  PERFORM pg_notify('lumapos_events', v_payload::TEXT);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- 6 & 7. Hapus overload 3-argumen get_financial_statements agar tidak ambigu (versi kanonis 4-argumen ada di 01 & 03)
DROP FUNCTION IF EXISTS public.get_financial_statements(UUID, DATE, DATE);

COMMIT;

-- Tambahan kolom nama kampanye voucher CRM (Audit QA)
ALTER TABLE public.vouchers ADD COLUMN IF NOT EXISTS name VARCHAR(140);

-- ============================================================================
-- Paket 1 HR & Anti-Fraud Real-Time: Shift Waive, Potongan/Bonus, & SSE Triggers
-- ============================================================================
ALTER TABLE public.cashier_shifts
  ADD COLUMN IF NOT EXISTS variance_waived BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS public.staff_payroll_adjustments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  staff_membership_id UUID NOT NULL REFERENCES public.staff_memberships(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.app_users(id) ON DELETE CASCADE,
  period_month VARCHAR(7) NOT NULL,
  adjustment_type VARCHAR(20) NOT NULL CHECK (adjustment_type IN ('deduction', 'bonus', 'commission')),
  amount NUMERIC(18,2) NOT NULL CHECK (amount > 0),
  reason TEXT NOT NULL,
  created_by UUID REFERENCES public.app_users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_staff_payroll_adj_biz_month
  ON public.staff_payroll_adjustments (business_id, period_month, staff_membership_id);

ALTER TABLE public.staff_payroll_adjustments ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_staff_payroll_adjustments_tenant ON public.staff_payroll_adjustments;
CREATE POLICY rls_staff_payroll_adjustments_tenant ON public.staff_payroll_adjustments
  FOR ALL USING (public.is_business_member(business_id))
  WITH CHECK (public.is_business_member(business_id));

CREATE OR REPLACE FUNCTION public.notify_lumapos_event()
RETURNS TRIGGER AS $$
DECLARE
  v_payload JSONB;
BEGIN
  IF TG_TABLE_NAME = 'orders' THEN
    v_payload := jsonb_build_object(
      'event', 'order_created',
      'business_id', NEW.business_id,
      'outlet_id', NEW.outlet_id,
      'order_id', NEW.id,
      'invoice_number', NEW.invoice_number,
      'net_amount', NEW.net_amount
    );
  ELSIF TG_TABLE_NAME = 'approval_requests' THEN
    v_payload := jsonb_build_object(
      'event', 'approval_updated',
      'business_id', NEW.business_id,
      'request_id', NEW.id,
      'status', NEW.status,
      'request_type', NEW.request_type
    );
  ELSIF TG_TABLE_NAME = 'active_sessions' THEN
    IF COALESCE(NEW.is_revoked, FALSE) = FALSE THEN
      RETURN NEW;
    END IF;
    v_payload := jsonb_build_object(
      'event', 'session_revoked',
      'business_id', NEW.business_id,
      'user_id', NEW.user_id,
      'session_id', NEW.id
    );
  ELSIF TG_TABLE_NAME = 'products' THEN
    v_payload := jsonb_build_object(
      'event', 'catalog_updated',
      'business_id', NEW.business_id,
      'product_id', NEW.id
    );
  ELSIF TG_TABLE_NAME = 'cashier_shifts' THEN
    v_payload := jsonb_build_object(
      'event', 'shift_updated',
      'business_id', NEW.business_id,
      'outlet_id', NEW.outlet_id,
      'shift_id', NEW.id,
      'cashier_id', NEW.cashier_id,
      'status', NEW.status,
      'cash_variance', NEW.cash_variance
    );
  ELSIF TG_TABLE_NAME = 'shift_cash_logs' THEN
    v_payload := jsonb_build_object(
      'event', 'cash_log_created',
      'business_id', NEW.business_id,
      'outlet_id', NEW.outlet_id,
      'log_id', NEW.id,
      'log_type', NEW.log_type,
      'amount', NEW.amount,
      'notes', NEW.notes
    );
  ELSIF TG_TABLE_NAME = 'cart_cancellation_logs' THEN
    v_payload := jsonb_build_object(
      'event', 'cart_cancel_logged',
      'business_id', NEW.business_id,
      'outlet_id', NEW.outlet_id,
      'product_name', NEW.product_name_snapshot,
      'cancelled_value', NEW.cancelled_value
    );
  ELSE
    RETURN NEW;
  END IF;

  PERFORM pg_notify('lumapos_events', v_payload::TEXT);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_notify_shifts ON public.cashier_shifts;
CREATE TRIGGER trg_notify_shifts
  AFTER INSERT OR UPDATE ON public.cashier_shifts
  FOR EACH ROW EXECUTE FUNCTION public.notify_lumapos_event();

DROP TRIGGER IF EXISTS trg_notify_cash_logs ON public.shift_cash_logs;
CREATE TRIGGER trg_notify_cash_logs
  AFTER INSERT ON public.shift_cash_logs
  FOR EACH ROW EXECUTE FUNCTION public.notify_lumapos_event();

DROP TRIGGER IF EXISTS trg_notify_cart_cancels ON public.cart_cancellation_logs;
CREATE TRIGGER trg_notify_cart_cancels
  AFTER INSERT ON public.cart_cancellation_logs
  FOR EACH ROW EXECUTE FUNCTION public.notify_lumapos_event();

-- ============================================================================
-- Paket 2: Aturan Telat Shift per Cabang & Sync 2 Arah SSE (Vouchers/Outlets/Tables)
-- ============================================================================
ALTER TABLE public.outlets
  ADD COLUMN IF NOT EXISTS shift_start_time VARCHAR(5),
  ADD COLUMN IF NOT EXISTS late_tolerance_minutes INTEGER NOT NULL DEFAULT 15,
  ADD COLUMN IF NOT EXISTS late_penalty_amount NUMERIC(18,2) NOT NULL DEFAULT 0.00;

CREATE OR REPLACE FUNCTION public.notify_lumapos_event()
RETURNS TRIGGER AS $$
DECLARE
  v_payload JSONB;
BEGIN
  IF TG_TABLE_NAME = 'orders' THEN
    v_payload := jsonb_build_object(
      'event', 'order_created',
      'business_id', NEW.business_id,
      'outlet_id', NEW.outlet_id,
      'order_id', NEW.id,
      'invoice_number', NEW.invoice_number,
      'net_amount', NEW.net_amount
    );
  ELSIF TG_TABLE_NAME = 'approval_requests' THEN
    v_payload := jsonb_build_object(
      'event', 'approval_updated',
      'business_id', NEW.business_id,
      'request_id', NEW.id,
      'status', NEW.status,
      'request_type', NEW.request_type
    );
  ELSIF TG_TABLE_NAME = 'active_sessions' THEN
    IF COALESCE(NEW.is_revoked, FALSE) = FALSE THEN
      RETURN NEW;
    END IF;
    v_payload := jsonb_build_object(
      'event', 'session_revoked',
      'business_id', NEW.business_id,
      'user_id', NEW.user_id,
      'session_id', NEW.id
    );
  ELSIF TG_TABLE_NAME = 'products' THEN
    v_payload := jsonb_build_object(
      'event', 'catalog_updated',
      'business_id', NEW.business_id,
      'product_id', NEW.id
    );
  ELSIF TG_TABLE_NAME = 'cashier_shifts' THEN
    v_payload := jsonb_build_object(
      'event', 'shift_updated',
      'business_id', NEW.business_id,
      'outlet_id', NEW.outlet_id,
      'shift_id', NEW.id,
      'cashier_id', NEW.cashier_id,
      'status', NEW.status,
      'cash_variance', NEW.cash_variance
    );
  ELSIF TG_TABLE_NAME = 'shift_cash_logs' THEN
    v_payload := jsonb_build_object(
      'event', 'cash_log_created',
      'business_id', NEW.business_id,
      'outlet_id', NEW.outlet_id,
      'log_id', NEW.id,
      'log_type', NEW.log_type,
      'amount', NEW.amount,
      'notes', NEW.notes
    );
  ELSIF TG_TABLE_NAME = 'cart_cancellation_logs' THEN
    v_payload := jsonb_build_object(
      'event', 'cart_cancel_logged',
      'business_id', NEW.business_id,
      'outlet_id', NEW.outlet_id,
      'product_name', NEW.product_name_snapshot,
      'cancelled_value', NEW.cancelled_value
    );
  ELSIF TG_TABLE_NAME IN ('vouchers', 'outlets', 'outlet_tables', 'customers') THEN
    v_payload := jsonb_build_object(
      'event', 'ops_updated',
      'business_id', COALESCE(NEW.business_id, OLD.business_id),
      'entity', TG_TABLE_NAME
    );
  ELSE
    RETURN COALESCE(NEW, OLD);
  END IF;

  PERFORM pg_notify('lumapos_events', v_payload::TEXT);
  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_notify_vouchers ON public.vouchers;
CREATE TRIGGER trg_notify_vouchers
  AFTER INSERT OR UPDATE OR DELETE ON public.vouchers
  FOR EACH ROW EXECUTE FUNCTION public.notify_lumapos_event();

DROP TRIGGER IF EXISTS trg_notify_outlets ON public.outlets;
CREATE TRIGGER trg_notify_outlets
  AFTER UPDATE ON public.outlets
  FOR EACH ROW EXECUTE FUNCTION public.notify_lumapos_event();

DROP TRIGGER IF EXISTS trg_notify_outlet_tables ON public.outlet_tables;
CREATE TRIGGER trg_notify_outlet_tables
  AFTER INSERT OR UPDATE OR DELETE ON public.outlet_tables
  FOR EACH ROW EXECUTE FUNCTION public.notify_lumapos_event();

DROP TRIGGER IF EXISTS trg_notify_customers ON public.customers;
CREATE TRIGGER trg_notify_customers
  AFTER INSERT OR UPDATE OR DELETE ON public.customers
  FOR EACH ROW EXECUTE FUNCTION public.notify_lumapos_event();

-- ============================================================================
-- Aturan MDR QRIS UMKM: Batas Minimal Transaksi Kena MDR (misal > Rp 500.000)
-- ============================================================================
ALTER TABLE public.financial_accounts
  ADD COLUMN IF NOT EXISTS mdr_min_amount NUMERIC(18,2) NOT NULL DEFAULT 0.00;

-- 6. Strict Multi-Branch Financial Isolation Backfill (Idempoten)
-- Ikat akun keuangan, biaya, & jurnal lama yang outlet_id-nya masih NULL ke cabang utama pertama
UPDATE public.financial_accounts fa
SET outlet_id = (
  SELECT o.id FROM public.outlets o
  WHERE o.business_id = fa.business_id
  ORDER BY o.created_at ASC
  LIMIT 1
)
WHERE fa.outlet_id IS NULL;

UPDATE public.expenses e
SET outlet_id = COALESCE(
  (SELECT fa.outlet_id FROM public.financial_accounts fa WHERE fa.id = e.financial_account_id),
  (SELECT o.id FROM public.outlets o WHERE o.business_id = e.business_id ORDER BY o.created_at ASC LIMIT 1)
)
WHERE e.outlet_id IS NULL;

UPDATE public.journal_entries je
SET outlet_id = (
  SELECT o.id FROM public.outlets o
  WHERE o.business_id = je.business_id
  ORDER BY o.created_at ASC
  LIMIT 1
)
WHERE je.outlet_id IS NULL;

-- Pastikan setiap cabang aktif minimal memiliki Kas Laci & Rekening Bank sendiri
INSERT INTO public.financial_accounts (business_id, outlet_id, coa_code, name, account_type, current_balance, card_gradient_variant)
SELECT o.business_id, o.id, '1101', 'Kas Laci - ' || o.name, 'cash_drawer', 0.00, 'lavender_orchid'
FROM public.outlets o
WHERE NOT EXISTS (
  SELECT 1 FROM public.financial_accounts fa
  WHERE fa.business_id = o.business_id AND fa.outlet_id = o.id AND fa.account_type = 'cash_drawer'
);

INSERT INTO public.financial_accounts (business_id, outlet_id, coa_code, name, account_type, current_balance, card_gradient_variant)
SELECT o.business_id, o.id, '1103', 'Rekening Bank - ' || o.name, 'bank', 0.00, 'periwinkle_lavender'
FROM public.outlets o
WHERE NOT EXISTS (
  SELECT 1 FROM public.financial_accounts fa
  WHERE fa.business_id = o.business_id AND fa.outlet_id = o.id AND fa.account_type = 'bank'
);

-- 7. Izinkan 1 user (mis. Owner) membuka 1 shift aktif per cabang (bukan 1 global lintas cabang)
DROP INDEX IF EXISTS public.idx_single_open_shift_per_cashier;
CREATE UNIQUE INDEX idx_single_open_shift_per_cashier
  ON public.cashier_shifts (cashier_id, outlet_id)
  WHERE status = 'open';

-- 8. RPC Mutasi Kas Shift (Petty Cash Keluar / Cash Drop / Kas Masuk) -> Sinkron Saldo Kas Laci + Brankas + Jurnal + Expenses
CREATE OR REPLACE FUNCTION public.record_shift_cash_log(
  p_business_id UUID,
  p_outlet_id UUID,
  p_shift_id UUID,
  p_log_type TEXT,
  p_category_coa_code TEXT,
  p_amount NUMERIC(18,2),
  p_notes TEXT,
  p_receipt_photo_path TEXT DEFAULT NULL
)
RETURNS public.shift_cash_logs AS $$
DECLARE
  v_role public.staff_role;
  v_shift public.cashier_shifts%ROWTYPE;
  v_drawer public.financial_accounts%ROWTYPE;
  v_vault public.financial_accounts%ROWTYPE;
  v_log public.shift_cash_logs%ROWTYPE;
  v_coa TEXT := COALESCE(NULLIF(TRIM(p_category_coa_code), ''), '6103');
  v_journal_id UUID;
BEGIN
  v_role := public.get_staff_role(p_business_id);
  IF v_role NOT IN ('owner', 'co_owner_finance', 'outlet_manager', 'cashier') THEN
    RAISE EXCEPTION 'Role tidak memiliki izin mencatat mutasi kas shift.';
  END IF;

  IF p_log_type NOT IN ('cash_in', 'petty_cash_out', 'cash_drop') OR p_amount <= 0 THEN
    RAISE EXCEPTION 'Tipe atau nominal mutasi kas tidak valid.';
  END IF;

  -- Normalisasi & validasi CoA berdasarkan tipe mutasi (cegah OPEX palsu & CoA tidak terdaftar)
  IF p_log_type = 'cash_drop' THEN
    v_coa := '1102';
  ELSIF p_log_type = 'cash_in' THEN
    v_coa := '1101';
  ELSE
    IF v_coa IN ('1101', '1102') THEN
      RAISE EXCEPTION 'Untuk setor kas laci ke brankas, gunakan tipe Cash Drop (bukan Petty Cash Keluar).';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.chart_of_accounts WHERE business_id = p_business_id AND code = v_coa
    ) THEN
      RAISE EXCEPTION 'Kode akun CoA % tidak terdaftar pada bagan akun usaha ini.', v_coa;
    END IF;
  END IF;

  SELECT * INTO v_shift
  FROM public.cashier_shifts
  WHERE id = p_shift_id
    AND business_id = p_business_id
    AND outlet_id = p_outlet_id
    AND status = 'open'
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Shift kasir aktif pada cabang ini tidak ditemukan.';
  END IF;

  INSERT INTO public.shift_cash_logs
    (business_id, outlet_id, shift_id, log_type, category_coa_code, amount, notes, receipt_photo_path, created_by)
  VALUES
    (p_business_id, p_outlet_id, p_shift_id, p_log_type, v_coa, p_amount, p_notes, p_receipt_photo_path, public.current_app_user_id())
  RETURNING * INTO v_log;

  SELECT * INTO v_drawer
  FROM public.financial_accounts
  WHERE business_id = p_business_id
    AND account_type = 'cash_drawer'
    AND is_active = TRUE
    AND (outlet_id = p_outlet_id OR outlet_id IS NULL)
  ORDER BY (outlet_id = p_outlet_id) DESC NULLS LAST, created_at ASC
  LIMIT 1
  FOR UPDATE;

  SELECT * INTO v_vault
  FROM public.financial_accounts
  WHERE business_id = p_business_id
    AND account_type = 'cash_vault'
    AND is_active = TRUE
    AND (outlet_id = p_outlet_id OR outlet_id IS NULL)
  ORDER BY (outlet_id = p_outlet_id) DESC NULLS LAST, created_at ASC
  LIMIT 1
  FOR UPDATE;

  IF p_log_type = 'petty_cash_out' THEN
    IF v_drawer.id IS NOT NULL THEN
      UPDATE public.financial_accounts
      SET current_balance = current_balance - p_amount
      WHERE id = v_drawer.id;

      INSERT INTO public.expenses
        (business_id, outlet_id, financial_account_id, coa_code, entry_kind, amount, expense_date, description, receipt_photo_path, created_by)
      VALUES
        (p_business_id, p_outlet_id, v_drawer.id, v_coa, 'opex', p_amount, CURRENT_DATE, '[Petty Cash Shift] ' || p_notes, p_receipt_photo_path, public.current_app_user_id());
    END IF;

    INSERT INTO public.journal_entries
      (business_id, outlet_id, entry_number, reference_type, reference_id, description, created_by)
    VALUES
      (p_business_id, p_outlet_id, 'JRN-PC-' || UPPER(SUBSTRING(v_log.id::text FROM 1 FOR 6)), 'expense', v_log.id, 'Petty Cash Kasir: ' || p_notes, public.current_app_user_id())
    RETURNING id INTO v_journal_id;

    INSERT INTO public.journal_lines (journal_entry_id, business_id, account_code, debit, credit, memo) VALUES
      (v_journal_id, p_business_id, v_coa, p_amount, 0.00, p_notes),
      (v_journal_id, p_business_id, COALESCE(v_drawer.coa_code, '1101'), 0.00, p_amount, 'Kas keluar petty cash laci');

  ELSIF p_log_type = 'cash_drop' THEN
    IF v_drawer.id IS NOT NULL THEN
      UPDATE public.financial_accounts
      SET current_balance = current_balance - p_amount
      WHERE id = v_drawer.id;
    END IF;
    IF v_vault.id IS NOT NULL THEN
      UPDATE public.financial_accounts
      SET current_balance = current_balance + p_amount
      WHERE id = v_vault.id;
    END IF;

    INSERT INTO public.journal_entries
      (business_id, outlet_id, entry_number, reference_type, reference_id, description, created_by)
    VALUES
      (p_business_id, p_outlet_id, 'JRN-DRP-' || UPPER(SUBSTRING(v_log.id::text FROM 1 FOR 6)), 'transfer', v_log.id, 'Cash Drop ke Brankas: ' || p_notes, public.current_app_user_id())
    RETURNING id INTO v_journal_id;

    INSERT INTO public.journal_lines (journal_entry_id, business_id, account_code, debit, credit, memo) VALUES
      (v_journal_id, p_business_id, COALESCE(v_vault.coa_code, '1102'), p_amount, 0.00, 'Setoran cash drop dari laci'),
      (v_journal_id, p_business_id, COALESCE(v_drawer.coa_code, '1101'), 0.00, p_amount, 'Cash drop keluar laci');

  ELSIF p_log_type = 'cash_in' THEN
    IF v_drawer.id IS NOT NULL THEN
      UPDATE public.financial_accounts
      SET current_balance = current_balance + p_amount
      WHERE id = v_drawer.id;
    END IF;
    IF v_vault.id IS NOT NULL THEN
      UPDATE public.financial_accounts
      SET current_balance = current_balance - p_amount
      WHERE id = v_vault.id;
    END IF;

    INSERT INTO public.journal_entries
      (business_id, outlet_id, entry_number, reference_type, reference_id, description, created_by)
    VALUES
      (p_business_id, p_outlet_id, 'JRN-CIN-' || UPPER(SUBSTRING(v_log.id::text FROM 1 FOR 6)), 'transfer', v_log.id, 'Kas Masuk Laci: ' || p_notes, public.current_app_user_id())
    RETURNING id INTO v_journal_id;

    INSERT INTO public.journal_lines (journal_entry_id, business_id, account_code, debit, credit, memo) VALUES
      (v_journal_id, p_business_id, COALESCE(v_drawer.coa_code, '1101'), p_amount, 0.00, 'Tambahan kas masuk laci'),
      (v_journal_id, p_business_id, COALESCE(v_vault.coa_code, '1102'), 0.00, p_amount, 'Sumber tambahan kas laci');
  END IF;

  RETURN v_log;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ============================================================================
-- Tahap 3 Audit: RPC Pelunasan Cicilan Kasbon dari Kasir (SECURITY DEFINER)
-- Kasir/Manajer cabang dapat menerima cicilan tanpa melonggarkan RLS ap_ar_ledgers/journal.
-- Bila diterima ke Kas Laci saat shift terbuka -> dicatat 'cash_in' di shift_cash_logs
-- agar Blind Closing menghitung uang laci dengan benar (tanpa double-count brankas).
-- ============================================================================
CREATE OR REPLACE FUNCTION public.pay_ar_installment(
  p_business_id UUID,
  p_ledger_id UUID,
  p_financial_account_id UUID,
  p_amount NUMERIC(18,2),
  p_shift_id UUID DEFAULT NULL
)
RETURNS JSONB AS $$
DECLARE
  v_user UUID := public.current_app_user_id();
  v_staff public.staff_memberships%ROWTYPE;
  v_ledger public.ap_ar_ledgers%ROWTYPE;
  v_acc public.financial_accounts%ROWTYPE;
  v_customer_name TEXT;
  v_new_paid NUMERIC(18,2);
  v_status TEXT;
  v_journal_id UUID;
  v_shift_id UUID;
BEGIN
  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'Nominal cicilan harus lebih besar dari 0.';
  END IF;

  SELECT * INTO v_staff FROM public.staff_memberships
  WHERE user_id = v_user AND business_id = p_business_id AND is_active = TRUE;
  IF NOT FOUND OR v_staff.role NOT IN ('owner', 'co_owner_finance', 'outlet_manager', 'cashier') THEN
    RAISE EXCEPTION 'Role tidak memiliki izin menerima cicilan kasbon.';
  END IF;

  SELECT * INTO v_ledger FROM public.ap_ar_ledgers
  WHERE id = p_ledger_id AND business_id = p_business_id AND ledger_type = 'ar_customer'
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Piutang kasbon tidak ditemukan.';
  END IF;

  IF v_staff.role IN ('outlet_manager', 'cashier') AND v_staff.outlet_id IS NOT NULL
     AND v_ledger.outlet_id IS DISTINCT FROM v_staff.outlet_id THEN
    RAISE EXCEPTION 'Kasbon ini milik cabang lain.';
  END IF;

  IF v_ledger.remaining_amount <= 0 THEN
    RAISE EXCEPTION 'Kasbon ini sudah lunas.';
  END IF;
  IF p_amount > v_ledger.remaining_amount THEN
    RAISE EXCEPTION 'Nominal cicilan melebihi sisa kasbon (%).', v_ledger.remaining_amount;
  END IF;

  SELECT * INTO v_acc FROM public.financial_accounts
  WHERE id = p_financial_account_id AND business_id = p_business_id AND is_active = TRUE
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Akun kas/bank penerima tidak ditemukan atau tidak aktif.';
  END IF;
  IF v_acc.outlet_id IS NOT NULL AND v_ledger.outlet_id IS NOT NULL AND v_acc.outlet_id <> v_ledger.outlet_id THEN
    RAISE EXCEPTION 'Akun penerima harus milik cabang yang sama dengan kasbon.';
  END IF;

  v_new_paid := v_ledger.paid_amount + p_amount;
  v_status := CASE WHEN v_new_paid >= v_ledger.original_amount THEN 'paid' ELSE 'partial' END;

  UPDATE public.ap_ar_ledgers
  SET paid_amount = v_new_paid, status = v_status, updated_at = NOW()
  WHERE id = v_ledger.id;

  UPDATE public.financial_accounts
  SET current_balance = current_balance + p_amount
  WHERE id = v_acc.id;

  UPDATE public.customers
  SET current_debt = GREATEST(0.00, current_debt - p_amount)
  WHERE id = v_ledger.party_id AND business_id = p_business_id
  RETURNING name INTO v_customer_name;

  INSERT INTO public.journal_entries
    (business_id, outlet_id, entry_number, reference_type, reference_id, description, created_by)
  VALUES
    (p_business_id, v_ledger.outlet_id, 'JRN-AR-' || UPPER(SUBSTRING(gen_random_uuid()::text FROM 1 FOR 8)),
     'ar_payment', v_ledger.id, 'Pembayaran Cicilan Kasbon: ' || COALESCE(v_customer_name, 'Pelanggan'), v_user)
  RETURNING id INTO v_journal_id;

  INSERT INTO public.journal_lines (journal_entry_id, business_id, account_code, debit, credit, memo) VALUES
    (v_journal_id, p_business_id, v_acc.coa_code, p_amount, 0.00, 'Penerimaan cicilan kasbon'),
    (v_journal_id, p_business_id, '1105', 0.00, p_amount, 'Pengurangan piutang kasbon');

  IF v_acc.account_type = 'cash_drawer' AND v_ledger.outlet_id IS NOT NULL THEN
    SELECT id INTO v_shift_id FROM public.cashier_shifts
    WHERE business_id = p_business_id AND outlet_id = v_ledger.outlet_id AND status = 'open'
    ORDER BY (id = p_shift_id) DESC NULLS LAST, (cashier_id = v_user) DESC, opened_at DESC
    LIMIT 1;

    IF v_shift_id IS NOT NULL THEN
      INSERT INTO public.shift_cash_logs
        (business_id, outlet_id, shift_id, log_type, category_coa_code, amount, notes, created_by)
      VALUES
        (p_business_id, v_ledger.outlet_id, v_shift_id, 'cash_in', '1105', p_amount,
         'Cicilan Kasbon: ' || COALESCE(v_customer_name, 'Pelanggan'), v_user);
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'id', v_ledger.id,
    'status', v_status,
    'paidAmount', v_new_paid,
    'shiftId', v_shift_id
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;
