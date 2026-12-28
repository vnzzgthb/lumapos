-- Keep the fee on the payment leg so stock, settlement, expense and void all use
-- the same amount. Previously issued receipts retain their original rates.
ALTER TABLE public.financial_accounts
  ADD COLUMN IF NOT EXISTS allow_pos_qris_mdr boolean NOT NULL DEFAULT false;

DO $migration$
DECLARE
  fn text := pg_get_functiondef('public.process_pos_checkout(jsonb)'::regprocedure);
  anchor text := 'v_mdr_amt := ROUND(v_applied_amt * (v_mdr_rate / 100.0), 2);';
  rule text := $patch$IF v_method = 'qris' AND coalesce(nullif(v_pay->>'surcharge_pct','')::numeric,0) <> 0 THEN
        RAISE EXCEPTION 'MDR QRIS tidak boleh menambah tagihan pelanggan.';
      END IF;
      IF v_pay ? 'qris_mdr' THEN
        DECLARE
          policy jsonb := v_pay->'qris_mdr';
          rate numeric;
          threshold numeric;
          manual boolean;
          approved boolean := false;
        BEGIN
          IF v_method <> 'qris' OR v_fin_acc.account_type IS DISTINCT FROM 'qris_settlement'
             OR v_fin_acc.coa_code IS DISTINCT FROM '1104'
             OR jsonb_typeof(policy->'ratePct') IS DISTINCT FROM 'number'
             OR jsonb_typeof(policy->'freeThrough') IS DISTINCT FROM 'number'
             OR jsonb_typeof(policy->'manual') IS DISTINCT FROM 'boolean' THEN
            RAISE EXCEPTION 'Pengaturan MDR hanya berlaku untuk QRIS tanpa biaya pelanggan.';
          END IF;
          rate := (policy->>'ratePct')::numeric;
          threshold := (policy->>'freeThrough')::numeric;
          manual := (policy->>'manual')::boolean;
          IF rate NOT BETWEEN 0 AND 50 OR threshold NOT BETWEEN 0 AND 9999999999999999.99
             OR rate <> round(rate,2) OR threshold <> round(threshold,2) THEN
            RAISE EXCEPTION 'Tarif atau batas bebas MDR tidak valid.';
          END IF;
          -- An already issued gateway request passed this check at charge time.
          -- A later account edit must not reprice an outstanding payment.
          SELECT EXISTS (
            SELECT FROM public.payment_requests r WHERE r.shift_id=v_shift_id
              AND r.cashier_id=public.current_app_user_id() AND r.business_id=v_biz_id
              AND r.outlet_id=v_outlet_id AND r.state IN ('pending','review')
              AND r.payload=p_payload
          ) INTO approved;
          IF NOT approved THEN
            IF manual AND v_staff.role <> 'owner' AND NOT v_fin_acc.allow_pos_qris_mdr THEN
              RAISE EXCEPTION 'Pemilik belum mengizinkan perubahan MDR pada rekening ini.';
            END IF;
            IF NOT manual AND (rate <> v_fin_acc.mdr_rate_pct OR threshold <> coalesce(v_fin_acc.mdr_min_amount,0)) THEN
              RAISE EXCEPTION 'Tarif MDR rekening berubah. Muat ulang kasir dan periksa mutasi.';
            END IF;
          END IF;
          v_mdr_rate := CASE WHEN v_applied_amt > threshold THEN rate ELSE 0 END;
          IF manual THEN
            INSERT INTO public.audit_logs(business_id,actor_id,actor_role,action,entity_name,entity_id,new_data)
            VALUES(v_biz_id,public.current_app_user_id(),v_staff.role::text,'QRIS_MDR_OVERRIDE','orders',
              v_order_id::text,jsonb_build_object('account_id',v_fin_acc.id,'amount',v_applied_amt,
              'rate_pct',rate,'free_through',threshold,'effective_pct',v_mdr_rate));
          END IF;
        END;
      END IF;
      $patch$;
BEGIN
  IF strpos(fn,rule)=0 THEN
    IF strpos(fn,'settlement QRIS 1104')=0 OR strpos(fn,anchor)=0 OR strpos(fn,'QRIS_MDR_OVERRIDE')>0 THEN
      RAISE EXCEPTION 'Versi checkout berbeda. Periksa SQL 24 sebelum memasang aturan MDR.';
    END IF;
    EXECUTE replace(fn,anchor,rule || anchor);
  END IF;
END $migration$;
