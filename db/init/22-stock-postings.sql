-- Additive and replayable. No mutations of pre-existing movements or journals.
ALTER TABLE public.stock_movements ADD COLUMN IF NOT EXISTS receipt_source text
  CHECK (receipt_source IN ('capital','surplus'));
ALTER TABLE public.journal_entries ADD COLUMN IF NOT EXISTS stock_movement_id bigint;
CREATE UNIQUE INDEX IF NOT EXISTS journal_one_per_receipt
  ON public.journal_entries (business_id, stock_movement_id) WHERE stock_movement_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS stock_quick_request
  ON public.stock_movements (business_id, reference_id)
  WHERE reference_type='quick_restock' AND reference_id IS NOT NULL;

-- Use the caller's RLS and the original movement's business, branch and cost.
-- A historical correction is dated today (WIB) and never changes old movements.
CREATE OR REPLACE FUNCTION public.post_stock_receipt(
  business uuid, movement bigint, source text, correction boolean
) RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER
SET search_path = pg_catalog, public, pg_temp AS $post$
DECLARE
  m public.stock_movements%ROWTYPE;
  amount numeric(18,2);
  entry uuid;
  actor uuid := public.current_app_user_id();
  counterpart text;
BEGIN
  SELECT * INTO STRICT m FROM public.stock_movements
    WHERE business_id=business AND id=movement FOR UPDATE;
  IF actor IS NULL OR source IS NULL OR source NOT IN ('capital','surplus')
     OR correction IS NULL OR m.qty_change<=0 OR m.unit_cost<0
     OR NOT COALESCE((m.reference_type='initial_stock' AND m.movement_type='initial' AND source='capital')
         OR (m.reference_type='quick_restock' AND m.movement_type='adjustment_in'),false)
     OR (correction AND public.get_staff_role(business) IS DISTINCT FROM 'owner')
     OR (NOT correction AND (m.created_by IS DISTINCT FROM actor
                             OR source<>COALESCE(m.receipt_source,'capital'))) THEN
    RAISE EXCEPTION 'Mutasi stok atau sumber barang tidak sesuai.';
  END IF;
  amount := round(m.qty_change*m.unit_cost,2);
  IF amount=0 THEN RETURN NULL; END IF;
  counterpart := CASE WHEN source='capital' THEN '3101' ELSE '4201' END;
  IF (SELECT count(*) FROM public.chart_of_accounts WHERE business_id=business
      AND code IN ('1201',counterpart))<>2 THEN
    RAISE EXCEPTION 'Akun persediaan atau akun lawan belum tersedia.';
  END IF;
  INSERT INTO public.journal_entries
    (business_id,outlet_id,entry_number,entry_date,reference_type,reference_id,
     stock_movement_id,description,created_by)
  VALUES (business,m.outlet_id,'JRN-STK-'||m.id,
          (CASE WHEN correction THEN now() ELSE m.created_at END AT TIME ZONE 'Asia/Jakarta')::date,
          CASE WHEN correction THEN 'stock_correction' ELSE m.reference_type END,m.product_id,
          m.id,concat(CASE WHEN correction THEN 'Koreksi ' ELSE '' END,
            CASE WHEN m.reference_type='initial_stock' THEN 'Stok awal' ELSE 'Stok masuk cepat' END,
            ' #',m.id,CASE WHEN source='capital' THEN ' · modal barang' ELSE ' · surplus fisik' END),actor)
  RETURNING id INTO entry;
  INSERT INTO public.journal_lines(journal_entry_id,business_id,account_code,debit,credit)
    VALUES (entry,business,'1201',amount,0),(entry,business,counterpart,0,amount);
  RETURN entry;
END $post$;
REVOKE ALL ON FUNCTION public.post_stock_receipt(uuid,bigint,text,boolean) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.journal_stock_receipt() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public, pg_temp AS $post$
BEGIN
  PERFORM public.post_stock_receipt(NEW.business_id,NEW.id,COALESCE(NEW.receipt_source,'capital'),false);
  RETURN NEW;
END $post$;
REVOKE ALL ON FUNCTION public.journal_stock_receipt() FROM PUBLIC;
DROP TRIGGER IF EXISTS post_stock_receipt ON public.stock_movements;
CREATE TRIGGER post_stock_receipt AFTER INSERT ON public.stock_movements
  FOR EACH ROW WHEN (NEW.reference_type IN ('initial_stock','quick_restock'))
  EXECUTE FUNCTION public.journal_stock_receipt();

-- Value remaining FIFO layers, not the pre-sale average. Flag legacy balances
-- that are missing layers rather than posting an estimated historical correction.
CREATE OR REPLACE VIEW public.inventory_valued WITH (security_invoker=true) AS
SELECT ib.*,
  round(CASE WHEN b.costing_method='fifo' AND f.qty=ib.qty_on_hand
             THEN f.cost ELSE ib.qty_on_hand*ib.avg_cost END,2) AS stock_value,
  (ib.qty_on_hand<0 OR (b.costing_method='fifo' AND coalesce(f.qty,0)<>ib.qty_on_hand)) AS check_layers,
  CASE WHEN b.costing_method='fifo' AND f.qty=ib.qty_on_hand AND f.qty>0
       THEN round(f.cost/f.qty,4) ELSE ib.avg_cost END AS stock_unit_cost
FROM public.inventory_balances ib
JOIN public.businesses b ON b.id=ib.business_id
LEFT JOIN LATERAL (
  SELECT sum(x.remaining_qty) qty, sum(x.remaining_qty*x.unit_cost) cost
  FROM public.inventory_batches x
  WHERE x.business_id=ib.business_id AND x.outlet_id=ib.outlet_id
    AND x.product_id=ib.product_id AND x.variant_id IS NOT DISTINCT FROM ib.variant_id
    AND x.remaining_qty>0 AND b.costing_method='fifo'
) f ON true;

DO $grant$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='lumapos_app') THEN
    GRANT EXECUTE ON FUNCTION public.post_stock_receipt(uuid,bigint,text,boolean) TO lumapos_app;
    GRANT SELECT ON public.inventory_valued TO lumapos_app;
  END IF;
END $grant$;
