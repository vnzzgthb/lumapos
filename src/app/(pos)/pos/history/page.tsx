'use client';

import { useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Search,
  Printer,
  RotateCcw,
  CheckCircle2,
  Clock,
  XCircle,
  ShieldAlert,
  X,
  AlertCircle,
} from "lucide-react";
import { useShiftStore, type ShiftOrderRecord } from "@/stores/useShiftStore";
import { lumaposApi } from "@/lib/api/client";
import { usePosLiveData } from "@/hooks/usePosLiveData";
import { formatIDR } from "@/lib/utils";
import { bentoCardVariants, bentoContainerVariants, modalVariants } from "@/lib/motion/presets";

type HistoryOrderRecord = ShiftOrderRecord & {
  shiftId?: string | null;
  isRefunded?: boolean;
};

export default function PosHistoryPage() {
  const { demoMode, ops, invalidatePos } = usePosLiveData();
  const demoStore = useShiftStore();

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "completed" | "void_pending" | "voided">("all");
  const [onlyCurrentShift, setOnlyCurrentShift] = useState(true);
  const [reprintTarget, setReprintTarget] = useState<HistoryOrderRecord | null>(null);
  const [voidTarget, setVoidTarget] = useState<HistoryOrderRecord | null>(null);
  const [voidReason, setVoidReason] = useState("");
  const [voidDisposition, setVoidDisposition] = useState<"restock" | "write_off">("restock");
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const activeShiftId = ops?.activeShift?.id ?? null;

  const closeVoidModal = () => {
    setVoidTarget(null);
    setVoidReason("");
    setVoidDisposition("restock");
    setErrorMsg(null);
  };

  const closeReprintModal = () => {
    setReprintTarget(null);
    setErrorMsg(null);
  };

  const orders: HistoryOrderRecord[] = useMemo(() => {
    if (demoMode) return demoStore.orders;
    return (ops?.orders ?? []).map((o) => {
      const isRefunded = o.status === "refunded_partial" || o.status === "refunded_full";
      const mappedStatus: ShiftOrderRecord["status"] =
        o.status === "voided"
          ? "voided"
          : o.pending_void
          ? "void_pending"
          : "completed";
      const mappedOrderType: ShiftOrderRecord["orderType"] =
        o.order_type === "dine_in" ||
        o.order_type === "takeaway" ||
        o.order_type === "ojol" ||
        o.order_type === "service"
          ? o.order_type
          : "retail";
      const formatMethod = (raw: string) =>
        raw
          .split(" + ")
          .map((m) =>
            m === "cash"
              ? "Tunai"
              : m === "qris"
              ? "QRIS"
              : m === "bank_transfer"
              ? "Transfer Bank"
              : m === "kasbon"
              ? "Kasbon"
              : m.replace(/_/g, " ")
          )
          .join(" + ");

      return {
        id: o.id,
        shiftId: o.shift_id ?? null,
        isRefunded,
        invoiceNumber: o.invoice_number,
        orderType: mappedOrderType,
        paymentMethod: formatMethod(o.payment_method || "cash") as ShiftOrderRecord["paymentMethod"],
        itemsSummary:
          o.items
            .map((it) => {
              const tag = [it.variant, it.unit_short].filter(Boolean).join(" ");
              return `${Number(it.qty)}x ${it.name}${tag ? ` (${tag})` : ""}`;
            })
            .join(", ") || o.order_type.toUpperCase(),
        itemCount: o.items.reduce((s, it) => s + Number(it.qty), 0),
        netAmount: Number(o.net_amount),
        paidAmount: Number(o.paid_amount),
        changeAmount: Number(o.change_amount),
        reprintCount: o.reprint_count,
        status: mappedStatus,
        voidReason: o.pending_void?.reason,
        voidDisposition: o.pending_void?.disposition,
        createdAt: new Date(o.created_at).toLocaleString("id-ID", {
          day: "2-digit",
          month: "short",
          hour: "2-digit",
          minute: "2-digit",
        }),
      };
    });
  }, [demoMode, demoStore.orders, ops?.orders]);

  const filtered = orders.filter((o) => {
    if (!demoMode && onlyCurrentShift && activeShiftId && o.shiftId && o.shiftId !== activeShiftId) {
      return false;
    }
    const matchStatus = statusFilter === "all" || o.status === statusFilter;
    const q = search.trim().toLowerCase();
    const matchSearch =
      !q || o.invoiceNumber.toLowerCase().includes(q) || o.itemsSummary.toLowerCase().includes(q);
    return matchStatus && matchSearch;
  });

  const handleConfirmReprint = async () => {
    if (!reprintTarget) return;
    setErrorMsg(null);
    if (demoMode) {
      demoStore.incrementReprint(reprintTarget.id);
      window.print();
      setReprintTarget(null);
      return;
    }

    setBusy(true);
    try {
      await lumaposApi.patchPosOperations({
        action: "increment_reprint",
        orderId: reprintTarget.id,
      });
      invalidatePos();
      window.print();
      setReprintTarget(null);
    } catch (err) {
      setErrorMsg((err as Error).message || "Gagal mencatat cetak ulang.");
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitVoidRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!voidTarget || !voidReason.trim()) return;
    setErrorMsg(null);

    if (demoMode) {
      demoStore.requestVoidOrder(voidTarget.id, voidReason.trim(), voidDisposition);
      closeVoidModal();
      return;
    }

    setBusy(true);
    try {
      await lumaposApi.mutatePosOperations({
        action: "request_void",
        orderId: voidTarget.id,
        reason: voidReason.trim(),
        stockDisposition: voidDisposition,
      });
      invalidatePos();
      closeVoidModal();
    } catch (err) {
      setErrorMsg((err as Error).message || "Gagal mengirim pengajuan void.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <motion.div
      variants={bentoContainerVariants}
      initial="hidden"
      animate="visible"
      className="flex flex-1 flex-col gap-5 p-4 sm:p-6 overflow-y-auto"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-ink-primary">
            Riwayat Transaksi Shift &amp; Pengajuan Void
          </h1>
          <p className="text-xs text-ink-secondary">
            Cetak ulang ber-watermark otomatis dan pengajuan void melalui Remote Approval Pemilik
          </p>
        </div>

        <div className="relative w-full sm:w-64">
          <Search
            className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
            strokeWidth={1.75}
          />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari nomor faktur / item..."
            className="h-10 w-full rounded-full border border-white/90 bg-white/85 pl-10 pr-4 text-xs text-ink-primary focus:border-accent-violet focus:outline-none"
          />
        </div>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-control border border-semantic-down/30 bg-semantic-downBg px-3.5 py-2.5 text-xs font-medium text-semantic-down"
        >
          <AlertCircle className="h-4 w-4 shrink-0" strokeWidth={1.75} />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Filter Pills */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-2">
          {[
            { id: "all" as const, label: "Semua" },
            { id: "completed" as const, label: "Selesai" },
            { id: "void_pending" as const, label: "Menunggu Approval Void" },
            { id: "voided" as const, label: "Void / Dibatalkan" },
          ].map((f) => (
            <button
              key={f.id}
              onClick={() => setStatusFilter(f.id)}
              className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                statusFilter === f.id
                  ? "border border-pastel-lavender bg-pastel-lilac text-accent-violet"
                  : "bg-white/75 text-ink-secondary hover:bg-white"
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
        {!demoMode && activeShiftId && (
          <button
            type="button"
            onClick={() => setOnlyCurrentShift((v) => !v)}
            className={`rounded-full px-3.5 py-1.5 text-[11px] font-semibold transition ${
              onlyCurrentShift
                ? "border border-pastel-lavender bg-pastel-lilac/80 text-accent-violet"
                : "border border-pastel-lilac bg-white/80 text-ink-secondary"
            }`}
          >
            {onlyCurrentShift ? "Hanya Shift Berjalan" : "Semua Transaksi Terkini"}
          </button>
        )}
      </div>

      {/* Orders List */}
      <div className="max-h-[calc(100vh-230px)] space-y-3 overflow-y-auto pr-1">
        {filtered.length === 0 ? (
          <div className="bento-card p-10 text-center text-xs text-ink-muted">
            Tidak ada transaksi yang cocok dengan filter saat ini.
          </div>
        ) : (
          filtered.map((ord) => (
            <motion.div
              key={ord.id}
              variants={bentoCardVariants}
              className="bento-card flex flex-wrap items-center justify-between gap-4 p-4"
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs font-bold text-ink-primary">
                    {ord.invoiceNumber}
                  </span>
                  <span className="rounded-full bg-pastel-periwinkle/35 px-2.5 py-0.5 text-[10px] font-semibold uppercase text-accent-periwinkle">
                    {ord.paymentMethod}
                  </span>
                  {ord.status === "completed" && !ord.isRefunded && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-semantic-upBg px-2.5 py-0.5 text-[10px] font-semibold text-semantic-up">
                      <CheckCircle2 className="h-3 w-3" strokeWidth={2} />
                      Selesai
                    </span>
                  )}
                  {ord.isRefunded && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-semantic-warnBg px-2.5 py-0.5 text-[10px] font-semibold text-semantic-warn">
                      <RotateCcw className="h-3 w-3" strokeWidth={2} />
                      Refund
                    </span>
                  )}
                  {ord.status === "void_pending" && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-semantic-warnBg px-2.5 py-0.5 text-[10px] font-semibold text-semantic-warn">
                      <Clock className="h-3 w-3" strokeWidth={2} />
                      Menunggu Approval Owner
                    </span>
                  )}
                  {ord.status === "voided" && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-semantic-downBg px-2.5 py-0.5 text-[10px] font-semibold text-semantic-down">
                      <XCircle className="h-3 w-3" strokeWidth={2} />
                      Voided
                    </span>
                  )}
                  {ord.reprintCount > 0 && (
                    <span className="rounded-full bg-pastel-rose/70 px-2 py-0.5 text-[10px] font-semibold text-semantic-warn">
                      Cetak Ulang {ord.reprintCount}x
                    </span>
                  )}
                </div>
                <p className="mt-1 truncate text-xs text-ink-secondary">{ord.itemsSummary}</p>
                <p className="mt-0.5 text-[11px] text-ink-muted">
                  {ord.createdAt} • {ord.itemCount} item
                  {ord.voidReason ? ` • Alasan Void: ${ord.voidReason}` : ""}
                </p>
              </div>

              <div className="flex items-center gap-3">
                <p className="text-sm font-bold text-ink-primary tabular-nums">
                  {formatIDR(ord.netAmount)}
                </p>
                <button
                  onClick={() => {
                    setErrorMsg(null);
                    setReprintTarget(ord);
                  }}
                  className="inline-flex h-9 items-center gap-1.5 rounded-control border border-pastel-lilac bg-white px-3 text-xs font-semibold text-ink-primary transition hover:border-pastel-lavender"
                >
                  <Printer className="h-3.5 w-3.5 text-accent-violet" strokeWidth={1.75} />
                  <span>Cetak Ulang</span>
                </button>
                {ord.status === "completed" && !ord.isRefunded && (
                  <button
                    onClick={() => {
                      setErrorMsg(null);
                      setVoidReason("");
                      setVoidDisposition("restock");
                      setVoidTarget(ord);
                    }}
                    className="inline-flex h-9 items-center gap-1.5 rounded-control border border-semantic-down/25 bg-semantic-downBg px-3 text-xs font-semibold text-semantic-down transition hover:bg-pastel-peach/40"
                  >
                    <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.75} />
                    <span>Ajukan Void</span>
                  </button>
                )}
              </div>
            </motion.div>
          ))
        )}
      </div>

      {/* Modal Reprint Watermark */}
      <AnimatePresence>
        {reprintTarget && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-ink-primary/25 p-4 backdrop-blur-sm"
          >
            <motion.div
              variants={modalVariants}
              initial="hidden"
              animate="visible"
              exit="exit"
              className="glass-app-shell w-full max-w-sm p-6"
            >
              <div className="mb-4 flex items-center justify-between">
                <h2 className="text-base font-bold text-ink-primary">Pratinjau Cetak Ulang</h2>
                <button aria-label="Tutup cetak ulang"
                  onClick={closeReprintModal}
                  className="flex h-10 w-10 items-center justify-center rounded-full bg-white text-ink-secondary"
                >
                  <X className="h-4 w-4" strokeWidth={1.75} />
                </button>
              </div>

              {errorMsg && (
                <div
                  role="alert"
                  className="mb-3 flex items-center gap-2 rounded-control border border-semantic-down/30 bg-semantic-downBg px-3 py-2 text-xs font-medium text-semantic-down"
                >
                  <AlertCircle className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                  <span>{errorMsg}</span>
                </div>
              )}

              <div
                id="thermal-receipt-print"
                className="rounded-2xl border border-dashed border-pastel-lavender bg-white p-4 font-mono text-[11px] text-ink-primary"
              >
                <p className="text-center font-bold">
                  LUMAPOS — {(demoMode ? "CABANG PUSAT" : ops?.outlet?.name ?? "CABANG").toUpperCase()}
                </p>
                {reprintTarget.status === "voided" && (
                  <p className="mt-1 rounded bg-semantic-downBg py-1 text-center font-bold text-semantic-down">
                    *** TRANSAKSI DIBATALKAN (VOID) ***
                  </p>
                )}
                <p className="mt-1 rounded bg-semantic-warnBg py-1 text-center font-bold text-semantic-warn">
                  *** COPY CETAK ULANG KE-{reprintTarget.reprintCount + 1} ***
                </p>
                <div className="my-2 border-t border-dashed border-pastel-lavender" />
                <p>No: {reprintTarget.invoiceNumber}</p>
                <p>Waktu: {reprintTarget.createdAt}</p>
                <p>Bayar: {reprintTarget.paymentMethod}</p>
                <p className="mt-1">{reprintTarget.itemsSummary}</p>
                <div className="my-2 border-t border-dashed border-pastel-lavender" />
                <div className="flex justify-between font-bold tabular-nums">
                  <span>TOTAL</span>
                  <span>{formatIDR(reprintTarget.netAmount)}</span>
                </div>
              </div>

              <button
                disabled={busy}
                onClick={() => void handleConfirmReprint()}
                className="cta-pastel-gradient mt-4 flex h-11 w-full items-center justify-center gap-2 rounded-control text-xs font-bold disabled:opacity-55"
              >
                <Printer className="h-4 w-4" strokeWidth={1.75} />
                <span>{busy ? "Mencatat..." : "Cetak & Catat ke Audit Log"}</span>
              </button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Modal Remote Approval Void */}
      <AnimatePresence>
        {voidTarget && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-ink-primary/25 p-4 backdrop-blur-sm"
          >
            <motion.form
              onSubmit={(e) => void handleSubmitVoidRequest(e)}
              variants={modalVariants}
              initial="hidden"
              animate="visible"
              exit="exit"
              className="glass-app-shell w-full max-w-md space-y-4 p-6"
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-semantic-downBg text-semantic-down">
                    <ShieldAlert className="h-5 w-5" strokeWidth={1.75} />
                  </span>
                  <div>
                    <h2 className="text-base font-bold text-ink-primary">Ajukan Void / Refund</h2>
                    <p className="font-mono text-[11px] text-ink-secondary">
                      {voidTarget.invoiceNumber} • {formatIDR(voidTarget.netAmount)}
                    </p>
                  </div>
                </div>
                <button aria-label="Tutup pembatalan transaksi"
                  type="button"
                  onClick={closeVoidModal}
                  className="flex h-10 w-10 items-center justify-center rounded-full bg-white text-ink-secondary"
                >
                  <X className="h-4 w-4" strokeWidth={1.75} />
                </button>
              </div>

              {errorMsg && (
                <div
                  role="alert"
                  className="flex items-center gap-2 rounded-control border border-semantic-down/30 bg-semantic-downBg px-3 py-2 text-xs font-medium text-semantic-down"
                >
                  <AlertCircle className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                  <span>{errorMsg}</span>
                </div>
              )}

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-ink-secondary">
                  Status Barang (Untuk Jurnal Pembalik)
                </label>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setVoidDisposition("restock")}
                    className={`rounded-tile border p-3 text-left text-xs font-semibold transition ${
                      voidDisposition === "restock"
                        ? "border-accent-violet bg-pastel-lilac/60 text-accent-violet"
                        : "border-pastel-lilac bg-white text-ink-secondary"
                    }`}
                  >
                    <p>Kembalikan Stok</p>
                    <p className="mt-0.5 text-[10px] font-normal text-ink-muted">
                      Barang utuh layak jual (Restock)
                    </p>
                  </button>
                  <button
                    type="button"
                    onClick={() => setVoidDisposition("write_off")}
                    className={`rounded-tile border p-3 text-left text-xs font-semibold transition ${
                      voidDisposition === "write_off"
                        ? "border-semantic-down bg-semantic-downBg text-semantic-down"
                        : "border-pastel-lilac bg-white text-ink-secondary"
                    }`}
                  >
                    <p>Catat Rusak / Waste</p>
                    <p className="mt-0.5 text-[10px] font-normal text-ink-muted">
                      Beban Kerugian Stok (CoA 6107)
                    </p>
                  </button>
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-ink-secondary">
                  Alasan Pembatalan Wajib
                </label>
                <textarea
                  required
                  rows={3}
                  value={voidReason}
                  onChange={(e) => setVoidReason(e.target.value)}
                  placeholder="Jelaskan alasan pembatalan untuk persetujuan real-time Pemilik..."
                  className="w-full rounded-control border border-pastel-lilac bg-white p-3 text-xs text-ink-primary focus:border-accent-violet focus:outline-none"
                />
              </div>

              <button
                type="submit"
                disabled={busy}
                className="cta-pastel-gradient flex h-11 w-full items-center justify-center rounded-control text-xs font-bold disabled:opacity-55"
              >
                {busy
                  ? "Mengirim Permintaan..."
                  : "Kirim Permintaan Remote Approval ke Pemilik"}
              </button>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
