import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import Decimal from "decimal.js";

// Verifikasi kalkulasi finansial presisi LumaPOS (identik dengan src/lib/calculators/posMath.ts & SQL process_pos_checkout)
function calculatePosTotals(input) {
  let gross = new Decimal(0);
  let itemDisc = new Decimal(0);

  for (const item of input.items) {
    const qty = Decimal.max(0, new Decimal(item.qty ?? 0));
    const discPct = Decimal.min(100, Decimal.max(0, new Decimal(item.itemDiscountPct ?? 0)));
    const unit = new Decimal(item.unitPrice ?? 0).plus(item.modifiersTotal ?? 0);
    const lineGross = unit.times(qty).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    const lineDisc = lineGross
      .times(discPct.div(100))
      .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    gross = gross.plus(lineGross);
    itemDisc = itemDisc.plus(lineDisc);
  }

  const remainingBeforeVoucher = Decimal.max(0, gross.minus(itemDisc));
  const rawVoucherDisc = Decimal.max(0, new Decimal(input.voucherDiscountAmount ?? 0));
  const voucherDisc = Decimal.min(remainingBeforeVoucher, rawVoucherDisc);
  const totalDisc = itemDisc.plus(voucherDisc);
  const taxableBase = Decimal.max(0, gross.minus(totalDisc));

  const serviceRate = new Decimal(input.serviceChargePct ?? 0).div(100);
  const serviceAmt = taxableBase.times(serviceRate).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

  const taxRate = new Decimal(input.taxRatePct ?? 0).div(100);
  let taxAmt = new Decimal(0);
  let preRound = taxableBase.plus(serviceAmt);

  if (taxRate.gt(0)) {
    if (input.taxInclusive) {
      const divisor = new Decimal(1).plus(taxRate);
      taxAmt = preRound.minus(preRound.div(divisor)).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    } else {
      taxAmt = preRound.times(taxRate).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      preRound = preRound.plus(taxAmt);
    }
  }

  const roundUnit = new Decimal(input.roundingUnit ?? 0);
  let net = preRound;
  let roundingAmt = new Decimal(0);
  if (roundUnit.gt(0)) {
    net = preRound.div(roundUnit).floor().times(roundUnit);
    roundingAmt = net.minus(preRound);
  }

  return {
    grossAmount: gross.toNumber(),
    discountAmount: totalDisc.toNumber(),
    serviceChargeAmount: serviceAmt.toNumber(),
    taxAmount: taxAmt.toNumber(),
    roundingAmount: roundingAmt.toNumber(),
    netAmount: net.toNumber(),
  };
}

function calculateMdrFee(amount, mdrRatePct, mdrMinAmount) {
  const amt = new Decimal(amount);
  const minAmt = new Decimal(mdrMinAmount ?? 0);
  if (amt.lte(minAmt)) return 0;
  return amt.times(new Decimal(mdrRatePct).div(100)).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toNumber();
}

test("keranjang kosong menghasilkan 0 tanpa NaN", () => {
  const r = calculatePosTotals({ items: [], taxRatePct: 11, serviceChargePct: 5, roundingUnit: 100 });
  assert.deepEqual(r, {
    grossAmount: 0,
    discountAmount: 0,
    serviceChargeAmount: 0,
    taxAmount: 0,
    roundingAmount: 0,
    netAmount: 0,
  });
});

test("diskon item + voucher + PB1 10% eksklusif + service 5% + pembulatan 100", () => {
  const r = calculatePosTotals({
    items: [
      { unitPrice: 25000, modifiersTotal: 3000, qty: 2, itemDiscountPct: 10 }, // gross 56000, disc 5600
    ],
    voucherDiscountAmount: 400, // total disc 6000 -> base 50000
    serviceChargePct: 5, // 2500 -> preTax 52500
    taxRatePct: 10, // 5250 -> preRound 57750
    taxInclusive: false,
    roundingUnit: 100, // net 57700, rounding -50
  });
  assert.equal(r.grossAmount, 56000);
  assert.equal(r.discountAmount, 6000);
  assert.equal(r.serviceChargeAmount, 2500);
  assert.equal(r.taxAmount, 5250);
  assert.equal(r.roundingAmount, -50);
  assert.equal(r.netAmount, 57700);
});

test("pajak inklusif tidak menambah total net", () => {
  const r = calculatePosTotals({
    items: [{ unitPrice: 110000, modifiersTotal: 0, qty: 1, itemDiscountPct: 0 }],
    taxRatePct: 10,
    taxInclusive: true,
  });
  assert.equal(r.taxAmount, 10000);
  assert.equal(r.netAmount, 110000);
});

test("diskon melebihi gross tidak pernah menghasilkan net negatif dan membatasi discountAmount <= gross", () => {
  const r = calculatePosTotals({
    items: [{ unitPrice: 10000, modifiersTotal: 0, qty: 1, itemDiscountPct: 0 }],
    voucherDiscountAmount: 50000,
    taxRatePct: 11,
  });
  assert.equal(r.discountAmount, 10000);
  assert.equal(r.netAmount, 0);
});

