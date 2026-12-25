import { NextResponse } from "next/server";
import { withUserDbContext } from "@/lib/db/pool";
import { isUuid, pgErrorResponse, readJson, requireRole, strField } from "@/lib/api/routeHelpers";
import { buildGeminiContents } from "@/lib/ai/geminiHistory";

const ASSISTANT_ROLES = ["owner", "co_owner_finance"] as const;

interface AuditSnapshot {
  businessName: string;
  totals: {
    unbalancedJournals: number;
    negativeStock: number;
    lowStock: number;
    overdueShifts: number;
    activeShortageShifts: number;
    activeShortageAmount: number;
  };
  unbalancedJournals: { entry_number: string; debit: number; credit: number }[];
  negativeStock: { name: string; sku: string; outlet: string; qty: number }[];
  lowStock: { name: string; sku: string; outlet: string; qty: number; reorder: number }[];
  overdueShifts: { cashier: string; outlet: string; openedAt: string; hoursOpen: number }[];
  shortageShifts: { cashier: string; outlet: string; variance: number; waived: boolean; closedAt: string }[];
  sales30d: {
    ordersCount: number;
    grossSales: number;
    discounts: number;
    netSales: number;
    voidedCount: number;
  };
  totalCashBalance: number;
  pendingApprovals: number;
  cartCancels7d: number;
}

function fmtRp(n: number): string {
  const abs = Math.abs(Math.round(n));
  return `${n < 0 ? "-" : ""}Rp ${abs.toLocaleString("id-ID")}`;
}

