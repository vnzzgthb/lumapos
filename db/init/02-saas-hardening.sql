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
      AND (last_depreciated_month IS NULL OR last_depreciated_month < p_run_month)
      AND purchase_date <= p_run_month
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
        (v_asset.business_id, v_asset.outlet_id, p_run_month, 'depreciation', v_asset.id, 'Penyusutan Bulanan: ' || v_asset.asset_name)
      RETURNING id INTO v_journal_id;

      INSERT INTO public.journal_lines (journal_entry_id, business_id, account_code, debit, credit)
      VALUES
        (v_journal_id, v_asset.business_id, '6106', v_dep_amt, 0.00),
        (v_journal_id, v_asset.business_id, '1309', 0.00, v_dep_amt);

      UPDATE public.fixed_assets
      SET accumulated_depreciation = accumulated_depreciation + v_dep_amt,
          last_depreciated_month = p_run_month,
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

-- 6. Fix nested aggregate (jsonb_agg + SUM) pada get_owner_dashboard_overview()
CREATE OR REPLACE FUNCTION public.get_owner_dashboard_overview(
  p_business_id UUID,
  p_outlet_id UUID DEFAULT NULL,
  p_start_date DATE DEFAULT (CURRENT_DATE - INTERVAL '6 days')::DATE,
  p_end_date DATE DEFAULT CURRENT_DATE
)
RETURNS JSONB AS $$
DECLARE
  v_days INTEGER := GREATEST(1, (p_end_date - p_start_date) + 1);
  v_prev_start DATE := p_start_date - v_days;
  v_prev_end DATE := p_start_date - 1;

  v_total_balance NUMERIC(18,2);
  v_net_sales NUMERIC(18,2);
  v_prev_sales NUMERIC(18,2);
  v_total_cogs NUMERIC(18,2);
  v_total_opex NUMERIC(18,2);
  v_prev_opex NUMERIC(18,2);
  v_net_profit NUMERIC(18,2);
  v_inflow NUMERIC(18,2);
  v_outflow NUMERIC(18,2);