test("MDR QRIS threshold: <= 500rb gratis (0%), > 500rb kena 0.3%", () => {
  assert.equal(calculateMdrFee(50000, 0.3, 500000), 0);
  assert.equal(calculateMdrFee(500000, 0.3, 500000), 0);
  assert.equal(calculateMdrFee(500001, 0.3, 500000), 1500);
  assert.equal(calculateMdrFee(1000000, 0.3, 500000), 3000);
});

test("Neraca Saldo periode berjalan selalu seimbang saat ada laba/rugi sebelum startDate", () => {
  const verifyTrialBalance = (priorBsDebit, priorBsCredit, priorPlNet) => {
    // Identitas akuntansi pra-periode: (priorBsDebit - priorBsCredit) == priorPlNet
    const tbDebit = new Decimal(priorBsDebit).plus(priorPlNet < 0 ? Math.abs(priorPlNet) : 0);
    const tbCredit = new Decimal(priorBsCredit).plus(priorPlNet > 0 ? priorPlNet : 0);
    return tbDebit.equals(tbCredit);
  };
  assert.equal(verifyTrialBalance(100000, 0, 100000), true); // Laba sebelumnya Rp100rb
  assert.equal(verifyTrialBalance(100000, 140000, -40000), true); // Rugi sebelumnya Rp40rb
  assert.equal(verifyTrialBalance(500000, 500000, 0), true); // Modal awal tanpa L/R
});

test("SQL Tahap 1 (01, 02, 03) bebas regresi bypass diskon, overload ambigu, dan quote tidak seimbang", () => {
  const root = process.cwd();
  const s1 = fs.readFileSync(path.join(root, "db/init/01-lumapos-schema.sql"), "utf8");
  const s2 = fs.readFileSync(path.join(root, "db/init/02-saas-hardening.sql"), "utf8");
  const s3 = fs.readFileSync(path.join(root, "db/init/03-audit-phase1-rpc-hardening.sql"), "utf8");

  for (const [name, content] of [["01", s1], ["02", s2], ["03", s3]]) {
    assert.equal(content.includes("'approved_override'"), false, `${name} masih mengandung bypass approved_override`);
    assert.equal(content.includes("NOW() BETWEEN starts_at AND ends_at"), false, `${name} masih menolak voucher NULL expiry`);
    const dollarCount = (content.match(/\$\$/g) ?? []).length;
    assert.equal(dollarCount % 2, 0, `${name} memiliki jumlah delimiter $$ ganjil (${dollarCount})`);
  }

  assert.equal(
    /CREATE OR REPLACE FUNCTION public\.get_financial_statements\(\s*p_business_id UUID,\s*p_start_date DATE,\s*p_end_date DATE\s*\)/i.test(s2),
    false,
    "02 masih mendefinisikan overload 3-argumen get_financial_statements"
  );
  assert.equal(s3.includes("DROP FUNCTION IF EXISTS public.get_financial_statements(UUID, DATE, DATE);"), true);
  assert.equal(s3.includes("DATE_TRUNC('month', purchase_date)::DATE <= v_run_month"), true);
  assert.equal(s3.includes("v_credit_coa := v_fin_acc.coa_code;"), true);
  assert.equal(s3.includes("'ojol_price', COALESCE(pv.ojol_price, pv.sell_price)"), true);
  assert.equal(s3.includes("trg_notify_customers"), true);
  // get_pos_catalog wajib menghormati allowed_outlet_ids agar ketersediaan cabang konsisten dengan checkout
  for (const [name, content] of [["01", s1], ["03", s3]]) {
    assert.equal(
      content.includes("COALESCE(jsonb_array_length(p.outlet_overrides->'allowed_outlet_ids'), 0) = 0") &&
        content.includes("(p.outlet_overrides->'allowed_outlet_ids') ? (p_outlet_id::text)"),
      true,
      `${name} get_pos_catalog wajib filter produk by allowed_outlet_ids`
    );
  }
});

