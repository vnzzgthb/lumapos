-- ============================================================================
-- LUMAPOS — UNIVERSAL UMKM COMMAND CENTER & OMNI-MODE POS
-- MASTER STANDALONE POSTGRESQL 16 MIGRATION SCRIPT (100% ZERO SUPABASE)
-- Reference: PRD-v3.0 | 50 Core Tables | 29 SAK EMKM CoA | 5-Layer Zero-Trust RLS
-- Precision Standard: NUMERIC(18,2) for Currency | NUMERIC(18,4) for Qty/Unit Cost
-- ============================================================================
-- Cara Pemakaian (Docker VPS / PostgreSQL 16 Mandiri):
--   1. Jalankan: docker compose up -d lumapos-db
--   2. Import skema: docker exec -i lumapos-db psql -U lumapos -d lumapos_db < lumapos_postgres_standalone.sql
--   3. Tidak pernah terkena auto-pause 7 hari & 100% bebas ketergantungan PostgreSQL Cloud
-- ============================================================================

BEGIN;

-- ============================================================================
-- SECTION 001: EXTENSIONS & CUSTOM ENUMS
-- ============================================================================
CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS "pg_trgm";

DO $$ BEGIN
  CREATE TYPE public.staff_role AS ENUM (
    'owner', 'co_owner_finance', 'outlet_manager', 'cashier', 'warehouse_staff'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.costing_method AS ENUM ('moving_average', 'fifo');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.approval_status AS ENUM ('pending', 'approved', 'rejected', 'expired');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.product_type AS ENUM ('single', 'variant', 'bundle', 'service', 'raw_material', 'semi_finished');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.order_type AS ENUM ('retail', 'wholesale', 'dine_in', 'takeaway', 'delivery', 'ojol', 'service');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.order_status AS ENUM ('completed', 'voided', 'refunded_partial', 'refunded_full');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.payment_method AS ENUM ('cash', 'qris', 'bank_transfer', 'edc_debit', 'edc_credit', 'ewallet', 'voucher', 'kasbon');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.account_category AS ENUM ('asset', 'contra_asset', 'liability', 'equity', 'contra_equity', 'revenue', 'contra_revenue', 'other_revenue', 'cogs', 'expense', 'tax_expense');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.normal_balance AS ENUM ('debit', 'credit');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.stock_movement_type AS ENUM (
    'po_in', 'sale_out', 'bom_out', 'void_restock', 'void_waste',
    'transfer_out', 'transfer_in', 'opname_adjust', 'production_in', 'production_out', 'initial'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;


-- ============================================================================
-- SECTION 002: ALL 50 CORE TABLES & COMPOSITE INDEXES
-- ============================================================================

-- ----------------------------------------------------------------------------

-- ----------------------------------------------------------------------------
-- DOMAIN 0: STANDALONE IDENTITY & SESSION CONTEXT (PENGGANTI auth.users & public.current_app_user_id())
-- ----------------------------------------------------------------------------

-- 0. app_users (Identitas Google OAuth 2.0 PKCE Mandiri)
CREATE TABLE public.app_users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL UNIQUE,
  google_sub TEXT UNIQUE,
  full_name TEXT NOT NULL,
  avatar_url TEXT,
  is_email_verified BOOLEAN NOT NULL DEFAULT TRUE,
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_app_users_email_lower ON public.app_users (LOWER(email));

-- Helper membaca user ID aktif dari sesi transaksi PostgreSQL (SET LOCAL app.current_user_id = 'uuid')
CREATE OR REPLACE FUNCTION public.current_app_user_id()
RETURNS UUID AS $$
  SELECT NULLIF(current_setting('app.current_user_id', TRUE), '')::UUID;
$$ LANGUAGE SQL STABLE;

-- DOMAIN 1: TENANT, AUTH & SDM (8 Tables)
-- ----------------------------------------------------------------------------

-- 1. businesses
CREATE TABLE public.businesses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  legal_name TEXT,
  business_type TEXT NOT NULL DEFAULT 'hybrid' CHECK (business_type IN ('retail', 'fnb', 'service', 'wholesale', 'hybrid')),
  tax_entity_type TEXT NOT NULL DEFAULT 'individual' CHECK (tax_entity_type IN ('individual', 'corporate')),
  npwp TEXT,
  logo_url TEXT,
  currency_code TEXT NOT NULL DEFAULT 'IDR',
  costing_method public.costing_method NOT NULL DEFAULT 'moving_average',
  rounding_unit NUMERIC(18,2) NOT NULL DEFAULT 0.00, -- 0, 100, 500
  owner_user_id UUID NOT NULL REFERENCES public.app_users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. outlets
CREATE TABLE public.outlets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  code TEXT NOT NULL,
  phone TEXT,
  address TEXT,
  invoice_prefix TEXT NOT NULL DEFAULT 'INV',
  tax_rate NUMERIC(5,2) NOT NULL DEFAULT 0.00 CHECK (tax_rate >= 0 AND tax_rate <= 100),
  tax_inclusive BOOLEAN NOT NULL DEFAULT FALSE,
  service_charge_rate NUMERIC(5,2) NOT NULL DEFAULT 0.00 CHECK (service_charge_rate >= 0 AND service_charge_rate <= 100),
  enabled_modes TEXT[] NOT NULL DEFAULT ARRAY['retail'],
  receipt_footer TEXT DEFAULT 'Terima kasih telah berbelanja!',
  google_review_url TEXT,
  geofence_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  geofence_lat DOUBLE PRECISION,
  geofence_lng DOUBLE PRECISION,
  geofence_radius_m INTEGER NOT NULL DEFAULT 100 CHECK (geofence_radius_m >= 20),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (business_id, code)
);
CREATE INDEX idx_outlets_business ON public.outlets (business_id);

-- 3. users_profile
CREATE TABLE public.users_profile (
  id UUID PRIMARY KEY REFERENCES public.app_users(id) ON DELETE CASCADE,
  email TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  avatar_url TEXT,
  phone_wa TEXT,
  mfa_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. staff_memberships
CREATE TABLE public.staff_memberships (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  outlet_id UUID REFERENCES public.outlets(id) ON DELETE SET NULL,
  user_id UUID NOT NULL REFERENCES public.app_users(id) ON DELETE CASCADE,
  role public.staff_role NOT NULL,
  pin_hash TEXT, -- bcrypt hash via pgcrypto (6-digit personal Shift PIN)
  pin_failed_attempts INTEGER NOT NULL DEFAULT 0,
  pin_locked_until TIMESTAMPTZ,
  max_discount_pct NUMERIC(5,2) NOT NULL DEFAULT 5.00 CHECK (max_discount_pct >= 0 AND max_discount_pct <= 100),
  base_salary NUMERIC(18,2) NOT NULL DEFAULT 0.00,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (business_id, user_id)
);
CREATE INDEX idx_staff_memberships_user ON public.staff_memberships (user_id, is_active);
CREATE INDEX idx_staff_memberships_biz_outlet ON public.staff_memberships (business_id, outlet_id);

-- 5. staff_invitations (Pre-Approved Google Email Whitelist)
CREATE TABLE public.staff_invitations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  outlet_id UUID REFERENCES public.outlets(id) ON DELETE SET NULL,
  email TEXT NOT NULL,
  role public.staff_role NOT NULL,
  max_discount_pct NUMERIC(5,2) NOT NULL DEFAULT 5.00,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'revoked', 'expired')),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '7 days'),
  invited_by UUID NOT NULL REFERENCES public.app_users(id),
  accepted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (business_id, email)
);
CREATE INDEX idx_staff_invitations_email ON public.staff_invitations (LOWER(email), status);

-- 6. active_sessions (Device Registry & Remote Kill Switch)
CREATE TABLE public.active_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.app_users(id) ON DELETE CASCADE,
  outlet_id UUID REFERENCES public.outlets(id) ON DELETE SET NULL,
  device_fingerprint TEXT NOT NULL,
  device_name TEXT,
  user_agent TEXT,
  ip_address INET,
  is_trusted_terminal BOOLEAN NOT NULL DEFAULT FALSE,
  is_revoked BOOLEAN NOT NULL DEFAULT FALSE,
  revoked_by UUID REFERENCES public.app_users(id),
  revoked_at TIMESTAMPTZ,
  last_active_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_active_sessions_user ON public.active_sessions (user_id, is_revoked);
CREATE INDEX idx_active_sessions_biz ON public.active_sessions (business_id, is_revoked);

-- 7. staff_commission_rules
CREATE TABLE public.staff_commission_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  applies_to_role public.staff_role,
  target_type TEXT NOT NULL CHECK (target_type IN ('all', 'category', 'product', 'revenue_target')),
  target_id UUID,
  commission_type TEXT NOT NULL CHECK (commission_type IN ('percentage', 'fixed_per_unit', 'tier_bonus')),
  commission_value NUMERIC(18,2) NOT NULL DEFAULT 0.00 CHECK (commission_value >= 0),
  min_revenue_threshold NUMERIC(18,2) DEFAULT 0.00,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 8. staff_commissions
CREATE TABLE public.staff_commissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  outlet_id UUID NOT NULL REFERENCES public.outlets(id) ON DELETE CASCADE,
  staff_user_id UUID NOT NULL REFERENCES public.app_users(id),
  order_id UUID, -- FK ditambahkan setelah tabel orders terbentuk
  order_item_id UUID,
  rule_id UUID REFERENCES public.staff_commission_rules(id) ON DELETE SET NULL,
  base_amount NUMERIC(18,2) NOT NULL DEFAULT 0.00,
  commission_amount NUMERIC(18,2) NOT NULL DEFAULT 0.00,
  status TEXT NOT NULL DEFAULT 'accrued' CHECK (status IN ('accrued', 'paid', 'reversed')),
  paid_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_staff_commissions_staff ON public.staff_commissions (business_id, staff_user_id, created_at DESC);


-- ----------------------------------------------------------------------------
-- DOMAIN 2: KATALOG, VARIAN & BOM (8 Tables)
-- ----------------------------------------------------------------------------