function buildLocalReply(question: string, snap: AuditSnapshot): string {
  const q = question.toLowerCase();
  const issues: string[] = [];

  if (snap.totals.unbalancedJournals > 0) {
    issues.push(
      `- Jurnal tidak seimbang: ${snap.totals.unbalancedJournals} entri (${snap.unbalancedJournals
        .slice(0, 3)
        .map((j) => j.entry_number)
        .join(", ")}).`
    );
  }
  if (snap.totals.negativeStock > 0) {
    issues.push(
      `- Stok negatif: ${snap.totals.negativeStock} item (${snap.negativeStock
        .slice(0, 3)
        .map((s) => `${s.name}: ${s.qty}`)
        .join(", ")}).`
    );
  }
  if (snap.totals.activeShortageShifts > 0) {
    issues.push(
      `- Selisih kas tekor (30 hari): ${snap.totals.activeShortageShifts} shift, total ${fmtRp(
        snap.totals.activeShortageAmount
      )}.`
    );
  }
  if (snap.totals.overdueShifts > 0) {
    issues.push(
      `- Shift lupa ditutup (>16 jam): ${snap.totals.overdueShifts} shift (${snap.overdueShifts
        .slice(0, 3)
        .map((s) => `${s.cashier} (${s.hoursOpen} jam)`)
        .join(", ")}).`
    );
  }
  if (snap.pendingApprovals > 0) {
    issues.push(`- ${snap.pendingApprovals} permintaan approval void/refund menunggu keputusan di Security Hub.`);
  }

  // Intent: Stok
  if (/\b(stok|stock|minus|negatif|habis|opname|gudang)\b/.test(q)) {
    const lines = [
      `Hasil Inspeksi Stok (${snap.businessName}):`,
      snap.totals.negativeStock > 0
        ? `1. Stok Negatif (${snap.totals.negativeStock} item):\n${snap.negativeStock
            .slice(0, 6)
            .map((s) => `   - ${s.name} (${s.sku}, ${s.outlet}): ${s.qty}`)
            .join("\n")}`
        : "1. Stok Negatif: Aman (0 item minus).",
      snap.totals.lowStock > 0
        ? `2. Stok Kritis / Perlu Reorder (${snap.totals.lowStock} item):\n${snap.lowStock
            .slice(0, 6)
            .map((s) => `   - ${s.name} (${s.outlet}): sisa ${s.qty} (min ${s.reorder})`)
            .join("\n")}`
        : "2. Stok Kritis: Aman (semua di atas batas reorder).",
      "Saran: Lakukan Stock Opname di menu Stok & Opname atau buat PO di menu Pembelian (PO) untuk menyesuaikan stok fisik.",
    ];
    return lines.join("\n\n");
  }

  // Intent: Shift / Absen / Potongan / Selisih Kas
  if (/\b(shift|absen|selisih|tekor|potongan|telat|laci|kasir)\b/.test(q)) {
    const lines = [
      `Hasil Audit Shift & Laci Kas (${snap.businessName}):`,
      snap.totals.overdueShifts > 0
        ? `1. Shift Masih Terbuka >16 Jam (${snap.totals.overdueShifts} shift):\n${snap.overdueShifts
            .map((s) => `   - ${s.cashier} (${s.outlet}), terbuka ${s.hoursOpen} jam`)
            .join("\n")}`
        : "1. Shift Terbuka >16 Jam: Tidak ada.",
      snap.shortageShifts.length > 0
        ? `2. Riwayat Shift Tekor 30 Hari (${snap.totals.activeShortageShifts} aktif, total ${fmtRp(
            snap.totals.activeShortageAmount
          )}):\n${snap.shortageShifts
            .slice(0, 5)
            .map(
              (s) =>
                `   - ${s.cashier} (${s.outlet}): ${fmtRp(s.variance)} ${
                  s.waived ? "[Potongan Dibebaskan]" : "[Masuk Potongan Payroll]"
                }`
            )
            .join("\n")}`
        : "2. Riwayat Shift Tekor (30 Hari): Nihil (semua klop/surplus).",
      "Saran: Cek foto selfie, koordinat GPS, dan tombol Bebaskan Potongan di menu SDM & Cabang -> tab Absensi Shift.",
    ];
    return lines.join("\n\n");
  }

  // Intent: Hitungan / Omzet / Laba / Jurnal / Neraca / Saldo
  if (/\b(hitung|omzet|laba|rugi|kas|bank|saldo|jurnal|neraca|diskon|laporan)\b/.test(q)) {
    const lines = [
      `Verifikasi Hitungan Keuangan 30 Hari Terakhir (${snap.businessName}):`,
      `- Total Transaksi Selesai: ${snap.sales30d.ordersCount} struk (Void: ${snap.sales30d.voidedCount})`,
      `- Penjualan Bruto: ${fmtRp(snap.sales30d.grossSales)}`,
      `- Total Diskon & Voucher: -${fmtRp(snap.sales30d.discounts)}`,
      `- Penjualan Bersih (Net): ${fmtRp(snap.sales30d.netSales)}`,
      `- Total Saldo Kas & Bank Saat Ini: ${fmtRp(snap.totalCashBalance)}`,
      snap.totals.unbalancedJournals === 0
        ? "- Audit Jurnal SAK EMKM: 100% SEIMBANG (Debit = Kredit pada semua entri)."
        : `- PERINGATAN Jurnal: Ditemukan ${snap.totals.unbalancedJournals} entri tidak seimbang (${snap.unbalancedJournals
            .map((j) => `${j.entry_number}: D ${fmtRp(j.debit)} vs K ${fmtRp(j.credit)}`)
            .join("; ")}).`,
      "Catatan: Jika ada perbedaan saldo kas dengan fisik, cek mutasi Petty Cash/Cash Drop di menu Kas & Keuangan dan Log Shift di SDM & Cabang.",
    ];
    return lines.join("\n");
  }

  // Intent: Panduan Meja / KDS / Void / Backup
  if (/\b(meja|kds|dapur|takeaway|void|backup|restore|cara|panduan)\b/.test(q)) {
    return [
      "Panduan Cepat Fitur LumaPOS:",
      "1. Meja & Dine-In: Tambah meja di /pos/tables. Saat transaksi Dine-In di /pos, pilih meja kosong + isi nama & jumlah orang -> meja otomatis Terisi (Lunas). Setelah tamu pulang, klik Kosongkan Meja di /pos/tables.",
      "2. KDS Dapur & Barang Mati: Atur tujuan KDS per kategori (Dapur / Bar / Non-Dapur) di Produk & BOM -> Kelola Kategori. Kategori Non-Dapur tidak akan masuk KDS.",
      "3. Void Transaksi: Kasir ajukan void dari /pos/history, lalu Owner setujui/tolak di Security Hub (jurnal pembalik & stok otomatis).",
      "4. Backup & Restore: Buka Security Hub -> tab Backup & Restore DB untuk ekspor/impor JSON khusus usaha Anda.",
    ].join("\n\n");
  }

  // Default: Full Health Audit Report
  return [
    `Audit Kesehatan Sistem LumaPOS — ${snap.businessName}:`,
    issues.length === 0
      ? "Status: SEHAT. Tidak ditemukan ketidakseimbangan jurnal, stok minus, shift lupa tutup, maupun selisih kas tekor aktif."
      : `Ditemukan ${issues.length} hal yang perlu perhatian:\n${issues.join("\n")}`,
    `Ringkasan 30 Hari: ${snap.sales30d.ordersCount} transaksi • Omzet Bersih ${fmtRp(
      snap.sales30d.netSales
    )} • Saldo Kas & Bank ${fmtRp(snap.totalCashBalance)} • Log Hapus Keranjang (7h): ${
      snap.cartCancels7d
    } kejadian.`,
    "Anda bisa tanya spesifik, misalnya: 'Cek stok minus', 'Cek hitungan omzet & jurnal', 'Cek selisih shift kasir', atau 'Cara atur meja & KDS'.",
  ].join("\n\n");
}