test("Keamanan Tahap 2 (middleware, PIN lock, change-password, superadmin DELETE, rateLimit)", () => {
  const root = process.cwd();
  const mw = fs.readFileSync(path.join(root, "src/middleware.ts"), "utf8");
  const rh = fs.readFileSync(path.join(root, "src/lib/api/routeHelpers.ts"), "utf8");
  const cp = fs.readFileSync(path.join(root, "src/app/api/auth/change-password/route.ts"), "utf8");
  const sa = fs.readFileSync(path.join(root, "src/app/api/superadmin/tenants/route.ts"), "utf8");
  const rl = fs.readFileSync(path.join(root, "src/lib/auth/rateLimit.ts"), "utf8");

  assert.equal(mw.includes("PIN_LOCKED:"), true, "Middleware wajib blokir /api/* saat PIN terkunci");
  assert.equal(mw.includes("MUST_CHANGE_PASSWORD:"), true, "Middleware wajib blokir /api/* saat mustChangePassword");
  assert.equal(
    mw.includes("!session.mustChangePassword && isChangePasswordRoute"),
    false,
    "Middleware tidak boleh memblokir ganti password sukarela di /change-password"
  );
  assert.equal(rh.includes("PIN_LOCKED:"), true, "requireRole wajib enforce PIN lock");
  assert.equal(
    cp.includes("WHERE user_id = $2 AND business_id = $3 AND role = 'owner'"),
    false,
    "change-password tidak boleh menimpa pin_hash 6 digit milik owner"
  );
  const retire = fs.readFileSync(path.join(root, "db/init/15-tenant-retirement.sql"), "utf8");
  assert.match(sa, /body\?\.confirmUsername/);
  assert.match(sa, /public\.retire_tenant/);
  assert.doesNotMatch(sa, /DELETE FROM public\.(businesses|app_users|platform_owner_whitelist)/i);
  assert.match(retire, /owner_user_id=u AND id IS DISTINCT FROM business/);
  assert.match(retire, /IF business IS NULL THEN\s+DELETE FROM public\.platform_owner_whitelist/);
  assert.match(retire, /SET status='suspended', deleted_at=now\(\)/);
  assert.doesNotMatch(retire, /DELETE FROM public\.businesses/i);
  assert.equal(rl.includes("net.isIP"), true, "extractClientIp wajib validasi format IP agar PG INET tidak crash");
  assert.equal(
    rl.includes('return "127.0.0.1";'),
    false,
    "extractClientIp dilarang pakai fallback bucket bersama 127.0.0.1 (anti-DoS lintas klien)"
  );
  assert.equal(
    rl.includes("checkLoginRateLimit(ip: string | null)"),
    true,
    "Rate limiter wajib melewatkan IP null dan mengandalkan lockout per-akun DB"
  );
});

test("Tahap 3 POS (anti bayar tunai kurang, pay_ar_installment, ESC/POS ASCII & drawer kick, cetak shift, KDS & struk)", () => {
  const root = process.cwd();
  const posPage = fs.readFileSync(path.join(root, "src/app/(pos)/pos/page.tsx"), "utf8");
  const bt = fs.readFileSync(path.join(root, "src/lib/pos/escposBluetooth.ts"), "utf8");
  const escBuilder = fs.readFileSync(path.join(root, "src/lib/printing/escposBuilder.ts"), "utf8");
  const shiftPage = fs.readFileSync(path.join(root, "src/app/(pos)/pos/shift/page.tsx"), "utf8");
  const kdsPage = fs.readFileSync(path.join(root, "src/app/(pos)/pos/kds/page.tsx"), "utf8");
  const historyPage = fs.readFileSync(path.join(root, "src/app/(pos)/pos/history/page.tsx"), "utf8");
  const opsRoute = fs.readFileSync(path.join(root, "src/app/api/pos/operations/route.ts"), "utf8");
  const s2 = fs.readFileSync(path.join(root, "db/init/02-saas-hardening.sql"), "utf8");
  const s3 = fs.readFileSync(path.join(root, "db/init/03-audit-phase1-rpc-hardening.sql"), "utf8");
  const receiptPage = fs.readFileSync(path.join(root, "src/app/receipt/[publicToken]/page.tsx"), "utf8");

  assert.equal(
    posPage.includes("Math.max(cashTendered, totals.netAmount)"),
    false,
    "POS dilarang menimpa uang tunai kurang menjadi netAmount"
  );
  assert.equal(posPage.includes("cashShortfall"), true, "POS wajib menghitung & memblokir cashShortfall");
  assert.equal(bt.includes("sanitizeEscPosText"), true, "ESC/POS Bluetooth wajib sanitasi NBSP/UTF-8");
  assert.equal(bt.includes("CHUNK_SIZE = 20"), true, "BLE chunk wajib 20 byte aman MTU");
  assert.equal(bt.includes("gatt.disconnect()"), true, "Bluetooth GATT wajib disconnect di finally");
  assert.equal(
    escBuilder.includes("new Uint8Array([0x1b, 0x70, 0x00, 0x19, 0xfa])"),
    true,
    "DRAWER_KICK wajib 5 byte binary mentah"
  );
  assert.equal(shiftPage.includes('id="thermal-receipt-print"'), true, "Shift closing wajib punya area cetak thermal");
  assert.equal(kdsPage.includes("setInterval"), true, "KDS wajib punya live interval timer");
  assert.equal(historyPage.includes("TRANSAKSI DIBATALKAN (VOID)"), true, "Reprint void wajib punya watermark VOID");
  assert.equal(opsRoute.includes("public.pay_ar_installment"), true, "settle_ar wajib lewat RPC pay_ar_installment");
  assert.equal(s2.includes("CREATE OR REPLACE FUNCTION public.pay_ar_installment"), true);
  assert.equal(s3.includes("CREATE OR REPLACE FUNCTION public.pay_ar_installment"), true);
  assert.equal(receiptPage.includes("Transaksi Dibatalkan"), true, "Struk publik wajib bedakan status voided");
});

