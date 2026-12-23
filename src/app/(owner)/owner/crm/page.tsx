'use client';

import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import {
  Users,
  Crown,
  Tag,
  Plus,
  MessageCircle,
  CheckCircle2,
  AlertTriangle,
  X,
  Gift,
  Trash2,
  Edit3,
  Search,
} from "lucide-react";
import {
  useAdminStore,
  type CrmCustomer,
  type PromoVoucher,
  type RfmSegment,
} from "@/stores/useAdminStore";
import { lumaposApi } from "@/lib/api/client";
import { useOwnerSession } from "@/hooks/useOwnerLiveData";
import { formatIDR } from "@/lib/utils";
import { bentoCardVariants, bentoContainerVariants, modalVariants, MOTION_SPRINGS } from "@/lib/motion/presets";

const RFM_META: Record<RfmSegment, { label: string; bg: string; text: string }> = {
  vip: { label: "VIP / Champions", bg: "#F4E7F8", text: "#7C5CBF" },
  loyal: { label: "Loyal", bg: "#E9FBF4", text: "#168A68" },
  potential: { label: "Potensial", bg: "#EFF1FE", text: "#5B6AD0" },
  new: { label: "Member Baru", bg: "#F2DDDC", text: "#1F1D36" },
  at_risk: { label: "At-Risk (Perlu Retensi)", bg: "#FFF0F2", text: "#D64560" },
};

interface LiveCrmResponse {
  customers?: {
    id: string;
    name: string;
    phone_wa?: string | null;
    points_balance: string | number;
    credit_enabled: boolean;
    credit_limit: string | number;
    current_debt: string | number;
    total_spent: string | number;
    visit_count: number;
    last_visit_at?: string | null;
    rfm_segment?: RfmSegment | null;
  }[];
  vouchers?: {
    id: string;
    code: string;
    name?: string | null;
    discount_type: "percentage" | "fixed_amount";
    discount_value: string | number;
    min_order_amount: string | number;
    usage_limit?: number | null;
    usage_count: number;
    ends_at?: string | null;
    is_active: boolean;
  }[];
}