BEGIN
  IF NOT public.is_owner_or_finance(p_business_id) THEN
    RAISE EXCEPTION 'AKSES DITOLAK: Dashboard Pemilik khusus Owner & Finance.';
  END IF;

  SELECT COALESCE(SUM(current_balance), 0.00) INTO v_total_balance
  FROM public.financial_accounts
  WHERE business_id = p_business_id AND is_active = TRUE
    AND (p_outlet_id IS NULL OR outlet_id IS NULL OR outlet_id = p_outlet_id);

  SELECT COALESCE(SUM(net_amount), 0.00) INTO v_net_sales
  FROM public.orders
  WHERE business_id = p_business_id AND status = 'completed'
    AND (p_outlet_id IS NULL OR outlet_id = p_outlet_id)
    AND created_at::DATE BETWEEN p_start_date AND p_end_date;

  SELECT COALESCE(SUM(net_amount), 0.00) INTO v_prev_sales
  FROM public.orders
  WHERE business_id = p_business_id AND status = 'completed'
    AND (p_outlet_id IS NULL OR outlet_id = p_outlet_id)
    AND created_at::DATE BETWEEN v_prev_start AND v_prev_end;

  SELECT COALESCE(SUM(total_cogs + total_mdr_fee), 0.00) INTO v_total_cogs
  FROM public.order_financial_metrics
  WHERE business_id = p_business_id
    AND (p_outlet_id IS NULL OR outlet_id = p_outlet_id)
    AND created_at::DATE BETWEEN p_start_date AND p_end_date;

  SELECT COALESCE(SUM(amount), 0.00) INTO v_total_opex
  FROM public.expenses
  WHERE business_id = p_business_id AND entry_kind = 'opex'
    AND (p_outlet_id IS NULL OR outlet_id IS NULL OR outlet_id = p_outlet_id)
    AND expense_date BETWEEN p_start_date AND p_end_date;

  SELECT COALESCE(SUM(amount), 0.00) INTO v_prev_opex
  FROM public.expenses
  WHERE business_id = p_business_id AND entry_kind = 'opex'
    AND (p_outlet_id IS NULL OR outlet_id IS NULL OR outlet_id = p_outlet_id)
    AND expense_date BETWEEN v_prev_start AND v_prev_end;

  v_net_profit := v_net_sales - v_total_cogs - v_total_opex;
  v_inflow := v_net_sales;
  v_outflow := v_total_opex;

  RETURN jsonb_build_object(
    'kpis', jsonb_build_object(
      'total_balance', v_total_balance,
      'net_sales', v_net_sales,
      'net_sales_delta_pct', CASE WHEN v_prev_sales > 0 THEN ROUND(((v_net_sales - v_prev_sales) / v_prev_sales) * 100, 1) ELSE 0 END,
      'total_cost_opex', v_total_cogs + v_total_opex,
      'opex_delta_pct', CASE WHEN v_prev_opex > 0 THEN ROUND(((v_total_opex - v_prev_opex) / v_prev_opex) * 100, 1) ELSE 0 END,
      'net_profit', v_net_profit,
      'net_cash_flow', v_inflow - v_outflow
    ),
    'balance_series', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'date', d::DATE,
        'revenue', COALESCE(s.rev, 0),
        'gross_profit', COALESCE(s.gp, 0)
      ) ORDER BY d ASC)
      FROM generate_series(p_start_date, p_end_date, '1 day'::INTERVAL) d
      LEFT JOIN (
        SELECT o.created_at::DATE AS dt, SUM(o.net_amount) AS rev, SUM(COALESCE(m.gross_profit, 0)) AS gp
        FROM public.orders o
        LEFT JOIN public.order_financial_metrics m ON m.order_id = o.id
        WHERE o.business_id = p_business_id AND o.status = 'completed'
          AND (p_outlet_id IS NULL OR o.outlet_id = p_outlet_id)
          AND o.created_at::DATE BETWEEN p_start_date AND p_end_date
        GROUP BY o.created_at::DATE
      ) s ON s.dt = d::DATE
    ), '[]'::JSONB),
    'category_breakdown', COALESCE((
      SELECT jsonb_agg(cb) FROM (
        SELECT
          COALESCE(c.name, 'Lainnya') AS category_name,
          COALESCE(c.color_token, '#C8A8E9') AS color_token,
          SUM(oi.line_total) AS amount
        FROM public.order_items oi
        JOIN public.orders o ON o.id = oi.order_id
        JOIN public.products p ON p.id = oi.product_id
        LEFT JOIN public.categories c ON c.id = p.category_id
        WHERE o.business_id = p_business_id AND o.status = 'completed'
          AND (p_outlet_id IS NULL OR o.outlet_id = p_outlet_id)
          AND o.created_at::DATE BETWEEN p_start_date AND p_end_date
        GROUP BY c.name, c.color_token
        ORDER BY amount DESC
      ) cb
    ), '[]'::JSONB),
    'recent_transactions', COALESCE((
      SELECT jsonb_agg(t) FROM (
        SELECT id, invoice_number AS title, net_amount AS amount, 'in' AS direction, order_type, created_at
        FROM public.orders
        WHERE business_id = p_business_id AND (p_outlet_id IS NULL OR outlet_id = p_outlet_id)
        ORDER BY created_at DESC LIMIT 8
      ) t
    ), '[]'::JSONB),
    'financial_accounts', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', id, 'name', name, 'account_type', account_type,
        'account_number', account_number, 'current_balance', current_balance,
        'card_gradient_variant', card_gradient_variant
      ) ORDER BY created_at ASC)
      FROM public.financial_accounts
      WHERE business_id = p_business_id AND is_active = TRUE
    ), '[]'::JSONB),
    'watchlist_products', jsonb_build_object(
      'top_selling', COALESCE((
        SELECT jsonb_agg(tp) FROM (
          SELECT p.id, p.name, SUM(oi.qty) AS qty_sold, SUM(oi.line_total) AS revenue
          FROM public.order_items oi
          JOIN public.orders o ON o.id = oi.order_id
          JOIN public.products p ON p.id = oi.product_id
          WHERE o.business_id = p_business_id AND o.status = 'completed'
            AND (p_outlet_id IS NULL OR o.outlet_id = p_outlet_id)
            AND o.created_at::DATE BETWEEN p_start_date AND p_end_date
          GROUP BY p.id, p.name
          ORDER BY revenue DESC LIMIT 5
        ) tp
      ), '[]'::JSONB),
      'low_stock', COALESCE((
        SELECT jsonb_agg(w) FROM (
          SELECT p.id, p.name, ib.qty_on_hand, ib.reorder_point
          FROM public.inventory_balances ib
          JOIN public.products p ON p.id = ib.product_id
          WHERE ib.business_id = p_business_id
            AND (p_outlet_id IS NULL OR ib.outlet_id = p_outlet_id)
            AND ib.qty_on_hand <= ib.reorder_point
          ORDER BY ib.qty_on_hand ASC LIMIT 5
        ) w
      ), '[]'::JSONB)
    ),
    'cash_flow_bars', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'date', d::DATE,
        'inflow', COALESCE(inf.amt, 0),
        'outflow', COALESCE(outf.amt, 0)
      ) ORDER BY d ASC)
      FROM generate_series(p_start_date, p_end_date, '1 day'::INTERVAL) d
      LEFT JOIN (
        SELECT created_at::DATE AS dt, SUM(net_amount) AS amt
        FROM public.orders
        WHERE business_id = p_business_id AND status = 'completed'
          AND (p_outlet_id IS NULL OR outlet_id = p_outlet_id)
          AND created_at::DATE BETWEEN p_start_date AND p_end_date
        GROUP BY created_at::DATE
      ) inf ON inf.dt = d::DATE
      LEFT JOIN (
        SELECT expense_date AS dt, SUM(amount) AS amt
        FROM public.expenses
        WHERE business_id = p_business_id AND entry_kind IN ('opex', 'prive')
          AND (p_outlet_id IS NULL OR outlet_id IS NULL OR outlet_id = p_outlet_id)
          AND expense_date BETWEEN p_start_date AND p_end_date
        GROUP BY expense_date
      ) outf ON outf.dt = d::DATE
    ), '[]'::JSONB),
    'pending_approvals_count', (
      SELECT COUNT(*) FROM public.approval_requests
      WHERE business_id = p_business_id AND status = 'pending'
    )
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE;