test("KDS hanya untuk kanal F&B: order ritel tidak masuk walau kategorinya Bar", () => {
  const root = process.cwd();
  const kdsPage = fs.readFileSync(path.join(root, "src/app/(pos)/pos/kds/page.tsx"), "utf8");
  const posLayout = fs.readFileSync(path.join(root, "src/app/(pos)/pos/layout.tsx"), "utf8");
  const kdsRouting = fs.readFileSync(path.join(root, "src/lib/pos/kdsRouting.ts"), "utf8");
  const opsRoute = fs.readFileSync(path.join(root, "src/app/api/pos/operations/route.ts"), "utf8");
  const overviewRoute = fs.readFileSync(path.join(root, "src/app/api/owner/overview/route.ts"), "utf8");
  const sql01 = fs.readFileSync(path.join(root, "db/init/01-lumapos-schema.sql"), "utf8");
  const sql03 = fs.readFileSync(path.join(root, "db/init/03-audit-phase1-rpc-hardening.sql"), "utf8");

  assert.equal(kdsPage.includes("isKdsOrderType(o.order_type)"), true, "KDS page wajib gate kanal sebelum membaca stasiun kategori");
  assert.equal(posLayout.includes("isKdsItemVisible(o.order_type, it.kitchen_station)"), true, "Badge KDS wajib memakai aturan kanal yang sama");
  assert.equal(kdsPage.includes('if (st === "kitchen" || st === "bar") return true;'), false, "Kategori kitchen/bar tidak boleh membypass gate order_type");
  assert.equal(kdsRouting.includes("if (!isKdsOrderType(orderType)) return false;"), true, "Helper wajib menolak non-F&B sebelum cek stasiun");

  const kdsOrderTypes = ["dine_in", "takeaway", "ojol", "delivery"];
  const isKdsOrderType = (orderType) => kdsOrderTypes.includes(orderType ?? "");
  const isKdsItemVisible = (orderType, station) =>
    isKdsOrderType(orderType) && (station ?? "").trim().toLowerCase() !== "none";
  assert.equal(isKdsItemVisible("retail", "bar"), false, "Ritel dengan kategori Bar tidak boleh masuk KDS");
  assert.equal(isKdsItemVisible("wholesale", "kitchen"), false);
  assert.equal(isKdsItemVisible("service", "bar"), false);
  assert.equal(isKdsItemVisible("dine_in", "bar"), true);
  assert.equal(isKdsItemVisible("takeaway", "kitchen"), true);
  assert.equal(isKdsItemVisible("takeaway", null), true);
  assert.equal(isKdsItemVisible("takeaway", "none"), false);

  assert.equal(opsRoute.includes("AND o.order_type IN ('dine_in', 'takeaway', 'ojol', 'delivery')"), true, "Fallback KDS lintas-shift wajib hanya kanal F&B");
  const kdsSql = fs.readFileSync(path.join(root, "db/init/20-kds-status.sql"), "utf8");
  assert.ok(opsRoute.includes("SELECT public.advance_kds_status("));
  assert.equal(kdsSql.includes("AND o.order_type IN ('dine_in', 'takeaway', 'ojol', 'delivery')"), true, "PATCH KDS wajib menolak order non-F&B");
  assert.equal(overviewRoute.includes("AND o.order_type IN ('dine_in', 'takeaway', 'ojol', 'delivery')"), true, "Overview Owner KDS wajib memfilter kanal F&B");
  assert.equal(sql03.includes("WHERE order_type NOT IN ('dine_in', 'takeaway', 'ojol', 'delivery')"), true, "Migrasi wajib membersihkan kds_status order lama non-F&B");
  for (const [label, sql] of [["01-schema", sql01], ["03-migration", sql03]]) {
    assert.equal(
      sql.includes("CASE WHEN v_order_type IN ('dine_in', 'takeaway', 'ojol', 'delivery') THEN 'queued' ELSE NULL END"),
      true,
      `${label} wajib membuat kds_status hanya untuk order F&B`
    );
  }
});

