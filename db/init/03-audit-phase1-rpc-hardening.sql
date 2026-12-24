-- ============================================================================
-- LumaPOS Audit Tahap 1: SQL RPC Hardening & Accounting Integrity (Idempoten)
-- Aman dijalankan ulang pada VPS existing maupun fresh Docker init.
-- Jalankan di VPS:
--   docker exec -i lumapos-db psql -U lumapos -d lumapos < db/init/03-audit-phase1-rpc-hardening.sql
-- ============================================================================

BEGIN;

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS payment_surcharge_amount NUMERIC(18,2) NOT NULL DEFAULT 0.00;

-- KDS hanya untuk kanal F&B; order ritel/grosir/jasa tidak boleh membawa tiket KDS.
UPDATE public.orders
SET kds_status = NULL
WHERE order_type NOT IN ('dine_in', 'takeaway', 'ojol', 'delivery')
  AND kds_status IS NOT NULL;

-- 1. Hapus overload 3-argumen get_financial_statements agar tidak ambigu
DROP FUNCTION IF EXISTS public.get_financial_statements(UUID, DATE, DATE);

-- 2. Bersihkan tarif MDR nyasar pada akun Kas Laci / Brankas (tunai tidak kena MDR)
UPDATE public.financial_accounts
SET mdr_rate_pct = 0.00, mdr_min_amount = 0.00
WHERE account_type IN ('cash_drawer', 'cash_vault')
  AND (mdr_rate_pct <> 0.00 OR mdr_min_amount <> 0.00);

