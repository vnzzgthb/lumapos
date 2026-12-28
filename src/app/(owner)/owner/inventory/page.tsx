'use client';

import { StockReview } from "@/components/owner/StockReview";
import Link from "next/link";
import { Term, useBeginner } from "@/components/owner/Beginner";
import { RecordAction } from "@/components/owner/RecordAction";
import { useEffect, useMemo, useState } from "react";
import Decimal from "decimal.js";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { motion } from "framer-motion";
import {
  Boxes,
  AlertTriangle,
  Truck,
  ClipboardCheck,
  ArrowRight,
  CheckCircle2,
  CalendarClock,
  AlertCircle,
} from "lucide-react";
import {
  useOperationsStore,
  type InventoryItem,
  type StockOpnameRecord,
  type StockTransferRecord,
} from "@/stores/useOperationsStore";
import { lumaposApi } from "@/lib/api/client";
import {
  useOwnerFilterStore,
  useOwnerSession,
} from "@/hooks/useOwnerLiveData";
import { formatIDR } from "@/lib/utils";
import { bentoCardVariants, bentoContainerVariants, MOTION_SPRINGS } from "@/lib/motion/presets";

interface LiveInventoryPayload {
  sources: { id: string; name: string }[];
  destinations: { id: string; name: string }[];
  balances: {
    id: string;
    outlet_id: string;
    outlet_name: string;
    product_id: string;
    variant_id?: string | null;
    variant_name?: string | null;
    unit_short?: string | null;
    sku: string;
    product_name: string;
    qty_on_hand: string | number;
    reorder_point: string | number;
    avg_cost: string | number;
    stock_value?: string;
    stock_unit_cost?: string;
  }[];
  batches: {
    id: string;
    outlet_id: string;
    product_id: string;
    variant_id?: string | null;
    batch_no: string;
    expiry_date: string | null;
    remaining_qty: string | number;
  }[];
  transfers: {
    id: string;
    transfer_number: string;
    from_outlet_id: string;
    from_outlet_name: string;
    to_outlet_name: string;
    status: "draft" | "in_transit" | "received" | "cancelled";
    created_at: string;
    items: { product_name: string; variant_name?: string | null; qty_sent: string | number }[];
  }[];
  opnames: {
    id: string;
    opname_number: string;
    outlet_name: string;
    status: string;
    total_variance_value: string | number;
    created_at: string;
    items: unknown[];
  }[];
}