-- 9. categories
CREATE TABLE public.categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  parent_id UUID REFERENCES public.categories(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  color_token TEXT DEFAULT '#C8A8E9',
  sort_order INTEGER NOT NULL DEFAULT 0,
  kitchen_station TEXT, -- e.g. 'kitchen', 'bar', 'pastry' untuk KDS F&B
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_categories_biz ON public.categories (business_id, sort_order);

-- 10. units (UoM)
CREATE TABLE public.units (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  name TEXT NOT NULL,       -- e.g. Pieces, Kilogram, Gram, Liter, Karton
  short_name TEXT NOT NULL, -- e.g. pcs, kg, gr, L, ktn
  allow_decimal BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (business_id, short_name)
);

-- 11. products (Tanpa kolom HPP agar aman untuk katalog POS)
CREATE TABLE public.products (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  category_id UUID REFERENCES public.categories(id) ON DELETE SET NULL,
  base_unit_id UUID REFERENCES public.units(id) ON DELETE SET NULL,
  sku TEXT NOT NULL,
  barcode TEXT,
  name TEXT NOT NULL,
  description TEXT,
  image_url TEXT,
  product_type public.product_type NOT NULL DEFAULT 'single',
  sell_price NUMERIC(18,2) NOT NULL DEFAULT 0.00 CHECK (sell_price >= 0),
  ojol_price NUMERIC(18,2), -- Opsional harga markup GoFood/GrabFood/ShopeeFood
  track_inventory BOOLEAN NOT NULL DEFAULT TRUE,
  has_bom_recipe BOOLEAN NOT NULL DEFAULT FALSE,
  is_sellable BOOLEAN NOT NULL DEFAULT TRUE,
  is_favorite BOOLEAN NOT NULL DEFAULT FALSE,
  outlet_overrides JSONB NOT NULL DEFAULT '{}'::JSONB, -- {"outlet_uuid": {"sell_price": 30000, "is_available": true}}
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (business_id, sku)
);
CREATE INDEX idx_products_biz_active ON public.products (business_id, is_active, is_sellable);
CREATE INDEX idx_products_barcode ON public.products (business_id, barcode) WHERE barcode IS NOT NULL;
CREATE INDEX idx_products_name_trgm ON public.products USING GIN (name gin_trgm_ops);

-- 12. product_variants
CREATE TABLE public.product_variants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  sku TEXT NOT NULL,
  barcode TEXT,
  variant_name TEXT NOT NULL, -- e.g. "Iced / Large" atau "Ukuran L / Lavender"
  attributes JSONB NOT NULL DEFAULT '{}'::JSONB,
  sell_price NUMERIC(18,2) NOT NULL DEFAULT 0.00 CHECK (sell_price >= 0),
  ojol_price NUMERIC(18,2),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (business_id, sku)
);
CREATE INDEX idx_product_variants_product ON public.product_variants (product_id);

-- 13. product_uom_conversions (Multi-Satuan: Karton -> Pack -> Pcs)
CREATE TABLE public.product_uom_conversions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  unit_id UUID NOT NULL REFERENCES public.units(id) ON DELETE CASCADE,
  conversion_factor NUMERIC(18,4) NOT NULL CHECK (conversion_factor > 0), -- 1 Karton = 24.0000 Base Unit
  barcode TEXT,
  sell_price NUMERIC(18,2),
  is_default_purchase BOOLEAN NOT NULL DEFAULT FALSE,
  is_default_sale BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (product_id, unit_id)
);

-- 14. product_price_tiers (Harga Grosir Bertingkat)
CREATE TABLE public.product_price_tiers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  variant_id UUID REFERENCES public.product_variants(id) ON DELETE CASCADE,
  min_qty NUMERIC(18,4) NOT NULL CHECK (min_qty > 0),
  max_qty NUMERIC(18,4),
  tier_price NUMERIC(18,2) NOT NULL CHECK (tier_price >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_price_tiers_prod ON public.product_price_tiers (product_id, min_qty);

-- 15. modifiers (F&B Add-Ons, Level Gula/Es, Extra Topping)
CREATE TABLE public.modifiers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  group_name TEXT NOT NULL, -- e.g. "Level Gula", "Topping"
  name TEXT NOT NULL,       -- e.g. "Less Sugar", "Oat Milk"
  extra_price NUMERIC(18,2) NOT NULL DEFAULT 0.00 CHECK (extra_price >= 0),
  linked_ingredient_product_id UUID REFERENCES public.products(id) ON DELETE SET NULL,
  linked_ingredient_qty NUMERIC(18,4) DEFAULT 0.0000,
  is_required BOOLEAN NOT NULL DEFAULT FALSE,
  applies_to_product_ids UUID[] DEFAULT ARRAY[]::UUID[],
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 16. recipes_bom (Resep F&B, Paket Bundling & Semi-Finished Goods)
CREATE TABLE public.recipes_bom (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  parent_product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  parent_variant_id UUID REFERENCES public.product_variants(id) ON DELETE CASCADE,
  component_product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  component_variant_id UUID REFERENCES public.product_variants(id) ON DELETE RESTRICT,
  qty_required NUMERIC(18,4) NOT NULL CHECK (qty_required > 0),
  yield_factor NUMERIC(6,4) NOT NULL DEFAULT 1.0000 CHECK (yield_factor > 0 AND yield_factor <= 1.0000),
  is_packaging BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_recipes_bom_parent ON public.recipes_bom (parent_product_id, parent_variant_id);


-- ----------------------------------------------------------------------------
-- DOMAIN 3: INVENTARIS & PEMBELIAN (10 Tables)
-- ----------------------------------------------------------------------------

-- 17. inventory_balances (Stok Terkini & HPP Moving Average — Terisolasi dari Kasir)
CREATE TABLE public.inventory_balances (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  outlet_id UUID NOT NULL REFERENCES public.outlets(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  variant_id UUID REFERENCES public.product_variants(id) ON DELETE CASCADE,
  qty_on_hand NUMERIC(18,4) NOT NULL DEFAULT 0.0000,
  reorder_point NUMERIC(18,4) NOT NULL DEFAULT 5.0000,
  avg_cost NUMERIC(18,4) NOT NULL DEFAULT 0.0000, -- HPP Moving Average per Base Unit
  last_purchase_cost NUMERIC(18,4) NOT NULL DEFAULT 0.0000,
  negative_stock_flag BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX idx_inv_bal_unique ON public.inventory_balances (
  outlet_id, product_id, COALESCE(variant_id, '00000000-0000-0000-0000-000000000000'::UUID)
);
CREATE INDEX idx_inv_bal_biz_low ON public.inventory_balances (business_id, outlet_id, qty_on_hand);

-- 18. inventory_batches (FIFO Costing Layers & Expiry Tracking)
CREATE TABLE public.inventory_batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  outlet_id UUID NOT NULL REFERENCES public.outlets(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  variant_id UUID REFERENCES public.product_variants(id) ON DELETE CASCADE,
  batch_no TEXT NOT NULL,
  expiry_date DATE,
  initial_qty NUMERIC(18,4) NOT NULL CHECK (initial_qty > 0),
  remaining_qty NUMERIC(18,4) NOT NULL CHECK (remaining_qty >= 0),
  unit_cost NUMERIC(18,4) NOT NULL CHECK (unit_cost >= 0),
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_inv_batches_fifo ON public.inventory_batches (outlet_id, product_id, received_at ASC) WHERE remaining_qty > 0;
CREATE INDEX idx_inv_batches_expiry ON public.inventory_batches (business_id, expiry_date) WHERE remaining_qty > 0 AND expiry_date IS NOT NULL;

-- 19. stock_movements (Kartu Stok / Ledger)
CREATE TABLE public.stock_movements (
  id BIGSERIAL PRIMARY KEY,
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  outlet_id UUID NOT NULL REFERENCES public.outlets(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  variant_id UUID REFERENCES public.product_variants(id) ON DELETE CASCADE,
  batch_id UUID REFERENCES public.inventory_batches(id) ON DELETE SET NULL,
  movement_type public.stock_movement_type NOT NULL,
  qty_change NUMERIC(18,4) NOT NULL, -- Positif masuk, negatif keluar
  qty_after NUMERIC(18,4) NOT NULL,
  unit_cost NUMERIC(18,4) NOT NULL DEFAULT 0.0000,
  reference_type TEXT,
  reference_id UUID,
  notes TEXT,
  created_by UUID REFERENCES public.app_users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_stock_mov_biz_prod ON public.stock_movements (business_id, outlet_id, product_id, created_at DESC);

-- 20. suppliers
CREATE TABLE public.suppliers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  contact_person TEXT,
  phone_wa TEXT,
  email TEXT,
  address TEXT,
  payment_terms_days INTEGER NOT NULL DEFAULT 0,
  bank_account_info TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 21. purchase_orders
CREATE TABLE public.purchase_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  outlet_id UUID NOT NULL REFERENCES public.outlets(id) ON DELETE CASCADE,
  supplier_id UUID NOT NULL REFERENCES public.suppliers(id) ON DELETE RESTRICT,
  po_number TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'ordered', 'partial', 'received', 'cancelled')),
  order_date DATE NOT NULL DEFAULT CURRENT_DATE,
  expected_date DATE,
  subtotal NUMERIC(18,2) NOT NULL DEFAULT 0.00,
  discount_amount NUMERIC(18,2) NOT NULL DEFAULT 0.00,
  landed_cost NUMERIC(18,2) NOT NULL DEFAULT 0.00, -- Ongkir/kargo dialokasikan ke HPP
  tax_amount NUMERIC(18,2) NOT NULL DEFAULT 0.00,
  total_amount NUMERIC(18,2) NOT NULL DEFAULT 0.00,
  payment_type TEXT NOT NULL DEFAULT 'credit' CHECK (payment_type IN ('cash', 'credit')),
  due_date DATE,
  invoice_photo_path TEXT,
  notes TEXT,
  created_by UUID REFERENCES public.app_users(id),
  approved_by UUID REFERENCES public.app_users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (business_id, po_number)
);

-- 22. po_items
CREATE TABLE public.po_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_order_id UUID NOT NULL REFERENCES public.purchase_orders(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  variant_id UUID REFERENCES public.product_variants(id) ON DELETE RESTRICT,
  unit_id UUID REFERENCES public.units(id),
  conversion_factor NUMERIC(18,4) NOT NULL DEFAULT 1.0000,
  qty_ordered NUMERIC(18,4) NOT NULL CHECK (qty_ordered > 0),
  qty_received NUMERIC(18,4) NOT NULL DEFAULT 0.0000 CHECK (qty_received >= 0),
  unit_buy_price NUMERIC(18,4) NOT NULL CHECK (unit_buy_price >= 0),
  allocated_landed_cost NUMERIC(18,2) NOT NULL DEFAULT 0.00,
  subtotal NUMERIC(18,2) NOT NULL DEFAULT 0.00,
  batch_no TEXT,
  expiry_date DATE
);

-- 23. stock_transfers
CREATE TABLE public.stock_transfers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  from_outlet_id UUID NOT NULL REFERENCES public.outlets(id) ON DELETE RESTRICT,
  to_outlet_id UUID NOT NULL REFERENCES public.outlets(id) ON DELETE RESTRICT,
  transfer_number TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'in_transit', 'received', 'cancelled')),
  notes TEXT,
  sent_by UUID REFERENCES public.app_users(id),
  received_by UUID REFERENCES public.app_users(id),
  sent_at TIMESTAMPTZ,
  received_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (from_outlet_id <> to_outlet_id),
  UNIQUE (business_id, transfer_number)
);

-- 24. stock_transfer_items
CREATE TABLE public.stock_transfer_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  stock_transfer_id UUID NOT NULL REFERENCES public.stock_transfers(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  variant_id UUID REFERENCES public.product_variants(id) ON DELETE RESTRICT,
  qty_sent NUMERIC(18,4) NOT NULL CHECK (qty_sent > 0),
  qty_received NUMERIC(18,4) DEFAULT 0.0000,
  unit_cost NUMERIC(18,4) NOT NULL DEFAULT 0.0000
);

-- 25. stock_opnames
CREATE TABLE public.stock_opnames (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  outlet_id UUID NOT NULL REFERENCES public.outlets(id) ON DELETE CASCADE,
  opname_number TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'pending_approval', 'completed', 'cancelled')),
  total_variance_value NUMERIC(18,2) NOT NULL DEFAULT 0.00,
  notes TEXT,
  conducted_by UUID REFERENCES public.app_users(id),
  approved_by UUID REFERENCES public.app_users(id),
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (business_id, opname_number)
);