-- 3. RPC Inti Terbarui (get_pos_catalog, process_pos_checkout, close_shift_blind, approve_void_refund, receive_purchase_order, run_monthly_asset_depreciation, get_owner_dashboard_overview, get_financial_statements)
CREATE OR REPLACE FUNCTION public.get_pos_catalog(p_business_id UUID, p_outlet_id UUID)
RETURNS JSONB AS $$
BEGIN
  IF NOT public.is_business_member(p_business_id) THEN
    RAISE EXCEPTION 'Akses ditolak.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.outlets WHERE id = p_outlet_id AND business_id = p_business_id AND is_active = TRUE
  ) THEN
    RAISE EXCEPTION 'Cabang tidak ditemukan atau tidak aktif.';
  END IF;

  RETURN (
    SELECT COALESCE(jsonb_agg(
      jsonb_build_object(
        'id', p.id,
        'category_id', p.category_id,
        'sku', p.sku,
        'barcode', p.barcode,
        'name', p.name,
        'image_url', p.image_url,
        'product_type', p.product_type,
        'sell_price', COALESCE((p.outlet_overrides->p_outlet_id::TEXT->>'sell_price')::NUMERIC(18,2), p.sell_price),
        'ojol_price', COALESCE(p.ojol_price, p.sell_price),
        'track_inventory', p.track_inventory,
        'is_favorite', p.is_favorite,
        'qty_on_hand', COALESCE(ib.qty_on_hand, 0),
        'reorder_point', COALESCE(ib.reorder_point, 5),
        'variants', COALESCE((
          SELECT jsonb_agg(jsonb_build_object(
            'id', pv.id, 'sku', pv.sku, 'barcode', pv.barcode,
            'variant_name', pv.variant_name, 'sell_price', pv.sell_price,
            'ojol_price', COALESCE(pv.ojol_price, pv.sell_price),
            'qty_on_hand', COALESCE(ibv.qty_on_hand, 0)
          ))
          FROM public.product_variants pv
          LEFT JOIN public.inventory_balances ibv
            ON ibv.outlet_id = p_outlet_id AND ibv.product_id = p.id AND ibv.variant_id = pv.id
          WHERE pv.product_id = p.id AND pv.is_active = TRUE
        ), '[]'::JSONB),
        'price_tiers', COALESCE((
          SELECT jsonb_agg(jsonb_build_object(
            'variant_id', pt.variant_id,
            'min_qty', pt.min_qty, 'max_qty', pt.max_qty, 'tier_price', pt.tier_price
          ) ORDER BY pt.min_qty ASC)
          FROM public.product_price_tiers pt WHERE pt.product_id = p.id
        ), '[]'::JSONB)
      ) ORDER BY p.is_favorite DESC, p.name ASC
    ), '[]'::JSONB)
    FROM public.products p
    LEFT JOIN public.inventory_balances ib
      ON ib.outlet_id = p_outlet_id AND ib.product_id = p.id AND ib.variant_id IS NULL
    WHERE p.business_id = p_business_id
      AND p.is_active = TRUE
      AND p.is_sellable = TRUE
      AND (
        COALESCE(jsonb_array_length(p.outlet_overrides->'allowed_outlet_ids'), 0) = 0
        OR (p.outlet_overrides->'allowed_outlet_ids') ? (p_outlet_id::text)
      )
      AND COALESCE((p.outlet_overrides->p_outlet_id::TEXT->>'is_available')::BOOLEAN, TRUE) = TRUE
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE;

-- ----------------------------------------------------------------------------
-- RPC 4: ATOMIC POS CHECKOUT (ACID: Idempotency + Lock + BOM/FIFO/Avg + Journal)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.process_pos_checkout(p_payload JSONB)
RETURNS JSONB AS $$
DECLARE
  v_biz_id UUID := NULLIF(p_payload->>'business_id', '')::UUID;
  v_outlet_id UUID := NULLIF(p_payload->>'outlet_id', '')::UUID;
  v_shift_id UUID := NULLIF(p_payload->>'shift_id', '')::UUID;
  v_idem_key UUID := NULLIF(p_payload->>'idempotency_key', '')::UUID;
  v_customer_id UUID := NULLIF(p_payload->>'customer_id', '')::UUID;
  v_order_type public.order_type := COALESCE((p_payload->>'order_type')::public.order_type, 'retail');
  v_voucher_code TEXT := NULLIF(TRIM(p_payload->>'voucher_code'), '');

  v_staff public.staff_memberships%ROWTYPE;
  v_biz public.businesses%ROWTYPE;
  v_outlet public.outlets%ROWTYPE;
  v_existing public.orders%ROWTYPE;
  v_order_id UUID;
  v_invoice_no TEXT;
  v_receipt_token TEXT;

  v_item JSONB;
  v_pay JSONB;
  v_prod public.products%ROWTYPE;
  v_var public.product_variants%ROWTYPE;
  v_uom RECORD;
  v_uom_matched BOOLEAN := FALSE;
  v_inv public.inventory_balances%ROWTYPE;
  v_bom RECORD;
  v_batch RECORD;
  v_fin_acc public.financial_accounts%ROWTYPE;
  v_voucher public.vouchers%ROWTYPE;
  v_cust public.customers%ROWTYPE;

  v_qty NUMERIC(18,4);
  v_base_qty NUMERIC(18,4);
  v_conv NUMERIC(18,4);
  v_unit_price NUMERIC(18,2);
  v_tier_price NUMERIC(18,2);
  v_mod_total NUMERIC(18,2);
  v_item_disc_pct NUMERIC(5,2);
  v_item_disc_amt NUMERIC(18,2);
  v_line_gross NUMERIC(18,2);
  v_line_net NUMERIC(18,2);
  v_item_cogs NUMERIC(18,2);
  v_bom_cogs NUMERIC(18,2);
  v_need_qty NUMERIC(18,4);
  v_take_qty NUMERIC(18,4);
  v_sales_credit NUMERIC(18,2);

  v_gross_total NUMERIC(18,2) := 0.00;
  v_discount_total NUMERIC(18,2) := 0.00;
  v_voucher_disc NUMERIC(18,2) := 0.00;
  v_taxable_base NUMERIC(18,2) := 0.00;
  v_service_amt NUMERIC(18,2) := 0.00;
  v_tax_amt NUMERIC(18,2) := 0.00;
  v_pre_round NUMERIC(18,2) := 0.00;
  v_rounding_amt NUMERIC(18,2) := 0.00;
  v_net_total NUMERIC(18,2) := 0.00;
  v_base_net_total NUMERIC(18,2) := 0.00;
  v_surcharge_amt NUMERIC(18,2) := 0.00;
  v_remaining_base NUMERIC(18,2) := 0.00;
  v_total_cogs NUMERIC(18,2) := 0.00;
  v_total_mdr NUMERIC(18,2) := 0.00;
  v_total_paid NUMERIC(18,2) := 0.00;
  v_change_amt NUMERIC(18,2) := 0.00;
  v_points_earned INTEGER := 0;
  v_journal_id UUID;
  v_cogs_breakdown JSONB := '[]'::JSONB;
BEGIN
  IF v_biz_id IS NULL OR v_outlet_id IS NULL OR v_shift_id IS NULL OR v_idem_key IS NULL THEN
    RAISE EXCEPTION 'Payload transaksi POS tidak lengkap (business_id, outlet_id, shift_id, idempotency_key wajib diisi).';
  END IF;

  -- 1. Validasi Auth, Role & Tenant TERLEBIH DAHULU (mencegah kebocoran idempotency lintas tenant)
  SELECT * INTO v_staff FROM public.staff_memberships
  WHERE user_id = public.current_app_user_id() AND business_id = v_biz_id AND is_active = TRUE;
  IF NOT FOUND OR v_staff.role NOT IN ('owner', 'outlet_manager', 'cashier') THEN
    RAISE EXCEPTION 'AKSES DITOLAK: Anda tidak memiliki izin melakukan transaksi POS.';
  END IF;

  IF v_staff.role <> 'owner' AND v_staff.outlet_id IS NOT NULL AND v_staff.outlet_id <> v_outlet_id THEN
    RAISE EXCEPTION 'AKSES DITOLAK: Akun Anda hanya diizinkan bertransaksi pada cabang yang ditugaskan.';
  END IF;

  -- 2. Idempotency Guard terisolasi per business_id (Anti-Duplikasi Offline Sync)
  SELECT * INTO v_existing FROM public.orders
  WHERE idempotency_key = v_idem_key AND business_id = v_biz_id;
  IF FOUND THEN
    RETURN jsonb_build_object(
      'order_id', v_existing.id,
      'invoice_number', v_existing.invoice_number,
      'public_receipt_token', v_existing.public_receipt_token,
      'gross_amount', v_existing.gross_amount,
      'discount_amount', v_existing.discount_amount,
      'tax_amount', v_existing.tax_amount,
      'service_charge_amount', v_existing.service_charge_amount,
      'rounding_amount', v_existing.rounding_amount,
      'payment_surcharge_amount', COALESCE(v_existing.payment_surcharge_amount, 0.00),
      'net_amount', v_existing.net_amount,
      'paid_amount', v_existing.paid_amount,
      'change_amount', v_existing.change_amount,
      'status', v_existing.status,
      'idempotent_replay', TRUE
    );
  END IF;

  IF jsonb_typeof(p_payload->'items') <> 'array' OR jsonb_array_length(p_payload->'items') = 0 THEN
    RAISE EXCEPTION 'Keranjang transaksi tidak boleh kosong.';
  END IF;

  IF jsonb_typeof(p_payload->'payments') <> 'array' OR jsonb_array_length(p_payload->'payments') = 0 THEN
    RAISE EXCEPTION 'Minimal 1 metode pembayaran wajib diisi.';
  END IF;

  -- 3. Validasi Bisnis, Cabang & Shift Aktif (Terisolasi per business_id)
  SELECT * INTO v_biz FROM public.businesses WHERE id = v_biz_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Usaha tidak ditemukan.';
  END IF;

  SELECT * INTO v_outlet FROM public.outlets WHERE id = v_outlet_id AND business_id = v_biz_id AND is_active = TRUE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Cabang tidak ditemukan atau tidak aktif.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.cashier_shifts
    WHERE id = v_shift_id AND business_id = v_biz_id AND outlet_id = v_outlet_id AND status = 'open'
  ) THEN
    RAISE EXCEPTION 'SHIFT TIDAK AKTIF: Buka shift kasir terlebih dahulu sebelum checkout.';
  END IF;

  -- Kunci & validasi kepemilikan Member/Pelanggan di awal (anti lintas-tenant & 3-valued logic NULL)
  IF v_customer_id IS NOT NULL THEN
    SELECT * INTO v_cust FROM public.customers
    WHERE id = v_customer_id AND business_id = v_biz_id
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Member/Pelanggan tidak ditemukan pada usaha ini.';
    END IF;
  END IF;

  -- 4. Generate Nomor Faktur Unik
  v_invoice_no := format('%s-%s-%s-%s',
    v_outlet.invoice_prefix, v_outlet.code, TO_CHAR(NOW(), 'YYYYMMDD'),
    UPPER(SUBSTRING(gen_random_uuid()::TEXT FROM 1 FOR 6))
  );

  -- Insert Header Order Sementara (Akan diupdate setelah kalkulasi server selesai)
  INSERT INTO public.orders (
    business_id, outlet_id, shift_id, cashier_id, customer_id,
    idempotency_key, invoice_number, order_type, table_number,
    voucher_code, notes, is_offline_synced, local_created_at, kds_status
  ) VALUES (
    v_biz_id, v_outlet_id, v_shift_id, public.current_app_user_id(), v_customer_id,
    v_idem_key, v_invoice_no, v_order_type, p_payload->>'table_number',
    v_voucher_code, p_payload->>'notes', COALESCE((p_payload->>'is_offline_synced')::BOOLEAN, FALSE),
    COALESCE((p_payload->>'local_created_at')::TIMESTAMPTZ, NOW()),
    CASE WHEN v_order_type IN ('dine_in', 'takeaway', 'ojol', 'delivery') THEN 'queued' ELSE NULL END
  )
  RETURNING id, public_receipt_token INTO v_order_id, v_receipt_token;

  -- 5. Loop Setiap Item: Hitung Harga Server, Kunci Stok FOR UPDATE, Potong Stok/BOM, Hitung HPP
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_payload->'items') LOOP
    v_var := NULL;
    v_tier_price := NULL;
    SELECT * INTO v_prod FROM public.products
    WHERE id = NULLIF(v_item->>'product_id', '')::UUID AND business_id = v_biz_id AND is_active = TRUE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Produk % tidak ditemukan atau sudah diarsipkan.', v_item->>'product_id';
    END IF;

    IF jsonb_typeof(v_prod.outlet_overrides->'allowed_outlet_ids') = 'array'
       AND jsonb_array_length(v_prod.outlet_overrides->'allowed_outlet_ids') > 0
       AND NOT ((v_prod.outlet_overrides->'allowed_outlet_ids') ? v_outlet_id::TEXT) THEN
      RAISE EXCEPTION 'Produk % tidak tersedia untuk cabang ini.', v_prod.name;
    END IF;

    v_qty := NULLIF(v_item->>'qty', '')::NUMERIC(18,4);
    IF v_qty IS NULL OR v_qty <= 0 THEN
      RAISE EXCEPTION 'Qty produk % harus lebih besar dari 0.', v_prod.name;
    END IF;

    -- Jangan pernah percaya conversion_factor dari client; hanya pakai otoritatif dari DB
    v_conv := 1.0000;
    v_uom_matched := FALSE;

    -- Harga Dasar (Varian terverifikasi milik produk & tenant ini / Outlet Override / Ojol)
    IF NULLIF(v_item->>'variant_id', '') IS NOT NULL THEN
      SELECT * INTO v_var FROM public.product_variants
      WHERE id = (v_item->>'variant_id')::UUID
        AND product_id = v_prod.id
        AND business_id = v_biz_id
        AND is_active = TRUE;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Varian untuk produk % tidak valid atau sudah nonaktif.', v_prod.name;
      END IF;
      v_unit_price := CASE WHEN v_order_type = 'ojol' THEN COALESCE(v_var.ojol_price, v_var.sell_price) ELSE v_var.sell_price END;
    ELSE
      v_unit_price := CASE
        WHEN v_order_type = 'ojol' THEN COALESCE(v_prod.ojol_price, v_prod.sell_price)
        ELSE COALESCE((v_prod.outlet_overrides->v_outlet_id::TEXT->>'sell_price')::NUMERIC(18,2), v_prod.sell_price)
      END;
    END IF;

    -- Cek Konversi Multi-Satuan (UoM) Authoritative dari DB
    IF NULLIF(v_item->>'unit_id', '') IS NOT NULL THEN
      SELECT conversion_factor, sell_price INTO v_uom
      FROM public.product_uom_conversions
      WHERE business_id = v_biz_id
        AND product_id = v_prod.id
        AND unit_id = (v_item->>'unit_id')::UUID
      LIMIT 1;
      IF FOUND THEN
        v_uom_matched := TRUE;
        v_conv := GREATEST(0.0001, v_uom.conversion_factor);
        v_unit_price := COALESCE(v_uom.sell_price, ROUND(v_unit_price * v_conv, 2));
      END IF;
    END IF;

    v_base_qty := v_qty * v_conv;

    -- Cek Harga Grosir Bertingkat (Tiered Pricing, khusus satuan dasar)
    IF NOT v_uom_matched THEN
      SELECT tier_price INTO v_tier_price
      FROM public.product_price_tiers
      WHERE product_id = v_prod.id
        AND (variant_id IS NULL OR variant_id = NULLIF(v_item->>'variant_id', '')::UUID)
        AND v_qty >= min_qty AND (max_qty IS NULL OR v_qty <= max_qty)
      ORDER BY (variant_id IS NOT NULL) DESC, min_qty DESC LIMIT 1;
      IF v_tier_price IS NOT NULL THEN
        v_unit_price := v_tier_price;
      END IF;
    END IF;

    -- Hitung Extra Price Modifiers dari DB
    SELECT COALESCE(SUM(extra_price), 0.00) INTO v_mod_total
    FROM public.modifiers
    WHERE business_id = v_biz_id
      AND id = ANY(ARRAY(SELECT jsonb_array_elements_text(COALESCE(v_item->'modifiers', '[]'::JSONB))::UUID));

    -- Validasi Ketat Batas Diskon Kasir (tanpa bypass approved_override dari client)
    v_item_disc_pct := COALESCE(NULLIF(v_item->>'item_discount_pct', '')::NUMERIC(5,2), 0.00);
    IF v_item_disc_pct < 0.00 OR v_item_disc_pct > 100.00 THEN
      RAISE EXCEPTION 'Persentase diskon item harus berada di rentang 0%% hingga 100%%.';
    END IF;
    IF v_item_disc_pct > v_staff.max_discount_pct THEN
      RAISE EXCEPTION 'DISKON MELEBIHI BATAS: Maksimal diskon role Anda adalah % persen.', v_staff.max_discount_pct;
    END IF;

    v_line_gross := ROUND((v_unit_price + v_mod_total) * v_qty, 2);
    v_item_disc_amt := ROUND(v_line_gross * (v_item_disc_pct / 100.0), 2);
    v_line_net := v_line_gross - v_item_disc_amt;

    v_gross_total := v_gross_total + v_line_gross;
    v_discount_total := v_discount_total + v_item_disc_amt;

    -- Insert Order Item
    INSERT INTO public.order_items (
      business_id, order_id, product_id, variant_id, unit_id,
      product_name_snapshot, variant_name_snapshot, qty, conversion_factor,
      unit_price, modifiers_json, modifiers_total, discount_amount, line_total,
      assigned_staff_id, kitchen_notes
    ) VALUES (
      v_biz_id, v_order_id, v_prod.id, NULLIF(v_item->>'variant_id', '')::UUID, NULLIF(v_item->>'unit_id', '')::UUID,
      v_prod.name, v_var.variant_name, v_qty, v_conv,
      v_unit_price, COALESCE(v_item->'modifiers', '[]'::JSONB), v_mod_total, v_item_disc_amt, v_line_net,
      NULLIF(v_item->>'assigned_staff_id', '')::UUID, v_item->>'kitchen_notes'
    );

    -- Pengurangan Stok & Perhitungan HPP (BOM + FIFO atau Direct Item)
    v_item_cogs := 0.00;

    IF v_prod.has_bom_recipe THEN
      -- Potong Bahan Baku & Kemasan berdasarkan Resep BOM (mendukung FIFO & saldo negatif)
      FOR v_bom IN
        SELECT * FROM public.recipes_bom
        WHERE parent_product_id = v_prod.id
          AND (parent_variant_id IS NULL OR parent_variant_id = NULLIF(v_item->>'variant_id', '')::UUID)
      LOOP
        v_need_qty := (v_bom.qty_required / GREATEST(0.0001, v_bom.yield_factor)) * v_base_qty;
        v_bom_cogs := 0.00;

        SELECT * INTO v_inv FROM public.inventory_balances
        WHERE outlet_id = v_outlet_id AND product_id = v_bom.component_product_id
          AND COALESCE(variant_id, '00000000-0000-0000-0000-000000000000'::UUID) = COALESCE(v_bom.component_variant_id, '00000000-0000-0000-0000-000000000000'::UUID)
        FOR UPDATE;

        IF FOUND THEN
          IF v_biz.costing_method = 'fifo' THEN
            DECLARE
              v_rem_need NUMERIC(18,4) := v_need_qty;
            BEGIN
              FOR v_batch IN
                SELECT * FROM public.inventory_batches
                WHERE outlet_id = v_outlet_id AND product_id = v_bom.component_product_id
                  AND COALESCE(variant_id, '00000000-0000-0000-0000-000000000000'::UUID) = COALESCE(v_bom.component_variant_id, '00000000-0000-0000-0000-000000000000'::UUID)
                  AND remaining_qty > 0
                ORDER BY received_at ASC
                FOR UPDATE
              LOOP
                EXIT WHEN v_rem_need <= 0;
                v_take_qty := LEAST(v_rem_need, v_batch.remaining_qty);
                v_bom_cogs := v_bom_cogs + ROUND(v_take_qty * v_batch.unit_cost, 2);
                UPDATE public.inventory_batches SET remaining_qty = remaining_qty - v_take_qty WHERE id = v_batch.id;
                v_rem_need := v_rem_need - v_take_qty;
              END LOOP;
              IF v_rem_need > 0 THEN
                v_bom_cogs := v_bom_cogs + ROUND(v_rem_need * v_inv.avg_cost, 2);
              END IF;
            END;
          ELSE
            v_bom_cogs := ROUND(v_need_qty * v_inv.avg_cost, 2);
          END IF;

          v_item_cogs := v_item_cogs + v_bom_cogs;

          UPDATE public.inventory_balances
          SET qty_on_hand = qty_on_hand - v_need_qty,
              negative_stock_flag = (qty_on_hand - v_need_qty < 0)
          WHERE id = v_inv.id;

          INSERT INTO public.stock_movements (
            business_id, outlet_id, product_id, variant_id, movement_type,
            qty_change, qty_after, unit_cost, reference_type, reference_id, created_by
          ) VALUES (
            v_biz_id, v_outlet_id, v_bom.component_product_id, v_bom.component_variant_id, 'bom_out',
            -v_need_qty, v_inv.qty_on_hand - v_need_qty,
            CASE WHEN v_need_qty > 0 THEN ROUND(v_bom_cogs / v_need_qty, 4) ELSE v_inv.avg_cost END,
            'pos_order', v_order_id, public.current_app_user_id()
          );
        ELSE
          INSERT INTO public.inventory_balances (
            business_id, outlet_id, product_id, variant_id, qty_on_hand, avg_cost, last_purchase_cost, negative_stock_flag
          ) VALUES (
            v_biz_id, v_outlet_id, v_bom.component_product_id, v_bom.component_variant_id, -v_need_qty, 0.0000, 0.0000, TRUE
          );

          INSERT INTO public.stock_movements (
            business_id, outlet_id, product_id, variant_id, movement_type,
            qty_change, qty_after, unit_cost, reference_type, reference_id, created_by
          ) VALUES (
            v_biz_id, v_outlet_id, v_bom.component_product_id, v_bom.component_variant_id, 'bom_out',
            -v_need_qty, -v_need_qty, 0.0000, 'pos_order', v_order_id, public.current_app_user_id()
          );
        END IF;
      END LOOP;

    ELSIF v_prod.track_inventory THEN
      -- Lock Baris Stok Produk Langsung (Anti-Race Condition)
      SELECT * INTO v_inv FROM public.inventory_balances
      WHERE outlet_id = v_outlet_id AND product_id = v_prod.id
        AND COALESCE(variant_id, '00000000-0000-0000-0000-000000000000'::UUID) = COALESCE(NULLIF(v_item->>'variant_id', '')::UUID, '00000000-0000-0000-0000-000000000000'::UUID)
      FOR UPDATE;

      IF FOUND THEN
        IF v_biz.costing_method = 'fifo' THEN
          v_need_qty := v_base_qty;
          FOR v_batch IN
            SELECT * FROM public.inventory_batches
            WHERE outlet_id = v_outlet_id AND product_id = v_prod.id
              AND COALESCE(variant_id, '00000000-0000-0000-0000-000000000000'::UUID) = COALESCE(NULLIF(v_item->>'variant_id', '')::UUID, '00000000-0000-0000-0000-000000000000'::UUID)
              AND remaining_qty > 0
            ORDER BY received_at ASC
            FOR UPDATE
          LOOP
            EXIT WHEN v_need_qty <= 0;
            v_take_qty := LEAST(v_need_qty, v_batch.remaining_qty);
            v_item_cogs := v_item_cogs + ROUND(v_take_qty * v_batch.unit_cost, 2);
            UPDATE public.inventory_batches SET remaining_qty = remaining_qty - v_take_qty WHERE id = v_batch.id;
            v_need_qty := v_need_qty - v_take_qty;
          END LOOP;
          IF v_need_qty > 0 THEN
            v_item_cogs := v_item_cogs + ROUND(v_need_qty * v_inv.avg_cost, 2);
          END IF;
        ELSE
          v_item_cogs := ROUND(v_base_qty * v_inv.avg_cost, 2);
        END IF;

        UPDATE public.inventory_balances
        SET qty_on_hand = qty_on_hand - v_base_qty,
            negative_stock_flag = (qty_on_hand - v_base_qty < 0)
        WHERE id = v_inv.id;

        INSERT INTO public.stock_movements (
          business_id, outlet_id, product_id, variant_id, movement_type,
          qty_change, qty_after, unit_cost, reference_type, reference_id, created_by
        ) VALUES (
          v_biz_id, v_outlet_id, v_prod.id, NULLIF(v_item->>'variant_id', '')::UUID, 'sale_out',
          -v_base_qty, v_inv.qty_on_hand - v_base_qty,
          CASE WHEN v_base_qty > 0 THEN ROUND(v_item_cogs / v_base_qty, 4) ELSE v_inv.avg_cost END,
          'pos_order', v_order_id, public.current_app_user_id()
        );
      ELSE
        INSERT INTO public.inventory_balances (
          business_id, outlet_id, product_id, variant_id, qty_on_hand, avg_cost, last_purchase_cost, negative_stock_flag
        ) VALUES (
          v_biz_id, v_outlet_id, v_prod.id, NULLIF(v_item->>'variant_id', '')::UUID, -v_base_qty, 0.0000, 0.0000, TRUE
        );

        INSERT INTO public.stock_movements (
          business_id, outlet_id, product_id, variant_id, movement_type,
          qty_change, qty_after, unit_cost, reference_type, reference_id, created_by
        ) VALUES (
          v_biz_id, v_outlet_id, v_prod.id, NULLIF(v_item->>'variant_id', '')::UUID, 'sale_out',
          -v_base_qty, -v_base_qty, 0.0000, 'pos_order', v_order_id, public.current_app_user_id()
        );
      END IF;
    END IF;

    v_total_cogs := v_total_cogs + v_item_cogs;
    v_cogs_breakdown := v_cogs_breakdown || jsonb_build_object('product_id', v_prod.id, 'cogs', v_item_cogs);
  END LOOP;

  -- 6. Validasi & Terapkan Voucher (mendukung starts_at/ends_at NULL & batasi max diskon <= subtotal)
  IF v_voucher_code IS NOT NULL THEN
    SELECT * INTO v_voucher FROM public.vouchers
    WHERE business_id = v_biz_id AND UPPER(code) = UPPER(v_voucher_code)
      AND is_active = TRUE
      AND (starts_at IS NULL OR starts_at <= NOW())
      AND (ends_at IS NULL OR ends_at >= NOW())
      AND (usage_limit IS NULL OR usage_count < usage_limit)
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Voucher % tidak valid atau sudah habis.', v_voucher_code;
    END IF;
    IF (v_gross_total - v_discount_total) < v_voucher.min_order_amount THEN
      RAISE EXCEPTION 'Belanja belum memenuhi minimal voucher sebesar %.', v_voucher.min_order_amount;
    END IF;
    v_voucher_disc := CASE
      WHEN v_voucher.discount_type = 'percentage' THEN ROUND((v_gross_total - v_discount_total) * (v_voucher.discount_value / 100.0), 2)
      ELSE v_voucher.discount_value
    END;
    IF v_voucher.max_discount_amount IS NOT NULL THEN
      v_voucher_disc := LEAST(v_voucher_disc, v_voucher.max_discount_amount);
    END IF;
    -- Cegah diskon voucher melebihi sisa subtotal (mencegah ketidakseimbangan jurnal 4102 > 4101)
    v_voucher_disc := LEAST(GREATEST(0.00, v_voucher_disc), GREATEST(0.00, v_gross_total - v_discount_total));
    v_discount_total := v_discount_total + v_voucher_disc;
    UPDATE public.vouchers SET usage_count = usage_count + 1 WHERE id = v_voucher.id;
  END IF;

  -- 7. Hitung Service Charge, Pajak (Inclusive/Exclusive) & Pembulatan
  v_taxable_base := GREATEST(0.00, v_gross_total - v_discount_total);
  v_service_amt := ROUND(v_taxable_base * (v_outlet.service_charge_rate / 100.0), 2);

  IF v_outlet.tax_rate > 0 THEN
    IF v_outlet.tax_inclusive THEN
      v_tax_amt := ROUND((v_taxable_base + v_service_amt) - ((v_taxable_base + v_service_amt) / (1.0 + v_outlet.tax_rate / 100.0)), 2);
      v_pre_round := v_taxable_base + v_service_amt;
    ELSE
      v_tax_amt := ROUND((v_taxable_base + v_service_amt) * (v_outlet.tax_rate / 100.0), 2);
      v_pre_round := v_taxable_base + v_service_amt + v_tax_amt;
    END IF;
  ELSE
    v_pre_round := v_taxable_base + v_service_amt;
  END IF;

  IF v_biz.rounding_unit > 0 THEN
    v_net_total := FLOOR(v_pre_round / v_biz.rounding_unit) * v_biz.rounding_unit;
    v_rounding_amt := v_net_total - v_pre_round; -- Negatif bila pembulatan ke bawah
  ELSE
    v_net_total := v_pre_round;
    v_rounding_amt := 0.00;
  END IF;

  -- 7b. Hitung Biaya Admin / MDR QRIS & EDC Manual yang Dibebankan ke Pelanggan (Opsi Surcharge)
  v_base_net_total := v_net_total;
  v_remaining_base := v_base_net_total;
  FOR v_pay IN SELECT * FROM jsonb_array_elements(p_payload->'payments') LOOP
    DECLARE
      v_pay_m TEXT := COALESCE(v_pay->>'method', '');
      v_sur_pct NUMERIC(6,2) := COALESCE(NULLIF(v_pay->>'surcharge_pct', '')::NUMERIC(6,2), 0.00);
      v_leg_base NUMERIC(18,2);
    BEGIN
      IF v_sur_pct < 0.00 OR v_sur_pct > 25.00 THEN
        RAISE EXCEPTION 'Persentase biaya admin/MDR harus antara 0%% hingga 25%%.';
      END IF;
      IF v_sur_pct > 0.00 AND v_pay_m NOT IN ('cash', 'kasbon') AND v_remaining_base > 0.00 THEN
        v_leg_base := LEAST(
          v_remaining_base,
          GREATEST(0.00, COALESCE(NULLIF(v_pay->>'base_amount', '')::NUMERIC(18,2), v_remaining_base))
        );
        v_surcharge_amt := v_surcharge_amt + ROUND(v_leg_base * (v_sur_pct / 100.0), 0);
        v_remaining_base := GREATEST(0.00, v_remaining_base - v_leg_base);
      END IF;
    END;
  END LOOP;
  v_net_total := v_base_net_total + v_surcharge_amt;

  -- 8. Proses Split Payments, MDR, Kasbon AR & Jurnal Akuntansi Otomatis
  INSERT INTO public.journal_entries (business_id, outlet_id, reference_type, reference_id, description, created_by)
  VALUES (v_biz_id, v_outlet_id, 'pos_order', v_order_id, format('Penjualan POS %s', v_invoice_no), public.current_app_user_id())
  RETURNING id INTO v_journal_id;

  FOR v_pay IN SELECT * FROM jsonb_array_elements(p_payload->'payments') LOOP
    DECLARE
      v_method public.payment_method := (v_pay->>'method')::public.payment_method;
      v_pay_amt NUMERIC(18,2) := NULLIF(v_pay->>'amount', '')::NUMERIC(18,2);
      v_applied_amt NUMERIC(18,2);
      v_mdr_rate NUMERIC(5,2) := 0.00;
      v_mdr_amt NUMERIC(18,2) := 0.00;
      v_net_settle NUMERIC(18,2);
      v_acc_code TEXT := '1101';
    BEGIN
      IF v_pay_amt IS NULL OR v_pay_amt < 0.00 THEN
        RAISE EXCEPTION 'Nominal pembayaran tidak boleh negatif.';
      END IF;
      IF v_pay_amt = 0.00 AND v_net_total > 0.00 THEN
        RAISE EXCEPTION 'Nominal pembayaran harus lebih besar dari Rp0.';
      END IF;

      v_fin_acc := NULL;
      v_total_paid := v_total_paid + v_pay_amt;
      -- Nilai yang diterapkan ke akuntansi tidak melebihi sisa tagihan (kelebihan tunai adalah kembalian)
      v_applied_amt := LEAST(v_pay_amt, GREATEST(0.00, v_net_total - (v_total_paid - v_pay_amt)));
      CONTINUE WHEN v_applied_amt <= 0;

      IF NULLIF(v_pay->>'financial_account_id', '') IS NOT NULL THEN
        SELECT * INTO v_fin_acc FROM public.financial_accounts
        WHERE id = (v_pay->>'financial_account_id')::UUID
          AND business_id = v_biz_id
          AND is_active = TRUE
          AND (outlet_id IS NULL OR outlet_id = v_outlet_id);
        IF FOUND THEN
          -- MDR tidak pernah dikenakan pada pembayaran tunai
          IF v_method <> 'cash'
             AND v_fin_acc.account_type NOT IN ('cash_drawer', 'cash_vault')
             AND v_applied_amt > COALESCE(v_fin_acc.mdr_min_amount, 0.00) THEN
            v_mdr_rate := v_fin_acc.mdr_rate_pct;
          ELSE
            v_mdr_rate := 0.00;
          END IF;
          v_acc_code := v_fin_acc.coa_code;
        END IF;
      ELSIF v_method = 'kasbon' THEN
        v_acc_code := '1105';
      ELSIF v_method IN ('qris', 'edc_debit', 'edc_credit', 'ewallet') THEN
        v_acc_code := '1104';
      ELSIF v_method = 'bank_transfer' THEN
        v_acc_code := '1103';
      END IF;

      -- Validasi Kasbon (Piutang Pelanggan & Credit Limit)
      IF v_method = 'kasbon' THEN
        IF v_customer_id IS NULL THEN
          RAISE EXCEPTION 'Pembayaran Kasbon wajib memilih Member/Pelanggan terdaftar.';
        END IF;
        IF NOT COALESCE(v_cust.credit_enabled, FALSE) OR (v_cust.current_debt + v_applied_amt) > v_cust.credit_limit THEN
          RAISE EXCEPTION 'LIMIT KASBON TERLAMPAUI: Sisa limit pelanggan tidak mencukupi.';
        END IF;
        UPDATE public.customers
        SET current_debt = current_debt + v_applied_amt
        WHERE id = v_customer_id AND business_id = v_biz_id
        RETURNING * INTO v_cust;

        INSERT INTO public.ap_ar_ledgers (
          business_id, outlet_id, ledger_type, party_id, reference_type, reference_id, original_amount, due_date
        ) VALUES (
          v_biz_id, v_outlet_id, 'ar_customer', v_customer_id, 'pos_order', v_order_id,
          v_applied_amt, COALESCE((v_pay->>'due_date')::DATE, CURRENT_DATE + 14)
        );
      END IF;

      v_mdr_amt := ROUND(v_applied_amt * (v_mdr_rate / 100.0), 2);
      v_net_settle := v_applied_amt - v_mdr_amt;
      v_total_mdr := v_total_mdr + v_mdr_amt;

      INSERT INTO public.order_payments (
        business_id, order_id, financial_account_id, method, amount,
        mdr_rate_pct, mdr_fee_amount, net_settlement_amount, reference_code
      ) VALUES (
        v_biz_id, v_order_id, v_fin_acc.id, v_method, v_applied_amt,
        v_mdr_rate, v_mdr_amt, v_net_settle, v_pay->>'reference_code'
      );

      IF v_fin_acc.id IS NOT NULL AND v_method <> 'kasbon' THEN
        UPDATE public.financial_accounts SET current_balance = current_balance + v_net_settle
        WHERE id = v_fin_acc.id AND business_id = v_biz_id;
      END IF;

      -- Jurnal Debit: Kas / Bank / Settlement / Piutang + Beban MDR
      IF v_net_settle > 0 THEN
        INSERT INTO public.journal_lines (journal_entry_id, business_id, account_code, debit, credit, memo)
        VALUES (v_journal_id, v_biz_id, v_acc_code, v_net_settle, 0.00, v_method::TEXT);
      END IF;
      IF v_mdr_amt > 0 THEN
        INSERT INTO public.journal_lines (journal_entry_id, business_id, account_code, debit, credit, memo)
        VALUES (v_journal_id, v_biz_id, '6105', v_mdr_amt, 0.00, 'Biaya MDR ' || v_method::TEXT);
      END IF;
    END;
  END LOOP;

  IF v_total_paid < v_net_total THEN
    RAISE EXCEPTION 'PEMBAYARAN KURANG: Total bayar (%) kurang dari tagihan (%).', v_total_paid, v_net_total;
  END IF;
  v_change_amt := v_total_paid - v_net_total;

  -- Jurnal Diskon, Pembulatan, Pendapatan, Service Charge & Pajak
  IF v_discount_total > 0 THEN
    INSERT INTO public.journal_lines (journal_entry_id, business_id, account_code, debit, credit)
    VALUES (v_journal_id, v_biz_id, '4102', v_discount_total, 0.00);
  END IF;
  IF v_rounding_amt < 0 THEN
    INSERT INTO public.journal_lines (journal_entry_id, business_id, account_code, debit, credit)
    VALUES (v_journal_id, v_biz_id, '6108', ABS(v_rounding_amt), 0.00);
  ELSIF v_rounding_amt > 0 THEN
    INSERT INTO public.journal_lines (journal_entry_id, business_id, account_code, debit, credit)
    VALUES (v_journal_id, v_biz_id, '4201', 0.00, v_rounding_amt);
  END IF;

  -- Kredit Pendapatan Penjualan (hanya bila > 0 agar tidak melanggar CHECK debit > 0 OR credit > 0)
  v_sales_credit := CASE WHEN v_outlet.tax_inclusive THEN v_gross_total - v_tax_amt ELSE v_gross_total END;
  IF v_sales_credit > 0 THEN
    INSERT INTO public.journal_lines (journal_entry_id, business_id, account_code, debit, credit)
    VALUES (v_journal_id, v_biz_id, '4101', 0.00, v_sales_credit);
  END IF;

  IF v_service_amt > 0 THEN
    INSERT INTO public.journal_lines (journal_entry_id, business_id, account_code, debit, credit)
    VALUES (v_journal_id, v_biz_id, '2103', 0.00, v_service_amt);
  END IF;
  IF v_tax_amt > 0 THEN
    INSERT INTO public.journal_lines (journal_entry_id, business_id, account_code, debit, credit)
    VALUES (v_journal_id, v_biz_id, '2102', 0.00, v_tax_amt);
  END IF;
  IF v_surcharge_amt > 0 THEN
    INSERT INTO public.journal_lines (journal_entry_id, business_id, account_code, debit, credit, memo)
    VALUES (v_journal_id, v_biz_id, '4201', 0.00, v_surcharge_amt, 'Biaya Admin / MDR QRIS / EDC Pelanggan');
  END IF;

  -- Jurnal Otomatis HPP & Persediaan
  IF v_total_cogs > 0 THEN
    INSERT INTO public.journal_lines (journal_entry_id, business_id, account_code, debit, credit) VALUES
      (v_journal_id, v_biz_id, '5101', v_total_cogs, 0.00),
      (v_journal_id, v_biz_id, '1201', 0.00, v_total_cogs);
  END IF;

  -- Hapus header jurnal kosong bila transaksi 100% gratis tanpa HPP
  IF NOT EXISTS (SELECT 1 FROM public.journal_lines WHERE journal_entry_id = v_journal_id) THEN
    DELETE FROM public.journal_entries WHERE id = v_journal_id;
  END IF;

  -- 9. Update Header Order & Simpan Metrik HPP Terisolasi
  UPDATE public.orders
  SET gross_amount = v_gross_total,
      discount_amount = v_discount_total,
      tax_amount = v_tax_amt,
      service_charge_amount = v_service_amt,
      rounding_amount = v_rounding_amt,
      payment_surcharge_amount = v_surcharge_amt,
      net_amount = v_net_total,
      paid_amount = v_total_paid,
      change_amount = v_change_amt
  WHERE id = v_order_id;

  INSERT INTO public.order_financial_metrics (
    order_id, business_id, outlet_id, total_cogs, total_mdr_fee, gross_profit, item_cogs_breakdown
  ) VALUES (
    v_order_id, v_biz_id, v_outlet_id, v_total_cogs, v_total_mdr,
    (v_gross_total - v_discount_total - CASE WHEN v_outlet.tax_inclusive THEN v_tax_amt ELSE 0.00 END) - v_total_cogs,
    v_cogs_breakdown
  );

  -- 10. Update CRM Poin Loyalti (1 poin per Rp 1.000 belanja, terisolasi per business_id)
  IF v_customer_id IS NOT NULL THEN
    v_points_earned := FLOOR(v_net_total / 1000.0)::INTEGER;
    UPDATE public.customers
    SET points_balance = points_balance + v_points_earned,
        total_spent = total_spent + v_net_total,
        visit_count = visit_count + 1,
        last_visit_at = NOW()
    WHERE id = v_customer_id AND business_id = v_biz_id
    RETURNING * INTO v_cust;

    IF v_points_earned > 0 THEN
      INSERT INTO public.loyalty_ledgers (business_id, customer_id, order_id, points_change, balance_after, reason)
      VALUES (v_biz_id, v_customer_id, v_order_id, v_points_earned, v_cust.points_balance, 'Belanja ' || v_invoice_no);
    END IF;
  END IF;

  -- 11. Audit Log & Kembalikan Struk Aman (BEBAS HPP)
  INSERT INTO public.audit_logs (business_id, actor_id, actor_role, action, entity_name, entity_id, new_data)
  VALUES (v_biz_id, public.current_app_user_id(), v_staff.role::TEXT, 'POS_CHECKOUT', 'orders', v_order_id::TEXT,
          jsonb_build_object('invoice_number', v_invoice_no, 'net_amount', v_net_total));

  RETURN jsonb_build_object(
    'order_id', v_order_id,
    'invoice_number', v_invoice_no,
    'public_receipt_token', v_receipt_token,
    'gross_amount', v_gross_total,
    'discount_amount', v_discount_total,
    'tax_amount', v_tax_amt,
    'service_charge_amount', v_service_amt,
    'rounding_amount', v_rounding_amt,
    'payment_surcharge_amount', v_surcharge_amt,
    'net_amount', v_net_total,
    'paid_amount', v_total_paid,
    'change_amount', v_change_amt,
    'points_earned', v_points_earned,
    'status', 'completed'
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ----------------------------------------------------------------------------
-- RPC 5: Blind Closing Shift (Hitung Cash Variance & Jurnal Otomatis)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.close_shift_blind(
  p_shift_id UUID,
  p_actual_cash NUMERIC(18,2),
  p_denominations JSONB DEFAULT NULL,
  p_notes TEXT DEFAULT NULL
)
RETURNS JSONB AS $$
DECLARE
  v_shift public.cashier_shifts%ROWTYPE;
  v_staff public.staff_memberships%ROWTYPE;
  v_cash_sales NUMERIC(18,2);
  v_cash_in NUMERIC(18,2);
  v_cash_out NUMERIC(18,2);
  v_cash_refund NUMERIC(18,2);
  v_expected NUMERIC(18,2);
  v_variance NUMERIC(18,2);
  v_journal_id UUID;
BEGIN
  IF p_actual_cash IS NULL OR p_actual_cash < 0.00 THEN
    RAISE EXCEPTION 'Nominal kas fisik tidak boleh negatif.';
  END IF;

  SELECT * INTO v_shift FROM public.cashier_shifts WHERE id = p_shift_id AND status = 'open' FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Shift tidak ditemukan atau sudah ditutup.';
  END IF;

  SELECT * INTO v_staff FROM public.staff_memberships
  WHERE user_id = public.current_app_user_id()
    AND business_id = v_shift.business_id
    AND is_active = TRUE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Anda tidak memiliki izin menutup shift ini.';
  END IF;

  IF v_shift.cashier_id <> public.current_app_user_id() THEN
    IF v_staff.role = 'outlet_manager' AND v_staff.outlet_id IS NOT NULL AND v_staff.outlet_id <> v_shift.outlet_id THEN
      RAISE EXCEPTION 'Outlet Manager hanya dapat menutup shift pada cabangnya sendiri.';
    ELSIF v_staff.role NOT IN ('owner', 'outlet_manager') THEN
      RAISE EXCEPTION 'Anda tidak memiliki izin menutup shift ini.';
    END IF;
  END IF;

  SELECT COALESCE(SUM(op.amount), 0.00) INTO v_cash_sales
  FROM public.order_payments op
  JOIN public.orders o ON o.id = op.order_id
  WHERE o.shift_id = p_shift_id AND op.method = 'cash';

  SELECT
    COALESCE(SUM(CASE WHEN log_type = 'cash_in' THEN amount ELSE 0 END), 0.00),
    COALESCE(SUM(CASE WHEN log_type IN ('petty_cash_out', 'cash_drop') THEN amount ELSE 0 END), 0.00)
  INTO v_cash_in, v_cash_out
  FROM public.shift_cash_logs WHERE shift_id = p_shift_id;

  -- Hitung pengembalian tunai void secara presisi dari order_payments (akurat untuk Split Payment!)
  SELECT COALESCE(SUM(op.amount), 0.00) INTO v_cash_refund
  FROM public.order_payments op
  JOIN public.orders o ON o.id = op.order_id
  WHERE o.shift_id = p_shift_id
    AND o.status = 'voided'
    AND op.method = 'cash';

  -- Fallback legacy bila ada void tanpa baris order_payments
  v_cash_refund := v_cash_refund + COALESCE((
    SELECT SUM(rv.refund_amount)
    FROM public.refunds_voids rv
    WHERE rv.shift_id = p_shift_id
      AND rv.refund_method = 'cash'
      AND NOT EXISTS (SELECT 1 FROM public.order_payments op WHERE op.order_id = rv.order_id)
  ), 0.00);

  v_expected := v_shift.opening_cash + v_cash_sales + v_cash_in - v_cash_out - v_cash_refund;
  v_variance := p_actual_cash - v_expected;

  UPDATE public.cashier_shifts
  SET status = 'closed',
      expected_cash = v_expected,
      actual_cash = p_actual_cash,
      closing_denominations = p_denominations,
      cash_variance = v_variance,
      notes = p_notes,
      closed_at = NOW()
  WHERE id = p_shift_id;

  -- Jurnal Otomatis bila terdapat Selisih Kas (Shortage / Overage) + sesuaikan saldo Kas Laci
  IF v_variance <> 0.00 THEN
    UPDATE public.financial_accounts
    SET current_balance = current_balance + v_variance
    WHERE id = (
      SELECT id FROM public.financial_accounts
      WHERE business_id = v_shift.business_id
        AND account_type = 'cash_drawer'
        AND is_active = TRUE
        AND (outlet_id = v_shift.outlet_id OR outlet_id IS NULL)
      ORDER BY (outlet_id = v_shift.outlet_id) DESC NULLS LAST, created_at ASC
      LIMIT 1
    );

    INSERT INTO public.journal_entries (business_id, outlet_id, reference_type, reference_id, description, created_by)
    VALUES (v_shift.business_id, v_shift.outlet_id, 'shift_variance', p_shift_id,
            format('Selisih Kas Tutup Shift (%s)', CASE WHEN v_variance < 0 THEN 'Shortage' ELSE 'Overage' END), public.current_app_user_id())
    RETURNING id INTO v_journal_id;

    IF v_variance < 0 THEN
      INSERT INTO public.journal_lines (journal_entry_id, business_id, account_code, debit, credit) VALUES
        (v_journal_id, v_shift.business_id, '6108', ABS(v_variance), 0.00),
        (v_journal_id, v_shift.business_id, '1101', 0.00, ABS(v_variance));
    ELSE
      INSERT INTO public.journal_lines (journal_entry_id, business_id, account_code, debit, credit) VALUES
        (v_journal_id, v_shift.business_id, '1101', v_variance, 0.00),
        (v_journal_id, v_shift.business_id, '4201', 0.00, v_variance);
    END IF;
  END IF;

  INSERT INTO public.audit_logs (business_id, actor_id, actor_role, action, entity_name, entity_id, new_data)
  VALUES (v_shift.business_id, public.current_app_user_id(), v_staff.role::TEXT,
          'SHIFT_CLOSED_BLIND', 'cashier_shifts', p_shift_id::TEXT,
          jsonb_build_object('expected_cash', v_expected, 'actual_cash', p_actual_cash, 'variance', v_variance));

  RETURN jsonb_build_object(
    'shift_id', p_shift_id,
    'opening_cash', v_shift.opening_cash,
    'cash_sales', v_cash_sales - v_cash_refund,
    'gross_cash_sales', v_cash_sales,
    'cash_in', v_cash_in,
    'cash_out', v_cash_out,
    'cash_refund', v_cash_refund,
    'expected_cash', v_expected,
    'actual_cash', p_actual_cash,
    'cash_variance', v_variance,
    'closed_at', NOW()
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ----------------------------------------------------------------------------
-- RPC 6: Approve Void / Refund (Restock BOM/FIFO vs Write-Off + Reversal Journal)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.approve_void_refund(
  p_request_id UUID,
  p_decision TEXT, -- 'approved' | 'rejected'
  p_notes TEXT DEFAULT NULL
)
RETURNS JSONB AS $$
DECLARE
  v_req public.approval_requests%ROWTYPE;
  v_staff public.staff_memberships%ROWTYPE;
  v_biz public.businesses%ROWTYPE;
  v_order public.orders%ROWTYPE;
  v_metrics public.order_financial_metrics%ROWTYPE;
  v_prod public.products%ROWTYPE;
  v_disposition TEXT;
  v_item RECORD;
  v_bom RECORD;
  v_pay RECORD;
  v_pay_coa TEXT;
  v_has_payments BOOLEAN := FALSE;
  v_restore_qty NUMERIC(18,4);
  v_qty_after NUMERIC(18,4);
  v_rev_void NUMERIC(18,2);
  v_points_rev INTEGER := 0;
  v_cust_bal INTEGER := 0;
  v_batch_id UUID;
  v_journal_id UUID;
BEGIN
  IF p_decision NOT IN ('approved', 'rejected') THEN
    RAISE EXCEPTION 'Keputusan persetujuan harus approved atau rejected.';
  END IF;

  SELECT * INTO v_req FROM public.approval_requests WHERE id = p_request_id AND status = 'pending' FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Permintaan persetujuan tidak ditemukan atau sudah diproses.';
  END IF;

  SELECT * INTO v_staff FROM public.staff_memberships
  WHERE user_id = public.current_app_user_id()
    AND business_id = v_req.business_id
    AND is_active = TRUE;
  IF NOT FOUND OR v_staff.role NOT IN ('owner', 'outlet_manager') THEN
    RAISE EXCEPTION 'Hanya Owner atau Outlet Manager yang dapat menyetujui void/refund.';
  END IF;

  IF v_staff.role = 'outlet_manager' AND v_staff.outlet_id IS NOT NULL AND v_req.outlet_id IS NOT NULL AND v_staff.outlet_id <> v_req.outlet_id THEN
    RAISE EXCEPTION 'Outlet Manager hanya dapat memproses persetujuan untuk cabangnya sendiri.';
  END IF;

  IF p_decision = 'approved' AND v_req.expires_at IS NOT NULL AND v_req.expires_at < NOW() THEN
    UPDATE public.approval_requests
    SET status = 'expired',
        decided_by = public.current_app_user_id(),
        decision_notes = COALESCE(p_notes, 'Kedaluwarsa otomatis'),
        decided_at = NOW()
    WHERE id = p_request_id;
    RAISE EXCEPTION 'Permintaan persetujuan sudah kedaluwarsa.';
  END IF;

  IF p_decision = 'rejected' THEN
    UPDATE public.approval_requests
    SET status = 'rejected',
        decided_by = public.current_app_user_id(),
        decision_notes = p_notes,
        decided_at = NOW()
    WHERE id = p_request_id;
    RETURN jsonb_build_object('status', 'rejected', 'request_id', p_request_id);
  END IF;

  SELECT * INTO v_order FROM public.orders
  WHERE id = v_req.reference_id AND business_id = v_req.business_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Transaksi yang akan dibatalkan tidak ditemukan.';
  END IF;
  IF v_order.status <> 'completed' THEN
    RAISE EXCEPTION 'Transaksi ini sudah dibatalkan atau tidak berstatus selesai.';
  END IF;

  SELECT * INTO v_biz FROM public.businesses WHERE id = v_order.business_id;
  SELECT * INTO v_metrics FROM public.order_financial_metrics WHERE order_id = v_order.id;
  v_disposition := COALESCE(v_req.payload->>'stock_disposition', 'restock');

  UPDATE public.approval_requests
  SET status = 'approved',
      decided_by = public.current_app_user_id(),
      decision_notes = p_notes,
      decided_at = NOW()
  WHERE id = p_request_id;

  -- Catat di refunds_voids & ubah status order (No Hard Delete!)
  INSERT INTO public.refunds_voids (
    business_id, outlet_id, order_id, shift_id, action_type, stock_disposition,
    refund_amount, refund_method, reason, requested_by, approved_by
  ) VALUES (
    v_order.business_id, v_order.outlet_id, v_order.id, v_order.shift_id, 'void', v_disposition,
    v_order.net_amount, COALESCE((v_req.payload->>'refund_method')::public.payment_method, 'cash'),
    v_req.reason, v_req.requested_by, public.current_app_user_id()
  );

  UPDATE public.orders SET status = 'voided' WHERE id = v_order.id;

  -- Kembalikan stok jika disposition = 'restock' (mendukung BOM + FIFO + reset negative_stock_flag)
  IF v_disposition = 'restock' THEN
    FOR v_item IN SELECT * FROM public.order_items WHERE order_id = v_order.id LOOP
      SELECT * INTO v_prod FROM public.products WHERE id = v_item.product_id;

      IF FOUND AND v_prod.has_bom_recipe THEN
        FOR v_bom IN
          SELECT * FROM public.recipes_bom
          WHERE parent_product_id = v_prod.id
            AND (parent_variant_id IS NULL OR parent_variant_id = v_item.variant_id)
        LOOP
          v_restore_qty := (v_bom.qty_required / GREATEST(0.0001, v_bom.yield_factor)) * (v_item.qty * v_item.conversion_factor);
          v_qty_after := NULL;

          UPDATE public.inventory_balances
          SET qty_on_hand = qty_on_hand + v_restore_qty,
              negative_stock_flag = (qty_on_hand + v_restore_qty < 0)
          WHERE outlet_id = v_order.outlet_id AND product_id = v_bom.component_product_id
            AND COALESCE(variant_id, '00000000-0000-0000-0000-000000000000'::UUID) = COALESCE(v_bom.component_variant_id, '00000000-0000-0000-0000-000000000000'::UUID)
          RETURNING qty_on_hand INTO v_qty_after;

          IF v_qty_after IS NULL THEN
            INSERT INTO public.inventory_balances (
              business_id, outlet_id, product_id, variant_id, qty_on_hand, avg_cost, last_purchase_cost, negative_stock_flag
            ) VALUES (
              v_order.business_id, v_order.outlet_id, v_bom.component_product_id, v_bom.component_variant_id,
              v_restore_qty, 0.0000, 0.0000, FALSE
            );
            v_qty_after := v_restore_qty;
          END IF;

          IF v_biz.costing_method = 'fifo' THEN
            SELECT id INTO v_batch_id FROM public.inventory_batches
            WHERE outlet_id = v_order.outlet_id AND product_id = v_bom.component_product_id
              AND COALESCE(variant_id, '00000000-0000-0000-0000-000000000000'::UUID) = COALESCE(v_bom.component_variant_id, '00000000-0000-0000-0000-000000000000'::UUID)
            ORDER BY received_at DESC LIMIT 1;
            IF v_batch_id IS NOT NULL THEN
              UPDATE public.inventory_batches SET remaining_qty = remaining_qty + v_restore_qty WHERE id = v_batch_id;
            END IF;
          END IF;

          INSERT INTO public.stock_movements (
            business_id, outlet_id, product_id, variant_id, movement_type,
            qty_change, qty_after, reference_type, reference_id, notes, created_by
          ) VALUES (
            v_order.business_id, v_order.outlet_id, v_bom.component_product_id, v_bom.component_variant_id, 'void_restock',
            v_restore_qty, v_qty_after, 'pos_void', v_order.id, v_req.reason, public.current_app_user_id()
          );
        END LOOP;
      ELSIF NOT FOUND OR v_prod.track_inventory THEN
        v_restore_qty := v_item.qty * v_item.conversion_factor;
        v_qty_after := NULL;

        UPDATE public.inventory_balances
        SET qty_on_hand = qty_on_hand + v_restore_qty,
            negative_stock_flag = (qty_on_hand + v_restore_qty < 0)
        WHERE outlet_id = v_order.outlet_id AND product_id = v_item.product_id
          AND COALESCE(variant_id, '00000000-0000-0000-0000-000000000000'::UUID) = COALESCE(v_item.variant_id, '00000000-0000-0000-0000-000000000000'::UUID)
        RETURNING qty_on_hand INTO v_qty_after;

        IF v_qty_after IS NULL THEN
          INSERT INTO public.inventory_balances (
            business_id, outlet_id, product_id, variant_id, qty_on_hand, avg_cost, last_purchase_cost, negative_stock_flag
          ) VALUES (
            v_order.business_id, v_order.outlet_id, v_item.product_id, v_item.variant_id,
            v_restore_qty, 0.0000, 0.0000, FALSE
          );
          v_qty_after := v_restore_qty;
        END IF;

        IF v_biz.costing_method = 'fifo' THEN
          SELECT id INTO v_batch_id FROM public.inventory_batches
          WHERE outlet_id = v_order.outlet_id AND product_id = v_item.product_id
            AND COALESCE(variant_id, '00000000-0000-0000-0000-000000000000'::UUID) = COALESCE(v_item.variant_id, '00000000-0000-0000-0000-000000000000'::UUID)
          ORDER BY received_at DESC LIMIT 1;
          IF v_batch_id IS NOT NULL THEN
            UPDATE public.inventory_batches SET remaining_qty = remaining_qty + v_restore_qty WHERE id = v_batch_id;
          END IF;
        END IF;

        INSERT INTO public.stock_movements (
          business_id, outlet_id, product_id, variant_id, movement_type,
          qty_change, qty_after, reference_type, reference_id, notes, created_by
        ) VALUES (
          v_order.business_id, v_order.outlet_id, v_item.product_id, v_item.variant_id, 'void_restock',
          v_restore_qty, v_qty_after, 'pos_void', v_order.id, v_req.reason, public.current_app_user_id()
        );
      END IF;
    END LOOP;
  END IF;

  -- Kembalikan kuota voucher bila transaksi memakai voucher
  IF v_order.voucher_code IS NOT NULL THEN
    UPDATE public.vouchers
    SET usage_count = GREATEST(0, usage_count - 1)
    WHERE business_id = v_order.business_id AND UPPER(code) = UPPER(v_order.voucher_code);
  END IF;

  -- Balikkan poin loyalti & statistik member bila transaksi terhubung ke pelanggan
  IF v_order.customer_id IS NOT NULL THEN
    v_points_rev := FLOOR(v_order.net_amount / 1000.0)::INTEGER;
    UPDATE public.customers
    SET points_balance = GREATEST(0, points_balance - v_points_rev),
        total_spent = GREATEST(0.00, total_spent - v_order.net_amount),
        visit_count = GREATEST(0, visit_count - 1)
    WHERE id = v_order.customer_id AND business_id = v_order.business_id
    RETURNING points_balance INTO v_cust_bal;

    IF v_points_rev > 0 AND FOUND THEN
      INSERT INTO public.loyalty_ledgers (business_id, customer_id, order_id, points_change, balance_after, reason)
      VALUES (v_order.business_id, v_order.customer_id, v_order.id, -v_points_rev, v_cust_bal, 'Void ' || v_order.invoice_number);
    END IF;
  END IF;

  -- Jurnal Pembalik Otomatis + Sinkronisasi Saldo Akun Kas/Bank/QRIS & Pembatalan Kasbon
  INSERT INTO public.journal_entries (business_id, outlet_id, reference_type, reference_id, description, created_by)
  VALUES (v_order.business_id, v_order.outlet_id, 'pos_void', v_order.id, format('Void/Retur %s (%s)', v_order.invoice_number, v_disposition), public.current_app_user_id())
  RETURNING id INTO v_journal_id;

  -- Debit Retur Penjualan (4103), Pajak Keluaran (2102), & Service Charge (2103)
  v_rev_void := GREATEST(
    0.00,
    v_order.net_amount
      - COALESCE(v_order.tax_amount, 0.00)
      - COALESCE(v_order.service_charge_amount, 0.00)
      - COALESCE(v_order.payment_surcharge_amount, 0.00)
  );
  IF v_rev_void > 0 THEN
    INSERT INTO public.journal_lines (journal_entry_id, business_id, account_code, debit, credit)
    VALUES (v_journal_id, v_order.business_id, '4103', v_rev_void, 0.00);
  END IF;

  IF COALESCE(v_order.tax_amount, 0.00) > 0 THEN
    INSERT INTO public.journal_lines (journal_entry_id, business_id, account_code, debit, credit)
    VALUES (v_journal_id, v_order.business_id, '2102', v_order.tax_amount, 0.00);
  END IF;

  IF COALESCE(v_order.service_charge_amount, 0.00) > 0 THEN
    INSERT INTO public.journal_lines (journal_entry_id, business_id, account_code, debit, credit)
    VALUES (v_journal_id, v_order.business_id, '2103', v_order.service_charge_amount, 0.00);
  END IF;
  IF COALESCE(v_order.payment_surcharge_amount, 0.00) > 0 THEN
    INSERT INTO public.journal_lines (journal_entry_id, business_id, account_code, debit, credit, memo)
    VALUES (v_journal_id, v_order.business_id, '4201', v_order.payment_surcharge_amount, 0.00, 'Pembalikan Biaya Admin / MDR QRIS / EDC Void');
  END IF;

  -- Kredit sesuai metode pembayaran asli + kurangi saldo financial_accounts / batalkan kasbon
  FOR v_pay IN
    SELECT op.financial_account_id, op.method, op.amount, op.mdr_fee_amount, op.net_settlement_amount,
           fa.coa_code AS fa_coa
    FROM public.order_payments op
    LEFT JOIN public.financial_accounts fa ON fa.id = op.financial_account_id
    WHERE op.order_id = v_order.id
  LOOP
    v_has_payments := TRUE;
    IF v_pay.method = 'kasbon' THEN
      INSERT INTO public.journal_lines (journal_entry_id, business_id, account_code, debit, credit, memo)
      VALUES (v_journal_id, v_order.business_id, '1105', 0.00, v_pay.amount, 'Pembatalan piutang kasbon (Void)');

      UPDATE public.ap_ar_ledgers
      SET paid_amount = original_amount,
          status = 'paid'
      WHERE business_id = v_order.business_id
        AND ledger_type = 'ar_customer'
        AND reference_id = v_order.id
        AND status <> 'paid';

      IF v_order.customer_id IS NOT NULL THEN
        UPDATE public.customers
        SET current_debt = GREATEST(0.00, current_debt - v_pay.amount)
        WHERE id = v_order.customer_id AND business_id = v_order.business_id;
      END IF;
    ELSE
      v_pay_coa := COALESCE(
        v_pay.fa_coa,
        CASE
          WHEN v_pay.method = 'cash' THEN '1101'
          WHEN v_pay.method = 'bank_transfer' THEN '1103'
          ELSE '1104'
        END
      );

      IF v_pay.financial_account_id IS NOT NULL AND COALESCE(v_pay.net_settlement_amount, v_pay.amount) > 0 THEN
        UPDATE public.financial_accounts
        SET current_balance = current_balance - COALESCE(v_pay.net_settlement_amount, v_pay.amount)
        WHERE id = v_pay.financial_account_id AND business_id = v_order.business_id;
      END IF;

      IF COALESCE(v_pay.net_settlement_amount, v_pay.amount) > 0 THEN
        INSERT INTO public.journal_lines (journal_entry_id, business_id, account_code, debit, credit, memo)
        VALUES (v_journal_id, v_order.business_id, v_pay_coa, 0.00, COALESCE(v_pay.net_settlement_amount, v_pay.amount), 'Pengembalian dana Void');
      END IF;

      IF COALESCE(v_pay.mdr_fee_amount, 0.00) > 0 THEN
        INSERT INTO public.journal_lines (journal_entry_id, business_id, account_code, debit, credit, memo)
        VALUES (v_journal_id, v_order.business_id, '6105', 0.00, v_pay.mdr_fee_amount, 'Pembalikan biaya MDR Void');
      END IF;
    END IF;
  END LOOP;

  IF NOT v_has_payments AND v_order.net_amount > 0 THEN
    INSERT INTO public.journal_lines (journal_entry_id, business_id, account_code, debit, credit)
    VALUES (v_journal_id, v_order.business_id, '1101', 0.00, v_order.net_amount);
  END IF;

  IF COALESCE(v_metrics.total_cogs, 0) > 0 THEN
    INSERT INTO public.journal_lines (journal_entry_id, business_id, account_code, debit, credit) VALUES
      (v_journal_id, v_order.business_id, CASE WHEN v_disposition = 'restock' THEN '1201' ELSE '6107' END, v_metrics.total_cogs, 0.00),
      (v_journal_id, v_order.business_id, '5101', 0.00, v_metrics.total_cogs);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.journal_lines WHERE journal_entry_id = v_journal_id) THEN
    DELETE FROM public.journal_entries WHERE id = v_journal_id;
  END IF;

  INSERT INTO public.audit_logs (business_id, actor_id, actor_role, action, entity_name, entity_id, new_data)
  VALUES (v_order.business_id, public.current_app_user_id(), v_staff.role::TEXT, 'VOID_APPROVED', 'orders', v_order.id::TEXT,
          jsonb_build_object('disposition', v_disposition, 'amount', v_order.net_amount));

  RETURN jsonb_build_object('status', 'approved', 'order_id', v_order.id, 'disposition', v_disposition);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ----------------------------------------------------------------------------
-- RPC 7: Receive Purchase Order (Landed Cost Allocation + Moving Avg / FIFO + Journal)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.receive_purchase_order(
  p_po_id UUID,
  p_landed_cost NUMERIC(18,2) DEFAULT 0.00,
  p_financial_account_id UUID DEFAULT NULL
)
RETURNS JSONB AS $$
DECLARE
  v_po public.purchase_orders%ROWTYPE;
  v_staff public.staff_memberships%ROWTYPE;
  v_fin_acc public.financial_accounts%ROWTYPE;
  v_item public.po_items%ROWTYPE;
  v_inv public.inventory_balances%ROWTYPE;
  v_total_lines NUMERIC(18,2);
  v_grand_total NUMERIC(18,2);
  v_alloc_landed NUMERIC(18,2);
  v_qty_base NUMERIC(18,4);
  v_unit_cost_base NUMERIC(18,4);
  v_new_avg_cost NUMERIC(18,4);
  v_credit_coa TEXT := '2101';
  v_journal_id UUID;
BEGIN
  IF p_landed_cost IS NULL OR p_landed_cost < 0.00 THEN
    RAISE EXCEPTION 'Biaya ongkir / landed cost tidak boleh negatif.';
  END IF;

  SELECT * INTO v_po FROM public.purchase_orders WHERE id = p_po_id AND status IN ('draft', 'ordered', 'partial') FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Purchase Order tidak ditemukan atau sudah diterima penuh.';
  END IF;

  SELECT * INTO v_staff FROM public.staff_memberships
  WHERE user_id = public.current_app_user_id()
    AND business_id = v_po.business_id
    AND is_active = TRUE;
  IF NOT FOUND OR v_staff.role NOT IN ('owner', 'co_owner_finance', 'warehouse_staff') THEN
    RAISE EXCEPTION 'Role tidak memiliki izin menerima Purchase Order.';
  END IF;

  IF v_staff.role = 'warehouse_staff' AND v_staff.outlet_id IS NOT NULL AND v_staff.outlet_id <> v_po.outlet_id THEN
    RAISE EXCEPTION 'Staf gudang hanya dapat menerima Purchase Order milik cabangnya sendiri.';
  END IF;

  SELECT COALESCE(SUM(subtotal), 0.00) INTO v_total_lines FROM public.po_items WHERE purchase_order_id = p_po_id;
  IF v_total_lines <= 0 THEN
    RAISE EXCEPTION 'PO tidak memiliki item dengan nilai beli valid (> Rp0).';
  END IF;
  v_grand_total := v_total_lines + p_landed_cost;

  -- Validasi & kunci rekening pembayaran sebelum memproses stok bila PO dibayar tunai
  IF v_po.payment_type = 'cash' THEN
    IF p_financial_account_id IS NOT NULL THEN
      SELECT * INTO v_fin_acc FROM public.financial_accounts
      WHERE id = p_financial_account_id
        AND business_id = v_po.business_id
        AND is_active = TRUE
      FOR UPDATE;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Rekening pembayaran PO tidak ditemukan atau tidak aktif.';
      END IF;
      IF v_fin_acc.outlet_id IS NOT NULL AND v_fin_acc.outlet_id <> v_po.outlet_id THEN
        RAISE EXCEPTION 'Rekening pembayaran harus milik cabang yang sama dengan Purchase Order.';
      END IF;
    ELSE
      SELECT * INTO v_fin_acc FROM public.financial_accounts
      WHERE business_id = v_po.business_id
        AND is_active = TRUE
        AND (outlet_id = v_po.outlet_id OR outlet_id IS NULL)
      ORDER BY (outlet_id = v_po.outlet_id) DESC NULLS LAST,
               CASE account_type WHEN 'bank' THEN 1 WHEN 'cash_vault' THEN 2 WHEN 'cash_drawer' THEN 3 ELSE 4 END,
               created_at ASC
      LIMIT 1
      FOR UPDATE;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Tidak ada rekening kas/bank aktif pada cabang ini untuk menerima PO tunai.';
      END IF;
    END IF;
    v_credit_coa := v_fin_acc.coa_code;
  END IF;

  FOR v_item IN SELECT * FROM public.po_items WHERE purchase_order_id = p_po_id LOOP
    v_qty_base := v_item.qty_ordered * GREATEST(0.0001, v_item.conversion_factor);
    IF v_qty_base <= 0 THEN
      RAISE EXCEPTION 'Qty item PO harus lebih besar dari 0.';
    END IF;
    v_alloc_landed := ROUND(p_landed_cost * (v_item.subtotal / v_total_lines), 2);
    v_unit_cost_base := ROUND((v_item.subtotal + v_alloc_landed) / v_qty_base, 4);

    UPDATE public.po_items
    SET qty_received = qty_ordered, allocated_landed_cost = v_alloc_landed
    WHERE id = v_item.id;

    -- Upsert Inventory Balance & Hitung Ulang HPP Moving Average
    SELECT * INTO v_inv FROM public.inventory_balances
    WHERE outlet_id = v_po.outlet_id AND product_id = v_item.product_id
      AND COALESCE(variant_id, '00000000-0000-0000-0000-000000000000'::UUID) = COALESCE(v_item.variant_id, '00000000-0000-0000-0000-000000000000'::UUID)
    FOR UPDATE;

    IF FOUND THEN
      IF (GREATEST(0, v_inv.qty_on_hand) + v_qty_base) > 0 THEN
        v_new_avg_cost := ROUND(
          ((GREATEST(0, v_inv.qty_on_hand) * v_inv.avg_cost) + (v_qty_base * v_unit_cost_base)) /
          (GREATEST(0, v_inv.qty_on_hand) + v_qty_base), 4
        );
      ELSE
        v_new_avg_cost := v_unit_cost_base;
      END IF;

      UPDATE public.inventory_balances
      SET qty_on_hand = qty_on_hand + v_qty_base,
          avg_cost = v_new_avg_cost,
          last_purchase_cost = v_unit_cost_base,
          negative_stock_flag = (qty_on_hand + v_qty_base < 0)
      WHERE id = v_inv.id;
    ELSE
      v_new_avg_cost := v_unit_cost_base;
      INSERT INTO public.inventory_balances (
        business_id, outlet_id, product_id, variant_id, qty_on_hand, avg_cost, last_purchase_cost
      ) VALUES (
        v_po.business_id, v_po.outlet_id, v_item.product_id, v_item.variant_id, v_qty_base, v_unit_cost_base, v_unit_cost_base
      );
    END IF;

    -- Buat Batch FIFO & Expiry
    INSERT INTO public.inventory_batches (
      business_id, outlet_id, product_id, variant_id, batch_no, expiry_date,
      initial_qty, remaining_qty, unit_cost
    ) VALUES (
      v_po.business_id, v_po.outlet_id, v_item.product_id, v_item.variant_id,
      COALESCE(v_item.batch_no, v_po.po_number), v_item.expiry_date,
      v_qty_base, v_qty_base, v_unit_cost_base
    );

    INSERT INTO public.stock_movements (
      business_id, outlet_id, product_id, variant_id, movement_type,
      qty_change, qty_after, unit_cost, reference_type, reference_id, created_by
    ) VALUES (
      v_po.business_id, v_po.outlet_id, v_item.product_id, v_item.variant_id, 'po_in',
      v_qty_base, COALESCE(v_inv.qty_on_hand, 0) + v_qty_base, v_unit_cost_base, 'purchase_order', p_po_id, public.current_app_user_id()
    );
  END LOOP;

  UPDATE public.purchase_orders
  SET status = 'received', landed_cost = p_landed_cost, total_amount = v_grand_total
  WHERE id = p_po_id;

  -- Jika Pembelian Kredit -> Buat AP Ledger Supplier; Jika Tunai -> Potong Rekening Sesuai CoA Aslinya
  IF v_po.payment_type = 'credit' THEN
    INSERT INTO public.ap_ar_ledgers (
      business_id, outlet_id, ledger_type, party_id, reference_type, reference_id, original_amount, due_date
    ) VALUES (
      v_po.business_id, v_po.outlet_id, 'ap_supplier', v_po.supplier_id, 'purchase_order', p_po_id,
      v_grand_total, COALESCE(v_po.due_date, CURRENT_DATE + 30)
    );
  ELSE
    UPDATE public.financial_accounts
    SET current_balance = current_balance - v_grand_total
    WHERE id = v_fin_acc.id;
  END IF;

  -- Jurnal Otomatis Pembelian Stok (kredit mengikuti CoA rekening aktual: 1101/1102/1103/1104 atau 2101)
  INSERT INTO public.journal_entries (business_id, outlet_id, reference_type, reference_id, description, created_by)
  VALUES (v_po.business_id, v_po.outlet_id, 'purchase_order', p_po_id, 'Penerimaan PO ' || v_po.po_number, public.current_app_user_id())
  RETURNING id INTO v_journal_id;

  INSERT INTO public.journal_lines (journal_entry_id, business_id, account_code, debit, credit) VALUES
    (v_journal_id, v_po.business_id, '1201', v_grand_total, 0.00),
    (v_journal_id, v_po.business_id, v_credit_coa, 0.00, v_grand_total);

  RETURN jsonb_build_object(
    'status', 'received',
    'po_id', p_po_id,
    'total_capitalized', v_grand_total,
    'credit_coa', v_credit_coa,
    'financial_account_id', v_fin_acc.id
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ----------------------------------------------------------------------------
-- RPC 8: Monthly Asset Depreciation Job (Dipanggil pg_cron tiap tanggal 1)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.run_monthly_asset_depreciation(p_run_month DATE DEFAULT DATE_TRUNC('month', CURRENT_DATE)::DATE)
RETURNS INTEGER AS $$
DECLARE
  v_run_month DATE := DATE_TRUNC('month', p_run_month)::DATE;
  v_asset public.fixed_assets%ROWTYPE;
  v_dep_amt NUMERIC(18,2);
  v_journal_id UUID;
  v_count INTEGER := 0;
BEGIN
  FOR v_asset IN
    SELECT * FROM public.fixed_assets
    WHERE status = 'active'
      AND (last_depreciated_month IS NULL OR last_depreciated_month < v_run_month)
      AND DATE_TRUNC('month', purchase_date)::DATE <= v_run_month
    FOR UPDATE
  LOOP
    v_dep_amt := LEAST(v_asset.monthly_depreciation, (v_asset.acquisition_cost - v_asset.salvage_value) - v_asset.accumulated_depreciation);
    IF v_dep_amt > 0 THEN
      INSERT INTO public.journal_entries (business_id, outlet_id, entry_date, reference_type, reference_id, description)
      VALUES (v_asset.business_id, v_asset.outlet_id, v_run_month, 'depreciation', v_asset.id, 'Penyusutan Bulanan: ' || v_asset.asset_name)
      RETURNING id INTO v_journal_id;

      INSERT INTO public.journal_lines (journal_entry_id, business_id, account_code, debit, credit) VALUES
        (v_journal_id, v_asset.business_id, '6106', v_dep_amt, 0.00),
        (v_journal_id, v_asset.business_id, '1309', 0.00, v_dep_amt);

      UPDATE public.fixed_assets
      SET accumulated_depreciation = accumulated_depreciation + v_dep_amt,
          last_depreciated_month = v_run_month,
          status = CASE WHEN (accumulated_depreciation + v_dep_amt) >= (acquisition_cost - salvage_value) THEN 'fully_depreciated' ELSE 'active' END
      WHERE id = v_asset.id;

      v_count := v_count + 1;
    END IF;
  END LOOP;
  RETURN v_count;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ----------------------------------------------------------------------------
-- RPC 9: Owner Dashboard Bento 3-Row 1-Shot Aggregator (<250ms)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_owner_dashboard_overview(
  p_business_id UUID,
  p_outlet_id UUID DEFAULT NULL,
  p_start_date DATE DEFAULT (CURRENT_DATE - INTERVAL '6 days')::DATE,
  p_end_date DATE DEFAULT CURRENT_DATE
)
RETURNS JSONB AS $$
DECLARE
  v_start DATE := LEAST(p_start_date, p_end_date);
  v_end DATE := GREATEST(p_start_date, p_end_date);
  v_days INTEGER := GREATEST(1, (v_end - v_start) + 1);
  v_prev_start DATE := v_start - v_days;
  v_prev_end DATE := v_start - 1;

  v_total_balance NUMERIC(18,2);
  v_net_sales NUMERIC(18,2);
  v_prev_sales NUMERIC(18,2);
  v_total_cogs NUMERIC(18,2);
  v_prev_cogs NUMERIC(18,2);
  v_total_opex NUMERIC(18,2);
  v_prev_opex NUMERIC(18,2);
  v_total_prive NUMERIC(18,2);
  v_prev_prive NUMERIC(18,2);
  v_net_profit NUMERIC(18,2);
  v_prev_profit NUMERIC(18,2);
  v_inflow NUMERIC(18,2);
  v_prev_inflow NUMERIC(18,2);
  v_outflow NUMERIC(18,2);
  v_prev_outflow NUMERIC(18,2);
  v_cash_flow NUMERIC(18,2);
  v_prev_cash_flow NUMERIC(18,2);
BEGIN
  IF NOT public.is_owner_or_finance(p_business_id) THEN
    RAISE EXCEPTION 'AKSES DITOLAK: Dashboard Pemilik khusus Owner & Finance.';
  END IF;

  SELECT COALESCE(SUM(current_balance), 0.00) INTO v_total_balance
  FROM public.financial_accounts
  WHERE business_id = p_business_id AND is_active = TRUE
    AND (p_outlet_id IS NULL OR outlet_id = p_outlet_id);

  SELECT
    COALESCE(SUM(net_amount - COALESCE(tax_amount, 0) - COALESCE(service_charge_amount, 0)), 0.00),
    COALESCE(SUM(net_amount), 0.00)
  INTO v_net_sales, v_inflow
  FROM public.orders
  WHERE business_id = p_business_id AND status = 'completed'
    AND (p_outlet_id IS NULL OR outlet_id = p_outlet_id)
    AND created_at::DATE BETWEEN v_start AND v_end;

  SELECT
    COALESCE(SUM(net_amount - COALESCE(tax_amount, 0) - COALESCE(service_charge_amount, 0)), 0.00),
    COALESCE(SUM(net_amount), 0.00)
  INTO v_prev_sales, v_prev_inflow
  FROM public.orders
  WHERE business_id = p_business_id AND status = 'completed'
    AND (p_outlet_id IS NULL OR outlet_id = p_outlet_id)
    AND created_at::DATE BETWEEN v_prev_start AND v_prev_end;

  -- Kecualikan transaksi voided dari HPP & MDR agar laba bersih akurat
  SELECT COALESCE(SUM(m.total_cogs + m.total_mdr_fee), 0.00) INTO v_total_cogs
  FROM public.order_financial_metrics m
  JOIN public.orders o ON o.id = m.order_id
  WHERE m.business_id = p_business_id
    AND o.status = 'completed'
    AND (p_outlet_id IS NULL OR m.outlet_id = p_outlet_id)
    AND o.created_at::DATE BETWEEN v_start AND v_end;

  SELECT COALESCE(SUM(m.total_cogs + m.total_mdr_fee), 0.00) INTO v_prev_cogs
  FROM public.order_financial_metrics m
  JOIN public.orders o ON o.id = m.order_id
  WHERE m.business_id = p_business_id
    AND o.status = 'completed'
    AND (p_outlet_id IS NULL OR m.outlet_id = p_outlet_id)
    AND o.created_at::DATE BETWEEN v_prev_start AND v_prev_end;

  SELECT
    COALESCE(SUM(CASE WHEN entry_kind = 'opex' THEN amount ELSE 0 END), 0.00),
    COALESCE(SUM(CASE WHEN entry_kind = 'prive' THEN amount ELSE 0 END), 0.00)
  INTO v_total_opex, v_total_prive
  FROM public.expenses
  WHERE business_id = p_business_id AND entry_kind IN ('opex', 'prive')
    AND (p_outlet_id IS NULL OR outlet_id = p_outlet_id)
    AND expense_date BETWEEN v_start AND v_end;

  SELECT
    COALESCE(SUM(CASE WHEN entry_kind = 'opex' THEN amount ELSE 0 END), 0.00),
    COALESCE(SUM(CASE WHEN entry_kind = 'prive' THEN amount ELSE 0 END), 0.00)
  INTO v_prev_opex, v_prev_prive
  FROM public.expenses
  WHERE business_id = p_business_id AND entry_kind IN ('opex', 'prive')
    AND (p_outlet_id IS NULL OR outlet_id = p_outlet_id)
    AND expense_date BETWEEN v_prev_start AND v_prev_end;

  v_net_profit := v_net_sales - v_total_cogs - v_total_opex;
  v_prev_profit := v_prev_sales - v_prev_cogs - v_prev_opex;
  v_outflow := v_total_opex + v_total_prive;
  v_prev_outflow := v_prev_opex + v_prev_prive;
  v_cash_flow := v_inflow - v_outflow;
  v_prev_cash_flow := v_prev_inflow - v_prev_outflow;

  RETURN jsonb_build_object(
    'kpis', jsonb_build_object(
      'total_balance', v_total_balance,
      'net_sales', v_net_sales,
      'net_sales_delta_pct', CASE WHEN v_prev_sales > 0 THEN ROUND(((v_net_sales - v_prev_sales) / v_prev_sales) * 100, 1) ELSE 0 END,
      'total_cost_opex', v_total_cogs + v_total_opex,
      'opex_delta_pct', CASE WHEN (v_prev_cogs + v_prev_opex) > 0 THEN ROUND((((v_total_cogs + v_total_opex) - (v_prev_cogs + v_prev_opex)) / (v_prev_cogs + v_prev_opex)) * 100, 1) ELSE 0 END,
      'net_profit', v_net_profit,
      'net_profit_delta_pct', CASE WHEN ABS(v_prev_profit) > 0 THEN ROUND(((v_net_profit - v_prev_profit) / ABS(v_prev_profit)) * 100, 1) ELSE 0 END,
      'net_cash_flow', v_cash_flow,
      'cash_flow_delta_pct', CASE WHEN ABS(v_prev_cash_flow) > 0 THEN ROUND(((v_cash_flow - v_prev_cash_flow) / ABS(v_prev_cash_flow)) * 100, 1) ELSE 0 END
    ),
    'balance_series', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'date', d::DATE,
        'revenue', COALESCE(s.rev, 0),
        'gross_profit', COALESCE(s.gp, 0)
      ) ORDER BY d ASC)
      FROM generate_series(v_start, v_end, '1 day'::INTERVAL) d
      LEFT JOIN (
        SELECT
          o.created_at::DATE AS dt,
          SUM(o.net_amount - COALESCE(o.tax_amount, 0) - COALESCE(o.service_charge_amount, 0)) AS rev,
          SUM(COALESCE(m.gross_profit, 0)) AS gp
        FROM public.orders o
        LEFT JOIN public.order_financial_metrics m ON m.order_id = o.id
        WHERE o.business_id = p_business_id AND o.status = 'completed'
          AND (p_outlet_id IS NULL OR o.outlet_id = p_outlet_id)
          AND o.created_at::DATE BETWEEN v_start AND v_end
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
          AND o.created_at::DATE BETWEEN v_start AND v_end
        GROUP BY c.name, c.color_token
        ORDER BY amount DESC
      ) cb
    ), '[]'::JSONB),
    'recent_transactions', COALESCE((
      SELECT jsonb_agg(t) FROM (
        SELECT id, invoice_number AS title, net_amount AS amount, 'in' AS direction, order_type, created_at
        FROM public.orders
        WHERE business_id = p_business_id
          AND status = 'completed'
          AND (p_outlet_id IS NULL OR outlet_id = p_outlet_id)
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
        AND (p_outlet_id IS NULL OR outlet_id = p_outlet_id)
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
            AND o.created_at::DATE BETWEEN v_start AND v_end
          GROUP BY p.id, p.name
          ORDER BY revenue DESC LIMIT 5
        ) tp
      ), '[]'::JSONB),
      'low_stock', COALESCE((
        SELECT jsonb_agg(w) FROM (
          SELECT
            ib.id AS balance_id,
            p.id,
            CASE WHEN pv.variant_name IS NOT NULL THEN p.name || ' (' || pv.variant_name || ')' ELSE p.name END AS name,
            o.name AS outlet_name,
            ib.qty_on_hand,
            ib.reorder_point
          FROM public.inventory_balances ib
          JOIN public.products p ON p.id = ib.product_id
          JOIN public.outlets o ON o.id = ib.outlet_id
          LEFT JOIN public.product_variants pv ON pv.id = ib.variant_id
          WHERE ib.business_id = p_business_id
            AND p.is_active = TRUE
            AND p.track_inventory = TRUE
            AND p.product_type <> 'service'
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
      FROM generate_series(v_start, v_end, '1 day'::INTERVAL) d
      LEFT JOIN (
        SELECT created_at::DATE AS dt, SUM(net_amount) AS amt
        FROM public.orders
        WHERE business_id = p_business_id AND status = 'completed'
          AND (p_outlet_id IS NULL OR outlet_id = p_outlet_id)
          AND created_at::DATE BETWEEN v_start AND v_end
        GROUP BY created_at::DATE
      ) inf ON inf.dt = d::DATE
      LEFT JOIN (
        SELECT expense_date AS dt, SUM(amount) AS amt
        FROM public.expenses
        WHERE business_id = p_business_id AND entry_kind IN ('opex', 'prive')
          AND (p_outlet_id IS NULL OR outlet_id = p_outlet_id)
          AND expense_date BETWEEN v_start AND v_end
        GROUP BY expense_date
      ) outf ON outf.dt = d::DATE
    ), '[]'::JSONB),
    'pending_approvals_count', (
      SELECT COUNT(*) FROM public.approval_requests
      WHERE business_id = p_business_id
        AND status = 'pending'
        AND (p_outlet_id IS NULL OR outlet_id = p_outlet_id)
    )
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE;

-- ----------------------------------------------------------------------------
-- RPC 10: SAK EMKM Financial Statements + PPh Final 0,5% (PP 55/2022)
-- ----------------------------------------------------------------------------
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
  JOIN public.journal_entries je ON je.id = jl.journal_entry_id
  WHERE je.business_id = p_business_id AND jl.account_code = '4101'
    AND (p_outlet_id IS NULL OR je.outlet_id = p_outlet_id)
    AND je.entry_date BETWEEN DATE_TRUNC('year', v_end)::DATE AND v_end;

  SELECT COALESCE(SUM(jl.credit - jl.debit), 0.00) INTO v_period_revenue
  FROM public.journal_lines jl
  JOIN public.journal_entries je ON je.id = jl.journal_entry_id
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
  JOIN public.journal_entries je_prev ON je_prev.id = jl_prev.journal_entry_id
  JOIN public.chart_of_accounts c_prev
    ON c_prev.business_id = je_prev.business_id AND c_prev.code = jl_prev.account_code
  WHERE je_prev.business_id = p_business_id
    AND (p_outlet_id IS NULL OR je_prev.outlet_id = p_outlet_id)
    AND je_prev.entry_date < v_start
    AND c_prev.category IN ('revenue', 'contra_revenue', 'other_revenue', 'cogs', 'expense', 'tax_expense');

  RETURN jsonb_build_object(
    'trial_balance', COALESCE((
      SELECT jsonb_agg(tb ORDER BY tb.code ASC) FROM (
        SELECT
          coa.code,
          coa.name,
          coa.category,
          coa.normal_balance,
          (
            COALESCE(SUM(j.debit), 0.00)
            + CASE WHEN coa.code = '3103' AND v_prior_pl_net < 0 THEN ABS(v_prior_pl_net) ELSE 0.00 END
          ) AS total_debit,
          (
            COALESCE(SUM(j.credit), 0.00)
            + CASE WHEN coa.code = '3103' AND v_prior_pl_net > 0 THEN v_prior_pl_net ELSE 0.00 END
          ) AS total_credit,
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
          JOIN public.journal_entries je ON je.id = jl.journal_entry_id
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

-- 4. RPC Penyusutan Aset per Bisnis (perbaikan pembelian tgl 2-31 bulan berjalan)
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

-- 5. Trigger Realtime SSE termasuk tabel customers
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

-- 6. RPC Mutasi Kas Shift (validasi CoA & cegah OPEX palsu CoA 1102)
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

CREATE OR REPLACE FUNCTION public.get_public_receipt(p_token TEXT)
RETURNS JSONB AS $$
DECLARE
  v_order public.orders%ROWTYPE;
BEGIN
  SELECT * INTO v_order FROM public.orders WHERE public_receipt_token = p_token;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  RETURN jsonb_build_object(
    'invoice_number', v_order.invoice_number,
    'created_at', v_order.created_at,
    'order_type', v_order.order_type,
    'gross_amount', v_order.gross_amount,
    'discount_amount', v_order.discount_amount,
    'tax_amount', v_order.tax_amount,
    'service_charge_amount', v_order.service_charge_amount,
    'rounding_amount', v_order.rounding_amount,
    'payment_surcharge_amount', COALESCE(v_order.payment_surcharge_amount, 0.00),
    'net_amount', v_order.net_amount,
    'paid_amount', v_order.paid_amount,
    'change_amount', v_order.change_amount,
    'status', v_order.status,
    'outlet', (SELECT jsonb_build_object('name', name, 'address', address, 'phone', phone, 'footer', receipt_footer, 'google_review_url', google_review_url) FROM public.outlets WHERE id = v_order.outlet_id),
    'items', (SELECT jsonb_agg(jsonb_build_object('name', product_name_snapshot, 'variant', variant_name_snapshot, 'qty', qty, 'unit_price', unit_price, 'line_total', line_total)) FROM public.order_items WHERE order_id = v_order.id),
    'payments', (SELECT jsonb_agg(jsonb_build_object('method', method, 'amount', amount)) FROM public.order_payments WHERE order_id = v_order.id)
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE;

COMMIT;