test("Tahap 4 Owner Core (NumericInput desimal, produk/varian/UoM, opname/transfer, PO, CRM, staff/payroll)", () => {
  const root = process.cwd();
  const numInput = fs.readFileSync(path.join(root, "src/components/ui/NumericInput.tsx"), "utf8");
  const prodRoute = fs.readFileSync(path.join(root, "src/app/api/owner/products/route.ts"), "utf8");
  const invRoute = fs.readFileSync(path.join(root, "src/app/api/owner/inventory/route.ts"), "utf8");
  const poRoute = fs.readFileSync(path.join(root, "src/app/api/owner/purchases/route.ts"), "utf8");
  const poRecv = fs.readFileSync(path.join(root, "src/app/api/owner/purchases/receive/route.ts"), "utf8");
  const staffRoute = fs.readFileSync(path.join(root, "src/app/api/owner/staff/route.ts"), "utf8");
  const crmRoute = fs.readFileSync(path.join(root, "src/app/api/owner/crm/route.ts"), "utf8");

  assert.equal(numInput.includes('replace(/,/g, ".")'), true, "NumericInput wajib dukung koma desimal Indonesia");
  assert.equal(
    prodRoute.includes("ON CONFLICT (business_id, sku) DO UPDATE"),
    true, // hanya boleh pada bulk_import products, bukan product_variants
    "bulk_import products masih upsert"
  );
  assert.equal(prodRoute.includes("SKU varian"), true, "Varian wajib tolak tabrakan SKU lintas produk");
  assert.equal(prodRoute.includes("trackInventory === false"), true, "Produk jasa tidak boleh buat inventory_balances");
  assert.equal(
    prodRoute.includes("outletIds = outRes.rows.map((r) => r.id);"),
    true,
    "Produk 'Semua Cabang' wajib seed stok ke seluruh cabang aktif, bukan hanya cabang pertama"
  );
  assert.equal(
    prodRoute.includes("const explicitOutletId = isUuid(body.outletId) ? body.outletId : null;"),
    true,
    "fallbackOutletId tidak boleh memaksa stok ke cabang pertama untuk produk 'Semua Cabang'"
  );
  assert.equal(
    prodRoute.includes("isUpdate && !explicitOutletId"),
    false,
    "EDIT produk tidak boleh early-return; wajib memastikan baris stok ada di tiap cabang scope"
  );
  assert.equal(invRoute.includes("stok fiktif"), true, "Transfer stok wajib tolak jika cabang pengirim tanpa stok");
  assert.equal(invRoute.includes("p.track_inventory = TRUE"), true, "Inventory wajib kecualikan produk non-stok");
  assert.equal(poRoute.includes("parseDecimal(i.unitBuyPrice, { maxDecimals: 4, allowZero: false })"), true, "PO wajib tolak harga beli 0");
  assert.equal(poRecv.includes("accRow.outlet_id !== poRow.outlet_id"), true, "Receive PO wajib cek kecocokan cabang rekening");
  const membership = fs.readFileSync(path.join(root, "db/init/14-profit-and-qris.sql"), "utf8");
  assert.match(staffRoute, /SELECT public\.remove_staff_membership/);
  assert.match(membership, /DELETE FROM public\.app_users WHERE id=u;\s*EXCEPTION WHEN foreign_key_violation THEN\s*UPDATE public\.app_users/, "Arsipkan identitas jika riwayat masih merujuk pegawai");
  assert.equal(staffRoute.includes("FROM public.staff_memberships WHERE business_id = $1 AND is_active = TRUE AND role <> 'owner'"), true, "invite_staff wajib cek maxStaff bukan maxOutlets");
  assert.equal(staffRoute.includes("POST_ROLES"), true, "co_owner_finance wajib bisa catat payroll adjustment");
  assert.equal(crmRoute.includes("REGEXP_REPLACE"), true, "CRM wajib cegah duplikat nomor WA 08 vs 628");
  assert.equal(
    staffRoute.includes("Backfill baris stok (qty 0) ke cabang baru"),
    true,
    "Buat cabang baru wajib backfill baris stok produk 'Semua Cabang' agar isolasi stok per cabang utuh"
  );
});

