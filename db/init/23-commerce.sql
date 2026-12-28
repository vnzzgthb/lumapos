-- Incremental migration. No historical orders are imported or posted.
CREATE TABLE IF NOT EXISTS public.channel_links (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
 outlet_id uuid NOT NULL, channel text NOT NULL CHECK(channel IN
  ('menu','shopee','tokopedia','gofood','grabfood','shopeefood')),
 label text NOT NULL DEFAULT '', key_hash bytea NOT NULL UNIQUE,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(outlet_id,channel,label),
 FOREIGN KEY(business_id,outlet_id) REFERENCES public.outlets(business_id,id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS public.channel_orders (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
 outlet_id uuid NOT NULL, channel text NOT NULL, external_id text NOT NULL,
 label text NOT NULL DEFAULT '', items jsonb NOT NULL, source_items jsonb NOT NULL,
 state text NOT NULL DEFAULT 'new' CHECK(state IN ('new','accepted','cancelled','completed')),
 operator_id uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
 order_id uuid UNIQUE REFERENCES public.orders(id),
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(outlet_id,channel,external_id),
 FOREIGN KEY(business_id,outlet_id) REFERENCES public.outlets(business_id,id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS channel_inbox ON public.channel_orders(outlet_id,state,created_at);
CREATE TABLE IF NOT EXISTS public.payment_requests (
 id uuid PRIMARY KEY, business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
 outlet_id uuid NOT NULL, cashier_id uuid NOT NULL REFERENCES public.app_users(id),
 shift_id uuid NOT NULL REFERENCES public.cashier_shifts(id) ON DELETE CASCADE,
 request_key uuid NOT NULL UNIQUE, amount numeric(18,2) NOT NULL CHECK(amount>0),
 payload jsonb NOT NULL, provider_id text UNIQUE, image_url text,
 state text NOT NULL CHECK(state IN ('creating','pending','settled','failed','review')),
 order_id uuid UNIQUE REFERENCES public.orders(id), created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(business_id,outlet_id) REFERENCES public.outlets(business_id,id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS one_live_request_per_shift ON public.payment_requests(shift_id)
 WHERE state IN ('creating','pending','review');
CREATE TABLE IF NOT EXISTS public.period_closures (
 business_id uuid NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
 month_start date NOT NULL CHECK(extract(day from month_start)=1),
 snapshot jsonb NOT NULL, closed_by uuid NOT NULL REFERENCES public.app_users(id),
 closed_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(business_id,month_start)
);
ALTER TABLE public.channel_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.channel_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.period_closures ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS manage_links ON public.channel_links;
CREATE POLICY manage_links ON public.channel_links USING (public.get_staff_role(business_id)='owner');
DROP POLICY IF EXISTS operate_inbox ON public.channel_orders;
CREATE POLICY operate_inbox ON public.channel_orders USING (
 public.outlet_in_scope(business_id,outlet_id) AND public.get_staff_role(business_id) IN ('owner','cashier','outlet_manager'));
DROP POLICY IF EXISTS own_payments ON public.payment_requests;
CREATE POLICY own_payments ON public.payment_requests USING (
 public.outlet_in_scope(business_id,outlet_id) AND cashier_id=public.current_app_user_id());
DROP POLICY IF EXISTS close_period ON public.period_closures;
CREATE POLICY close_period ON public.period_closures USING (public.get_staff_role(business_id)='owner');

-- Token selects one outlet and source. Guests never supply business IDs, prices or accounting data.
CREATE OR REPLACE FUNCTION public.channel_exchange(secret text, src text, ref text, lines jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog, public, pg_temp AS $fn$
DECLARE
 link public.channel_links%ROWTYPE;
 previous public.channel_orders%ROWTYPE;
 catalog jsonb; snapshot jsonb; shop text; item_count int;
BEGIN
 SELECT l.* INTO link FROM public.channel_links l JOIN public.outlets o
 ON o.business_id=l.business_id AND o.id=l.outlet_id AND o.is_active
 JOIN public.businesses b ON b.id=o.business_id
 JOIN public.app_users u ON u.id=b.owner_user_id
 WHERE NOT EXISTS (SELECT FROM public.platform_owner_whitelist w
   WHERE (w.user_id=u.id OR lower(w.email)=lower(u.email)) AND
   (w.status='suspended' OR w.deleted_at IS NOT NULL OR w.expires_at<=now()))
 AND l.key_hash=public.digest(secret,'sha256') AND l.channel=src FOR SHARE OF l;
 IF NOT FOUND THEN RAISE EXCEPTION 'Akses kanal tidak tersedia.'; END IF;
 IF ref IS NOT NULL THEN
   IF length(ref) NOT BETWEEN 1 AND 90 THEN RAISE EXCEPTION 'Referensi tidak valid.'; END IF;
   IF lines IS NOT NULL THEN
     PERFORM pg_advisory_xact_lock(hashtextextended('channel:'||link.outlet_id::text||':'||src,0));
   END IF;
   SELECT * INTO previous FROM public.channel_orders
    WHERE outlet_id=link.outlet_id AND channel=src AND external_id=ref;
   IF FOUND THEN
     IF previous.label<>link.label OR (lines IS NOT NULL AND previous.source_items<>lines) THEN
       RAISE EXCEPTION 'Referensi sudah dipakai untuk pesanan berbeda.';
     END IF;
     RETURN jsonb_build_object('reference',ref,'status',previous.state);
   ELSIF lines IS NULL THEN RAISE EXCEPTION 'Pesanan tidak ditemukan.';
   END IF;
   IF jsonb_typeof(lines)<>'array' OR jsonb_array_length(lines) NOT BETWEEN 1 AND 40 THEN
     RAISE EXCEPTION 'Daftar barang tidak valid.';
   END IF;
   IF (SELECT count(*) FROM public.channel_orders WHERE outlet_id=link.outlet_id AND channel=src
      AND created_at>now()-interval '1 minute') >= (CASE WHEN src='menu' THEN 30 ELSE 180 END) THEN
     RAISE EXCEPTION 'Terlalu banyak pesanan. Coba lagi nanti.';
   END IF;
 END IF;
 SELECT name INTO shop FROM public.outlets WHERE id=link.outlet_id;
 SELECT coalesce(jsonb_agg(jsonb_build_object(
   'id',coalesce(v.id,p.id),'product_id',p.id,'variant_id',v.id,
   'sku',coalesce(v.sku,p.sku),'name',concat_ws(' · ',p.name,v.variant_name),
   'price',CASE WHEN src IN ('gofood','grabfood','shopeefood')
     THEN coalesce(v.ojol_price,v.sell_price,p.ojol_price,p.sell_price) ELSE coalesce(v.sell_price,
       (p.outlet_overrides->link.outlet_id::text->>'sell_price')::numeric(18,2),p.sell_price) END,
   'stock',CASE WHEN p.track_inventory THEN greatest(0,floor(coalesce(ib.qty_on_hand,0))) ELSE NULL END
 ) ORDER BY p.name,v.variant_name),'[]'::jsonb) INTO catalog
 FROM public.products p LEFT JOIN public.product_variants v
  ON v.business_id=p.business_id AND v.product_id=p.id AND v.is_active
 LEFT JOIN public.inventory_balances ib ON ib.business_id=p.business_id AND ib.outlet_id=link.outlet_id
  AND ib.product_id=p.id AND ib.variant_id IS NOT DISTINCT FROM v.id
 WHERE p.business_id=link.business_id AND p.is_active AND p.is_sellable
  AND p.product_type IN ('single','variant','service') AND (p.product_type<>'variant' OR v.id IS NOT NULL)
  AND NOT p.has_bom_recipe AND public.product_at_outlet(p.outlet_overrides,link.outlet_id)
  AND (ref IS NULL OR EXISTS(SELECT FROM jsonb_array_elements(lines) x WHERE x->>'id'=coalesce(v.id,p.id)::text));
 IF ref IS NULL THEN
   IF src='menu' THEN
     SELECT coalesce(jsonb_agg((x-'stock'-'product_id'-'variant_id'-'sku') ||
       jsonb_build_object('available',x->>'stock' IS NULL OR (x->>'stock')::numeric>0)),'[]') INTO catalog
       FROM jsonb_array_elements(catalog) x;
   END IF;
   RETURN jsonb_build_object('shop',shop,'label',link.label,'products',catalog);
 END IF;
 SELECT jsonb_agg((c-'stock'-'sku')||jsonb_build_object('qty',(x->>'qty')::int,
    'price',coalesce((SELECT tier_price FROM public.product_price_tiers t
       WHERE t.product_id=(c->>'product_id')::uuid AND (t.variant_id IS NULL OR t.variant_id=(c->>'variant_id')::uuid)
       AND (x->>'qty')::int>=t.min_qty AND (t.max_qty IS NULL OR (x->>'qty')::int<=t.max_qty)
       ORDER BY (t.variant_id IS NOT NULL) DESC,t.min_qty DESC LIMIT 1),(c->>'price')::numeric))),count(DISTINCT x->>'id')
 INTO snapshot,item_count FROM jsonb_array_elements(lines) x JOIN jsonb_array_elements(catalog) c
 ON x->>'id'=c->>'id' WHERE x->>'qty' ~ '^[1-9][0-9]{0,2}$'
 AND (c->>'stock' IS NULL OR (c->>'stock')::numeric >= (x->>'qty')::int);
 IF item_count<>jsonb_array_length(lines) THEN RAISE EXCEPTION 'Barang kosong, berulang atau jumlah tidak sesuai.'; END IF;
 INSERT INTO public.channel_orders(business_id,outlet_id,channel,label,external_id,items,source_items)
 VALUES(link.business_id,link.outlet_id,src,link.label,ref,snapshot,lines);
 RETURN jsonb_build_object('reference',ref,'status','new');
END $fn$;
REVOKE ALL ON FUNCTION public.channel_exchange(text,text,text,jsonb) FROM PUBLIC;

-- Protect journal headers and their lines, including edits to prior periods.
CREATE OR REPLACE FUNCTION public.guard_closed_month() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $fn$
DECLARE b uuid; d date; prior date;
BEGIN
 b:=CASE WHEN TG_OP='DELETE' THEN OLD.business_id ELSE NEW.business_id END;
 IF TG_OP='UPDATE' AND OLD.business_id<>NEW.business_id THEN
   RAISE EXCEPTION 'Jurnal tidak boleh berpindah usaha.';
 END IF;
 PERFORM pg_advisory_xact_lock_shared(hashtextextended('period:'||b::text,0));
 IF NOT EXISTS (SELECT FROM public.period_closures WHERE business_id=b) THEN
   IF TG_OP='DELETE' THEN RETURN OLD; END IF;
   RETURN NEW;
 END IF;
 IF TG_TABLE_NAME='journal_entries' THEN
   IF TG_OP<>'INSERT' THEN prior:=OLD.entry_date; END IF;
   IF TG_OP<>'DELETE' THEN d:=NEW.entry_date; END IF;
 ELSE
   IF TG_OP<>'INSERT' THEN SELECT entry_date INTO prior FROM public.journal_entries WHERE id=OLD.journal_entry_id; END IF;
   IF TG_OP<>'DELETE' THEN SELECT entry_date INTO d FROM public.journal_entries WHERE id=NEW.journal_entry_id; END IF;
 END IF;
 IF EXISTS (SELECT FROM public.period_closures WHERE business_id=b AND
    month_start IN (date_trunc('month',d)::date,date_trunc('month',prior)::date)) THEN
    RAISE EXCEPTION 'Bulan pembukuan sudah ditutup.';
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION public.guard_closed_month() FROM PUBLIC;
DROP TRIGGER IF EXISTS closed_month ON public.journal_entries;
CREATE TRIGGER closed_month BEFORE INSERT OR UPDATE OR DELETE ON public.journal_entries
 FOR EACH ROW EXECUTE FUNCTION public.guard_closed_month();
DROP TRIGGER IF EXISTS closed_month ON public.journal_lines;
CREATE TRIGGER closed_month BEFORE INSERT OR UPDATE OR DELETE ON public.journal_lines
 FOR EACH ROW EXECUTE FUNCTION public.guard_closed_month();

-- Acquire the shift row lock before the preview savepoint. Cashiers cannot edit shifts directly.
CREATE OR REPLACE FUNCTION public.guard_payment_shift() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $fn$
BEGIN
 PERFORM 1 FROM public.cashier_shifts WHERE id=NEW.shift_id AND business_id=NEW.business_id
   AND outlet_id=NEW.outlet_id AND cashier_id=NEW.cashier_id AND status='open' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Periksa shift aktif.'; END IF;
 RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION public.guard_payment_shift() FROM PUBLIC;
DROP TRIGGER IF EXISTS payment_shift ON public.payment_requests;
CREATE TRIGGER payment_shift BEFORE INSERT ON public.payment_requests
 FOR EACH ROW EXECUTE FUNCTION public.guard_payment_shift();

CREATE OR REPLACE FUNCTION public.guard_pending_payment() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $fn$
BEGIN
 IF EXISTS (SELECT FROM public.payment_requests WHERE shift_id=OLD.id AND state IN ('creating','pending','review')) THEN
   RAISE EXCEPTION 'Periksa pembayaran QRIS dinamis sebelum menutup shift.';
 END IF;
 RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION public.guard_pending_payment() FROM PUBLIC;
DROP TRIGGER IF EXISTS pending_payment ON public.cashier_shifts;
CREATE TRIGGER pending_payment BEFORE UPDATE OF status ON public.cashier_shifts
 FOR EACH ROW WHEN (OLD.status='open' AND NEW.status='closed') EXECUTE FUNCTION public.guard_pending_payment();

-- The callback looks up only the scope of the signed order. No tender data is returned.
CREATE OR REPLACE FUNCTION public.payment_scope(k uuid)
RETURNS TABLE(business_id uuid,outlet_id uuid,cashier_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $fn$
 SELECT p.business_id,p.outlet_id,p.cashier_id FROM public.payment_requests p WHERE p.id=k
$fn$;
REVOKE ALL ON FUNCTION public.payment_scope(uuid) FROM PUBLIC;

-- One branch-scoped snapshot for the POS. Aggregate JSON once, including sale
-- units, so the HTTP worker need not decode, merge and re-encode every row.
CREATE OR REPLACE FUNCTION public.pos_catalog_json(b uuid, o uuid)
RETURNS json LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $catalog$
BEGIN
 IF NOT public.outlet_in_scope(b,o) OR NOT EXISTS (
   SELECT FROM public.outlets WHERE id=o AND business_id=b AND is_active
 ) THEN RAISE EXCEPTION 'Cabang tidak tersedia.'; END IF;
 RETURN (
   SELECT coalesce(json_agg(item),'[]'::json) FROM (
     SELECT p.id,p.category_id,p.sku,p.barcode,p.name,p.image_url,p.product_type,
       coalesce((p.outlet_overrides->o::text->>'sell_price')::numeric(18,2),p.sell_price) sell_price,
       coalesce(p.ojol_price,p.sell_price) ojol_price,p.track_inventory,p.is_favorite,
       coalesce(ib.qty_on_hand,0) qty_on_hand,coalesce(ib.reorder_point,5) reorder_point,
       coalesce(v.items,'[]'::json) variants,coalesce(t.items,'[]'::json) price_tiers,
       coalesce(u.items,'[]'::json) uom_conversions
     FROM public.products p
     LEFT JOIN public.inventory_balances ib ON ib.business_id=b AND ib.outlet_id=o
       AND ib.product_id=p.id AND ib.variant_id IS NULL
     LEFT JOIN (
       SELECT pv.product_id,json_agg(json_build_object(
         'id',pv.id,'sku',pv.sku,'barcode',pv.barcode,'variant_name',pv.variant_name,
         'sell_price',pv.sell_price,'ojol_price',coalesce(pv.ojol_price,pv.sell_price),
         'qty_on_hand',coalesce(bal.qty_on_hand,0)) ORDER BY pv.id) items
       FROM public.product_variants pv LEFT JOIN public.inventory_balances bal
         ON bal.business_id=b AND bal.outlet_id=o AND bal.product_id=pv.product_id AND bal.variant_id=pv.id
       WHERE pv.business_id=b AND pv.is_active GROUP BY pv.product_id
     ) v ON v.product_id=p.id
     LEFT JOIN (
       SELECT pt.product_id,json_agg(json_build_object(
         'variant_id',pt.variant_id,'min_qty',pt.min_qty,'max_qty',pt.max_qty,
         'tier_price',pt.tier_price) ORDER BY pt.min_qty) items
       FROM public.product_price_tiers pt WHERE pt.business_id=b GROUP BY pt.product_id
     ) t ON t.product_id=p.id
     LEFT JOIN (
       SELECT uc.product_id,json_agg(json_build_object(
         'product_id',uc.product_id,'unit_id',uc.unit_id,'unit_short',un.short_name,
         'conversion_factor',uc.conversion_factor::text,'sell_price',uc.sell_price::text)
         ORDER BY uc.conversion_factor) items
       FROM public.product_uom_conversions uc JOIN public.units un ON un.id=uc.unit_id AND un.business_id=b
       WHERE uc.business_id=b GROUP BY uc.product_id
     ) u ON u.product_id=p.id
     WHERE p.business_id=b AND p.is_active AND p.is_sellable
       AND public.product_at_outlet(p.outlet_overrides,o)
     ORDER BY p.is_favorite DESC,p.name,p.id
   ) item
 );
END $catalog$;
REVOKE ALL ON FUNCTION public.pos_catalog_json(uuid,uuid) FROM PUBLIC;

DO $grant$
BEGIN
 IF EXISTS (SELECT FROM pg_roles WHERE rolname='lumapos_app') THEN
   GRANT SELECT,INSERT,DELETE ON public.channel_links,public.period_closures TO lumapos_app;
   GRANT SELECT,UPDATE ON public.channel_orders TO lumapos_app;
   GRANT SELECT,INSERT,UPDATE ON public.payment_requests TO lumapos_app;
   GRANT EXECUTE ON FUNCTION public.pos_catalog_json(uuid,uuid) TO lumapos_app;
   GRANT EXECUTE ON FUNCTION public.payment_scope(uuid) TO lumapos_app;
   GRANT EXECUTE ON FUNCTION public.channel_exchange(text,text,text,jsonb) TO lumapos_app;
 END IF;
END $grant$;
