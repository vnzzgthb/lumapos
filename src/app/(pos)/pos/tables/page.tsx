'use client';

import { useMemo, useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "framer-motion";
import {
  UtensilsCrossed,
  Users,
  ArrowRightLeft,
  Merge,
  CheckCircle2,
  Clock,
  Receipt,
  X,
  ShoppingBag,
  AlertCircle,
  Plus,
  Trash2,
} from "lucide-react";
import { useOperationsStore, type OutletTable, type TableStatus } from "@/stores/useOperationsStore";
import { lumaposApi } from "@/lib/api/client";
import { usePosLiveData } from "@/hooks/usePosLiveData";
import { formatIDR } from "@/lib/utils";
import { bentoCardVariants, bentoContainerVariants, modalVariants } from "@/lib/motion/presets";

const BASE_ZONES = ["Semua", "Indoor", "Outdoor", "VIP"];

export default function PosTablesPage() {
  const { demoMode, ops, effectiveOutletId, invalidatePos } = usePosLiveData();
  const demoStore = useOperationsStore();

  const [zone, setZone] = useState<string>("Semua");
  const [selected, setSelected] = useState<
    (OutletTable & { paidInvoice?: string | null }) | null
  >(null);
  const [guestInput, setGuestInput] = useState(2);
  const [labelInput, setLabelInput] = useState("");
  const [actionMode, setActionMode] = useState<"detail" | "move" | "merge">("detail");
  const [targetTableId, setTargetTableId] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [newTableNo, setNewTableNo] = useState("");
  const [newTableZone, setNewTableZone] = useState("Indoor");
  const [newTableCap, setNewTableCap] = useState(4);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const tables: (OutletTable & { paidInvoice?: string | null })[] = useMemo(() => {
    if (demoMode) return demoStore.tables;
    return (ops?.tables ?? []).map((t) => {
      const snap =
        t.held_snapshot && typeof t.held_snapshot === "object" && !Array.isArray(t.held_snapshot)
          ? (t.held_snapshot as { guestCount?: number; invoiceNumber?: string | null })
          : null;
      return {
        id: t.id,
        tableNumber: t.table_number,
        zone: (t.zone_name || "Indoor") as OutletTable["zone"],
        capacity: t.capacity,
        status: t.status,
        guestCount: snap?.guestCount ?? (t.status === "available" ? 0 : 2),
        paidInvoice: snap?.invoiceNumber ?? null,
        orderLabel:
          t.order_label ?? (t.status !== "available" ? `Meja ${t.table_number}` : undefined),
        estimatedTotal: Number(t.estimated_total ?? 0),
        occupiedSince: t.occupied_since
          ? new Date(t.occupied_since).toLocaleTimeString("id-ID", {
              hour: "2-digit",
              minute: "2-digit",
            })
          : "-",
      };
    });
  }, [demoMode, demoStore.tables, ops?.tables]);

  const zones = useMemo(() => {
    const set = new Set<string>(BASE_ZONES);
    for (const t of tables) set.add(t.zone);
    return Array.from(set);
  }, [tables]);

  const filtered = tables.filter((t) => zone === "Semua" || t.zone === zone);

  const counts = {
    available: tables.filter((t) => t.status === "available").length,
    occupied: tables.filter(
      (t) => t.status === "occupied" || (t.status === "awaiting_payment" && Boolean(t.paidInvoice))
    ).length,
    awaiting: tables.filter((t) => t.status === "awaiting_payment" && !t.paidInvoice).length,
  };

  const getStatusStyle = (status: TableStatus) => {
    if (status === "occupied") {
      return {
        card: "border-pastel-lavender bg-pastel-lilac/65",
        badge: "bg-pastel-lavender/45 text-accent-violet",
        label: "Terisi",
      };
    }
    if (status === "awaiting_payment") {
      return {
        card: "border-pastel-peach bg-pastel-rose/65",
        badge: "bg-semantic-warnBg text-semantic-warn",
        label: "Menunggu Bayar",
      };
    }
    return {
      card: "border-pastel-lilac bg-white/90",
      badge: "bg-semantic-upBg text-semantic-up",
      label: "Kosong",
    };
  };

  const handleSetTableStatus = async (
    table: OutletTable,
    nextStatus: TableStatus,
    extra?: { guestCount?: number; orderLabel?: string }
  ) => {
    setErrorMsg(null);
    if (demoMode) {
      demoStore.updateTableStatus(table.id, nextStatus, {
        guestCount: extra?.guestCount,
        orderLabel: extra?.orderLabel,
        occupiedSince:
          nextStatus === "occupied"
            ? new Date().toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })
            : undefined,
      });
      setSelected(null);
      return;
    }

    setBusy(true);
    try {
      setNotice("");
      const reason = nextStatus === "available" ? window.prompt("Alasan tindakan pada meja " + table.tableNumber + " untuk Admin Utama")?.trim() : "";
      if (nextStatus === "available" && !reason) return;
      const result = await lumaposApi.patchPosOperations({
        action: "update_table",
        reason,
        tableId: table.id,
        status: nextStatus,
        guestCount: extra?.guestCount,
        orderLabel: extra?.orderLabel,
      }) as { status?: string };
      if (result.status === "pending") setNotice("Menunggu persetujuan Admin Utama. Meja belum berubah.");
      invalidatePos();
      setSelected(null);
    } catch (err) {
      setErrorMsg((err as Error).message || "Gagal memperbarui status meja.");
    } finally {
      setBusy(false);
    }
  };

  const handleCreateTable = async (e: React.FormEvent) => {
    e.preventDefault();
    const num = newTableNo.trim().toUpperCase();
    if (!num) return;
    setErrorMsg(null);
    if (demoMode) {
      useOperationsStore.setState((s) => ({
        tables: s.tables.some((t) => t.tableNumber === num)
          ? s.tables
          : [
              ...s.tables,
              {
                id: `demo-table-${Date.now()}`,
                tableNumber: num,
                zone: newTableZone as OutletTable["zone"],
                capacity: Math.max(1, Math.round(newTableCap || 4)),
                status: "available" as const,
                guestCount: 0,
                estimatedTotal: 0,
              },
            ],
      }));
      setCreateOpen(false);
      setNewTableNo("");
      return;
    }
    if (!effectiveOutletId) {
      setErrorMsg("Cabang aktif tidak ditemukan.");
      return;
    }
    setBusy(true);
    try {
      await lumaposApi.mutatePosOperations({
        action: "create_table",
        outletId: effectiveOutletId,
        tableNumber: num,
        zoneName: newTableZone,
        capacity: Math.max(1, Math.round(newTableCap || 4)),
      });
      invalidatePos();
      setNewTableNo("");
      setNewTableCap(4);
      setCreateOpen(false);
    } catch (err) {
      setErrorMsg((err as Error).message || "Gagal menambah meja baru.");
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteTable = async (table: OutletTable) => {
    setErrorMsg(null);
    if (demoMode) {
      useOperationsStore.setState((s) => ({ tables: s.tables.filter((t) => t.id !== table.id) }));
      setSelected(null);
      return;
    }
    setBusy(true);
    try {
      setNotice("");
      const reason = window.prompt("Alasan tindakan pada meja " + table.tableNumber + " untuk Admin Utama")?.trim();
      if (!reason) return;
      const result = await lumaposApi.mutatePosOperations({
        action: "delete_table",
        reason,
        tableId: table.id,
      }) as { status?: string };
      if (result.status === "pending") setNotice("Menunggu persetujuan Admin Utama. Meja belum berubah.");
      invalidatePos();
      setSelected(null);
    } catch (err) {
      setErrorMsg((err as Error).message || "Gagal menghapus meja.");
    } finally {
      setBusy(false);
    }
  };

  const handleOpenTable = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!selected) return;
    const guests = Math.min(Math.max(1, Math.round(guestInput || 1)), Math.max(1, selected.capacity * 2));
    void handleSetTableStatus(selected, "occupied", {
      guestCount: guests,
      orderLabel: labelInput.trim() || `Meja ${selected.tableNumber}`,
    });
  };

  const switchMode = (mode: "detail" | "move" | "merge") => {
    setActionMode(mode);
    setTargetTableId("");
    setErrorMsg(null);
  };

  const handleExecuteMoveOrMerge = async () => {
    if (!selected || !targetTableId) return;
    setErrorMsg(null);

    if (demoMode) {
      if (actionMode === "move") {
        demoStore.moveTable(selected.id, targetTableId);
      } else if (actionMode === "merge") {
        demoStore.mergeTables(selected.id, targetTableId);
      }
      setActionMode("detail");
      setTargetTableId("");
      setSelected(null);
      return;
    }

    setBusy(true);
    try {
      if (actionMode === "move") {
        await lumaposApi.patchPosOperations({
          action: "move_table",
          fromTableId: selected.id,
          toTableId: targetTableId,
        });
      } else if (actionMode === "merge") {
        await lumaposApi.patchPosOperations({
          action: "merge_tables",
          sourceTableId: selected.id,
          targetTableId,
        });
      }
      invalidatePos();
      setActionMode("detail");
      setTargetTableId("");
      setSelected(null);
    } catch (err) {
      setErrorMsg((err as Error).message || "Gagal memproses pindah/gabung meja.");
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
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-ink-primary">
            Denah Meja F&amp;B — {demoMode ? "Cabang Pusat" : ops?.outlet?.name ?? "Cabang Aktif"}
          </h1>
          <p className="text-xs text-ink-secondary">
            Pantau keterisian meja, pindah meja, gabung tagihan, dan kirim langsung ke kasir
          </p>
        </div>

        {/* Status Legend */}
        <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
          <span className="rounded-full bg-white/90 border border-pastel-lilac px-3 py-1.5 text-semantic-up tabular-nums">
            Kosong: {counts.available}
          </span>
          <span className="rounded-full bg-pastel-lilac px-3 py-1.5 text-accent-violet tabular-nums">
            Terisi: {counts.occupied}
          </span>
          <span className="rounded-full bg-pastel-rose/80 px-3 py-1.5 text-semantic-warn tabular-nums">
            Menunggu Bayar: {counts.awaiting}
          </span>
          <button
            type="button"
            onClick={() => {
              setErrorMsg(null);
              setCreateOpen(true);
            }}
            className="cta-pastel-gradient inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-xs font-bold shadow-bento"
          >
            <Plus className="h-3.5 w-3.5" strokeWidth={2} />
            <span>Tambah Meja</span>
          </button>
        </div>
      </div>

      {notice && <p role="status" className="rounded-control bg-pastel-lilac p-3 text-sm text-ink-primary">{notice}</p>}
      {errorMsg && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-control border border-semantic-down/30 bg-semantic-downBg px-3.5 py-2.5 text-xs font-medium text-semantic-down"
        >
          <AlertCircle className="h-4 w-4 shrink-0" strokeWidth={1.75} />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Zone Filter */}
      <div className="flex flex-wrap gap-2">
        {zones.map((z) => (
          <button
            key={z}
            onClick={() => setZone(z)}
            className={`rounded-full px-4 py-1.5 text-xs font-semibold transition ${
              zone === z
                ? "border border-pastel-lavender bg-pastel-lilac text-accent-violet"
                : "bg-white/75 text-ink-secondary hover:bg-white"
            }`}
          >
            {z}
          </button>
        ))}
      </div>

      {/* Table Visual Bento Grid */}
      {filtered.length === 0 ? (
        <div className="bento-card p-10 text-center text-xs text-ink-muted">
          Belum ada meja terdaftar pada zona ini.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {filtered.map((t) => {
            const effectiveStatus: TableStatus =
              t.status === "awaiting_payment" && t.paidInvoice ? "occupied" : t.status;
            const st = getStatusStyle(effectiveStatus);
            return (
              <motion.button
                key={t.id}
                variants={bentoCardVariants}
                whileTap={{ scale: 0.98 }}
                onClick={() => {
                  setSelected(t);
                  setGuestInput(t.guestCount || 2);
                  setLabelInput(t.orderLabel ?? "");
                  setActionMode("detail");
                  setTargetTableId("");
                }}
                className={`bento-card bento-card-interactive flex flex-col justify-between border p-5 text-left min-h-[168px] ${st.card}`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <span className="font-mono text-lg font-bold text-ink-primary">
                      {t.tableNumber}
                    </span>
                    <p className="text-[11px] font-medium text-ink-secondary">
                      Zona {t.zone} • Kapasitas {t.capacity}
                    </p>
                  </div>
                  <div className="flex items-center gap-1">
                    {t.status !== "available" && t.paidInvoice && (
                      <span className="rounded-full bg-semantic-upBg px-2 py-0.5 text-[10px] font-bold text-semantic-up">
                        Lunas
                      </span>
                    )}
                    <span className={`rounded-full px-2.5 py-1 text-[10px] font-bold ${st.badge}`}>
                      {st.label}
                    </span>
                  </div>
                </div>

                <div className="mt-4">
                  {t.status === "available" ? (
                    <p className="text-xs text-ink-muted">Ketuk untuk membuka pesanan meja</p>
                  ) : (
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-ink-primary truncate">
                          {t.orderLabel}
                        </span>
                        <span className="inline-flex items-center gap-1 text-[11px] text-ink-secondary tabular-nums">
                          <Users className="h-3 w-3" strokeWidth={1.75} />
                          {t.guestCount}
                        </span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="inline-flex items-center gap-1 text-[11px] text-ink-muted">
                          <Clock className="h-3 w-3" strokeWidth={1.75} />
                          {t.occupiedSince}
                        </span>
                        <span className="text-sm font-bold text-accent-violet tabular-nums">
                          {formatIDR(t.estimatedTotal)}
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              </motion.button>
            );
          })}
        </div>
      )}

      {/* Table Action Glass Modal */}
      <AnimatePresence>
        {selected && (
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
              className="glass-app-shell w-full max-w-md space-y-4 p-6"
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-pastel-lilac text-accent-violet">
                    <UtensilsCrossed className="h-5 w-5" strokeWidth={1.75} />
                  </span>
                  <div>
                    <h2 className="text-base font-bold text-ink-primary">
                      Meja {selected.tableNumber} ({selected.zone})
                    </h2>
                    <p className="text-xs text-ink-secondary">
                      Kapasitas {selected.capacity} orang
                    </p>
                  </div>
                </div>
                <button aria-label="Tutup detail meja"
                  onClick={() => {
                    setSelected(null);
                    setErrorMsg(null);
                  }}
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

              {selected.status === "available" ? (
                <form onSubmit={handleOpenTable} className="space-y-3">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-ink-secondary">
                      Nama Tamu / Label Pesanan
                    </label>
                    <input
                      value={labelInput}
                      onChange={(e) => setLabelInput(e.target.value)}
                      placeholder="Contoh: Kak Dinda"
                      className="h-11 w-full rounded-control border border-pastel-lilac bg-white px-3.5 text-xs text-ink-primary focus:border-accent-violet focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-ink-secondary">
                      Jumlah Tamu
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={selected.capacity * 2}
                      required
                      value={guestInput || ""}
                      onChange={(e) => setGuestInput(Number(e.target.value))}
                      className="h-11 w-full rounded-control border border-pastel-lilac bg-white px-3.5 text-sm font-bold tabular-nums focus:border-accent-violet focus:outline-none"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={busy}
                    className="cta-pastel-gradient flex h-11 w-full items-center justify-center rounded-control text-xs font-bold disabled:opacity-55"
                  >
                    {busy ? "Menyimpan..." : "Buka Meja & Tandai Terisi"}
                  </button>
                  {!demoMode && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleDeleteTable(selected)}
                      className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-control border border-semantic-down/25 bg-semantic-downBg text-xs font-semibold text-semantic-down disabled:opacity-55"
                    >
                      <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                      <span>Hapus Meja Ini</span>
                    </button>
                  )}
                </form>
              ) : actionMode === "detail" ? (
                <div className="space-y-3">
                  <div className="rounded-2xl border border-pastel-lilac bg-white/90 p-4">
                    <div className="flex justify-between text-xs text-ink-secondary">
                      <span>Nama Tamu</span>
                      <span className="font-bold text-ink-primary">{selected.orderLabel}</span>
                    </div>
                    <div className="mt-1.5 flex justify-between text-xs text-ink-secondary">
                      <span>Jumlah Tamu</span>
                      <span className="font-bold text-ink-primary tabular-nums">
                        {selected.guestCount} orang
                      </span>
                    </div>
                    <div className="mt-1.5 flex justify-between text-xs text-ink-secondary">
                      <span>{selected.paidInvoice ? "Status Pembayaran" : "Estimasi Tagihan"}</span>
                      <span
                        className={`font-bold tabular-nums ${
                          selected.paidInvoice ? "text-semantic-up" : "text-accent-violet"
                        }`}
                      >
                        {selected.paidInvoice
                          ? `Lunas (${formatIDR(selected.estimatedTotal)})`
                          : formatIDR(selected.estimatedTotal)}
                      </span>
                    </div>
                  </div>

                  {selected.paidInvoice ? (
                    <div className="space-y-2.5">
                      <button
                        disabled={busy}
                        onClick={() => void handleSetTableStatus(selected, "available")}
                        className="cta-pastel-gradient flex h-11 w-full items-center justify-center gap-2 rounded-control text-xs font-bold disabled:opacity-55"
                      >
                        <CheckCircle2 className="h-4 w-4" strokeWidth={2} />
                        <span>Tamu Pulang — Kosongkan Meja</span>
                      </button>
                      <button
                        onClick={() => switchMode("move")}
                        className="flex h-10 w-full items-center justify-center gap-1.5 rounded-control border border-pastel-lilac bg-white text-xs font-semibold text-ink-primary hover:border-pastel-lavender"
                      >
                        <ArrowRightLeft className="h-3.5 w-3.5 text-accent-violet" strokeWidth={1.75} />
                        <span>Pindah Meja</span>
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className="grid grid-cols-2 gap-2.5">
                        <button
                          onClick={() => switchMode("move")}
                          className="flex h-10 items-center justify-center gap-1.5 rounded-control border border-pastel-lilac bg-white text-xs font-semibold text-ink-primary hover:border-pastel-lavender"
                        >
                          <ArrowRightLeft className="h-3.5 w-3.5 text-accent-violet" strokeWidth={1.75} />
                          <span>Pindah Meja</span>
                        </button>
                        <button
                          onClick={() => switchMode("merge")}
                          className="flex h-10 items-center justify-center gap-1.5 rounded-control border border-pastel-lilac bg-white text-xs font-semibold text-ink-primary hover:border-pastel-lavender"
                        >
                          <Merge className="h-3.5 w-3.5 text-accent-violet" strokeWidth={1.75} />
                          <span>Gabung Meja</span>
                        </button>
                      </div>

                      <div className="grid grid-cols-2 gap-2.5">
                        <button
                          disabled={busy}
                          onClick={() => void handleSetTableStatus(selected, "awaiting_payment")}
                          className="flex h-10 items-center justify-center gap-1.5 rounded-control bg-pastel-rose/80 text-xs font-semibold text-semantic-warn disabled:opacity-55"
                        >
                          <Receipt className="h-3.5 w-3.5" strokeWidth={1.75} />
                          <span>Minta Bill</span>
                        </button>
                        <button
                          disabled={busy}
                          onClick={() => void handleSetTableStatus(selected, "available")}
                          className="flex h-10 items-center justify-center gap-1.5 rounded-control bg-semantic-upBg text-xs font-semibold text-semantic-up disabled:opacity-55"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                          <span>Kosongkan Meja</span>
                        </button>
                      </div>

                      <Link
                        href={`/pos?table=${encodeURIComponent(selected.tableNumber)}&guest=${encodeURIComponent(
                          selected.orderLabel ?? ""
                        )}&count=${selected.guestCount || 1}`}
                        className="cta-pastel-gradient flex h-11 w-full items-center justify-center gap-2 rounded-control text-xs font-bold"
                      >
                        <ShoppingBag className="h-4 w-4" strokeWidth={1.75} />
                        <span>Buka di Mesin Kasir &amp; Bayar</span>
                      </Link>
                    </>
                  )}
                </div>
              ) : (
                <div className="space-y-3">
                  <p className="text-xs font-semibold text-ink-secondary">
                    {actionMode === "move"
                      ? "Pilih meja kosong tujuan pemindahan:"
                      : "Pilih meja terisi untuk digabung tagihannya:"}
                  </p>
                  <select
                    value={targetTableId}
                    onChange={(e) => setTargetTableId(e.target.value)}
                    className="h-11 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs font-semibold text-ink-primary"
                  >
                    <option value="">-- Pilih Meja Tujuan --</option>
                    {tables
                      .filter((t) =>
                        actionMode === "move"
                          ? t.status === "available"
                          : t.id !== selected.id && t.status !== "available" && !t.paidInvoice
                      )
                      .map((t) => (
                        <option key={t.id} value={t.id}>
                          Meja {t.tableNumber} ({t.zone})
                        </option>
                      ))}
                  </select>
                  <div className="grid grid-cols-2 gap-2.5">
                    <button
                      onClick={() => switchMode("detail")}
                      className="h-10 rounded-control border border-pastel-lilac bg-white text-xs font-semibold text-ink-secondary"
                    >
                      Kembali
                    </button>
                    <button
                      disabled={!targetTableId || busy}
                      onClick={() => void handleExecuteMoveOrMerge()}
                      className="cta-pastel-gradient h-10 rounded-control text-xs font-bold disabled:opacity-45"
                    >
                      {busy ? "Memproses..." : "Konfirmasi"}
                    </button>
                  </div>
                </div>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
      {/* Modal Tambah Meja Baru */}
      <AnimatePresence>
        {createOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-ink-primary/25 p-4 backdrop-blur-sm"
          >
            <motion.form
              onSubmit={(e) => void handleCreateTable(e)}
              variants={modalVariants}
              initial="hidden"
              animate="visible"
              exit="exit"
              className="glass-app-shell w-full max-w-sm space-y-4 p-6"
            >
              <div className="flex items-center justify-between">
                <h2 className="text-base font-bold text-ink-primary">Tambah Meja Cabang</h2>
                <button aria-label="Tutup formulir meja"
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="flex h-10 w-10 items-center justify-center rounded-full bg-white text-ink-secondary"
                >
                  <X className="h-4 w-4" strokeWidth={1.75} />
                </button>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink-secondary">
                  Nomor / Kode Meja
                </label>
                <input
                  required
                  value={newTableNo}
                  onChange={(e) => setNewTableNo(e.target.value)}
                  placeholder="Contoh: M-01, A1, VIP-1"
                  className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 font-mono text-xs uppercase text-ink-primary focus:border-accent-violet focus:outline-none"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-ink-secondary">Zona</label>
                  <select
                    value={newTableZone}
                    onChange={(e) => setNewTableZone(e.target.value)}
                    className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs text-ink-primary"
                  >
                    <option value="Indoor">Indoor</option>
                    <option value="Outdoor">Outdoor</option>
                    <option value="VIP">VIP</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-ink-secondary">Kapasitas (Org)</label>
                  <input
                    type="number"
                    min={1}
                    max={50}
                    value={newTableCap}
                    onChange={(e) => setNewTableCap(Number(e.target.value))}
                    className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs font-bold tabular-nums text-ink-primary"
                  />
                </div>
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
              <button
                type="submit"
                disabled={busy}
                className="cta-pastel-gradient h-11 w-full rounded-control text-xs font-bold disabled:opacity-55"
              >
                {busy ? "Menyimpan..." : "Simpan Meja ke Denah"}
              </button>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