-- 26. stock_opname_items
CREATE TABLE public.stock_opname_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  stock_opname_id UUID NOT NULL REFERENCES public.stock_opnames(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  variant_id UUID REFERENCES public.product_variants(id) ON DELETE RESTRICT,
  system_qty NUMERIC(18,4) NOT NULL,
  counted_qty NUMERIC(18,4) NOT NULL,
  variance_qty NUMERIC(18,4) GENERATED ALWAYS AS (counted_qty - system_qty) STORED,
  unit_cost NUMERIC(18,4) NOT NULL DEFAULT 0.0000,
  variance_value NUMERIC(18,2) NOT NULL DEFAULT 0.00,
  reason TEXT
);


-- ----------------------------------------------------------------------------
-- DOMAIN 5 (DIBUAT SEBELUM POS AGAR FK CUSTOMERS/PROMOTIONS VALID): CRM & PROMOSI (4 Tables)
-- ----------------------------------------------------------------------------

-- 27. customers
CREATE TABLE public.customers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  phone_wa TEXT NOT NULL,
  email TEXT,
  address TEXT,
  points_balance INTEGER NOT NULL DEFAULT 0 CHECK (points_balance >= 0),
  credit_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  credit_limit NUMERIC(18,2) NOT NULL DEFAULT 0.00 CHECK (credit_limit >= 0),
  current_debt NUMERIC(18,2) NOT NULL DEFAULT 0.00 CHECK (current_debt >= 0),
  total_spent NUMERIC(18,2) NOT NULL DEFAULT 0.00,
  visit_count INTEGER NOT NULL DEFAULT 0,
  last_visit_at TIMESTAMPTZ,
  rfm_segment TEXT NOT NULL DEFAULT 'new' CHECK (rfm_segment IN ('vip', 'loyal', 'potential', 'new', 'at_risk')),
  is_anonymized BOOLEAN NOT NULL DEFAULT FALSE, -- Kepatuhan UU PDP
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (business_id, phone_wa)
);
CREATE INDEX idx_customers_biz_rfm ON public.customers (business_id, rfm_segment);

-- 28. loyalty_ledgers
CREATE TABLE public.loyalty_ledgers (
  id BIGSERIAL PRIMARY KEY,
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
  order_id UUID, -- FK ditambahkan setelah orders terbentuk
  points_change INTEGER NOT NULL,
  balance_after INTEGER NOT NULL,
  reason TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 29. promotions
CREATE TABLE public.promotions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  outlet_id UUID REFERENCES public.outlets(id) ON DELETE CASCADE, -- NULL = Semua Cabang
  name TEXT NOT NULL,
  promo_type TEXT NOT NULL CHECK (promo_type IN ('percentage', 'fixed_amount', 'buy_x_get_y', 'happy_hour', 'member_only')),
  discount_value NUMERIC(18,2) NOT NULL DEFAULT 0.00,
  min_order_amount NUMERIC(18,2) NOT NULL DEFAULT 0.00,
  rules_json JSONB NOT NULL DEFAULT '{}'::JSONB,
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 30. vouchers
CREATE TABLE public.vouchers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  promotion_id UUID REFERENCES public.promotions(id) ON DELETE SET NULL,
  code TEXT NOT NULL,
  discount_type TEXT NOT NULL CHECK (discount_type IN ('percentage', 'fixed_amount')),
  discount_value NUMERIC(18,2) NOT NULL CHECK (discount_value > 0),
  max_discount_amount NUMERIC(18,2),
  min_order_amount NUMERIC(18,2) NOT NULL DEFAULT 0.00,
  usage_limit INTEGER,
  usage_count INTEGER NOT NULL DEFAULT 0,
  starts_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ends_at TIMESTAMPTZ NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (business_id, code)
);


-- ----------------------------------------------------------------------------
-- DOMAIN 6 (PART 1 — FINANCIAL ACCOUNTS SEBELUM POS): AKUNTANSI & ISOLASI HPP
-- ----------------------------------------------------------------------------

-- 31. chart_of_accounts (29 Akun Baku SAK EMKM)
CREATE TABLE public.chart_of_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  category public.account_category NOT NULL,
  normal_balance public.normal_balance NOT NULL,
  is_system BOOLEAN NOT NULL DEFAULT TRUE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (business_id, code)
);

-- 32. financial_accounts (Kas Laci, Brankas, Rekening Bank, Settlement QRIS/Ojol)
CREATE TABLE public.financial_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  outlet_id UUID REFERENCES public.outlets(id) ON DELETE SET NULL,
  coa_code TEXT NOT NULL DEFAULT '1103',
  name TEXT NOT NULL,
  account_type TEXT NOT NULL CHECK (account_type IN ('cash_drawer', 'cash_vault', 'bank', 'qris_settlement', 'edc_settlement', 'ojol_settlement', 'ewallet')),
  account_number TEXT,
  bank_or_provider TEXT,
  mdr_rate_pct NUMERIC(5,2) NOT NULL DEFAULT 0.00 CHECK (mdr_rate_pct >= 0 AND mdr_rate_pct <= 50),
  current_balance NUMERIC(18,2) NOT NULL DEFAULT 0.00,
  card_gradient_variant TEXT NOT NULL DEFAULT 'lavender_orchid',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_fin_acc_biz ON public.financial_accounts (business_id, is_active);


-- ----------------------------------------------------------------------------
-- DOMAIN 4: POS, SHIFT, F&B & JASA (10 Tables)
-- ----------------------------------------------------------------------------

-- 33. cashier_shifts (expected_cash = NULL saat open demi Blind Closing)
CREATE TABLE public.cashier_shifts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  outlet_id UUID NOT NULL REFERENCES public.outlets(id) ON DELETE CASCADE,
  cashier_id UUID NOT NULL REFERENCES public.app_users(id),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  opening_cash NUMERIC(18,2) NOT NULL DEFAULT 0.00 CHECK (opening_cash >= 0),
  opening_denominations JSONB,
  expected_cash NUMERIC(18,2), -- WAJIB NULL saat status = 'open'
  actual_cash NUMERIC(18,2),
  closing_denominations JSONB,
  cash_variance NUMERIC(18,2),
  checkin_selfie_path TEXT,
  checkin_lat DOUBLE PRECISION,
  checkin_lng DOUBLE PRECISION,
  notes TEXT,
  opened_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  closed_at TIMESTAMPTZ
);
CREATE INDEX idx_shifts_outlet_status ON public.cashier_shifts (outlet_id, status, opened_at DESC);
-- Jamin 1 kasir hanya memiliki 1 shift aktif per cabang pada satu waktu
CREATE UNIQUE INDEX idx_single_open_shift_per_cashier ON public.cashier_shifts (cashier_id, outlet_id) WHERE status = 'open';

-- 34. shift_cash_logs (Petty Cash In/Out & Cash Drop)
CREATE TABLE public.shift_cash_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  outlet_id UUID NOT NULL REFERENCES public.outlets(id) ON DELETE CASCADE,
  shift_id UUID NOT NULL REFERENCES public.cashier_shifts(id) ON DELETE CASCADE,
  log_type TEXT NOT NULL CHECK (log_type IN ('cash_in', 'petty_cash_out', 'cash_drop')),
  category_coa_code TEXT DEFAULT '6103',
  amount NUMERIC(18,2) NOT NULL CHECK (amount > 0),
  notes TEXT NOT NULL,
  receipt_photo_path TEXT,
  created_by UUID NOT NULL REFERENCES public.app_users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 35. outlet_tables (Manajemen Meja Visual F&B)
CREATE TABLE public.outlet_tables (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  outlet_id UUID NOT NULL REFERENCES public.outlets(id) ON DELETE CASCADE,
  table_number TEXT NOT NULL,
  zone_name TEXT DEFAULT 'Utama',
  capacity INTEGER NOT NULL DEFAULT 4,
  status TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'occupied', 'awaiting_payment')),
  active_held_order_id UUID,
  pos_x INTEGER DEFAULT 0,
  pos_y INTEGER DEFAULT 0,
  UNIQUE (outlet_id, table_number)
);

-- 36. held_orders (Park Order / Open Tab Meja)
CREATE TABLE public.held_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  outlet_id UUID NOT NULL REFERENCES public.outlets(id) ON DELETE CASCADE,
  shift_id UUID NOT NULL REFERENCES public.cashier_shifts(id) ON DELETE CASCADE,
  cashier_id UUID NOT NULL REFERENCES public.app_users(id),
  label TEXT NOT NULL, -- Nama pelanggan atau nomor meja
  table_id UUID REFERENCES public.outlet_tables(id) ON DELETE SET NULL,
  order_type public.order_type NOT NULL DEFAULT 'retail',
  cart_snapshot JSONB NOT NULL,
  estimated_total NUMERIC(18,2) NOT NULL DEFAULT 0.00,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 37. orders (Tanpa kolom HPP; HPP diisolasi ke order_financial_metrics)
