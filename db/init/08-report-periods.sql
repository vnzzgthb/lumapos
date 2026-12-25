-- Mutasi hanya selama periode. Saldo akhir tetap membawa saldo sebelum periode.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE INDEX IF NOT EXISTS idx_shift_logs_report ON public.shift_cash_logs (shift_id);
CREATE INDEX IF NOT EXISTS idx_refunds_shift_report ON public.refunds_voids (shift_id)
  WHERE refund_method = 'cash';

CREATE OR REPLACE FUNCTION public.get_financial_statements(
  p_business_id UUID,
  p_start_date DATE,
  p_end_date DATE,
  p_outlet_id UUID DEFAULT NULL
)
RETURNS JSONB AS $$
DECLARE
  v_start DATE := LEAST(p_start_date, p_end_date);
  v_end DATE := GREATEST(p_start_date, p_end_date);
  v_biz public.businesses%ROWTYPE;
  v_ytd_revenue NUMERIC(18,2);
  v_period_revenue NUMERIC(18,2);
  v_taxable_umkm NUMERIC(18,2);
  v_pph_final NUMERIC(18,2);
  v_prior_pl_net NUMERIC(18,2) := 0.00;
BEGIN
  IF NOT public.is_owner_or_finance(p_business_id) THEN
    RAISE EXCEPTION 'AKSES DITOLAK: Laporan SAK EMKM khusus Owner & Finance.';
  END IF;

  SELECT * INTO v_biz FROM public.businesses WHERE id = p_business_id;

  -- Hitung Omzet Bruto YTD untuk Batas Rp500 Juta PPh Final OP (PP 55/2022)
  SELECT COALESCE(SUM(jl.credit - jl.debit), 0.00) INTO v_ytd_revenue
  FROM public.journal_lines jl
  JOIN public.journal_entries je ON je.id = jl.journal_entry_id AND je.business_id = jl.business_id
  WHERE je.business_id = p_business_id AND jl.account_code = '4101'
    AND (p_outlet_id IS NULL OR je.outlet_id = p_outlet_id)
    AND je.entry_date BETWEEN DATE_TRUNC('year', v_end)::DATE AND v_end;

  SELECT COALESCE(SUM(jl.credit - jl.debit), 0.00) INTO v_period_revenue
  FROM public.journal_lines jl
  JOIN public.journal_entries je ON je.id = jl.journal_entry_id AND je.business_id = jl.business_id
  WHERE je.business_id = p_business_id AND jl.account_code = '4101'
    AND (p_outlet_id IS NULL OR je.outlet_id = p_outlet_id)
    AND je.entry_date BETWEEN v_start AND v_end;

  IF v_biz.tax_entity_type = 'individual' THEN
    v_taxable_umkm := LEAST(GREATEST(0.00, v_period_revenue), GREATEST(0.00, v_ytd_revenue - 500000000.00));
  ELSE
    v_taxable_umkm := GREATEST(0.00, v_period_revenue);
  END IF;
  v_pph_final := ROUND(v_taxable_umkm * 0.005, 2);

  -- Laba/Rugi akumulasi sebelum v_start ditutup ke Laba Ditahan (3103) agar Neraca Saldo & Neraca selalu seimbang
  SELECT COALESCE(SUM(jl_prev.credit - jl_prev.debit), 0.00) INTO v_prior_pl_net
  FROM public.journal_lines jl_prev
  JOIN public.journal_entries je_prev ON je_prev.id = jl_prev.journal_entry_id AND je_prev.business_id = jl_prev.business_id
  JOIN public.chart_of_accounts c_prev
    ON c_prev.business_id = je_prev.business_id AND c_prev.code = jl_prev.account_code
  WHERE je_prev.business_id = p_business_id
    AND (p_outlet_id IS NULL OR je_prev.outlet_id = p_outlet_id)
    AND je_prev.entry_date < v_start
    AND c_prev.category IN ('revenue', 'contra_revenue', 'other_revenue', 'cogs', 'expense', 'tax_expense');

  RETURN jsonb_build_object(
    'journal_count', (
      SELECT COUNT(*) FROM public.journal_entries je
      WHERE je.business_id = p_business_id AND je.entry_date BETWEEN v_start AND v_end
        AND (p_outlet_id IS NULL OR je.outlet_id = p_outlet_id)
    ),
    'trial_balance', COALESCE((
      SELECT jsonb_agg(tb ORDER BY tb.code ASC) FROM (
        SELECT
          coa.code,
          coa.name,
          coa.category,
          coa.normal_balance,
          COUNT(j.account_code) FILTER (WHERE j.entry_date >= v_start) AS line_count,
          COALESCE(SUM(j.debit) FILTER (WHERE j.entry_date >= v_start), 0) AS total_debit,
          COALESCE(SUM(j.credit) FILTER (WHERE j.entry_date >= v_start), 0) AS total_credit,
          (
            CASE
              WHEN coa.normal_balance = 'debit' THEN COALESCE(SUM(j.debit - j.credit), 0.00)
              ELSE COALESCE(SUM(j.credit - j.debit), 0.00)
            END
            + CASE WHEN coa.code = '3103' THEN v_prior_pl_net ELSE 0.00 END
          ) AS ending_balance
        FROM public.chart_of_accounts coa
        LEFT JOIN (
          SELECT jl.account_code, jl.debit, jl.credit, je.entry_date
          FROM public.journal_lines jl
          JOIN public.journal_entries je ON je.id = jl.journal_entry_id AND je.business_id = jl.business_id
          WHERE je.business_id = p_business_id
            AND (p_outlet_id IS NULL OR je.outlet_id = p_outlet_id)
            AND je.entry_date <= v_end
        ) j ON j.account_code = coa.code
           AND (
             coa.category IN ('asset', 'contra_asset', 'liability', 'equity', 'contra_equity')
             OR j.entry_date >= v_start
           )
        WHERE coa.business_id = p_business_id
        GROUP BY coa.code, coa.name, coa.category, coa.normal_balance
      ) tb
    ), '[]'::JSONB),
    'cash_flow', (
      SELECT jsonb_build_object(
        'operating_in', COALESCE(sum(amount) FILTER (WHERE category='operating' AND amount>0),0),
        'operating_out', COALESCE(-sum(amount) FILTER (WHERE category='operating' AND amount<0),0),
        'net_investing', COALESCE(sum(amount) FILTER (WHERE category='investing'),0),
        'net_financing', COALESCE(sum(amount) FILTER (WHERE category='financing'),0)
      ) FROM public.cash_activity(p_business_id,p_outlet_id,v_start,v_end)
    ),
    'pph_final_umkm_estimate', jsonb_build_object(
      'tax_entity_type', v_biz.tax_entity_type,
      'ytd_gross_revenue', v_ytd_revenue,
      'period_gross_revenue', v_period_revenue,
      'taxable_revenue_period', v_taxable_umkm,
      'estimated_pph_final_0_5_pct', v_pph_final
    )
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE SET search_path = pg_catalog, public;

COMMIT;