async function askGeminiWithAudit(
  question: string,
  history: { role: "user" | "assistant"; content: string }[],
  snap: AuditSnapshot
): Promise<{ text: string | null; reason?: string }> {
  const rawKey = (process.env.GEMINI_API_KEY ?? "").trim().replace(/^["']|["']$/g, "");
  if (!rawKey) {
    return { text: null, reason: "GEMINI_API_KEY belum terbaca di container" };
  }

  const primaryModel = (process.env.GEMINI_MODEL ?? "gemini-2.5-flash")
    .trim()
    .replace(/^["']|["']$/g, "")
    .replace(/^models\//, "");

  // Coba model utama & daftar umum; jika semua 404, auto-discover dari endpoint /v1beta/models
  const modelsToTry = Array.from(
    new Set([primaryModel, "gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-flash-latest"])
  );

  const systemText = [
    "Anda adalah Asisten AI & Konsultan Audit resmi LumaPOS untuk pemilik UMKM.",
    "Berbicaralah secara alami, ramah, jelas, dan interaktif dalam bahasa Indonesia (tanpa emoji), layaknya asisten pribadi yang cerdas.",
    "Anda boleh menjawab pertanyaan bebas seputar bisnis UMKM, cara pakai LumaPOS, strategi harga/stok, serta menganalisis data usaha pengguna.",
    "Jika pengguna menanyakan angka/kondisi usahanya, WAJIB merujuk hanya pada DATA AUDIT REAL-TIME di bawah ini dan jangan mengarang angka.",
    `DATA AUDIT REAL-TIME USAHA PENGGUNA:\n${JSON.stringify(snap)}`,
  ].join("\n");

  const contents = buildGeminiContents(history, question);

  const tryCallModel = async (
    model: string
  ): Promise<{ text: string | null; status: number; reason?: string }> => {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      model
    )}:generateContent?key=${encodeURIComponent(rawKey)}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 25_000);
    try {
      const generationConfig: Record<string, unknown> = {
        temperature: 0.4,
        maxOutputTokens: 1500,
      };
      // Matikan thinking budget pada Gemini 2.5 agar respons chat cepat (1-3 detik, tidak timeout)
      if (/2\.5/.test(model)) {
        generationConfig.thinkingConfig = { thinkingBudget: 0 };
      }
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemText }] },
          contents,
          generationConfig,
        }),
      });
      if (!res.ok) {
        const errBody = (await res.json().catch(() => null)) as
          | { error?: { message?: string } }
          | null;
        const msg = errBody?.error?.message?.slice(0, 140) || `HTTP ${res.status}`;
        return { text: null, status: res.status, reason: `Gemini (${model}): ${msg}` };
      }
      const json = (await res.json()) as {
        candidates?: { content?: { parts?: { text?: string }[] } }[];
      };
      const text = json.candidates?.[0]?.content?.parts
        ?.map((p) => p.text ?? "")
        .join("")
        .trim();
      if (text) return { text, status: 200 };
      return { text: null, status: 200, reason: `Gemini (${model}) mengembalikan respons kosong` };
    } catch {
      // Jangan kembalikan raw error ke klien: pesan fetch bisa memuat URL/konteks internal.
      return { text: null, status: 0, reason: `Gemini (${model}): koneksi ke penyedia AI gagal` };
    } finally {
      clearTimeout(timer);
    }
  };

  let lastReason = "Koneksi ke Gemini gagal";
  let sawNotFound = false;

  for (const model of modelsToTry) {
    const out = await tryCallModel(model);
    if (out.text) return { text: out.text };
    lastReason = out.reason ?? lastReason;
    if (out.status === 0 || out.status === 404 || out.status === 429 || out.status === 503) {
      sawNotFound = true;
      continue;
    }
    return { text: null, reason: lastReason };
  }

  // Auto-discover model yang aktif untuk API key ini jika semua kandidat 404
  if (sawNotFound) {
    try {
      const listRes = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(rawKey)}`
      );
      if (listRes.ok) {
        const listJson = (await listRes.json()) as {
          models?: { name: string; supportedGenerationMethods?: string[] }[];
        };
        const available = (listJson.models ?? [])
          .filter(
            (m) =>
              m.supportedGenerationMethods?.includes("generateContent") &&
              /gemini/i.test(m.name) &&
              !/tts|image|audio|embedding|live|computer-use|robotics|veo|imagen/i.test(m.name)
          )
          .map((m) => m.name.replace(/^models\//, ""));
        const preferred =
          available.find((n) => /flash/i.test(n) && !modelsToTry.includes(n)) ??
          available.find((n) => !modelsToTry.includes(n));
        if (preferred) {
          const out = await tryCallModel(preferred);
          if (out.text) return { text: out.text };
          lastReason = out.reason ?? lastReason;
        }
      }
    } catch {
      // Abaikan error discovery
    }
  }

  return { text: null, reason: lastReason };
}

export async function POST(request: Request) {
  const auth = await requireRole(ASSISTANT_ROLES);
  if ("response" in auth) return auth.response;
  const { session } = auth;

  const body = await readJson(request);
  if (!body) return NextResponse.json({ error: "Payload JSON tidak valid." }, { status: 400 });

  const question = strField(body.message, 1000) || "Lakukan audit kesehatan data usaha saya";
  const rawHistory = Array.isArray(body.history) ? body.history : [];
  const history = rawHistory
    .filter(
      (h): h is { role: "user" | "assistant"; content: string } =>
        Boolean(h) &&
        typeof h === "object" &&
        ((h as { role?: unknown }).role === "user" ||
          (h as { role?: unknown }).role === "assistant") &&
        typeof (h as { content?: unknown }).content === "string"
    )
    .slice(-6);

  const rawOutletId = typeof body?.outletId === "string" ? body.outletId : null;
  const filterOutletId = isUuid(rawOutletId) ? rawOutletId : null;

  try {
    const snap = await withUserDbContext(session.userId, async (client) => {
      const [
        bizRes,
        outletNameRes,
        unbalRes,
        negStockRes,
        lowStockRes,
        overdueShiftRes,
        shortageRes,
        salesRes,
        cashRes,
        approvalsRes,
        cancelsRes,
      ] = await Promise.all([
        client.query<{ name: string }>(
          "SELECT name FROM public.businesses WHERE id = $1 LIMIT 1",
          [session.businessId]
        ),
        filterOutletId
          ? client.query<{ name: string }>(
              "SELECT name FROM public.outlets WHERE id = $1 AND business_id = $2 LIMIT 1",
              [filterOutletId, session.businessId]
            )
          : Promise.resolve({ rows: [] as { name: string }[] }),
        client.query<{ entry_number: string; debit: string; credit: string; total_count: number }>(
          `SELECT je.entry_number,
                  COALESCE(SUM(jl.debit), 0) AS debit,
                  COALESCE(SUM(jl.credit), 0) AS credit,
                  COUNT(*) OVER()::int AS total_count
           FROM public.journal_entries je
           JOIN public.journal_lines jl ON jl.journal_entry_id = je.id
           WHERE je.business_id = $1
             AND ($2::uuid IS NULL OR je.outlet_id = $2::uuid)
           GROUP BY je.id, je.entry_number
           HAVING ABS(COALESCE(SUM(jl.debit), 0) - COALESCE(SUM(jl.credit), 0)) > 0.01
           LIMIT 10`,
          [session.businessId, filterOutletId]
        ),
        client.query<{ name: string; sku: string; outlet: string; qty: string; total_count: number }>(
          `SELECT p.name, p.sku, COALESCE(o.name, 'Cabang') AS outlet, ib.qty_on_hand AS qty,
                  COUNT(*) OVER()::int AS total_count
           FROM public.inventory_balances ib
           JOIN public.products p ON p.id = ib.product_id
           LEFT JOIN public.outlets o ON o.id = ib.outlet_id
           WHERE ib.business_id = $1
             AND ($2::uuid IS NULL OR ib.outlet_id = $2::uuid)
             AND p.track_inventory = TRUE AND ib.qty_on_hand < 0
           ORDER BY ib.qty_on_hand ASC
           LIMIT 10`,
          [session.businessId, filterOutletId]
        ),
        client.query<{ name: string; sku: string; outlet: string; qty: string; reorder: string; total_count: number }>(
          `SELECT p.name, p.sku, COALESCE(o.name, 'Cabang') AS outlet,
                  ib.qty_on_hand AS qty, ib.reorder_point AS reorder,
                  COUNT(*) OVER()::int AS total_count
           FROM public.inventory_balances ib
           JOIN public.products p ON p.id = ib.product_id
           LEFT JOIN public.outlets o ON o.id = ib.outlet_id
           WHERE ib.business_id = $1
             AND ($2::uuid IS NULL OR ib.outlet_id = $2::uuid)
             AND p.track_inventory = TRUE
             AND ib.qty_on_hand >= 0
             AND ib.reorder_point > 0
             AND ib.qty_on_hand <= ib.reorder_point
           ORDER BY ib.qty_on_hand ASC
           LIMIT 10`,
          [session.businessId, filterOutletId]
        ),
        client.query<{ cashier: string; outlet: string; opened_at: string; hours_open: string; total_count: number }>(
          `SELECT COALESCE(up.full_name, au.full_name, 'Kasir') AS cashier,
                  COALESCE(o.name, 'Cabang') AS outlet,
                  cs.opened_at,
                  ROUND(EXTRACT(EPOCH FROM (NOW() - cs.opened_at)) / 3600.0, 1) AS hours_open,
                  COUNT(*) OVER()::int AS total_count
           FROM public.cashier_shifts cs
           LEFT JOIN public.app_users au ON au.id = cs.cashier_id
           LEFT JOIN public.users_profile up ON up.id = cs.cashier_id
           LEFT JOIN public.outlets o ON o.id = cs.outlet_id
           WHERE cs.business_id = $1
             AND ($2::uuid IS NULL OR cs.outlet_id = $2::uuid)
             AND cs.status = 'open'
             AND cs.opened_at < NOW() - INTERVAL '16 hours'
           LIMIT 10`,
          [session.businessId, filterOutletId]
        ),
        client.query<{
          cashier: string;
          outlet: string;
          cash_variance: string;
          variance_waived: boolean;
          closed_at: string;
          active_shortage_count: number;
          active_shortage_total: string;
        }>(
          `SELECT COALESCE(up.full_name, au.full_name, 'Kasir') AS cashier,
                  COALESCE(o.name, 'Cabang') AS outlet,
                  cs.cash_variance,
                  COALESCE(cs.variance_waived, FALSE) AS variance_waived,
                  cs.closed_at,
                  COUNT(*) FILTER (WHERE NOT COALESCE(cs.variance_waived, FALSE)) OVER()::int AS active_shortage_count,
                  COALESCE(SUM(CASE WHEN NOT COALESCE(cs.variance_waived, FALSE) THEN ABS(cs.cash_variance) ELSE 0 END) OVER(), 0) AS active_shortage_total
           FROM public.cashier_shifts cs
           LEFT JOIN public.app_users au ON au.id = cs.cashier_id
           LEFT JOIN public.users_profile up ON up.id = cs.cashier_id
           LEFT JOIN public.outlets o ON o.id = cs.outlet_id
           WHERE cs.business_id = $1
             AND ($2::uuid IS NULL OR cs.outlet_id = $2::uuid)
             AND cs.status = 'closed'
             AND cs.cash_variance < 0
             AND cs.closed_at >= NOW() - INTERVAL '30 days'
           ORDER BY cs.closed_at DESC
           LIMIT 10`,
          [session.businessId, filterOutletId]
        ),
        client.query<{
          orders_count: number;
          gross_sales: string;
          discounts: string;
          net_sales: string;
          voided_count: number;
        }>(
          `SELECT
             COUNT(*) FILTER (WHERE status = 'completed')::int AS orders_count,
             COALESCE(SUM(gross_amount) FILTER (WHERE status = 'completed'), 0) AS gross_sales,
             COALESCE(SUM(discount_amount) FILTER (WHERE status = 'completed'), 0) AS discounts,
             COALESCE(SUM(net_amount) FILTER (WHERE status = 'completed'), 0) AS net_sales,
             COUNT(*) FILTER (WHERE status = 'voided')::int AS voided_count
           FROM public.orders
           WHERE business_id = $1
             AND ($2::uuid IS NULL OR outlet_id = $2::uuid)
             AND created_at >= NOW() - INTERVAL '30 days'`,
          [session.businessId, filterOutletId]
        ),
        client.query<{ total_balance: string }>(
          `SELECT COALESCE(SUM(current_balance), 0) AS total_balance
           FROM public.financial_accounts
           WHERE business_id = $1 AND is_active = TRUE
             AND ($2::uuid IS NULL OR outlet_id = $2::uuid)`,
          [session.businessId, filterOutletId]
        ),
        client.query<{ cnt: number }>(
          `SELECT COUNT(*)::int AS cnt
           FROM public.approval_requests
           WHERE business_id = $1 AND status = 'pending' AND expires_at > statement_timestamp()
             AND ($2::uuid IS NULL OR outlet_id = $2::uuid)`,
          [session.businessId, filterOutletId]
        ),
        client.query<{ cnt: number }>(
          `SELECT COUNT(*)::int AS cnt
           FROM public.cart_cancellation_logs
           WHERE business_id = $1
             AND ($2::uuid IS NULL OR outlet_id = $2::uuid)
             AND created_at >= NOW() - INTERVAL '7 days'`,
          [session.businessId, filterOutletId]
        ),
      ]);

      const sRow = salesRes.rows[0];
      const baseName = bizRes.rows[0]?.name || "Usaha Anda";
      const scopeSuffix = outletNameRes.rows[0]?.name ? ` — Cabang ${outletNameRes.rows[0].name}` : "";
      return {
        businessName: `${baseName}${scopeSuffix}`,
        totals: {
          unbalancedJournals: Number(unbalRes.rows[0]?.total_count ?? 0),
          negativeStock: Number(negStockRes.rows[0]?.total_count ?? 0),
          lowStock: Number(lowStockRes.rows[0]?.total_count ?? 0),
          overdueShifts: Number(overdueShiftRes.rows[0]?.total_count ?? 0),
          activeShortageShifts: Number(shortageRes.rows[0]?.active_shortage_count ?? 0),
          activeShortageAmount: Number(shortageRes.rows[0]?.active_shortage_total ?? 0),
        },
        unbalancedJournals: unbalRes.rows.map((r) => ({
          entry_number: r.entry_number,
          debit: Number(r.debit),
          credit: Number(r.credit),
        })),
        negativeStock: negStockRes.rows.map((r) => ({
          name: r.name,
          sku: r.sku,
          outlet: r.outlet,
          qty: Number(r.qty),
        })),
        lowStock: lowStockRes.rows.map((r) => ({
          name: r.name,
          sku: r.sku,
          outlet: r.outlet,
          qty: Number(r.qty),
          reorder: Number(r.reorder),
        })),
        overdueShifts: overdueShiftRes.rows.map((r) => ({
          cashier: r.cashier,
          outlet: r.outlet,
          openedAt: r.opened_at,
          hoursOpen: Number(r.hours_open),
        })),
        shortageShifts: shortageRes.rows.map((r) => ({
          cashier: r.cashier,
          outlet: r.outlet,
          variance: Number(r.cash_variance),
          waived: Boolean(r.variance_waived),
          closedAt: r.closed_at,
        })),
        sales30d: {
          ordersCount: Number(sRow?.orders_count ?? 0),
          grossSales: Number(sRow?.gross_sales ?? 0),
          discounts: Number(sRow?.discounts ?? 0),
          netSales: Number(sRow?.net_sales ?? 0),
          voidedCount: Number(sRow?.voided_count ?? 0),
        },
        totalCashBalance: Number(cashRes.rows[0]?.total_balance ?? 0),
        pendingApprovals: Number(approvalsRes.rows[0]?.cnt ?? 0),
        cartCancels7d: Number(cancelsRes.rows[0]?.cnt ?? 0),
      } satisfies AuditSnapshot;
    });

    const geminiRes = await askGeminiWithAudit(question, history, snap);
    const mode = geminiRes.text ? "gemini" : "local";
    const reply = geminiRes.text ?? buildLocalReply(question, snap);

    const activeShortageCount = snap.totals.activeShortageShifts;
    const issuesCount =
      snap.totals.unbalancedJournals +
      snap.totals.negativeStock +
      snap.totals.overdueShifts +
      activeShortageCount;

    return NextResponse.json({
      data: {
        mode,
        fallbackReason: geminiRes.text ? null : geminiRes.reason ?? null,
        reply,
        diagnostics: {
          issuesCount,
          unbalancedJournals: snap.totals.unbalancedJournals,
          negativeStockCount: snap.totals.negativeStock,
          lowStockCount: snap.totals.lowStock,
          overdueShiftsCount: snap.totals.overdueShifts,
          shortageShiftsCount: activeShortageCount,
          pendingApprovals: snap.pendingApprovals,
          netSales30d: snap.sales30d.netSales,
          totalCashBalance: snap.totalCashBalance,
        },
      },
    });
  } catch (err) {
    return pgErrorResponse(err, "POST /api/owner/assistant");
  }
}