CREATE TABLE public.orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  outlet_id UUID NOT NULL REFERENCES public.outlets(id) ON DELETE RESTRICT,
  shift_id UUID NOT NULL REFERENCES public.cashier_shifts(id) ON DELETE RESTRICT,
  cashier_id UUID NOT NULL REFERENCES public.app_users(id),
  customer_id UUID REFERENCES public.customers(id) ON DELETE SET NULL,
  idempotency_key UUID NOT NULL UNIQUE, -- Anti-duplikasi untuk Offline PWA Sync
  public_receipt_token TEXT NOT NULL UNIQUE DEFAULT encode(gen_random_bytes(16), 'hex'),
  invoice_number TEXT NOT NULL,
  order_type public.order_type NOT NULL DEFAULT 'retail',
  table_number TEXT,
  gross_amount NUMERIC(18,2) NOT NULL DEFAULT 0.00,
  discount_amount NUMERIC(18,2) NOT NULL DEFAULT 0.00,
  tax_amount NUMERIC(18,2) NOT NULL DEFAULT 0.00,
  service_charge_amount NUMERIC(18,2) NOT NULL DEFAULT 0.00,
  rounding_amount NUMERIC(18,2) NOT NULL DEFAULT 0.00,
  payment_surcharge_amount NUMERIC(18,2) NOT NULL DEFAULT 0.00,
  net_amount NUMERIC(18,2) NOT NULL DEFAULT 0.00,
  paid_amount NUMERIC(18,2) NOT NULL DEFAULT 0.00,
  change_amount NUMERIC(18,2) NOT NULL DEFAULT 0.00,
  voucher_code TEXT,
  reprint_count INTEGER NOT NULL DEFAULT 0,
  status public.order_status NOT NULL DEFAULT 'completed',
  kds_status TEXT DEFAULT 'queued' CHECK (kds_status IN ('queued', 'preparing', 'ready', 'served')),
  notes TEXT,
  is_offline_synced BOOLEAN NOT NULL DEFAULT FALSE,
  local_created_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (business_id, invoice_number)
);
CREATE INDEX idx_orders_biz_date ON public.orders (business_id, created_at DESC);
CREATE INDEX idx_orders_outlet_shift ON public.orders (outlet_id, shift_id, created_at DESC);
CREATE INDEX idx_orders_public_token ON public.orders (public_receipt_token);

-- Tambahkan FK tertunda pada staff_commissions & loyalty_ledgers
ALTER TABLE public.staff_commissions
  ADD CONSTRAINT fk_staff_commissions_order FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE SET NULL;
ALTER TABLE public.loyalty_ledgers
  ADD CONSTRAINT fk_loyalty_ledgers_order FOREIGN KEY (order_id) REFERENCES public.orders(id) ON DELETE SET NULL;

-- 38. order_items
CREATE TABLE public.order_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  order_id UUID NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  variant_id UUID REFERENCES public.product_variants(id) ON DELETE RESTRICT,
  unit_id UUID REFERENCES public.units(id) ON DELETE SET NULL,
  product_name_snapshot TEXT NOT NULL,
  variant_name_snapshot TEXT,
  qty NUMERIC(18,4) NOT NULL CHECK (qty > 0),
  conversion_factor NUMERIC(18,4) NOT NULL DEFAULT 1.0000,
  unit_price NUMERIC(18,2) NOT NULL CHECK (unit_price >= 0),
  modifiers_json JSONB NOT NULL DEFAULT '[]'::JSONB,
  modifiers_total NUMERIC(18,2) NOT NULL DEFAULT 0.00,
  discount_amount NUMERIC(18,2) NOT NULL DEFAULT 0.00,
  line_total NUMERIC(18,2) NOT NULL DEFAULT 0.00,
  assigned_staff_id UUID REFERENCES public.app_users(id), -- Mekanik/Kapster/Terapis (Mode Jasa)
  kitchen_notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_order_items_order ON public.order_items (order_id);
CREATE INDEX idx_order_items_biz_prod ON public.order_items (business_id, product_id);

-- 39. order_payments (Mendukung Split Payment + Otomatisasi MDR)
CREATE TABLE public.order_payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  order_id UUID NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  financial_account_id UUID REFERENCES public.financial_accounts(id) ON DELETE SET NULL,
  method public.payment_method NOT NULL,
  amount NUMERIC(18,2) NOT NULL CHECK (amount > 0),
  mdr_rate_pct NUMERIC(5,2) NOT NULL DEFAULT 0.00,
  mdr_fee_amount NUMERIC(18,2) NOT NULL DEFAULT 0.00,
  net_settlement_amount NUMERIC(18,2) NOT NULL DEFAULT 0.00,
  reference_code TEXT, -- Kode approval EDC / Ref QRIS
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_order_payments_order ON public.order_payments (order_id);

-- 40. service_job_orders (Papan Status Pengerjaan Mode Jasa)
CREATE TABLE public.service_job_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  outlet_id UUID NOT NULL REFERENCES public.outlets(id) ON DELETE CASCADE,
  order_id UUID REFERENCES public.orders(id) ON DELETE SET NULL,
  customer_id UUID REFERENCES public.customers(id) ON DELETE SET NULL,
  job_number TEXT NOT NULL,
  object_label TEXT NOT NULL, -- Plat nomor, berat cucian, nomor seri perangkat
  object_details JSONB NOT NULL DEFAULT '{}'::JSONB,
  assigned_staff_id UUID REFERENCES public.app_users(id),
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'in_progress', 'completed', 'picked_up', 'cancelled')),
  estimated_done_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  wa_notified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (business_id, job_number)
);
CREATE INDEX idx_service_jobs_outlet_status ON public.service_job_orders (outlet_id, status);