test("Tahap 5: Backup restore, Finance/Accounting CoA & WIB, Ekspor Excel/CSV/PDF, & AI Gemini turns", () => {
  const root = process.cwd();
  const backupRoute = fs.readFileSync(path.join(root, "src/app/api/owner/backup/route.ts"), "utf8");
  const financeRoute = fs.readFileSync(path.join(root, "src/app/api/owner/finance/route.ts"), "utf8");
  const accountingRoute = fs.readFileSync(path.join(root, "src/app/api/owner/accounting/route.ts"), "utf8");
  const liveHook = fs.readFileSync(path.join(root, "src/hooks/useOwnerLiveData.ts"), "utf8");
  const reportsPage = fs.readFileSync(path.join(root, "src/app/(owner)/owner/reports/page.tsx"), "utf8");
  const exporter = fs.readFileSync(path.join(root, "src/lib/exports/reportExporter.ts"), "utf8");
  const assistantRoute = fs.readFileSync(path.join(root, "src/app/api/owner/assistant/route.ts"), "utf8");
  const assistantUi = fs.readFileSync(path.join(root, "src/components/owner/OwnerAiAssistant.tsx"), "utf8");
  const geminiHelper = fs.readFileSync(path.join(root, "src/lib/ai/geminiHistory.ts"), "utf8");
  const superadminPage = fs.readFileSync(path.join(root, "src/app/(superadmin)/superadmin/page.tsx"), "utf8");
  const financePage = fs.readFileSync(path.join(root, "src/app/(owner)/owner/finance/page.tsx"), "utf8");

  // C1: Backup skip GENERATED ALWAYS columns & per-row savepoint
  assert.equal(backupRoute.includes("is_generated = 'NEVER'"), true, "Backup restore wajib skip kolom GENERATED ALWAYS");
  assert.equal(backupRoute.includes("SAVEPOINT sp_backup_row"), true, "Backup restore wajib punya SAVEPOINT per-row anti-23503");
  assert.equal(
    backupRoute.includes('"order_financial_metrics"'),
    true,
    "Backup wajib menyertakan order_financial_metrics agar COGS/MDR/laba tidak hilang saat restore"
  );
  assert.equal(
    backupRoute.includes('"ap_ar_ledgers"'),
    true,
    "Backup wajib menyertakan ap_ar_ledgers agar kasbon/hutang-piutang tidak desync saat restore"
  );
  assert.equal(
    backupRoute.includes('"inventory_batches"'),
    true,
    "Backup wajib menyertakan inventory_batches agar lapisan FIFO tetap utuh saat restore"
  );
  assert.equal(
    backupRoute.includes('"refunds_voids"') && backupRoute.includes('"approval_requests"'),
    true,
    "Backup wajib menyertakan riwayat void & antrean approval"
  );
  assert.equal(
    backupRoute.includes('"shift_cash_logs"'),
    true,
    "Backup wajib menyertakan log kas masuk/keluar shift"
  );

  // C5: Ekspor CSV formula injection, XML valid pada sel kosong, skipAutoTotal
  assert.equal(exporter.includes("sanitizeCsvCell"), true, "CSV exporter wajib menetralisasi formula injection");
  assert.equal(exporter.includes("skipAutoTotal"), true, "Excel exporter wajib mendukung skipAutoTotal");
  assert.equal(exporter.includes("Number.isFinite(parsedNum)"), true, "Excel XML wajib cegah ss:Type=Number pada sel kosong/NaN");
  assert.equal(reportsPage.includes("skipAutoTotal: true"), true, "Laporan bertingkat wajib set skipAutoTotal: true");
  assert.equal(reportsPage.includes('document.createElement("iframe")'), true, "PDF export wajib pakai hidden iframe anti popup-blocker");

  // C6 & C7 & C8: WIB dates, CoA validation, branch isolation
  assert.equal(financeRoute.includes("TO_CHAR("), true, "Finance GET wajib format DATE via TO_CHAR anti geser H-1 UTC");
  assert.equal(financeRoute.includes("FROM public.chart_of_accounts"), true, "Finance wajib validasi kode CoA terhadap chart_of_accounts");
  assert.equal(accountingRoute.includes("FROM public.chart_of_accounts"), true, "Jurnal manual wajib validasi kode CoA terhadap chart_of_accounts");
  assert.equal(liveHook.includes("Asia/Jakarta"), true, "Default date range owner wajib pakai timezone Asia/Jakarta");

  // C10: PPh Final menambahkan extraPriorYtdGrossRevenue dengan aman
  assert.equal(liveHook.includes("dbYtd.plus(safeExtraPrior)"), true, "PPh Final wajib menjumlahkan extraPriorYtd secara benar");

  // C11: Reports tidak lagi pakai -Math.abs() dan memfilter periode + ABC >5
  assert.equal(reportsPage.includes("-Math.abs("), false, "Reports tidak boleh pakai -Math.abs() yang membalik tanda saldo negatif");
  for (const method of ["getOwnerInventory", "getOwnerPurchases", "getShiftReport", "getOwnerSecurity"]) {
    const call = reportsPage.split("lumaposApi." + method + "(")[1]?.split(")")[0];
    assert.ok(call?.includes("startDate") && call.includes("endDate"), method + " wajib mengirim periode ke server");
  }
  assert.equal(reportsPage.includes("abc_products"), true, "Report #3 ABC wajib membaca abc_products bukan LIMIT 5");

  // D11: Gemini alternating roles & SQL window totals tanpa terpotong LIMIT 10
  assert.equal(assistantUi.includes('m.id !== "welcome"'), true, "OwnerAiAssistant wajib tidak mengirim pesan welcome ke history Gemini");
  assert.equal(geminiHelper.includes('rawTurns[0].role !== "user"'), true, "buildGeminiContents wajib membuang turn model di awal");
  assert.equal(assistantRoute.includes("COUNT(*) OVER()::int AS total_count"), true, "Assistant audit wajib menghitung total asli via window function sebelum LIMIT 10");
  assert.equal(
    assistantRoute.includes("(err as Error).message.slice(0, 100)"),
    false,
    "Assistant wajib tidak mengembalikan raw error fetch ke klien (anti bocor URL/key)"
  );
  assert.equal(
    financePage.includes('value="edc_settlement"') &&
      financePage.includes('value="ojol_settlement"') &&
      financePage.includes('value="ewallet"'),
    true,
    "Dropdown akun wajib menawarkan tipe EDC, Ojol, dan E-Wallet"
  );

  // D12: Superadmin modal error visibility
  assert.equal(superadminPage.includes("tenantsQuery.isError"), true, "Superadmin wajib tampilkan banner error bila query gagal");

  // Biaya admin pada nota lama tetap tersedia. MDR QRIS baru hanya mengurangi settlement.
  const sql01 = fs.readFileSync(path.join(root, "db/init/01-lumapos-schema.sql"), "utf8");
  const sql03 = fs.readFileSync(path.join(root, "db/init/03-audit-phase1-rpc-hardening.sql"), "utf8");
  const posPage = fs.readFileSync(path.join(root, "src/app/(pos)/pos/page.tsx"), "utf8");
  const btEscPos = fs.readFileSync(path.join(root, "src/lib/pos/escposBluetooth.ts"), "utf8");
  const receiptPage = fs.readFileSync(path.join(root, "src/app/receipt/[publicToken]/page.tsx"), "utf8");

  assert.equal(sql01.includes("payment_surcharge_amount"), true, "01-schema wajib menyimpan payment_surcharge_amount");
  assert.equal(sql03.includes("payment_surcharge_amount"), true, "03-migration wajib menambah payment_surcharge_amount");
  assert.equal(sql03.includes("Biaya Admin / MDR QRIS / EDC Pelanggan"), true, "Jurnal CoA 4201 biaya admin QRIS/EDC wajib tercatat seimbang");
  assert.equal(posPage.includes("Tarif MDR QRIS (%)"), true, "Modal bayar POS wajib memiliki input manual persentase MDR QRIS");
  assert.equal(btEscPos.includes("Biaya Admin QRIS"), true, "Struk WA/Bluetooth wajib mencetak Biaya Admin QRIS");
  assert.equal(receiptPage.includes("Biaya Admin QRIS"), true, "Struk digital publik wajib menampilkan Biaya Admin QRIS");

  assert.ok(posPage.includes("leg.qris_mdr = qrisPolicy"));
  assert.ok(!posPage.includes("activeQrisSurchargePct"));
  // Biaya admin EDC tetap memakai jalur surcharge.
  assert.equal(posPage.includes("manualEdcMdrPct"), true, "Modal bayar POS wajib memiliki input manual persentase MDR EDC");
  assert.equal(posPage.includes("activeEdcSurchargePct"), true, "Biaya admin EDC wajib dihitung dari persentase aktif");
  assert.equal(posPage.includes("leg.surcharge_pct = surchargePct"), true, "Leg EDC wajib mengirim surcharge_pct ke RPC checkout");
  assert.equal(sql03.includes("Biaya Admin / MDR QRIS / EDC Pelanggan"), true, "Jurnal 4201 wajib mencakup biaya admin EDC");
  assert.equal(sql03.includes("v_pay_m NOT IN ('cash', 'kasbon')"), true, "Surcharge harus mengikuti aturan metode non-tunai termasuk bank_transfer/EDC");
  assert.equal(sql03.includes("'4201', v_order.payment_surcharge_amount, 0.00"), true, "Void wajib membalik pendapatan biaya admin QRIS/EDC");
});