-- 7. Fix nested aggregate (jsonb_agg + SUM) & date filter pada get_financial_statements()
CREATE OR REPLACE FUNCTION public.get_financial_statements(
  p_business_id UUID,
  p_start_date DATE,
  p_end_date DATE
)
RETURNS JSONB AS $$
DECLARE
  v_biz public.businesses%ROWTYPE;
  v_ytd_revenue NUMERIC(18,2);
  v_period_revenue NUMERIC(18,2);
  v_taxable_umkm NUMERIC(18,2);
  v_pph_final NUMERIC(18,2);
BEGIN
  IF NOT public.is_owner_or_finance(p_business_id) THEN
    RAISE EXCEPTION 'AKSES DITOLAK: Laporan SAK EMKM khusus Owner & Finance.';
  END IF;

  SELECT * INTO v_biz FROM public.businesses WHERE id = p_business_id;

  SELECT COALESCE(SUM(jl.credit - jl.debit), 0.00) INTO v_ytd_revenue
  FROM public.journal_lines jl
  JOIN public.journal_entries je ON je.id = jl.journal_entry_id
  WHERE je.business_id = p_business_id AND jl.account_code = '4101'
    AND je.entry_date BETWEEN DATE_TRUNC('year', p_end_date)::DATE AND p_end_date;

  SELECT COALESCE(SUM(jl.credit - jl.debit), 0.00) INTO v_period_revenue
  FROM public.journal_lines jl
  JOIN public.journal_entries je ON je.id = jl.journal_entry_id
  WHERE je.business_id = p_business_id AND jl.account_code = '4101'
    AND je.entry_date BETWEEN p_start_date AND p_end_date;

  IF v_biz.tax_entity_type = 'individual' THEN
    v_taxable_umkm := LEAST(v_period_revenue, GREATEST(0.00, v_ytd_revenue - 500000000.00));
  ELSE
    v_taxable_umkm := v_period_revenue;
  END IF;
  v_pph_final := ROUND(v_taxable_umkm * 0.005, 2);

  RETURN jsonb_build_object(
    'trial_balance', COALESCE((
      SELECT jsonb_agg(tb ORDER BY tb.code ASC) FROM (
        SELECT
          coa.code,
          coa.name,
          coa.category,
          coa.normal_balance,
          COALESCE(SUM(j.debit), 0.00) AS total_debit,
          COALESCE(SUM(j.credit), 0.00) AS total_credit,
          CASE
            WHEN coa.normal_balance = 'debit' THEN COALESCE(SUM(j.debit - j.credit), 0.00)
            ELSE COALESCE(SUM(j.credit - j.debit), 0.00)
          END AS ending_balance
        FROM public.chart_of_accounts coa
        LEFT JOIN (
          SELECT jl.account_code, jl.debit, jl.credit
          FROM public.journal_lines jl
          JOIN public.journal_entries je ON je.id = jl.journal_entry_id
          WHERE je.business_id = p_business_id
            AND je.entry_date BETWEEN p_start_date AND p_end_date
        ) j ON j.account_code = coa.code
        WHERE coa.business_id = p_business_id
        GROUP BY coa.code, coa.name, coa.category, coa.normal_balance
      ) tb
    ), '[]'::JSONB),
    'pph_final_umkm_estimate', jsonb_build_object(
      'tax_entity_type', v_biz.tax_entity_type,
      'ytd_gross_revenue', v_ytd_revenue,
      'period_gross_revenue', v_period_revenue,
      'taxable_revenue_period', v_taxable_umkm,
      'estimated_pph_final_0_5_pct', v_pph_final
    )
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE;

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
  ELSIF TG_TABLE_NAME IN ('vouchers', 'outlets', 'outlet_tables') THEN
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