-- 41. refunds_voids
CREATE TABLE public.refunds_voids (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  outlet_id UUID NOT NULL REFERENCES public.outlets(id) ON DELETE CASCADE,
  order_id UUID NOT NULL REFERENCES public.orders(id) ON DELETE RESTRICT,
  shift_id UUID REFERENCES public.cashier_shifts(id),
  action_type TEXT NOT NULL CHECK (action_type IN ('void', 'refund_partial', 'refund_full')),
  stock_disposition TEXT NOT NULL CHECK (stock_disposition IN ('restock', 'write_off', 'no_stock')),
  refund_amount NUMERIC(18,2) NOT NULL CHECK (refund_amount > 0),
  refund_method public.payment_method NOT NULL DEFAULT 'cash',
  reason TEXT NOT NULL,
  evidence_photo_path TEXT,
  items_json JSONB NOT NULL DEFAULT '[]'::JSONB,
  requested_by UUID NOT NULL REFERENCES public.app_users(id),
  approved_by UUID REFERENCES public.app_users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 42. approval_requests (Remote Approval Queue Real-Time)
CREATE TABLE public.approval_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  outlet_id UUID NOT NULL REFERENCES public.outlets(id) ON DELETE CASCADE,
  request_type TEXT NOT NULL CHECK (request_type IN ('void_order', 'refund_order', 'high_discount', 'stock_opname', 'price_override')),
  reference_id UUID,
  payload JSONB NOT NULL DEFAULT '{}'::JSONB,
  reason TEXT NOT NULL,
  otp_code_hash TEXT, -- Opsional persetujuan offline via OTP 6-digit dari Owner
  status public.approval_status NOT NULL DEFAULT 'pending',
  requested_by UUID NOT NULL REFERENCES public.app_users(id),
  decided_by UUID REFERENCES public.app_users(id),
  decision_notes TEXT,
  decided_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '30 minutes'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_approval_biz_status ON public.approval_requests (business_id, status, created_at DESC);


-- ----------------------------------------------------------------------------
-- DOMAIN 6 (PART 2): AKUNTANSI & ISOLASI HPP (6 Remaining Tables -> Total 8)
-- ----------------------------------------------------------------------------

-- 43. order_financial_metrics (100% Terisolasi dari Kasir & Gudang via RLS)
CREATE TABLE public.order_financial_metrics (
  order_id UUID PRIMARY KEY REFERENCES public.orders(id) ON DELETE CASCADE,
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  outlet_id UUID NOT NULL REFERENCES public.outlets(id) ON DELETE CASCADE,
  total_cogs NUMERIC(18,2) NOT NULL DEFAULT 0.00,
  total_mdr_fee NUMERIC(18,2) NOT NULL DEFAULT 0.00,
  gross_profit NUMERIC(18,2) NOT NULL DEFAULT 0.00,
  item_cogs_breakdown JSONB NOT NULL DEFAULT '[]'::JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_order_metrics_biz ON public.order_financial_metrics (business_id, outlet_id, created_at DESC);

-- 44. journal_entries
CREATE TABLE public.journal_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  outlet_id UUID REFERENCES public.outlets(id) ON DELETE SET NULL,
  entry_number TEXT,
  entry_date DATE NOT NULL DEFAULT CURRENT_DATE,
  reference_type TEXT NOT NULL, -- pos_order, pos_void, purchase_order, expense, shift_variance, opname, depreciation, prive, capital, transfer, ar_payment, ap_payment, manual
  reference_id UUID,
  description TEXT NOT NULL,
  created_by UUID REFERENCES public.app_users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_journal_entries_biz_date ON public.journal_entries (business_id, entry_date DESC);

-- 45. journal_lines
CREATE TABLE public.journal_lines (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  journal_entry_id UUID NOT NULL REFERENCES public.journal_entries(id) ON DELETE CASCADE,
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  account_code TEXT NOT NULL,
  debit NUMERIC(18,2) NOT NULL DEFAULT 0.00 CHECK (debit >= 0),
  credit NUMERIC(18,2) NOT NULL DEFAULT 0.00 CHECK (credit >= 0),
  memo TEXT,
  CHECK (NOT (debit > 0 AND credit > 0)),
  CHECK (debit > 0 OR credit > 0)
);
CREATE INDEX idx_journal_lines_entry ON public.journal_lines (journal_entry_id);
CREATE INDEX idx_journal_lines_biz_acc ON public.journal_lines (business_id, account_code);

-- 46. expenses (OPEX, Recurring Expenses, Prive & Suntikan Modal)
CREATE TABLE public.expenses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  outlet_id UUID REFERENCES public.outlets(id) ON DELETE SET NULL,
  financial_account_id UUID NOT NULL REFERENCES public.financial_accounts(id) ON DELETE RESTRICT,
  coa_code TEXT NOT NULL, -- 6101..6108, 3102 (Prive), 3101 (Modal)
  entry_kind TEXT NOT NULL DEFAULT 'opex' CHECK (entry_kind IN ('opex', 'prive', 'capital_injection', 'other_income')),
  amount NUMERIC(18,2) NOT NULL CHECK (amount > 0),
  expense_date DATE NOT NULL DEFAULT CURRENT_DATE,
  description TEXT NOT NULL,
  receipt_photo_path TEXT,
  is_recurring BOOLEAN NOT NULL DEFAULT FALSE,
  recurring_day_of_month INTEGER CHECK (recurring_day_of_month BETWEEN 1 AND 28),
  created_by UUID REFERENCES public.app_users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_expenses_biz_date ON public.expenses (business_id, expense_date DESC);

-- 47. fixed_assets (Aset Tetap & Penyusutan Otomatis Bulanan)
CREATE TABLE public.fixed_assets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  outlet_id UUID REFERENCES public.outlets(id) ON DELETE SET NULL,
  asset_name TEXT NOT NULL,
  asset_code TEXT NOT NULL,
  purchase_date DATE NOT NULL,
  acquisition_cost NUMERIC(18,2) NOT NULL CHECK (acquisition_cost > 0),
  salvage_value NUMERIC(18,2) NOT NULL DEFAULT 0.00 CHECK (salvage_value >= 0),
  useful_life_months INTEGER NOT NULL CHECK (useful_life_months > 0),
  monthly_depreciation NUMERIC(18,2) GENERATED ALWAYS AS (
    ROUND((acquisition_cost - salvage_value) / useful_life_months, 2)
  ) STORED,
  accumulated_depreciation NUMERIC(18,2) NOT NULL DEFAULT 0.00,
  last_depreciated_month DATE,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'fully_depreciated', 'disposed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (business_id, asset_code)
);

-- 48. ap_ar_ledgers (Hutang Usaha Supplier & Piutang Kasbon Pelanggan)
CREATE TABLE public.ap_ar_ledgers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  outlet_id UUID REFERENCES public.outlets(id) ON DELETE SET NULL,
  ledger_type TEXT NOT NULL CHECK (ledger_type IN ('ap_supplier', 'ar_customer')),
  party_id UUID NOT NULL, -- supplier_id atau customer_id
  reference_type TEXT NOT NULL, -- purchase_order | pos_order
  reference_id UUID NOT NULL,
  original_amount NUMERIC(18,2) NOT NULL CHECK (original_amount > 0),
  paid_amount NUMERIC(18,2) NOT NULL DEFAULT 0.00 CHECK (paid_amount >= 0),
  remaining_amount NUMERIC(18,2) GENERATED ALWAYS AS (original_amount - paid_amount) STORED,
  due_date DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'unpaid' CHECK (status IN ('unpaid', 'partial', 'paid', 'overdue')),
  last_reminder_sent_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_apar_biz_type_due ON public.ap_ar_ledgers (business_id, ledger_type, status, due_date);


-- ----------------------------------------------------------------------------
-- DOMAIN 7: SECURITY AUDIT (2 Tables)
-- ----------------------------------------------------------------------------

-- 49. audit_logs (Immutable Append-Only Audit Trail)
CREATE TABLE public.audit_logs (
  id BIGSERIAL PRIMARY KEY,
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  actor_id UUID REFERENCES public.app_users(id),
  actor_role TEXT,
  action TEXT NOT NULL,
  entity_name TEXT NOT NULL,
  entity_id TEXT,
  old_data JSONB,
  new_data JSONB,
  ip_address INET,
  device_info TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_audit_logs_biz_date ON public.audit_logs (business_id, created_at DESC);
CREATE INDEX idx_audit_logs_actor ON public.audit_logs (business_id, actor_id, created_at DESC);

-- 50. cart_cancellation_logs (Pre-Payment Anti-Fraud Audit)
CREATE TABLE public.cart_cancellation_logs (
  id BIGSERIAL PRIMARY KEY,
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  outlet_id UUID NOT NULL REFERENCES public.outlets(id) ON DELETE CASCADE,
  shift_id UUID REFERENCES public.cashier_shifts(id) ON DELETE SET NULL,
  cashier_id UUID NOT NULL REFERENCES public.app_users(id),
  cancel_type TEXT NOT NULL CHECK (cancel_type IN ('item_removed', 'qty_decreased', 'cart_cleared')),
  product_id UUID REFERENCES public.products(id) ON DELETE SET NULL,
  product_name_snapshot TEXT,
  cancelled_qty NUMERIC(18,4) NOT NULL DEFAULT 1,
  cancelled_value NUMERIC(18,2) NOT NULL DEFAULT 0.00,
  cart_snapshot JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_cart_cancel_biz_date ON public.cart_cancellation_logs (business_id, outlet_id, created_at DESC);


-- ============================================================================
-- SECTION 003: INTEGRITY TRIGGERS & SAK EMKM 29-ACCOUNT COA SEEDER
-- ============================================================================

-- 1. Automatic updated_at trigger
CREATE OR REPLACE FUNCTION public.handle_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'app_users', 'businesses', 'outlets', 'users_profile', 'staff_memberships',
    'staff_commission_rules', 'products', 'product_variants', 'recipes_bom',
    'inventory_balances', 'suppliers', 'purchase_orders', 'customers',
    'financial_accounts', 'held_orders', 'service_job_orders', 'ap_ar_ledgers'
  ] LOOP
    EXECUTE format(
      'CREATE TRIGGER trg_%I_updated_at BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();',
      t, t
    );
  END LOOP;
END $$;

-- 2. Immutable Audit Log Protection (Anti-Edit & Anti-Delete)
CREATE OR REPLACE FUNCTION public.prevent_audit_tampering()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'SECURITY VIOLATION: audit_logs bersifat permanen (append-only) dan tidak boleh diubah atau dihapus.';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_audit_logs_immutable
BEFORE UPDATE OR DELETE ON public.audit_logs
FOR EACH ROW EXECUTE FUNCTION public.prevent_audit_tampering();

-- 3. Deferrable Double-Entry Accounting Balance Check (SUM(Debit) = SUM(Credit))
CREATE OR REPLACE FUNCTION public.validate_journal_balance()
RETURNS TRIGGER AS $$
DECLARE
  v_entry_id UUID;
  v_debit NUMERIC(18,2);
  v_credit NUMERIC(18,2);
  v_line_count INTEGER;
BEGIN
  v_entry_id := COALESCE(NEW.journal_entry_id, OLD.journal_entry_id);

  -- Jika parent journal_entry ikut terhapus lewat CASCADE, lewati
  IF NOT EXISTS (SELECT 1 FROM public.journal_entries WHERE id = v_entry_id) THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  SELECT COUNT(*), COALESCE(SUM(debit), 0.00), COALESCE(SUM(credit), 0.00)
  INTO v_line_count, v_debit, v_credit
  FROM public.journal_lines
  WHERE journal_entry_id = v_entry_id;

  IF v_line_count > 0 AND v_debit <> v_credit THEN
    RAISE EXCEPTION 'ACCOUNTING ERROR: Jurnal % tidak seimbang (Total Debit: %, Total Kredit: %).',
      v_entry_id, v_debit, v_credit;
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER trg_journal_lines_balanced
AFTER INSERT OR UPDATE OR DELETE ON public.journal_lines
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION public.validate_journal_balance();

-- 4. Auto-Seed 29 Chart of Accounts Standar SAK EMKM saat Bisnis Dibuat
CREATE OR REPLACE FUNCTION public.seed_default_coa_for_business()
RETURNS TRIGGER AS $$
BEGIN
  INSERT INTO public.chart_of_accounts (business_id, code, name, category, normal_balance) VALUES
    (NEW.id, '1101', 'Kas Laci Cabang', 'asset', 'debit'),
    (NEW.id, '1102', 'Kas Brankas Pusat', 'asset', 'debit'),
    (NEW.id, '1103', 'Rekening Bank Operasional', 'asset', 'debit'),
    (NEW.id, '1104', 'Piutang Settlement (QRIS / EDC / Ojol)', 'asset', 'debit'),
    (NEW.id, '1105', 'Piutang Usaha / Kasbon Pelanggan', 'asset', 'debit'),
    (NEW.id, '1201', 'Persediaan Barang Dagang & Bahan Baku', 'asset', 'debit'),
    (NEW.id, '1301', 'Aset Tetap (Peralatan, Mesin, Kendaraan)', 'asset', 'debit'),
    (NEW.id, '1309', 'Akumulasi Penyusutan Aset Tetap', 'contra_asset', 'credit'),
    (NEW.id, '2101', 'Hutang Usaha (Supplier)', 'liability', 'credit'),
    (NEW.id, '2102', 'Hutang Pajak (PPN / PB1 Keluaran)', 'liability', 'credit'),
    (NEW.id, '2103', 'Hutang Service Charge & Komisi Staf', 'liability', 'credit'),
    (NEW.id, '2104', 'Hutang PPh Final UMKM (0,5%)', 'liability', 'credit'),
    (NEW.id, '3101', 'Modal Disetor Pemilik', 'equity', 'credit'),
    (NEW.id, '3102', 'Prive / Pengambilan Pribadi Pemilik', 'contra_equity', 'debit'),
    (NEW.id, '3103', 'Laba Ditahan (Retained Earnings)', 'equity', 'credit'),
    (NEW.id, '4101', 'Pendapatan Penjualan (Produk & Jasa)', 'revenue', 'credit'),
    (NEW.id, '4102', 'Diskon & Potongan Penjualan', 'contra_revenue', 'debit'),
    (NEW.id, '4103', 'Retur & Void Penjualan', 'contra_revenue', 'debit'),
    (NEW.id, '4201', 'Pendapatan Lain-Lain (Kelebihan Kas/Stok/Pembulatan+)', 'other_revenue', 'credit'),
    (NEW.id, '5101', 'Harga Pokok Penjualan (HPP / COGS)', 'cogs', 'debit'),
    (NEW.id, '6101', 'Beban Gaji & Komisi Staf', 'expense', 'debit'),
    (NEW.id, '6102', 'Beban Sewa Tempat', 'expense', 'debit'),
    (NEW.id, '6103', 'Beban Listrik, Air & Internet', 'expense', 'debit'),
    (NEW.id, '6104', 'Beban Pemasaran & Iklan', 'expense', 'debit'),
    (NEW.id, '6105', 'Beban MDR & Komisi Platform (QRIS/Ojol)', 'expense', 'debit'),
    (NEW.id, '6106', 'Beban Penyusutan Aset Tetap', 'expense', 'debit'),
    (NEW.id, '6107', 'Beban Kerugian Stok / Waste / Opname', 'expense', 'debit'),
    (NEW.id, '6108', 'Beban Selisih Kas & Pembulatan-', 'expense', 'debit'),
    (NEW.id, '6201', 'Beban Pajak Penghasilan (PPh Final)', 'tax_expense', 'debit');

  -- Otomatis daftarkan pembuat bisnis sebagai Owner di staff_memberships
  INSERT INTO public.staff_memberships (business_id, user_id, role, max_discount_pct, is_active)
  VALUES (NEW.id, NEW.owner_user_id, 'owner', 100.00, TRUE)
  ON CONFLICT (business_id, user_id) DO NOTHING;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

CREATE TRIGGER trg_businesses_seed_defaults
AFTER INSERT ON public.businesses
FOR EACH ROW EXECUTE FUNCTION public.seed_default_coa_for_business();



-- 5. Auto-Sync Google OAuth public.app_users -> users_profile & Auto-Accept Whitelist Invitations
CREATE OR REPLACE FUNCTION public.handle_new_app_user()
RETURNS TRIGGER AS $$
DECLARE
  v_inv RECORD;
BEGIN
  INSERT INTO public.users_profile (id, email, full_name, avatar_url)
  VALUES (
    NEW.id,
    LOWER(NEW.email),
    NEW.full_name,
    NEW.avatar_url
  )
  ON CONFLICT (id) DO UPDATE
  SET email = EXCLUDED.email,
      full_name = EXCLUDED.full_name,
      avatar_url = COALESCE(EXCLUDED.avatar_url, public.users_profile.avatar_url);

  -- Otomatis aktifkan keanggotaan jika email Google ada di whitelist staff_invitations
  FOR v_inv IN
    SELECT * FROM public.staff_invitations
    WHERE LOWER(email) = LOWER(NEW.email)
      AND status = 'pending'
      AND expires_at > NOW()
  LOOP
    INSERT INTO public.staff_memberships (business_id, outlet_id, user_id, role, max_discount_pct, is_active)
    VALUES (v_inv.business_id, v_inv.outlet_id, NEW.id, v_inv.role, v_inv.max_discount_pct, TRUE)
    ON CONFLICT (business_id, user_id) DO NOTHING;

    UPDATE public.staff_invitations
    SET status = 'accepted', accepted_at = NOW()
    WHERE id = v_inv.id;
  END LOOP;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS trg_app_users_sync_profile ON public.app_users;
CREATE TRIGGER trg_app_users_sync_profile
AFTER INSERT OR UPDATE ON public.app_users
FOR EACH ROW EXECUTE FUNCTION public.handle_new_app_user();


-- ============================================================================
-- SECTION 004: 5-LAYER ZERO-TRUST ROW LEVEL SECURITY (ALL 50 TABLES)
-- ============================================================================

-- Helper Functions (SECURITY DEFINER agar bebas infinite recursion RLS)
CREATE OR REPLACE FUNCTION public.get_staff_role(p_business_id UUID)
RETURNS public.staff_role AS $$
  SELECT role FROM public.staff_memberships
  WHERE user_id = public.current_app_user_id()
    AND business_id = p_business_id
    AND is_active = TRUE
  LIMIT 1;
$$ LANGUAGE SQL SECURITY DEFINER STABLE;

CREATE OR REPLACE FUNCTION public.get_staff_outlet_id(p_business_id UUID)
RETURNS UUID AS $$
  SELECT outlet_id FROM public.staff_memberships
  WHERE user_id = public.current_app_user_id()
    AND business_id = p_business_id
    AND is_active = TRUE
  LIMIT 1;
$$ LANGUAGE SQL SECURITY DEFINER STABLE;

CREATE OR REPLACE FUNCTION public.is_business_member(p_business_id UUID)
RETURNS BOOLEAN AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.staff_memberships
    WHERE user_id = public.current_app_user_id()
      AND business_id = p_business_id
      AND is_active = TRUE
  );
$$ LANGUAGE SQL SECURITY DEFINER STABLE;

CREATE OR REPLACE FUNCTION public.is_owner_or_finance(p_business_id UUID)
RETURNS BOOLEAN AS $$
  SELECT public.get_staff_role(p_business_id) IN ('owner', 'co_owner_finance');
$$ LANGUAGE SQL SECURITY DEFINER STABLE;

-- Aktifkan RLS pada SELURUH 50 Tabel
DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'app_users', 'businesses', 'outlets', 'users_profile', 'staff_memberships', 'staff_invitations',
    'active_sessions', 'staff_commission_rules', 'staff_commissions',
    'categories', 'units', 'products', 'product_variants', 'product_uom_conversions',
    'product_price_tiers', 'modifiers', 'recipes_bom',
    'inventory_balances', 'inventory_batches', 'stock_movements', 'suppliers',
    'purchase_orders', 'po_items', 'stock_transfers', 'stock_transfer_items',
    'stock_opnames', 'stock_opname_items',
    'cashier_shifts', 'shift_cash_logs', 'outlet_tables', 'service_job_orders',
    'held_orders', 'orders', 'order_items', 'order_payments', 'refunds_voids', 'approval_requests',
    'customers', 'loyalty_ledgers', 'promotions', 'vouchers',
    'chart_of_accounts', 'financial_accounts', 'order_financial_metrics',
    'journal_entries', 'journal_lines', 'expenses', 'fixed_assets', 'ap_ar_ledgers',
    'audit_logs', 'cart_cancellation_logs'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', t);
  END LOOP;
END $$;

-- ---- DOMAIN 1 POLICIES ----
CREATE POLICY "businesses_select" ON public.businesses FOR SELECT USING (public.is_business_member(id));
CREATE POLICY "businesses_insert" ON public.businesses FOR INSERT WITH CHECK (owner_user_id = public.current_app_user_id());
CREATE POLICY "businesses_update" ON public.businesses FOR UPDATE USING (public.get_staff_role(id) = 'owner');

CREATE POLICY "outlets_select" ON public.outlets FOR SELECT USING (public.is_business_member(business_id));
CREATE POLICY "outlets_manage" ON public.outlets FOR ALL USING (public.get_staff_role(business_id) = 'owner');

CREATE POLICY "users_profile_self" ON public.users_profile FOR ALL USING (id = public.current_app_user_id());
CREATE POLICY "users_profile_team_read" ON public.users_profile FOR SELECT USING (
  EXISTS (
    SELECT 1 FROM public.staff_memberships sm1
    JOIN public.staff_memberships sm2 ON sm1.business_id = sm2.business_id
    WHERE sm1.user_id = public.current_app_user_id() AND sm2.user_id = users_profile.id AND sm1.is_active = TRUE
  )
);

CREATE POLICY "staff_memberships_select" ON public.staff_memberships FOR SELECT USING (
  user_id = public.current_app_user_id() OR public.get_staff_role(business_id) IN ('owner', 'co_owner_finance', 'outlet_manager')
);
CREATE POLICY "staff_memberships_manage" ON public.staff_memberships FOR ALL USING (
  public.get_staff_role(business_id) = 'owner'
);

CREATE POLICY "staff_invitations_manage" ON public.staff_invitations FOR ALL USING (
  public.get_staff_role(business_id) IN ('owner', 'outlet_manager')
);

CREATE POLICY "active_sessions_select" ON public.active_sessions FOR SELECT USING (
  user_id = public.current_app_user_id() OR public.get_staff_role(business_id) = 'owner'
);
CREATE POLICY "active_sessions_manage" ON public.active_sessions FOR ALL USING (
  user_id = public.current_app_user_id() OR public.get_staff_role(business_id) = 'owner'
);

CREATE POLICY "commission_rules_select" ON public.staff_commission_rules FOR SELECT USING (public.is_business_member(business_id));
CREATE POLICY "commission_rules_manage" ON public.staff_commission_rules FOR ALL USING (public.is_owner_or_finance(business_id));

CREATE POLICY "commissions_select" ON public.staff_commissions FOR SELECT USING (
  staff_user_id = public.current_app_user_id() OR public.get_staff_role(business_id) IN ('owner', 'co_owner_finance', 'outlet_manager')
);
CREATE POLICY "commissions_manage" ON public.staff_commissions FOR ALL USING (public.is_owner_or_finance(business_id));

-- ---- DOMAIN 2 POLICIES (Katalog POS Read-Only bagi Kasir) ----
CREATE POLICY "categories_select" ON public.categories FOR SELECT USING (public.is_business_member(business_id));
CREATE POLICY "categories_manage" ON public.categories FOR ALL USING (public.get_staff_role(business_id) IN ('owner', 'outlet_manager'));

CREATE POLICY "units_select" ON public.units FOR SELECT USING (public.is_business_member(business_id));
CREATE POLICY "units_manage" ON public.units FOR ALL USING (public.get_staff_role(business_id) IN ('owner', 'outlet_manager', 'warehouse_staff'));

CREATE POLICY "products_select" ON public.products FOR SELECT USING (public.is_business_member(business_id));
CREATE POLICY "products_manage" ON public.products FOR ALL USING (public.get_staff_role(business_id) IN ('owner', 'outlet_manager'));

CREATE POLICY "variants_select" ON public.product_variants FOR SELECT USING (public.is_business_member(business_id));
CREATE POLICY "variants_manage" ON public.product_variants FOR ALL USING (public.get_staff_role(business_id) IN ('owner', 'outlet_manager'));

CREATE POLICY "uom_conv_select" ON public.product_uom_conversions FOR SELECT USING (public.is_business_member(business_id));
CREATE POLICY "uom_conv_manage" ON public.product_uom_conversions FOR ALL USING (public.get_staff_role(business_id) IN ('owner', 'outlet_manager'));

CREATE POLICY "price_tiers_select" ON public.product_price_tiers FOR SELECT USING (public.is_business_member(business_id));
CREATE POLICY "price_tiers_manage" ON public.product_price_tiers FOR ALL USING (public.get_staff_role(business_id) IN ('owner', 'outlet_manager'));

CREATE POLICY "modifiers_select" ON public.modifiers FOR SELECT USING (public.is_business_member(business_id));
CREATE POLICY "modifiers_manage" ON public.modifiers FOR ALL USING (public.get_staff_role(business_id) IN ('owner', 'outlet_manager'));

CREATE POLICY "recipes_bom_select" ON public.recipes_bom FOR SELECT USING (public.get_staff_role(business_id) IN ('owner', 'co_owner_finance', 'outlet_manager'));
CREATE POLICY "recipes_bom_manage" ON public.recipes_bom FOR ALL USING (public.get_staff_role(business_id) IN ('owner', 'outlet_manager'));

-- ---- DOMAIN 3 POLICIES (Inventaris & HPP — Kasir DIBLOKIR agar avg_cost/unit_cost tidak bocor) ----
-- Kasir membaca stok aman melalui RPC get_pos_catalog() tanpa kolom avg_cost
CREATE POLICY "inv_bal_owner_fin_mgr" ON public.inventory_balances FOR SELECT USING (
  public.get_staff_role(business_id) IN ('owner', 'co_owner_finance')
  OR (public.get_staff_role(business_id) = 'outlet_manager' AND outlet_id = public.get_staff_outlet_id(business_id))
);
CREATE POLICY "inv_bal_manage" ON public.inventory_balances FOR ALL USING (public.is_owner_or_finance(business_id));

CREATE POLICY "inv_batches_owner_fin" ON public.inventory_batches FOR ALL USING (public.is_owner_or_finance(business_id));

CREATE POLICY "stock_mov_select" ON public.stock_movements FOR SELECT USING (
  public.is_owner_or_finance(business_id)
  OR (public.get_staff_role(business_id) IN ('outlet_manager', 'warehouse_staff') AND outlet_id = public.get_staff_outlet_id(business_id))
);
CREATE POLICY "stock_mov_manage" ON public.stock_movements FOR ALL USING (public.is_owner_or_finance(business_id));

CREATE POLICY "suppliers_select" ON public.suppliers FOR SELECT USING (
  public.get_staff_role(business_id) IN ('owner', 'co_owner_finance', 'outlet_manager', 'warehouse_staff')
);
CREATE POLICY "suppliers_manage" ON public.suppliers FOR ALL USING (
  public.get_staff_role(business_id) IN ('owner', 'co_owner_finance', 'warehouse_staff')
);

CREATE POLICY "po_select" ON public.purchase_orders FOR SELECT USING (
  public.get_staff_role(business_id) IN ('owner', 'co_owner_finance', 'warehouse_staff')
  OR (public.get_staff_role(business_id) = 'outlet_manager' AND outlet_id = public.get_staff_outlet_id(business_id))
);
CREATE POLICY "po_manage" ON public.purchase_orders FOR ALL USING (
  public.get_staff_role(business_id) IN ('owner', 'co_owner_finance', 'warehouse_staff')
);

CREATE POLICY "po_items_access" ON public.po_items FOR ALL USING (
  EXISTS (
    SELECT 1 FROM public.purchase_orders po
    WHERE po.id = po_items.purchase_order_id
      AND public.get_staff_role(po.business_id) IN ('owner', 'co_owner_finance', 'warehouse_staff')
  )
);

CREATE POLICY "transfers_access" ON public.stock_transfers FOR ALL USING (
  public.get_staff_role(business_id) IN ('owner', 'co_owner_finance', 'warehouse_staff')
  OR (public.get_staff_role(business_id) = 'outlet_manager' AND (from_outlet_id = public.get_staff_outlet_id(business_id) OR to_outlet_id = public.get_staff_outlet_id(business_id)))
);

CREATE POLICY "transfer_items_access" ON public.stock_transfer_items FOR ALL USING (
  EXISTS (
    SELECT 1 FROM public.stock_transfers st
    WHERE st.id = stock_transfer_items.stock_transfer_id
      AND public.get_staff_role(st.business_id) IN ('owner', 'co_owner_finance', 'outlet_manager', 'warehouse_staff')
  )
);

CREATE POLICY "opnames_access" ON public.stock_opnames FOR ALL USING (
  public.get_staff_role(business_id) IN ('owner', 'co_owner_finance', 'warehouse_staff')
  OR (public.get_staff_role(business_id) = 'outlet_manager' AND outlet_id = public.get_staff_outlet_id(business_id))
);

CREATE POLICY "opname_items_access" ON public.stock_opname_items FOR ALL USING (
  EXISTS (
    SELECT 1 FROM public.stock_opnames so
    WHERE so.id = stock_opname_items.stock_opname_id
      AND public.get_staff_role(so.business_id) IN ('owner', 'co_owner_finance', 'outlet_manager', 'warehouse_staff')
  )
);

-- ---- DOMAIN 4 POLICIES (POS, Shift, F&B & Jasa) ----
CREATE POLICY "shifts_select" ON public.cashier_shifts FOR SELECT USING (
  public.is_owner_or_finance(business_id)
  OR (public.get_staff_role(business_id) = 'outlet_manager' AND outlet_id = public.get_staff_outlet_id(business_id))
  OR cashier_id = public.current_app_user_id()
);
CREATE POLICY "shifts_insert" ON public.cashier_shifts FOR INSERT WITH CHECK (
  cashier_id = public.current_app_user_id() AND public.get_staff_role(business_id) IN ('owner', 'outlet_manager', 'cashier')
);

CREATE POLICY "shift_cash_logs_access" ON public.shift_cash_logs FOR ALL USING (
  public.is_owner_or_finance(business_id)
  OR (public.get_staff_role(business_id) IN ('outlet_manager', 'cashier') AND outlet_id = public.get_staff_outlet_id(business_id))
);

CREATE POLICY "outlet_tables_access" ON public.outlet_tables FOR ALL USING (
  public.is_owner_or_finance(business_id)
  OR (public.get_staff_role(business_id) IN ('outlet_manager', 'cashier') AND outlet_id = public.get_staff_outlet_id(business_id))
);

CREATE POLICY "held_orders_access" ON public.held_orders FOR ALL USING (
  public.is_owner_or_finance(business_id)
  OR (public.get_staff_role(business_id) IN ('outlet_manager', 'cashier') AND outlet_id = public.get_staff_outlet_id(business_id))
);

CREATE POLICY "service_jobs_access" ON public.service_job_orders FOR ALL USING (
  public.is_owner_or_finance(business_id)
  OR (public.get_staff_role(business_id) IN ('outlet_manager', 'cashier') AND outlet_id = public.get_staff_outlet_id(business_id))
);

CREATE POLICY "orders_select" ON public.orders FOR SELECT USING (
  public.is_owner_or_finance(business_id)
  OR (public.get_staff_role(business_id) IN ('outlet_manager', 'cashier') AND outlet_id = public.get_staff_outlet_id(business_id))
);

CREATE POLICY "order_items_select" ON public.order_items FOR SELECT USING (
  EXISTS (SELECT 1 FROM public.orders o WHERE o.id = order_items.order_id)
);

CREATE POLICY "order_payments_select" ON public.order_payments FOR SELECT USING (
  EXISTS (SELECT 1 FROM public.orders o WHERE o.id = order_payments.order_id)
);

CREATE POLICY "refunds_voids_select" ON public.refunds_voids FOR SELECT USING (
  public.is_owner_or_finance(business_id)
  OR (public.get_staff_role(business_id) IN ('outlet_manager', 'cashier') AND outlet_id = public.get_staff_outlet_id(business_id))
);

CREATE POLICY "approvals_select" ON public.approval_requests FOR SELECT USING (
  public.is_owner_or_finance(business_id)
  OR (public.get_staff_role(business_id) = 'outlet_manager' AND outlet_id = public.get_staff_outlet_id(business_id))
  OR requested_by = public.current_app_user_id()
);
CREATE POLICY "approvals_insert" ON public.approval_requests FOR INSERT WITH CHECK (
  requested_by = public.current_app_user_id() AND public.is_business_member(business_id)
);
CREATE POLICY "approvals_update" ON public.approval_requests FOR UPDATE USING (
  public.get_staff_role(business_id) IN ('owner', 'outlet_manager')
);

-- ---- DOMAIN 5 POLICIES (CRM & Promosi) ----
CREATE POLICY "customers_access" ON public.customers FOR ALL USING (
  public.get_staff_role(business_id) IN ('owner', 'co_owner_finance', 'outlet_manager', 'cashier')
);
CREATE POLICY "loyalty_select" ON public.loyalty_ledgers FOR SELECT USING (public.is_business_member(business_id));
CREATE POLICY "promotions_select" ON public.promotions FOR SELECT USING (public.is_business_member(business_id));
CREATE POLICY "promotions_manage" ON public.promotions FOR ALL USING (public.get_staff_role(business_id) IN ('owner', 'outlet_manager'));
CREATE POLICY "vouchers_select" ON public.vouchers FOR SELECT USING (public.is_business_member(business_id));
CREATE POLICY "vouchers_manage" ON public.vouchers FOR ALL USING (public.get_staff_role(business_id) IN ('owner', 'outlet_manager'));

-- ---- DOMAIN 6 POLICIES (AKUNTANSI & HPP — STRICT OWNER & FINANCE ONLY) ----
CREATE POLICY "coa_owner_finance" ON public.chart_of_accounts FOR ALL USING (public.is_owner_or_finance(business_id));

CREATE POLICY "fin_acc_select_pos_safe" ON public.financial_accounts FOR SELECT USING (
  public.is_owner_or_finance(business_id)
  OR (public.get_staff_role(business_id) IN ('outlet_manager', 'cashier') AND (outlet_id IS NULL OR outlet_id = public.get_staff_outlet_id(business_id)))
);
CREATE POLICY "fin_acc_manage" ON public.financial_accounts FOR ALL USING (public.is_owner_or_finance(business_id));

-- ISOLASI MUTLAK HPP & MARGIN ORDER
CREATE POLICY "order_metrics_owner_finance_only" ON public.order_financial_metrics FOR ALL USING (public.is_owner_or_finance(business_id));

-- ISOLASI MUTLAK JURNAL, BEBAN & ASET
CREATE POLICY "journal_entries_owner_finance_only" ON public.journal_entries FOR ALL USING (public.is_owner_or_finance(business_id));
CREATE POLICY "journal_lines_owner_finance_only" ON public.journal_lines FOR ALL USING (public.is_owner_or_finance(business_id));
CREATE POLICY "expenses_owner_finance_mgr" ON public.expenses FOR ALL USING (
  public.is_owner_or_finance(business_id)
  OR (public.get_staff_role(business_id) = 'outlet_manager' AND entry_kind = 'opex' AND outlet_id = public.get_staff_outlet_id(business_id))
);
CREATE POLICY "fixed_assets_owner_finance_only" ON public.fixed_assets FOR ALL USING (public.is_owner_or_finance(business_id));

CREATE POLICY "apar_select" ON public.ap_ar_ledgers FOR SELECT USING (
  public.is_owner_or_finance(business_id)
  OR (ledger_type = 'ar_customer' AND public.get_staff_role(business_id) IN ('outlet_manager', 'cashier') AND outlet_id = public.get_staff_outlet_id(business_id))
);
CREATE POLICY "apar_manage" ON public.ap_ar_ledgers FOR ALL USING (public.is_owner_or_finance(business_id));

-- ---- DOMAIN 7 POLICIES (SECURITY AUDIT) ----
CREATE POLICY "audit_logs_read_owner_finance" ON public.audit_logs FOR SELECT USING (public.is_owner_or_finance(business_id));
CREATE POLICY "audit_logs_insert_member" ON public.audit_logs FOR INSERT WITH CHECK (public.is_business_member(business_id));

CREATE POLICY "cart_cancel_read_owner_mgr" ON public.cart_cancellation_logs FOR SELECT USING (
  public.is_owner_or_finance(business_id)
  OR (public.get_staff_role(business_id) = 'outlet_manager' AND outlet_id = public.get_staff_outlet_id(business_id))
);
CREATE POLICY "cart_cancel_insert_cashier" ON public.cart_cancellation_logs FOR INSERT WITH CHECK (
  cashier_id = public.current_app_user_id() AND public.is_business_member(business_id)
);


-- ============================================================================
-- SECTION 005: PRODUCTION ATOMIC RPC FUNCTIONS (SECURITY DEFINER)
-- ============================================================================

-- ----------------------------------------------------------------------------
-- RPC 1: Set & Verify 6-Digit Personal Shift PIN (5x Lockout Protection)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_staff_shift_pin(p_business_id UUID, p_pin TEXT)
RETURNS BOOLEAN AS $$
BEGIN
  IF p_pin !~ '^\d{6}$' THEN
    RAISE EXCEPTION 'PIN harus tepat 6 digit angka.';
  END IF;

  UPDATE public.staff_memberships
  SET pin_hash = crypt(p_pin, gen_salt('bf', 10)),
      pin_failed_attempts = 0,
      pin_locked_until = NULL
  WHERE user_id = public.current_app_user_id()
    AND business_id = p_business_id
    AND is_active = TRUE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Keanggotaan staf tidak ditemukan atau tidak aktif.';
  END IF;

  RETURN TRUE;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

CREATE OR REPLACE FUNCTION public.verify_shift_pin(p_business_id UUID, p_pin TEXT)
RETURNS JSONB AS $$
DECLARE
  v_staff public.staff_memberships%ROWTYPE;
BEGIN
  SELECT * INTO v_staff
  FROM public.staff_memberships
  WHERE user_id = public.current_app_user_id()
    AND business_id = p_business_id
    AND is_active = TRUE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'AKSES_DITOLAK');
  END IF;

  IF v_staff.pin_locked_until IS NOT NULL AND v_staff.pin_locked_until > NOW() THEN
    RETURN jsonb_build_object(
      'ok', FALSE,
      'error', 'PIN_TERKUNCI',
      'locked_until', v_staff.pin_locked_until
    );
  END IF;

  IF v_staff.pin_hash IS NULL THEN
    RETURN jsonb_build_object('ok', FALSE, 'error', 'PIN_BELUM_DIATUR');
  END IF;

  IF crypt(p_pin, v_staff.pin_hash) = v_staff.pin_hash THEN
    UPDATE public.staff_memberships
    SET pin_failed_attempts = 0, pin_locked_until = NULL
    WHERE id = v_staff.id;
    RETURN jsonb_build_object('ok', TRUE, 'role', v_staff.role);
  ELSE
    UPDATE public.staff_memberships
    SET pin_failed_attempts = pin_failed_attempts + 1,
        pin_locked_until = CASE WHEN pin_failed_attempts + 1 >= 5 THEN NOW() + INTERVAL '15 minutes' ELSE NULL END
    WHERE id = v_staff.id;

    IF v_staff.pin_failed_attempts + 1 >= 5 THEN
      INSERT INTO public.audit_logs (business_id, actor_id, actor_role, action, entity_name, entity_id, new_data)
      VALUES (p_business_id, public.current_app_user_id(), v_staff.role::TEXT, 'PIN_LOCKOUT_ALERT', 'staff_memberships', v_staff.id::TEXT,
              jsonb_build_object('attempts', 5, 'locked_minutes', 15));
    END IF;

    RETURN jsonb_build_object(
      'ok', FALSE,
      'error', 'PIN_SALAH',
      'remaining_attempts', GREATEST(0, 5 - (v_staff.pin_failed_attempts + 1))
    );
  END IF;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ----------------------------------------------------------------------------
