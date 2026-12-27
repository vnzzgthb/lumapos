-- Applied in the update transaction. No historical orders or journal lines are rewritten.
DO $migration$
DECLARE
  dashboard text := pg_get_functiondef('public.get_owner_dashboard_overview(uuid,uuid,date,date)'::regprocedure);
  checkout text := pg_get_functiondef('public.process_pos_checkout(jsonb)'::regprocedure);
  refund text := pg_get_functiondef('public.approve_void_refund(uuid,text,text)'::regprocedure);
  sales text := 'net_amount - COALESCE(tax_amount, 0) - COALESCE(service_charge_amount, 0)';
  daily text := 'o.net_amount - COALESCE(o.tax_amount, 0) - COALESCE(o.service_charge_amount, 0)';
  first_cost text := '-- Kecualikan transaksi voided dari HPP & MDR agar laba bersih akurat';
  profit text := 'SELECT coalesce(sum(l.credit-l.debit) FILTER (WHERE e.entry_date>=v_start),0),';
  extra text := $q$,
         coalesce(sum(l.debit-l.credit) FILTER (WHERE e.entry_date>=v_start AND a.code='5101'),0),
         coalesce(sum(l.debit-l.credit) FILTER (WHERE e.entry_date<v_start AND a.code='5101'),0),
         coalesce(sum(l.debit-l.credit) FILTER (WHERE e.entry_date>=v_start AND a.category='expense'),0),
         coalesce(sum(l.debit-l.credit) FILTER (WHERE e.entry_date<v_start AND a.category='expense'),0)
  INTO v_net_profit,v_prev_profit,v_total_cogs,v_prev_cogs,v_total_opex,v_prev_opex$q$;
  method_guard text := $q$IF (v_method = 'cash' AND (v_fin_acc.account_type <> 'cash_drawer' OR v_fin_acc.coa_code <> '1101'))
             OR (v_method <> 'cash' AND (v_fin_acc.account_type IN ('cash_drawer','cash_vault') OR v_fin_acc.coa_code IN ('1101','1102')))
             OR (v_method = 'bank_transfer' AND NOT (
               (v_fin_acc.account_type='bank' AND v_fin_acc.coa_code='1103') OR
               (v_fin_acc.account_type='edc_settlement' AND v_fin_acc.coa_code='1104')
             )) THEN
            RAISE EXCEPTION 'Metode pembayaran tidak sesuai rekening cabang.';
          END IF;
          $q$;
  original text := 'v_order.net_amount
      - COALESCE(v_order.tax_amount, 0.00)';
  reversal text := $q$-- Reverse the original rounding separately from sales returns.
  IF v_order.rounding_amount < 0 THEN
    INSERT INTO public.journal_lines (journal_entry_id,business_id,account_code,debit,credit)
    VALUES (v_journal_id,v_order.business_id,'6108',0,-v_order.rounding_amount);
  ELSIF v_order.rounding_amount > 0 THEN
    INSERT INTO public.journal_lines (journal_entry_id,business_id,account_code,debit,credit)
    VALUES (v_journal_id,v_order.business_id,'4201',v_order.rounding_amount,0);
  END IF;
  $q$;
BEGIN
  -- Keep sales operational (completed receipts), excluding amounts posted to 4201/6108.
  -- Costs use the same ledger, period, and outlet as net profit, including manual adjustments.
  IF strpos(dashboard,extra)=0 THEN
    IF strpos(dashboard,first_cost)=0 OR strpos(dashboard,profit)<=strpos(dashboard,first_cost)
       OR strpos(dashboard,'INTO v_net_profit,v_prev_profit')=0 OR strpos(dashboard,sales)=0
       OR strpos(dashboard,daily)=0 THEN RAISE EXCEPTION 'Periksa versi dasbor SQL 14.'; END IF;
    dashboard := left(dashboard,strpos(dashboard,first_cost)-1) || substr(dashboard,strpos(dashboard,profit));
    dashboard := replace(dashboard,E'\n  INTO v_net_profit,v_prev_profit',extra);
    IF strpos(dashboard,extra)=0 THEN RAISE EXCEPTION 'Perhitungan beban tidak terpasang.'; END IF;
    dashboard := replace(dashboard,sales,sales || ' - COALESCE(payment_surcharge_amount,0) - COALESCE(rounding_amount,0)');
    EXECUTE replace(dashboard,daily,daily || ' - COALESCE(o.payment_surcharge_amount,0) - COALESCE(o.rounding_amount,0)');
  END IF;
  IF strpos(checkout,method_guard)=0 THEN
    IF strpos(checkout,'settlement QRIS 1104')=0 OR strpos(checkout,'v_acc_code := v_fin_acc.coa_code;')=0 THEN
      RAISE EXCEPTION 'Periksa versi checkout SQL 14.';
    END IF;
    EXECUTE replace(checkout,'v_acc_code := v_fin_acc.coa_code;',method_guard || 'v_acc_code := v_fin_acc.coa_code;');
  END IF;
  IF strpos(refund,reversal)=0 THEN
    IF strpos(refund,original)=0 OR strpos(refund,'v_rev_void := GREATEST(')=0 THEN
      RAISE EXCEPTION 'Periksa versi pembatalan transaksi.';
    END IF;
    refund := replace(refund,original,original || ' - COALESCE(v_order.rounding_amount,0)');
    EXECUTE replace(refund,'v_rev_void := GREATEST(',reversal || 'v_rev_void := GREATEST(');
  END IF;
END;
$migration$;
