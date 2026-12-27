-- Tag new non-drawer payments. Cash has its own shift log, so never invoke
-- track_drawer_posting for those legs. Keep the existing functions and grants.
-- Standalone transaction supplied by update.py.
DO $migration$
DECLARE
  fn text;
  original text;
  tagged text;
BEGIN
  fn := pg_get_functiondef('public.process_pos_checkout(jsonb)'::regprocedure);
  original := $old$INSERT INTO public.journal_lines (journal_entry_id, business_id, account_code, debit, credit, memo)
        VALUES (v_journal_id, v_biz_id, v_acc_code, v_net_settle, 0.00, v_method::TEXT);$old$;
  tagged := $new$INSERT INTO public.journal_lines (journal_entry_id, business_id, account_code, debit, credit, memo, financial_account_id)
        VALUES (v_journal_id, v_biz_id, v_acc_code, v_net_settle, 0.00, v_method::TEXT, CASE WHEN v_acc_code IN ('1102','1103','1104') THEN v_fin_acc.id END);$new$;
  IF strpos(fn,tagged)=0 THEN
    IF strpos(fn,original)=0 THEN
      RAISE EXCEPTION 'Periksa versi process_pos_checkout sebelum SQL 19.';
    END IF;
    EXECUTE replace(fn,original,tagged);
  END IF;

  fn := pg_get_functiondef('public.approve_void_refund(uuid,text,text)'::regprocedure);
  original := $old$INSERT INTO public.journal_lines (journal_entry_id, business_id, account_code, debit, credit, memo)
        VALUES (v_journal_id, v_order.business_id, v_pay_coa, 0.00, COALESCE(v_pay.net_settlement_amount, v_pay.amount), 'Pengembalian dana Void');$old$;
  tagged := $new$INSERT INTO public.journal_lines (journal_entry_id, business_id, account_code, debit, credit, memo, financial_account_id)
        VALUES (v_journal_id, v_order.business_id, v_pay_coa, 0.00, COALESCE(v_pay.net_settlement_amount, v_pay.amount), 'Pengembalian dana Void', CASE WHEN v_pay_coa IN ('1102','1103','1104') THEN v_pay.financial_account_id END);$new$;
  IF strpos(fn,tagged)=0 THEN
    IF strpos(fn,original)=0 THEN
      RAISE EXCEPTION 'Periksa versi approve_void_refund sebelum SQL 19.';
    END IF;
    EXECUTE replace(fn,original,tagged);
  END IF;

  fn := pg_get_functiondef('public.pay_ar_installment(uuid,uuid,uuid,numeric,uuid)'::regprocedure);
  original := $old$INSERT INTO public.journal_lines (journal_entry_id, business_id, account_code, debit, credit, memo) VALUES
    (v_journal_id, p_business_id, v_acc.coa_code, p_amount, 0.00, 'Penerimaan cicilan kasbon'),
    (v_journal_id, p_business_id, '1105', 0.00, p_amount, 'Pengurangan piutang kasbon');$old$;
  tagged := $new$INSERT INTO public.journal_lines (journal_entry_id, business_id, account_code, debit, credit, memo, financial_account_id) VALUES
    (v_journal_id, p_business_id, v_acc.coa_code, p_amount, 0.00, 'Penerimaan cicilan kasbon', CASE WHEN v_acc.account_type <> 'cash_drawer' THEN v_acc.id END),
    (v_journal_id, p_business_id, '1105', 0.00, p_amount, 'Pengurangan piutang kasbon', NULL);$new$;
  IF strpos(fn,tagged)=0 THEN
    IF strpos(fn,original)=0 THEN
      RAISE EXCEPTION 'Periksa versi pay_ar_installment sebelum SQL 19.';
    END IF;
    EXECUTE replace(fn,original,tagged);
  END IF;

END $migration$;