-- RPC 2: Open Cashier Shift (Single Active Shift + Optional Geofencing Haversine)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.open_cashier_shift(
  p_business_id UUID,
  p_outlet_id UUID,
  p_opening_cash NUMERIC(18,2),
  p_denominations JSONB DEFAULT NULL,
  p_selfie_path TEXT DEFAULT NULL,
  p_lat DOUBLE PRECISION DEFAULT NULL,
  p_lng DOUBLE PRECISION DEFAULT NULL
)
RETURNS public.cashier_shifts AS $$
DECLARE
  v_outlet public.outlets%ROWTYPE;
  v_role public.staff_role;
  v_distance_m DOUBLE PRECISION;
  v_shift public.cashier_shifts%ROWTYPE;
BEGIN
  v_role := public.get_staff_role(p_business_id);
  IF v_role NOT IN ('owner', 'outlet_manager', 'cashier') THEN
    RAISE EXCEPTION 'Role tidak memiliki izin membuka shift kasir.';
  END IF;

  SELECT * INTO v_outlet FROM public.outlets WHERE id = p_outlet_id AND business_id = p_business_id AND is_active = TRUE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Cabang tidak ditemukan atau tidak aktif.';
  END IF;

  -- Validasi Geofencing GPS (Haversine) bila diaktifkan oleh Pemilik
  IF v_outlet.geofence_enabled AND v_outlet.geofence_lat IS NOT NULL AND v_outlet.geofence_lng IS NOT NULL THEN
    IF p_lat IS NULL OR p_lng IS NULL THEN
      RAISE EXCEPTION 'Cabang ini mewajibkan izin lokasi GPS untuk membuka shift.';
    END IF;
    v_distance_m := 6371000 * 2 * ASIN(SQRT(
      POWER(SIN(RADIANS(p_lat - v_outlet.geofence_lat) / 2), 2) +
      COS(RADIANS(v_outlet.geofence_lat)) * COS(RADIANS(p_lat)) *
      POWER(SIN(RADIANS(p_lng - v_outlet.geofence_lng) / 2), 2)
    ));
    IF v_distance_m > v_outlet.geofence_radius_m THEN
      RAISE EXCEPTION 'Lokasi Anda berada %.0f meter di luar radius cabang (% meter).', v_distance_m, v_outlet.geofence_radius_m;
    END IF;
  END IF;

  INSERT INTO public.cashier_shifts (
    business_id, outlet_id, cashier_id, status, opening_cash,
    opening_denominations, expected_cash, checkin_selfie_path, checkin_lat, checkin_lng
  ) VALUES (
    p_business_id, p_outlet_id, public.current_app_user_id(), 'open', p_opening_cash,
    p_denominations, NULL, p_selfie_path, p_lat, p_lng
  )
  RETURNING * INTO v_shift;

  INSERT INTO public.audit_logs (business_id, actor_id, actor_role, action, entity_name, entity_id, new_data)
  VALUES (p_business_id, public.current_app_user_id(), v_role::TEXT, 'SHIFT_OPENED', 'cashier_shifts', v_shift.id::TEXT,
          jsonb_build_object('outlet_id', p_outlet_id, 'opening_cash', p_opening_cash));

  RETURN v_shift;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ----------------------------------------------------------------------------