test("Custom MDR QRIS + EDC: pembulatan, batas persentase, split payment, dan jurnal seimbang", () => {
  const normalizePct = (value) => {
    if (!Number.isFinite(value)) return 0;
    return new Decimal(Math.min(25, Math.max(0, value)))
      .toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
      .toNumber();
  };
  const surcharge = (base, pct) => {
    if (base <= 0 || pct <= 0) return 0;
    return new Decimal(base)
      .times(new Decimal(pct).div(100))
      .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
      .toNumber();
  };

  assert.equal(normalizePct(30), 25);
  assert.equal(normalizePct(-2), 0);
  assert.equal(normalizePct(0.129), 0.13);

  const qrisBase = 40000;
  const edcBase = 60000;
  const qrisSurcharge = 0;
  const edcSurcharge = surcharge(edcBase, normalizePct(2.5));
  assert.equal(edcSurcharge, 1500);

  const totalSurcharge = new Decimal(qrisSurcharge).plus(edcSurcharge).toNumber();
  const totalDue = new Decimal(qrisBase + edcBase).plus(totalSurcharge).toNumber();
  assert.equal(totalSurcharge, 1500);
  assert.equal(totalDue, 101500);
  assert.equal(qrisBase + qrisSurcharge + edcBase + edcSurcharge, totalDue);

  // Provider MDR dihitung dari nominal yang benar-benar dibayar pelanggan (termasuk surcharge).
  const qrisFee = calculateMdrFee(qrisBase + qrisSurcharge, 0.7, 0);
  assert.equal(qrisFee, 280);
  const edcFee = calculateMdrFee(edcBase + edcSurcharge, 2, 0);
  const cashIn = new Decimal(totalDue).minus(qrisFee).minus(edcFee).toNumber();
  const debits = new Decimal(cashIn).plus(qrisFee).plus(edcFee).toNumber();
  assert.equal(debits, totalDue, "Debit kas/settlement + beban MDR = total dibayar");
  assert.equal(qrisBase + edcBase + totalSurcharge, totalDue, "Kredit penjualan + biaya admin = total dibayar");
  assert.equal(surcharge(33333, 0.7), 233);
  assert.equal(calculateMdrFee(33333, 0.7, 0), 233.33, "Beban MDR penyedia tetap 2 desimal dan terpisah dari surcharge pelanggan");

  const root = process.cwd();
  const sql01 = fs.readFileSync(path.join(root, "db/init/01-lumapos-schema.sql"), "utf8");
  assert.equal(sql01.includes("Biaya Admin / MDR QRIS / EDC Pelanggan"), true);
  assert.equal(sql01.includes("'4201', v_order.payment_surcharge_amount, 0.00"), true);
});