export default function OwnerInventoryPage() {
  const beginner = useBeginner();
  const { demoMode, me } = useOwnerSession();
  const { selectedOutletId, startDate, endDate } = useOwnerFilterStore();
  const queryClient = useQueryClient();
  const demoStore = useOperationsStore();

  const [tab, setTab] = useState<"stock" | "transfers" | "opname">("stock");
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [opnameFeedback, setOpnameFeedback] = useState<string | null>(null);

  const invQuery = useQuery({
    queryKey: ["owner-inventory", startDate, endDate, selectedOutletId, me?.businessId, me?.userId, me?.role, me?.outletId],
    queryFn: () =>
      lumaposApi.getOwnerInventory(selectedOutletId || undefined, startDate, endDate) as Promise<LiveInventoryPayload>,
    enabled: !demoMode && Boolean(me?.businessId),
  });

  const liveOutlets = useMemo(() => invQuery.data?.sources ?? [], [invQuery.data?.sources]);
  const reviewOutlet = selectedOutletId || (liveOutlets.length === 1 ? liveOutlets[0].id : "");
  const destinations = useMemo(() => invQuery.data?.destinations ?? [], [invQuery.data?.destinations]);
  const central = demoMode || me?.role === "owner" || me?.role === "co_owner_finance";

  const inventory: (InventoryItem & {
    productId?: string;
    variantId?: string | null;
    outletId?: string;
    stockValue?: string;
    stockUnitCost?: string;
  })[] = useMemo(() => {
    if (demoMode) return demoStore.inventory;
    const batches = invQuery.data?.batches ?? [];
    return (invQuery.data?.balances ?? []).map((b) => {
      const matchedBatch = batches.find(
        (bt) =>
          bt.product_id === b.product_id &&
          bt.outlet_id === b.outlet_id &&
          (bt.variant_id ?? null) === (b.variant_id ?? null)
      );
      const expStr = matchedBatch?.expiry_date ? String(matchedBatch.expiry_date).slice(0, 10) : undefined;
      const daysToExpiry = expStr
        ? Math.ceil((new Date(`${expStr}T00:00:00`).getTime() - Date.now()) / 86_400_000)
        : undefined;
      return {
        id: b.id,
        productId: b.product_id,
        variantId: b.variant_id ?? null,
        outletId: b.outlet_id,
        sku: b.sku,
        name: b.variant_name ? `${b.product_name} (${b.variant_name})` : b.product_name,
        outlet: b.outlet_name,
        unit: b.unit_short || "pcs",
        qtyOnHand: Number(b.qty_on_hand),
        reorderPoint: Number(b.reorder_point),
        avgCost: Number(b.avg_cost),
        stockValue: b.stock_value,
        stockUnitCost: b.stock_unit_cost,
        batchNo: matchedBatch?.batch_no ?? "AVG-POOL",
        expiryDate: expStr,
        daysToExpiry,
      };
    });
  }, [demoMode, demoStore.inventory, invQuery.data]);

  const transfers: StockTransferRecord[] = useMemo(() => {
    if (demoMode) return demoStore.transfers;
    return (invQuery.data?.transfers ?? [])
      .filter((t) => t.status !== "cancelled")
      .map((t) => {
        const first = t.items?.[0];
        const label = first
          ? first.variant_name
            ? `${first.product_name} (${first.variant_name})`
            : first.product_name
          : "Item Transfer";
        return {
          id: t.id,
          transferNumber: t.transfer_number,
          fromOutlet: t.from_outlet_name ?? "Cabang nonaktif",
          toOutlet: t.to_outlet_name ?? "Cabang nonaktif",
          itemName: label,
          qtySent: Number(first?.qty_sent ?? 0),
          unit: "Unit",
          status: t.status as StockTransferRecord["status"],
          createdAt: new Date(t.created_at).toLocaleString("id-ID", {
            day: "2-digit",
            month: "short",
            year: "numeric",
            hour: "2-digit",
            minute: "2-digit",
          }),
        };
      });
  }, [demoMode, demoStore.transfers, invQuery.data?.transfers]);

  const opnames: StockOpnameRecord[] = useMemo(() => {
    if (demoMode) return demoStore.opnames;
    return (invQuery.data?.opnames ?? []).map((o) => ({
      id: o.id,
      opnameNumber: o.opname_number,
      outlet: o.outlet_name,
      status: o.status === "completed" ? "completed" : "pending_approval",
      totalVarianceValue: Number(o.total_variance_value),
      itemsCount: o.items?.length ?? 0,
      conductedAt: new Date(o.created_at).toLocaleDateString("id-ID", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      }),
    }));
  }, [demoMode, demoStore.opnames, invQuery.data?.opnames]);

  // Transfer Form
  const [trFrom, setTrFrom] = useState(demoMode ? "Gudang Pusat" : "");
  const [trTo, setTrTo] = useState(demoMode ? "Cabang Timur" : "");
  const [trItem, setTrItem] = useState("");
  const [trQty, setTrQty] = useState(10);

  // Opname Counts & Cabang Opname (eksplisit saat mode "Semua Cabang")
  const [opnameOutletId, setOpnameOutletId] = useState("");
  const [opnameCounts, setOpnameCounts] = useState<Record<string, number>>({});

  useEffect(() => {
    if (demoMode || liveOutlets.length === 0) return;
    setTrFrom((cur) =>
      cur && liveOutlets.some((o) => o.id === cur)
        ? cur
        : selectedOutletId && liveOutlets.some((o) => o.id === selectedOutletId)
        ? selectedOutletId
        : liveOutlets[0].id
    );
  }, [demoMode, liveOutlets, selectedOutletId]);

  useEffect(() => {
    if (demoMode) return;
    setTrTo(cur => cur !== trFrom && destinations.some(o => o.id === cur)
      ? cur : destinations.find(o => o.id !== trFrom)?.id ?? "");
  }, [demoMode, destinations, trFrom]);

  useEffect(() => {
    if (selectedOutletId) {
      setOpnameOutletId(selectedOutletId);
    } else if (!opnameOutletId && liveOutlets.length > 0) {
      setOpnameOutletId(liveOutlets[0].id);
    }
    setOpnameCounts({});
  }, [selectedOutletId, liveOutlets, opnameOutletId]);

  const effectiveOpnameOutletId = selectedOutletId || opnameOutletId || liveOutlets[0]?.id || me?.outletId || "";
  const transferSourceItems = useMemo(() => {
    if (demoMode) return inventory;
    return trFrom ? inventory.filter((i) => i.outletId === trFrom) : inventory;
  }, [demoMode, inventory, trFrom]);

  const opnameItems = useMemo(() => {
    if (demoMode) return inventory;
    return effectiveOpnameOutletId
      ? inventory.filter((i) => i.outletId === effectiveOpnameOutletId)
      : inventory;
  }, [demoMode, inventory, effectiveOpnameOutletId]);

  const totalInventoryValuation = inventory
    .reduce((s, i) => s.plus(i.stockValue ?? new Decimal(i.qtyOnHand).times(i.avgCost).toDecimalPlaces(2)), new Decimal(0))
    .toDecimalPlaces(2)
    .toNumber();
  const lowStockCount = inventory.filter((i) => i.qtyOnHand <= i.reorderPoint).length;
  const expiringCount = inventory.filter(
    (i) => i.daysToExpiry !== undefined && i.daysToExpiry <= 30
  ).length;

  const handleCreateTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (demoMode) {
      const itemName = trItem || inventory[0]?.name || "Item";
      if (trFrom === trTo || trQty <= 0) return;
      const found = inventory.find((i) => i.name === itemName);
      demoStore.createTransfer({
        fromOutlet: trFrom,
        toOutlet: trTo,
        itemName,
        qtySent: trQty,
        unit: found?.unit ?? "Pcs",
      });
      return;
    }

    const fromId = liveOutlets.some((o) => o.id === trFrom) ? trFrom : "";
    const toId = destinations.some((o) => o.id === trTo) ? trTo : "";
    if (!fromId || !toId || fromId === toId) {
      setErrorMsg("Pilih 2 cabang asal dan tujuan yang berbeda (minimal 2 cabang aktif).");
      return;
    }
    const selectedInv =
      transferSourceItems.find((i) => i.id === trItem) ?? transferSourceItems[0];

    if (!selectedInv?.productId || trQty <= 0) {
      setErrorMsg("Cabang asal belum memiliki saldo produk ini atau jumlah kirim <= 0.");
      return;
    }

    setBusy(true);
    try {
      await lumaposApi.mutateOwnerInventory({
        action: "create_transfer",
        fromOutletId: fromId,
        toOutletId: toId,
        items: [
          {
            productId: selectedInv.productId,
            variantId: selectedInv.variantId ?? undefined,
            qtySent: trQty,
            unitCost: selectedInv.avgCost,
          },
        ],
      });
      await queryClient.invalidateQueries({ queryKey: ["owner-inventory"] });
    } catch (err) {
      setErrorMsg((err as Error).message || "Gagal membuat draft transfer.");
    } finally {
      setBusy(false);
    }
  };

  const handleAdvanceTransfer = async (id: string, nextStatus: "in_transit" | "received") => {
    setErrorMsg(null);
    if (demoMode) {
      demoStore.advanceTransferStatus(id, nextStatus);
      return;
    }
    setBusy(true);
    try {
      await lumaposApi.mutateOwnerInventory({
        action: "update_transfer_status",
        transferId: id,
        status: nextStatus,
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["owner-inventory"] }),
        queryClient.invalidateQueries({ queryKey: ["owner-products"] }),
        queryClient.invalidateQueries({ queryKey: ["owner-overview"] }),
        queryClient.invalidateQueries({ queryKey: ["pos-catalog"] }),
      ]);
    } catch (err) {
      setErrorMsg((err as Error).message || "Gagal memperbarui status transfer.");
    } finally {
      setBusy(false);
    }
  };

  const handleFinalizeOpname = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (demoMode) {
      const merged = Object.fromEntries(
        inventory.map((i) => [i.id, Math.max(0, opnameCounts[i.id] ?? i.qtyOnHand)])
      );
      const res = demoStore.submitStockOpname(merged);
      setOpnameCounts({});
      setOpnameFeedback(
        `Stock Opname ${res.opnameNumber} selesai. Jurnal penyesuaian otomatis dibuat dengan selisih nilai ${formatIDR(
          res.varianceValue
        )}.`
      );
      return;
    }

    const targetOutletId = effectiveOpnameOutletId;
    if (!targetOutletId || opnameItems.length === 0) {
      setErrorMsg("Tidak ada item stok pada cabang terpilih untuk di-opname.");
      return;
    }

    const itemsPayload = opnameItems
      .filter((i) => i.productId)
      .map((i) => ({
        productId: i.productId!,
        variantId: i.variantId ?? undefined,
        countedQty: Math.max(0, opnameCounts[i.id] ?? i.qtyOnHand),
      }));

    if (itemsPayload.length === 0) {
      setErrorMsg("Pilih cabang yang memiliki saldo stok terlebih dahulu.");
      return;
    }

    setBusy(true);
    try {
      const res = (await lumaposApi.mutateOwnerInventory({
        action: "submit_opname",
        outletId: targetOutletId,
        items: itemsPayload,
      })) as { opnameNumber: string; totalVarianceValue: string | number };

      setOpnameCounts({});
      setOpnameFeedback(
        `Stock Opname ${res.opnameNumber} selesai. Jurnal penyesuaian otomatis dibuat dengan selisih nilai ${formatIDR(
          Number(res.totalVarianceValue)
        )}.`
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["owner-inventory"] }),
        queryClient.invalidateQueries({ queryKey: ["owner-products"] }),
        queryClient.invalidateQueries({ queryKey: ["owner-overview"] }),
        queryClient.invalidateQueries({ queryKey: ["owner-accounting"] }),
        queryClient.invalidateQueries({ queryKey: ["pos-catalog"] }),
      ]);
    } catch (err) {
      setErrorMsg((err as Error).message || "Gagal menyimpan stock opname.");
    } finally {
      setBusy(false);
    }
  };

  if (beginner && !demoMode && invQuery.isPending) return <p role="status">Memuat stok…</p>;
  if (beginner && !demoMode && invQuery.isError) return (
    <div role="alert" className="bento-card p-5 text-sm">
      Stok belum bisa dimuat. Periksa koneksi dan cabang.
      <button type="button" onClick={() => void invQuery.refetch()} className="ml-2 py-2 font-bold underline">Coba lagi</button>
    </div>
  );
  return (
    <motion.div
      variants={bentoContainerVariants}
      initial="hidden"
      animate="visible"
      className="flex flex-col gap-5"
    >
      {/* KPI Strip Inventaris */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <motion.div variants={bentoCardVariants} className="bento-card p-5">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-pastel-lilac text-accent-violet">
              <Boxes className="h-5 w-5" strokeWidth={1.75} />
            </span>
            <div>
              <p className="text-xs text-ink-secondary">{beginner ? "Nilai seluruh stok" : "Total Valuasi Persediaan (Aset 1201)"}</p>
              <p className="mt-0.5 text-lg font-bold text-ink-primary tabular-nums">
                {formatIDR(totalInventoryValuation)}
              </p>
            </div>
          </div>
        </motion.div>

        <motion.div variants={bentoCardVariants} className="bento-card p-5">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-semantic-warnBg text-semantic-warn">
              <AlertTriangle className="h-5 w-5" strokeWidth={1.75} />
            </span>
            <div>
              <p className="text-xs text-ink-secondary">{beginner ? "Barang yang perlu diisi ulang" : "Stok di Bawah Reorder Point (ROP)"}</p>
              <p className="mt-0.5 text-lg font-bold text-semantic-warn tabular-nums">
                {lowStockCount} Item Kritis
              </p>
            </div>
          </div>
        </motion.div>

        <motion.div variants={bentoCardVariants} className="bento-card p-5">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-semantic-downBg text-semantic-down">
              <CalendarClock className="h-5 w-5" strokeWidth={1.75} />
            </span>
            <div>
              <p className="text-xs text-ink-secondary">{beginner ? "Kedaluwarsa dalam 30 hari atau sudah lewat" : "Batch Mendekati Kedaluwarsa (H-30)"}</p>
              <p className="mt-0.5 text-lg font-bold text-semantic-down tabular-nums">
                {expiringCount} Batch
              </p>
            </div>
          </div>
        </motion.div>
      </div>

      {!demoMode && me?.role === "owner" && (
        <StockReview key={me.businessId + me.userId + reviewOutlet}
          scope={me.businessId + me.userId} outletId={reviewOutlet} />
      )}

      {(errorMsg || (!demoMode && invQuery.isError)) && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-control border border-semantic-down/30 bg-semantic-downBg px-3.5 py-2.5 text-xs font-medium text-semantic-down"
        >
          <AlertCircle className="h-4 w-4 shrink-0" strokeWidth={1.75} />
          <span>{errorMsg || (invQuery.error as Error)?.message || "Gagal memuat data inventaris."}</span>
        </div>
      )}

      {/* Tab Switcher */}
      {beginner && <div className="flex flex-wrap items-start gap-x-5"><Term name="FIFO" /><Term name="Opname" /></div>}
      <div className="flex w-fit rounded-full border border-pastel-lilac bg-white/80 p-1">
        {[
          { id: "stock" as const, label: beginner ? "Sisa barang" : "Saldo Stok & Batch FIFO" },
          { id: "transfers" as const, label: beginner ? "Pindah stok" : "Transfer Antar Cabang" },
          { id: "opname" as const, label: beginner ? "Hitung stok fisik" : "Stock Opname (SO)" },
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
                layoutId="inventoryTabPill"
                transition={MOTION_SPRINGS.navPill}
                className="absolute inset-0 rounded-full bg-pastel-lilac"
              />
            )}
            <span className="relative z-10">{t.label}</span>
          </button>
        ))}
      </div>

      {/* TAB 1: STOK & BATCH EXPIRY */}
      {tab === "stock" && beginner && (
        <section className="bento-card p-4 text-sm text-ink-primary">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-bold">Sisa barang per cabang</h2>
            <Link href="/owner/products" className="rounded-control bg-pastel-lilac px-3 py-3 text-xs font-semibold">Tambah stok di Produk</Link>
          </div>
          {!inventory.length && <p className="py-3 text-ink-secondary">Belum ada stok. Isi jumlah awal saat menambah barang. Jasa tidak perlu stok.</p>}
          <ul className="max-h-[60dvh] divide-y divide-pastel-lilac overflow-y-auto">
            {inventory.map(item => <li key={item.id} className="flex flex-wrap justify-between gap-2 py-3">
              <div className="min-w-0 break-words">
                <strong>{item.name}</strong>
                <p className="text-xs text-ink-secondary">{item.outlet} · {item.sku}</p>
                {item.expiryDate && <p className="text-xs tabular-nums">Kedaluwarsa {item.expiryDate}</p>}
              </div>
              <div className="font-bold tabular-nums">{item.qtyOnHand} {item.unit}
                {item.qtyOnHand <= item.reorderPoint && <p className="text-xs font-medium text-semantic-down">Perlu diisi ulang</p>}
              </div>
            </li>)}
          </ul>
        </section>
      )}
      {tab === "stock" && !beginner && (
        <motion.div variants={bentoCardVariants} className="bento-card overflow-hidden">
          <div className="max-h-[calc(100vh-330px)] overflow-auto">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 z-10 border-b border-pastel-lilac bg-pastel-lilac/90 backdrop-blur-sm text-[11px] font-bold uppercase text-ink-secondary">
                <tr>
                  <th className="px-5 py-3.5">SKU &amp; Bahan / Produk</th>
                  <th className="px-4 py-3.5">Cabang &amp; Batch</th>
                  <th className="px-4 py-3.5 text-right">Stok Fisik</th>
                  <th className="px-4 py-3.5 text-right">Biaya per unit</th>
                  <th className="px-4 py-3.5 text-right">Nilai Aset</th>
                  <th className="px-5 py-3.5 text-right">Status &amp; Expired</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-pastel-lilac/70">
                {inventory.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-5 py-10 text-center text-xs text-ink-muted">
                      Belum ada saldo persediaan tercatat. Terima Purchase Order atau tambahkan stok awal produk.
                    </td>
                  </tr>
                ) : (
                  inventory.map((item) => {
                    const isLow = item.qtyOnHand <= item.reorderPoint;
                    const isExpiring = item.daysToExpiry !== undefined && item.daysToExpiry <= 30;
                    return (
                      <tr key={item.id} className="transition hover:bg-pastel-lilac/25">
                        <td className="px-5 py-4">
                          <p className="font-bold text-ink-primary">{item.name}</p>
                          <p className="font-mono text-[11px] text-ink-muted">{item.sku}</p>
                        </td>
                        <td className="px-4 py-4">
                          <p className="font-medium text-ink-primary">{item.outlet}</p>
                          <p className="font-mono text-[11px] text-ink-muted">{item.batchNo}</p>
                        </td>
                        <td className="px-4 py-4 text-right font-bold text-ink-primary tabular-nums">
                          {item.qtyOnHand} {item.unit}
                          <p className="text-[10px] font-normal text-ink-muted">
                            Min ROP: {item.reorderPoint}
                          </p>
                        </td>
                        <td className="px-4 py-4 text-right font-semibold text-ink-secondary tabular-nums">
                          {formatIDR(Number(item.stockUnitCost ?? item.avgCost))}
                        </td>
                        <td className="px-4 py-4 text-right font-bold text-ink-primary tabular-nums">
                          {formatIDR(Number(item.stockValue ?? new Decimal(item.qtyOnHand).times(item.avgCost)))}
                        </td>
                        <td className="px-5 py-4 text-right">
                          <div className="flex flex-col items-end gap-1">
                            {isLow ? (
                              <span className="rounded-full bg-semantic-warnBg px-2.5 py-0.5 text-[10px] font-bold text-semantic-warn">
                                Stok Kritis
                              </span>
                            ) : (
                              <span className="rounded-full bg-semantic-upBg px-2.5 py-0.5 text-[10px] font-bold text-semantic-up">
                                Stok Aman
                              </span>
                            )}
                            {item.expiryDate && (
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold tabular-nums ${
                                  isExpiring
                                    ? "bg-semantic-downBg text-semantic-down"
                                    : "text-ink-muted"
                                }`}
                              >
                                Exp: {item.expiryDate}{" "}
                                {item.daysToExpiry !== undefined && item.daysToExpiry < 0
                                  ? `(Kadaluarsa ${Math.abs(item.daysToExpiry)} hr lalu)`
                                  : item.daysToExpiry === 0
                                  ? "(Kadaluarsa Hari Ini)"
                                  : isExpiring
                                  ? `(H-${item.daysToExpiry})`
                                  : ""}
                              </span>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </motion.div>
      )}

      {/* TAB 2: TRANSFER STOK ANTAR CABANG */}
      {tab === "transfers" && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <motion.form
            onSubmit={(e) => void handleCreateTransfer(e)}
            variants={bentoCardVariants}
            className="bento-card space-y-4 p-6 lg:col-span-4"
          >
            <div className="flex items-center gap-2">
              <Truck className="h-5 w-5 text-accent-violet" strokeWidth={1.75} />
              <h3 className="text-sm font-bold text-ink-primary">Buat Surat Jalan Transfer</h3>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-ink-secondary">Dari Gudang / Cabang</label>
              {demoMode ? (
                <select value={trFrom} onChange={(e) => setTrFrom(e.target.value)} className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs">
                  <option>Gudang Pusat</option>
                  <option>Cabang Pusat</option>
                  <option>Cabang Timur</option>
                </select>
              ) : (
                <select value={trFrom} onChange={(e) => setTrFrom(e.target.value)} className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs">
                  {liveOutlets.map((o) => (
                    <option key={o.id} value={o.id}>{o.name}</option>
                  ))}
                </select>
              )}
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-ink-secondary">Ke Cabang Tujuan</label>
              {demoMode ? (
                <select value={trTo} onChange={(e) => setTrTo(e.target.value)} className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs">
                  <option>Cabang Timur</option>
                  <option>Cabang Pusat</option>
                  <option>Gudang Pusat</option>
                </select>
              ) : (
                <select value={trTo} onChange={(e) => setTrTo(e.target.value)} className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs">
                  {destinations.filter(o => o.id !== trFrom).map((o) => (
                    <option key={o.id} value={o.id}>{o.name}</option>
                  ))}
                </select>
              )}
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-ink-secondary">Produk / Bahan</label>
              <select
                value={trItem}
                onChange={(e) => setTrItem(e.target.value)}
                className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs"
              >
                {transferSourceItems.length === 0 ? (
                  <option value="">-- Belum ada stok di cabang asal --</option>
                ) : (
                  transferSourceItems.map((i) => (
                    <option key={i.id} value={demoMode ? i.name : i.id}>
                      {i.name} (Stok: {i.qtyOnHand} {i.unit})
                    </option>
                  ))
                )}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-ink-secondary">Jumlah Dikirim</label>
              <input
                type="number"
                min={0.01}
                step="any"
                value={trQty}
                onChange={(e) => setTrQty(Math.max(0, Number(e.target.value)))}
                className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs font-bold tabular-nums"
              />
            </div>
            <button type="submit" disabled={busy} className="cta-pastel-gradient h-11 w-full rounded-control text-xs font-bold disabled:opacity-55">
              {busy ? "Menyimpan..." : "Buat Draft Transfer"}
            </button>
          </motion.form>

          <motion.section variants={bentoCardVariants} className="bento-card p-6 lg:col-span-8">
            <h3 className="mb-4 text-sm font-bold text-ink-primary">Daftar Transfer Stok</h3>
            <div className="max-h-[460px] space-y-3 overflow-y-auto pr-1">
              {transfers.length === 0 ? (
                <p className="py-8 text-center text-xs text-ink-muted">Belum ada riwayat transfer antar cabang.</p>
              ) : (
                transfers.map((tr) => (
                  <div
                    key={tr.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-pastel-lilac bg-white/90 p-4"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-xs font-bold text-accent-violet">{tr.transferNumber}</span>
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                            tr.status === "received"
                              ? "bg-semantic-upBg text-semantic-up"
                              : tr.status === "in_transit"
                              ? "bg-semantic-warnBg text-semantic-warn"
                              : "bg-pastel-lilac text-accent-violet"
                          }`}
                        >
                          {tr.status === "draft" ? "Draft" : tr.status === "in_transit" ? "In-Transit" : "Diterima"}
                        </span>
                      </div>
                      <p className="mt-1 text-xs font-semibold text-ink-primary">
                        {tr.itemName} ({tr.qtySent} {tr.unit})
                      </p>
                      <p className="text-[11px] text-ink-muted">
                        {tr.fromOutlet} → {tr.toOutlet} • {tr.createdAt}
                      </p>
                    </div>

                    {(demoMode || me?.role === "owner") && tr.status === "draft" && (
                      <RecordAction kind="transfer" id={tr.id} name={tr.transferNumber}
                        simulate={() => useOperationsStore.setState(state => ({ transfers: state.transfers.filter(item => item.id !== tr.id) }))} />
                    )}
                    {tr.status === "draft" && (central || invQuery.data?.transfers.some(t => t.id === tr.id && t.from_outlet_id === me?.outletId)) && (
                      <button
                        disabled={busy}
                        onClick={() => void handleAdvanceTransfer(tr.id, "in_transit")}
                        className="inline-flex h-9 items-center gap-1.5 rounded-control bg-pastel-lilac px-3.5 text-xs font-bold text-accent-violet disabled:opacity-55"
                      >
                        <span>Kirim Barang</span>
                        <ArrowRight className="h-3.5 w-3.5" strokeWidth={2} />
                      </button>
                    )}
                    {tr.status === "in_transit" && central && (
                      <button
                        disabled={busy}
                        onClick={() => void handleAdvanceTransfer(tr.id, "received")}
                        className="inline-flex h-9 items-center gap-1.5 rounded-control bg-semantic-upBg px-3.5 text-xs font-bold text-semantic-up disabled:opacity-55"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={2} />
                        <span>Konfirmasi Diterima</span>
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          </motion.section>
        </div>
      )}

      {/* TAB 3: STOCK OPNAME */}
      {tab === "opname" && (
        <motion.form
          onSubmit={(e) => void handleFinalizeOpname(e)}
          variants={bentoCardVariants}
          className="bento-card p-6 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <ClipboardCheck className="h-5 w-5 text-accent-violet" strokeWidth={1.75} />
              <div>
                <h3 className="text-sm font-bold text-ink-primary">Sesi Stock Opname Cabang Aktif</h3>
                <p className="text-xs text-ink-secondary">
                  Input hitungan fisik; selisih negatif otomatis terjurnal ke CoA 6107 (Beban Kerugian Stok) dan surplus ke CoA 4201
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              {!demoMode && !selectedOutletId && liveOutlets.length > 1 && (
                <select
                  value={effectiveOpnameOutletId}
                  onChange={(e) => {
                    setOpnameOutletId(e.target.value);
                    setOpnameCounts({});
                  }}
                  className="h-10 rounded-control border border-pastel-lavender bg-white px-3 text-xs font-semibold text-ink-primary focus:border-accent-violet focus:outline-none"
                >
                  {liveOutlets.map((o) => (
                    <option key={o.id} value={o.id}>
                      Cabang: {o.name}
                    </option>
                  ))}
                </select>
              )}
              <button type="submit" disabled={busy || opnameItems.length === 0} className="cta-pastel-gradient h-10 rounded-control px-5 text-xs font-bold disabled:opacity-55">
                {busy ? "Memproses Jurnal..." : "Finalisasi Opname & Jurnal Penyesuaian"}
              </button>
            </div>
          </div>

          {opnameFeedback && (
            <div className="rounded-xl border border-semantic-up/30 bg-semantic-upBg px-4 py-3 text-xs font-semibold text-semantic-up">
              {opnameFeedback}
            </div>
          )}

          <div className="max-h-[calc(100vh-370px)] overflow-auto">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 z-10 border-b border-pastel-lilac bg-pastel-lilac/90 backdrop-blur-sm text-[11px] font-bold uppercase text-ink-secondary">
                <tr>
                  <th className="px-4 py-3">Item</th>
                  <th className="px-4 py-3 text-right">Stok Sistem</th>
                  <th className="px-4 py-3 text-right">Hitungan Fisik</th>
                  <th className="px-4 py-3 text-right">Selisih Qty</th>
                  <th className="px-4 py-3 text-right">Nilai Selisih (Rp)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-pastel-lilac/70">
                {opnameItems.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-xs text-ink-muted">
                      Belum ada produk terlacak stok di cabang ini. Tambahkan produk di menu Produk &amp; BOM terlebih dahulu.
                    </td>
                  </tr>
                )}
                {opnameItems.map((i) => {
                  const counted = opnameCounts[i.id] ?? i.qtyOnHand;
                  const diffQty = new Decimal(counted).minus(i.qtyOnHand).toDecimalPlaces(2).toNumber();
                  const diffVal = new Decimal(diffQty).times(i.avgCost).toDecimalPlaces(2).toNumber();
                  return (
                    <tr key={i.id}>
                      <td className="px-4 py-3 font-semibold text-ink-primary">
                        <span>{i.name}</span>
                        <span className="ml-2 rounded-full bg-pastel-lilac/60 px-2 py-0.5 text-[10px] font-medium text-ink-secondary">
                          {i.outlet}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums text-ink-secondary">
                        {i.qtyOnHand} {i.unit}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <input
                          type="number"
                          min={0}
                          step="any"
                          value={counted}
                          onChange={(e) =>
                            setOpnameCounts((prev) => ({
                              ...prev,
                              [i.id]: Math.max(0, Number(e.target.value) || 0),
                            }))
                          }
                          className="h-9 w-24 rounded-lg border border-pastel-lavender bg-white px-2.5 text-right font-bold tabular-nums"
                        />
                      </td>
                      <td
                        className={`px-4 py-3 text-right font-bold tabular-nums ${
                          diffQty < 0
                            ? "text-semantic-down"
                            : diffQty > 0
                            ? "text-semantic-up"
                            : "text-ink-muted"
                        }`}
                      >
                        {diffQty > 0 ? `+${diffQty}` : diffQty}
                      </td>
                      <td
                        className={`px-4 py-3 text-right font-bold tabular-nums ${
                          diffVal < 0
                            ? "text-semantic-down"
                            : diffVal > 0
                            ? "text-semantic-up"
                            : "text-ink-muted"
                        }`}
                      >
                        {formatIDR(diffVal)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {opnames[0] && (
            <div className="border-t border-pastel-lilac pt-3">
              <p className="text-[11px] font-semibold text-ink-secondary">
                Riwayat Opname Terakhir: {opnames[0].opnameNumber} ({opnames[0].conductedAt}) • Selisih:{" "}
                <span className="tabular-nums font-bold text-ink-primary">
                  {formatIDR(opnames[0].totalVarianceValue)}
                </span>
              </p>
            </div>
          )}
        </motion.form>
      )}
    </motion.div>
  );
}