-- RPC 3: Get Safe POS Catalog (Stok & Harga Tanpa Mengekspos avg_cost / HPP)
-- ----------------------------------------------------------------------------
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

-- ----------------------------------------------------------------------------
-- RPC 11: Public Digital Receipt Reader (Aman untuk /receipt/[publicToken])
-- ----------------------------------------------------------------------------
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

-- Public receipt dipanggil aman oleh API route /api/receipt/[publicToken]


-- ============================================================================
-- SECTION 006: NATIVE POSTGRESQL REALTIME (LISTEN/NOTIFY) & OPTIONAL PG_CRON
-- ============================================================================

-- 1. Trigger Native PostgreSQL NOTIFY untuk Server-Sent Events (/api/events)
-- Menggantikan PostgreSQL Realtime tanpa container tambahan & tetap hemat RAM!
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

CREATE TRIGGER trg_notify_orders
AFTER INSERT ON public.orders
FOR EACH ROW EXECUTE FUNCTION public.notify_lumapos_event();

CREATE TRIGGER trg_notify_approvals
AFTER INSERT OR UPDATE ON public.approval_requests
FOR EACH ROW EXECUTE FUNCTION public.notify_lumapos_event();

CREATE TRIGGER trg_notify_session_revoke
AFTER UPDATE OF is_revoked ON public.active_sessions
FOR EACH ROW WHEN (NEW.is_revoked = TRUE)
EXECUTE FUNCTION public.notify_lumapos_event();

CREATE TRIGGER trg_notify_products
AFTER INSERT OR UPDATE ON public.products
FOR EACH ROW EXECUTE FUNCTION public.notify_lumapos_event();

-- 2. Optional pg_cron (jika ekstensi tersedia; atau gunakan Linux cron container:
--    5 0 1 * * docker exec lumapos-db psql -U lumapos -d lumapos_db -c "SELECT public.run_monthly_asset_depreciation();")
DO $cron_setup$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.schedule(
      'lumapos_monthly_asset_depreciation',
      '5 17 1 * *',
      'SELECT public.run_monthly_asset_depreciation();'
    );
  END IF;
END $cron_setup$;

COMMIT;