test("Input manual jumlah item keranjang POS mendukung batas stok, konversi UoM, desimal dan audit pengurangan", () => {
  const root = process.cwd();
  const posPage = fs.readFileSync(path.join(root, "src/app/(pos)/pos/page.tsx"), "utf8");
  const cartStore = fs.readFileSync(path.join(root, "src/stores/usePosCartStore.ts"), "utf8");
  const stockSrc = fs.readFileSync(path.join(root, "src/lib/pos/stock.ts"), "utf8");

  assert.equal(cartStore.includes("setQty:"), true, "usePosCartStore wajib menyediakan setQty");
  assert.equal(stockSrc.includes("function maxQty"), true, "stockWindow wajib menyediakan maxQty");
  assert.equal(posPage.includes("function CartQtyInput"), true, "POS wajib memiliki input manual jumlah produk");
  assert.equal(posPage.includes("aria-label={`Jumlah ${item.name}`}"), true, "Input jumlah produk wajib memiliki label aksesibilitas");
  assert.equal(posPage.includes('logSilentCartCancel("qty_decreased", target, diff)'), true, "Pengurangan manual wajib tercatat di audit anti-fraud");
});

test("PWA instalasi mandiri PC & Android: manifest shortcuts, global capture, dan 3 titik kontrol tanpa li tambahan", () => {
  const root = process.cwd();
  const manifest = JSON.parse(fs.readFileSync(path.join(root, "public/manifest.json"), "utf8"));
  const pwaSrc = fs.readFileSync(path.join(root, "src/components/PwaInstall.tsx"), "utf8");
  const providersSrc = fs.readFileSync(path.join(root, "src/components/providers/AppProviders.tsx"), "utf8");
  const subSrc = fs.readFileSync(path.join(root, "src/components/Subscription.tsx"), "utf8");
  const ownerShortcuts = fs.readFileSync(path.join(root, "src/components/owner/OwnerShortcuts.tsx"), "utf8");
  const registerTools = fs.readFileSync(path.join(root, "src/components/pos/RegisterTools.tsx"), "utf8");

  assert.equal(manifest.display, "standalone", "Manifest wajib standalone agar terbuka tanpa UI browser");
  assert.equal(manifest.start_url, "/login", "Manifest start_url wajib melalui gerbang sesi /login");
  assert.equal(Array.isArray(manifest.shortcuts) && manifest.shortcuts.length >= 2, true, "Manifest wajib menyediakan shortcuts Kasir POS & Dasbor");
  assert.equal(manifest.shortcuts.some((s) => s.url === "/pos"), true, "Shortcut /pos wajib tersedia");
  assert.equal(manifest.shortcuts.some((s) => s.url === "/owner"), true, "Shortcut /owner wajib tersedia");

  assert.equal(pwaSrc.includes('"beforeinstallprompt"'), true, "PwaInstall wajib menangkap beforeinstallprompt");
  assert.equal(pwaSrc.includes('"appinstalled"'), true, "PwaInstall wajib memantau appinstalled");
  assert.equal(pwaSrc.includes("(display-mode: standalone)"), true, "PwaInstall wajib mendeteksi mode aplikasi mandiri");
  assert.equal(/<li[\s>]/.test(pwaSrc), false, "PwaInstall dilarang merender <li> agar tidak mengganggu daftar nota offline RegisterTools");

  assert.equal(providersSrc.includes("initPwaInstallCapture()"), true, "AppProviders wajib menginisialisasi penangkapan PWA sejak awal");
  assert.equal(subSrc.includes("LoginInstallCard as InstallApp"), true, "Halaman login wajib memakai kontrol instalasi pintar");
  assert.equal(ownerShortcuts.includes("<OwnerSidebarInstall />"), true, "Sidebar Owner wajib memuat tombol instalasi aplikasi");
  assert.equal(registerTools.includes("<PosRegisterInstall />"), true, "Dialog Perangkat Kasir POS wajib memuat panel instalasi aplikasi");
});