export default function OwnerCrmPage() {
  const demoStore = useAdminStore();
  const { demoMode, me } = useOwnerSession();
  const queryClient = useQueryClient();

  const crmQuery = useQuery({
    queryKey: ["owner-crm"],
    queryFn: () => lumaposApi.getOwnerCrm() as Promise<LiveCrmResponse>,
    enabled: !demoMode && Boolean(me?.businessId),
  });

  const customers: CrmCustomer[] = useMemo(() => {
    if (demoMode) return demoStore.customers;
    return (crmQuery.data?.customers ?? []).map((r) => ({
      id: r.id,
      name: r.name,
      phoneWa: String(r.phone_wa ?? "").replace(/^\+/, ""),
      rfmSegment: (r.rfm_segment && r.rfm_segment in RFM_META ? r.rfm_segment : "new") as RfmSegment,
      totalSpent: Number(r.total_spent ?? 0),
      pointsBalance: Number(r.points_balance ?? 0),
      visitCount: Number(r.visit_count ?? 0),
      lastVisit: r.last_visit_at
        ? new Date(r.last_visit_at).toLocaleDateString("id-ID")
        : "Belum berkunjung",
      creditEnabled: Boolean(r.credit_enabled),
      creditLimit: Number(r.credit_limit ?? 0),
      currentDebt: Number(r.current_debt ?? 0),
    }));
  }, [demoMode, demoStore.customers, crmQuery.data?.customers]);

  const vouchers: PromoVoucher[] = useMemo(() => {
    if (demoMode) return demoStore.vouchers;
    return (crmQuery.data?.vouchers ?? []).map((r) => {
      const discVal = Number(r.discount_value ?? 0);
      return {
        id: r.id,
        code: r.code,
        name:
          r.name ||
          (r.discount_type === "percentage"
            ? `Promo Voucher ${r.code} (${discVal}%)`
            : `Promo Voucher ${r.code} (${formatIDR(discVal)})`),
        discountType: r.discount_type,
        discountValue: discVal,
        minOrder: Number(r.min_order_amount ?? 0),
        usageCount: Number(r.usage_count ?? 0),
        usageLimit: r.usage_limit !== null && r.usage_limit !== undefined ? Number(r.usage_limit) : 0,
        endsAt: r.ends_at ? String(r.ends_at).slice(0, 10) : "-",
        isActive: Boolean(r.is_active),
      };
    });
  }, [demoMode, demoStore.vouchers, crmQuery.data?.vouchers]);

  const [tab, setTab] = useState<"customers" | "vouchers">("customers");
  const [rfmFilter, setRfmFilter] = useState<"all" | RfmSegment>("all");
  const [memberSearch, setMemberSearch] = useState("");
  const [custModal, setCustModal] = useState(false);
  const [voucherModal, setVoucherModal] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Form Customer
  const [cName, setCName] = useState("");
  const [cPhone, setCPhone] = useState("");
  const [cCreditEnabled, setCCreditEnabled] = useState(false);
  const [cCreditLimit, setCCreditLimit] = useState(1000000);

  // Form Voucher
  const [vCode, setVCode] = useState("");
  const [vName, setVName] = useState("");
  const [vType, setVType] = useState<"percentage" | "fixed_amount">("percentage");
  const [vValue, setVValue] = useState(10);
  const [vMinOrder, setVMinOrder] = useState(50000);
  const [vLimit, setVLimit] = useState(100);

  const normalizeWa = (raw: string) => {
    const digits = raw.replace(/\D/g, "");
    return digits.startsWith("0") ? `62${digits.slice(1)}` : digits;
  };

  const visibleCustomers = customers.filter((c) => {
    const matchSeg = rfmFilter === "all" || c.rfmSegment === rfmFilter;
    const q = memberSearch.trim().toLowerCase();
    const matchQ =
      !q ||
      c.name.toLowerCase().includes(q) ||
      c.phoneWa.toLowerCase().includes(q);
    return matchSeg && matchQ;
  });

  const handleAddCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cName.trim()) return;
    setErrorMsg(null);
    const cleanedPhone = normalizeWa(cPhone);
    if (cleanedPhone.length < 9) {
      setErrorMsg("Nomor WhatsApp minimal 9 digit (contoh: 0812xxxx atau 62812xxxx).");
      return;
    }
    if (cCreditEnabled && cCreditLimit < 0) {
      setErrorMsg("Limit kasbon tidak boleh bernilai negatif.");
      return;
    }

    if (demoMode) {
      demoStore.addCustomer({
        name: cName.trim(),
        phoneWa: cleanedPhone,
        creditEnabled: cCreditEnabled,
        creditLimit: cCreditEnabled ? Math.max(0, cCreditLimit) : 0,
      });
      setCName("");
      setCPhone("");
      setCustModal(false);
      return;
    }

    try {
      setBusy(true);
      await lumaposApi.mutateOwnerCrm({
        action: "create_customer",
        name: cName.trim(),
        phoneWa: cleanedPhone,
        creditEnabled: cCreditEnabled,
        creditLimit: cCreditEnabled ? Math.max(0, cCreditLimit) : 0,
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["owner-crm"] }),
        queryClient.invalidateQueries({ queryKey: ["pos-operations"] }),
      ]);
      setCName("");
      setCPhone("");
      setCustModal(false);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleAddVoucher = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!vCode.trim() || (demoMode && !vName.trim())) return;
    setErrorMsg(null);

    if (vValue <= 0 || (vType === "percentage" && vValue > 100)) {
      setErrorMsg(
        vType === "percentage"
          ? "Nilai diskon persentase harus antara 1% hingga 100%."
          : "Nominal potongan voucher harus lebih besar dari Rp 0."
      );
      return;
    }
    if (vMinOrder < 0) {
      setErrorMsg("Minimal belanja tidak boleh negatif.");
      return;
    }
    if (vLimit < 0) {
      setErrorMsg("Kuota klaim tidak boleh negatif (isi 0 untuk tanpa batas).");
      return;
    }

    if (demoMode) {
      demoStore.addVoucher({
        code: vCode.trim().toUpperCase(),
        name: vName.trim(),
        discountType: vType,
        discountValue: vValue,
        minOrder: vMinOrder,
        usageLimit: vLimit,
        endsAt: "2027-01-31",
      });
      setVCode("");
      setVName("");
      setVoucherModal(false);
      return;
    }

    try {
      setBusy(true);
      const endsAtIso = new Date(Date.now() + 90 * 86_400_000).toISOString();
      await lumaposApi.mutateOwnerCrm({
        action: "create_voucher",
        code: vCode.trim().toUpperCase(),
        name: vName.trim() || undefined,
        discountType: vType,
        discountValue: vValue,
        minOrderAmount: vMinOrder,
        usageLimit: vLimit === 0 ? null : Math.floor(vLimit),
        endsAt: endsAtIso,
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["owner-crm"] }),
        queryClient.invalidateQueries({ queryKey: ["pos-operations"] }),
      ]);
      setVCode("");
      setVName("");
      setVoucherModal(false);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleToggleVoucher = async (v: PromoVoucher) => {
    setErrorMsg(null);
    if (demoMode) {
      demoStore.toggleVoucher(v.id);
      return;
    }
    try {
      await lumaposApi.toggleVoucher(v.id, !v.isActive);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["owner-crm"] }),
        queryClient.invalidateQueries({ queryKey: ["pos-operations"] }),
      ]);
    } catch (err) {
      setErrorMsg((err as Error).message);
    }
  };

  const [customWaOpen, setCustomWaOpen] = useState(false);
  const [waTemplate, setWaTemplate] = useState<string>(() => {
    if (typeof window !== "undefined") {
      const saved = window.localStorage.getItem("lumapos-crm-wa-template");
      if (saved) return saved;
    }
    return "Halo Kak {nama}! Terima kasih telah menjadi pelanggan setia kami. Gunakan kode voucher *{kode_voucher}* pada kunjungan berikutnya ya!";
  });
  const [selectedPromoCode, setSelectedPromoCode] = useState("");

  const handleSaveWaTemplate = (next: string) => {
    setWaTemplate(next);
    if (typeof window !== "undefined") {
      window.localStorage.setItem("lumapos-crm-wa-template", next);
    }
  };

  const handleDeleteVoucher = async (v: PromoVoucher) => {
    setErrorMsg(null);
    if (demoMode) {
      useAdminStore.setState((s) => ({
        vouchers: s.vouchers.filter((item) => item.id !== v.id),
      }));
      return;
    }
    try {
      setBusy(true);
      await lumaposApi.mutateOwnerCrm({
        action: "delete_voucher",
        voucherId: v.id,
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["owner-crm"] }),
        queryClient.invalidateQueries({ queryKey: ["pos-operations"] }),
      ]);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const sendRetentionWa = (name: string, phone: string, seg: RfmSegment) => {
    const activeVouchers = vouchers.filter((v) => v.isActive);
    const chosenCode =
      selectedPromoCode ||
      activeVouchers[0]?.code ||
      (seg === "at_risk" ? "COMEBACK20" : "PROMO15K");
    const filled = waTemplate
      .replace(/\{nama\}/gi, name)
      .replace(/\{kode_voucher\}/gi, chosenCode);
    const rawPhone = phone.replace(/\D/g, "");
    const cleanPhone = rawPhone.startsWith("0") ? `62${rawPhone.slice(1)}` : rawPhone;
    window.open(
      `https://wa.me/${cleanPhone}?text=${encodeURIComponent(filled)}`,
      "_blank",
      "noopener,noreferrer"
    );
  };

  return (
    <motion.div
      variants={bentoContainerVariants}
      initial="hidden"
      animate="visible"
      className="flex flex-col gap-5"
    >
      {(errorMsg || (!demoMode && crmQuery.isError)) && (
        <div className="flex items-center justify-between rounded-2xl border border-semantic-down/30 bg-semantic-downBg px-4 py-3 text-xs font-semibold text-semantic-down">
          <span className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" strokeWidth={2} />
            {errorMsg || (crmQuery.error as Error)?.message || "Gagal memuat data CRM."}
          </span>
          {errorMsg && (
            <button onClick={() => setErrorMsg(null)} className="underline">
              Tutup
            </button>
          )}
        </div>
      )}

      {/* RFM Summary Cards */}
      <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-5">
        {(Object.keys(RFM_META) as RfmSegment[]).map((seg) => {
          const meta = RFM_META[seg];
          const count = customers.filter((c) => c.rfmSegment === seg).length;
          return (
            <motion.button
              key={seg}
              variants={bentoCardVariants}
              onClick={() => {
                setTab("customers");
                setRfmFilter(rfmFilter === seg ? "all" : seg);
              }}
              className={`bento-card bento-card-interactive p-4 text-left ${
                rfmFilter === seg ? "ring-2 ring-accent-violet" : ""
              }`}
            >
              <span
                className="inline-block rounded-full px-2.5 py-0.5 text-[10px] font-bold"
                style={{ backgroundColor: meta.bg, color: meta.text }}
              >
                {meta.label}
              </span>
              <p className="mt-2.5 text-xl font-bold text-ink-primary tabular-nums">{count}</p>
              <p className="text-[11px] text-ink-muted">Pelanggan</p>
            </motion.button>
          );
        })}
      </div>

      {/* Tab & Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex rounded-full border border-pastel-lilac bg-white/80 p-1">
          {[
            { id: "customers" as const, label: `Member & RFM (${customers.length})` },
            { id: "vouchers" as const, label: `Promo & Voucher (${vouchers.length})` },
          ].map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`relative rounded-full px-4 py-2 text-xs font-semibold transition ${
                tab === t.id ? "text-accent-violet" : "text-ink-secondary"
              }`}
            >
              {tab === t.id && (
                <motion.span
                  layoutId="crmTabPill"
                  transition={MOTION_SPRINGS.navPill}
                  className="absolute inset-0 rounded-full bg-pastel-lilac"
                />
              )}
              <span className="relative z-10">{t.label}</span>
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {tab === "customers" && (
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted"
                strokeWidth={1.75}
              />
              <input
                value={memberSearch}
                onChange={(e) => setMemberSearch(e.target.value)}
                placeholder="Cari nama / WA member..."
                className="h-10 w-52 rounded-full border border-pastel-lilac bg-white pl-9 pr-3 text-xs text-ink-primary focus:border-accent-violet focus:outline-none"
              />
            </div>
          )}
          {tab === "customers" && (
            <button
              type="button"
              onClick={() => setCustomWaOpen((prev) => !prev)}
              className="inline-flex h-10 items-center gap-1.5 rounded-full border border-pastel-lavender bg-white px-3.5 text-xs font-bold text-accent-violet hover:bg-pastel-lilac/40"
            >
              <Edit3 className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>Template Chat WA</span>
            </button>
          )}
          <button
            onClick={() => (tab === "customers" ? setCustModal(true) : setVoucherModal(true))}
            className="cta-pastel-gradient inline-flex h-10 items-center gap-1.5 rounded-full px-4 text-xs font-bold shadow-bento"
          >
            <Plus className="h-4 w-4" strokeWidth={2} />
            <span>{tab === "customers" ? "Tambah Member" : "Buat Kode Voucher"}</span>
          </button>
        </div>
      </div>

      {customWaOpen && tab === "customers" && (
        <motion.div variants={bentoCardVariants} className="bento-card space-y-2.5 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs font-bold text-ink-primary">
                Template Custom Chat Promo WhatsApp
              </p>
              <p className="text-[11px] text-ink-secondary">
                Gunakan variabel <code>{"{nama}"}</code> dan <code>{"{kode_voucher}"}</code> — otomatis tersimpan di browser ini.
              </p>
            </div>
            <select
              value={selectedPromoCode}
              onChange={(e) => setSelectedPromoCode(e.target.value)}
              className="h-8 rounded-control border border-pastel-lilac bg-white px-2.5 font-mono text-[11px] font-bold text-accent-violet"
            >
              <option value="">Otomatis (Voucher Aktif Pertama)</option>
              {vouchers
                .filter((v) => v.isActive)
                .map((v) => (
                  <option key={v.id} value={v.code}>
                    {v.code}
                  </option>
                ))}
            </select>
          </div>
          <textarea
            rows={3}
            value={waTemplate}
            onChange={(e) => handleSaveWaTemplate(e.target.value)}
            className="w-full rounded-control border border-pastel-lavender bg-white p-3 text-xs text-ink-primary focus:border-accent-violet focus:outline-none"
          />
        </motion.div>
      )}

      {/* TAB 1: CUSTOMERS RFM TABLE */}
      {tab === "customers" && (
        <motion.div variants={bentoCardVariants} className="bento-card overflow-hidden">
          <div className="max-h-[calc(100vh-360px)] overflow-auto">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 z-10 border-b border-pastel-lilac bg-pastel-lilac/90 backdrop-blur-sm text-[11px] font-bold uppercase text-ink-secondary">
                <tr>
                  <th className="px-5 py-3.5">Pelanggan &amp; WhatsApp</th>
                  <th className="px-4 py-3.5">Segmen RFM</th>
                  <th className="px-4 py-3.5 text-right">Total Belanja</th>
                  <th className="px-4 py-3.5 text-right">Poin Loyalti</th>
                  <th className="px-4 py-3.5 text-right">Limit Kasbon</th>
                  <th className="whitespace-nowrap px-5 py-3.5 text-right">Retensi WA</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-pastel-lilac/70">
                {visibleCustomers.map((c) => {
                  const meta = RFM_META[c.rfmSegment];
                  return (
                    <tr key={c.id} className="hover:bg-pastel-lilac/20">
                      <td className="px-5 py-4">
                        <p className="font-bold text-ink-primary">{c.name}</p>
                        <p className="font-mono text-[11px] text-ink-muted">
                          {c.phoneWa.startsWith("62") ? `+${c.phoneWa}` : c.phoneWa} • {c.visitCount} kunjungan ({c.lastVisit})
                        </p>
                      </td>
                      <td className="px-4 py-4">
                        <span
                          className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-bold"
                          style={{ backgroundColor: meta.bg, color: meta.text }}
                        >
                          {c.rfmSegment === "vip" && <Crown className="h-3 w-3" strokeWidth={2} />}
                          {meta.label}
                        </span>
                      </td>
                      <td className="px-4 py-4 text-right font-bold text-ink-primary tabular-nums">
                        {formatIDR(c.totalSpent)}
                      </td>
                      <td className="px-4 py-4 text-right font-bold text-accent-violet tabular-nums">
                        {c.pointsBalance.toLocaleString("id-ID")} pts
                      </td>
                      <td className="px-4 py-4 text-right tabular-nums">
                        {c.creditEnabled ? (
                          <div>
                            <p className="font-semibold text-ink-primary">{formatIDR(c.creditLimit)}</p>
                            <p className="text-[10px] text-semantic-warn">
                              Terpakai: {formatIDR(c.currentDebt)}
                            </p>
                          </div>
                        ) : (
                          <span className="text-ink-muted">Non-Kasbon</span>
                        )}
                      </td>
                      <td className="px-5 py-4 text-right">
                        <button
                          onClick={() => sendRetentionWa(c.name, c.phoneWa, c.rfmSegment)}
                          className="inline-flex h-8 items-center gap-1.5 rounded-control border border-semantic-up/30 bg-semantic-upBg px-3 text-[11px] font-semibold text-semantic-up"
                        >
                          <MessageCircle className="h-3.5 w-3.5" strokeWidth={1.75} />
                          <span>Kirim Promo</span>
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </motion.div>
      )}

      {/* TAB 2: VOUCHERS & PROMOTIONS */}
      {tab === "vouchers" && (
        <div className="grid max-h-[calc(100vh-360px)] grid-cols-1 gap-4 overflow-y-auto pr-1 md:grid-cols-3">
          {vouchers.length === 0 && (
            <div className="bento-card col-span-full p-8 text-center text-xs text-ink-muted">
              Belum ada kode voucher promo aktif. Klik &ldquo;Buat Kode Voucher&rdquo; di atas untuk membuat kampanye diskon pertama.
            </div>
          )}
          {vouchers.map((v) => (
            <motion.div
              key={v.id}
              variants={bentoCardVariants}
              className="bento-card flex flex-col justify-between gap-4 p-5"
            >
              <div>
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 rounded-xl bg-pastel-lilac px-3 py-1 font-mono text-xs font-bold text-accent-violet">
                    <Tag className="h-3.5 w-3.5" strokeWidth={1.75} />
                    {v.code}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() => handleToggleVoucher(v)}
                      className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                        v.isActive
                          ? "bg-semantic-upBg text-semantic-up"
                          : "bg-pastel-rose/70 text-ink-secondary"
                      }`}
                    >
                      {v.isActive ? "Aktif" : "Nonaktif"}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleDeleteVoucher(v)}
                      title="Hapus kupon permanen"
                      aria-label={`Hapus kupon ${v.code}`}
                      className="flex h-6 w-6 items-center justify-center rounded-full text-ink-muted transition hover:bg-semantic-downBg hover:text-semantic-down disabled:opacity-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                    </button>
                  </div>
                </div>

                <h3 className="mt-3 text-sm font-bold text-ink-primary">{v.name}</h3>
                <p className="mt-1 text-lg font-bold text-accent-violet tabular-nums">
                  {v.discountType === "percentage"
                    ? `Diskon ${v.discountValue}%`
                    : `Potongan ${formatIDR(v.discountValue)}`}
                </p>
                <p className="mt-1 text-[11px] text-ink-secondary tabular-nums">
                  Min. Belanja: {formatIDR(v.minOrder)} • Berlaku s/d {v.endsAt}
                </p>
              </div>

              <div className="border-t border-pastel-lilac pt-3">
                <div className="mb-1 flex justify-between text-[11px] text-ink-secondary tabular-nums">
                  <span>Klaim Terpakai</span>
                  <span className="font-bold text-ink-primary">
                    {v.usageLimit > 0 ? `${v.usageCount} / ${v.usageLimit}` : `${v.usageCount} / Tanpa Batas`}
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-pastel-lilac">
                  <div
                    className="h-full rounded-full bg-accent-violet"
                    style={{
                      width: `${
                        v.usageLimit > 0 ? Math.min(100, (v.usageCount / v.usageLimit) * 100) : 0
                      }%`,
                    }}
                  />
                </div>
              </div>
            </motion.div>
          ))}
        </div>
      )}

      {/* Modal Tambah Member */}
      <AnimatePresence>
        {custModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-ink-primary/25 p-4 backdrop-blur-sm"
          >
            <motion.form
              onSubmit={handleAddCustomer}
              variants={modalVariants}
              initial="hidden"
              animate="visible"
              exit="exit"
              className="glass-app-shell w-full max-w-md space-y-4 p-6"
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Users className="h-5 w-5 text-accent-violet" strokeWidth={1.75} />
                  <h3 className="text-base font-bold text-ink-primary">Daftar Member CRM Baru</h3>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setCustModal(false);
                    setErrorMsg(null);
                  }}
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-white text-ink-secondary"
                >
                  <X className="h-4 w-4" strokeWidth={1.75} />
                </button>
              </div>
              {errorMsg && (
                <div
                  role="alert"
                  className="flex items-center gap-2 rounded-control border border-semantic-down/30 bg-semantic-downBg px-3 py-2 text-xs font-medium text-semantic-down"
                >
                  <AlertTriangle className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                  <span>{errorMsg}</span>
                </div>
              )}
              <input required value={cName} onChange={(e) => setCName(e.target.value)} placeholder="Nama Pelanggan / Usaha" className="h-11 w-full rounded-control border border-pastel-lilac bg-white px-3.5 text-xs" />
              <input required inputMode="tel" value={cPhone} onChange={(e) => setCPhone(e.target.value)} placeholder="No. WhatsApp (0812... / 62812...)" className="h-11 w-full rounded-control border border-pastel-lilac bg-white px-3.5 font-mono text-xs" />
              <label className="flex items-center gap-2 text-xs text-ink-secondary">
                <input type="checkbox" checked={cCreditEnabled} onChange={(e) => setCCreditEnabled(e.target.checked)} className="h-4 w-4 accent-[#7C5CBF]" />
                <span>Izinkan Pembayaran Kasbon (Piutang)</span>
              </label>
              {cCreditEnabled && (
                <input type="number" min={0} value={cCreditLimit} onChange={(e) => setCCreditLimit(Math.max(0, Number(e.target.value) || 0))} placeholder="Limit Kredit (Rp)" className="h-11 w-full rounded-control border border-pastel-lavender bg-white px-3.5 text-sm font-bold tabular-nums" />
              )}
              <button
                type="submit"
                disabled={busy}
                className="cta-pastel-gradient flex h-11 w-full items-center justify-center gap-2 rounded-control text-xs font-bold disabled:opacity-60"
              >
                <CheckCircle2 className="h-4 w-4" strokeWidth={2} />
                <span>Simpan Member</span>
              </button>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Modal Tambah Voucher */}
      <AnimatePresence>
        {voucherModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-ink-primary/25 p-4 backdrop-blur-sm"
          >
            <motion.form
              onSubmit={handleAddVoucher}
              variants={modalVariants}
              initial="hidden"
              animate="visible"
              exit="exit"
              className="glass-app-shell w-full max-w-md space-y-3.5 p-6"
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Gift className="h-5 w-5 text-accent-violet" strokeWidth={1.75} />
                  <h3 className="text-base font-bold text-ink-primary">Buat Kode Voucher Baru</h3>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setVoucherModal(false);
                    setErrorMsg(null);
                  }}
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-white text-ink-secondary"
                >
                  <X className="h-4 w-4" strokeWidth={1.75} />
                </button>
              </div>
              {errorMsg && (
                <div
                  role="alert"
                  className="flex items-center gap-2 rounded-control border border-semantic-down/30 bg-semantic-downBg px-3 py-2 text-xs font-medium text-semantic-down"
                >
                  <AlertTriangle className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                  <span>{errorMsg}</span>
                </div>
              )}
              <input required value={vCode} onChange={(e) => setVCode(e.target.value)} placeholder="Kode Voucher (Misal: HEMAT15)" className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3.5 font-mono text-xs uppercase" />
              <input required={demoMode} value={vName} onChange={(e) => setVName(e.target.value)} placeholder="Nama Kampanye Promo" className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3.5 text-xs" />
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-ink-secondary">Tipe Diskon</label>
                  <select value={vType} onChange={(e) => setVType(e.target.value as "percentage" | "fixed_amount")} className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs">
                    <option value="percentage">Persentase (%)</option>
                    <option value="fixed_amount">Nominal Tetap (Rp)</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-ink-secondary">
                    {vType === "percentage" ? "Nilai Diskon (%)" : "Nominal Diskon (Rp)"}
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={vType === "percentage" ? 100 : undefined}
                    value={vValue}
                    onChange={(e) => setVValue(Number(e.target.value))}
                    className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs font-bold tabular-nums"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-ink-secondary">Min. Belanja (Rp)</label>
                  <input type="number" min={0} value={vMinOrder} onChange={(e) => setVMinOrder(Math.max(0, Number(e.target.value) || 0))} placeholder="Min. Belanja" className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs tabular-nums" />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-ink-secondary">Kuota Klaim (0 = Tanpa Batas)</label>
                  <input type="number" min={0} value={vLimit} onChange={(e) => setVLimit(Math.max(0, Math.floor(Number(e.target.value) || 0)))} placeholder="0 = Tanpa Batas" className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs tabular-nums" />
                </div>
              </div>
              <button
                type="submit"
                disabled={busy}
                className="cta-pastel-gradient h-11 w-full rounded-control text-xs font-bold disabled:opacity-60"
              >
                Aktifkan Voucher ke Semua Kasir
              </button>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
