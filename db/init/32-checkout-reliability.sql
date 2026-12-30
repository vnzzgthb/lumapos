-- Keep the deployed pricing, stock, payment and journal rules in place.
-- Only retry allocating the invoice. Never ignore a reused idempotency key.
DO $migration$
DECLARE
  fn text := pg_get_functiondef('public.process_pos_checkout(jsonb)'::regprocedure);
  start_at text := $old$v_invoice_no := format('%s-%s-%s-%s',$old$;
  suffix text := 'UPPER(SUBSTRING(gen_random_uuid()::TEXT FROM 1 FOR 6))';
  end_at text := 'RETURNING id, public_receipt_token INTO v_order_id, v_receipt_token;';
BEGIN
  IF strpos(fn,'FOR invoice_attempt IN 1..3 LOOP') > 0 THEN RETURN; END IF;
  IF strpos(fn,'Stok produk tidak cukup')=0 OR strpos(fn,'QRIS_MDR_OVERRIDE')=0
     OR array_length(string_to_array(fn,start_at),1)<>2
     OR array_length(string_to_array(fn,suffix),1)<>2
     OR array_length(string_to_array(fn,end_at),1)<>2 THEN
    RAISE EXCEPTION 'Periksa versi checkout sebelum SQL 32.';
  END IF;
  fn := replace(fn,start_at,E'FOR invoice_attempt IN 1..3 LOOP\n  ' || start_at);
  fn := replace(fn,suffix,$new$upper(encode(public.gen_random_bytes(6),'hex'))$new$);
  fn := replace(fn,end_at,$new$ON CONFLICT (business_id, invoice_number) DO NOTHING
  RETURNING id, public_receipt_token INTO v_order_id, v_receipt_token;
  EXIT WHEN FOUND;
  END LOOP;
  IF v_order_id IS NULL THEN
    RAISE EXCEPTION 'Nomor nota belum tersedia. Transaksi dibatalkan. Periksa riwayat sebelum mencoba lagi.';
  END IF;$new$);
  EXECUTE fn;
END $migration$;
