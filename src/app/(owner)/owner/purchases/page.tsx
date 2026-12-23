'use client';

import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import Decimal from "decimal.js";
import { AnimatePresence, motion } from "framer-motion";
import {
  ShoppingCart,
  Building2,
  PackageCheck,
  Truck,
  CheckCircle2,
  Plus,
  X,
  AlertCircle,
} from "lucide-react";
import {
  useOperationsStore,
  type PurchaseOrderRecord,
  type SupplierItem,
} from "@/stores/useOperationsStore";
import { lumaposApi } from "@/lib/api/client";
import { useOwnerFilterStore, useOwnerSession } from "@/hooks/useOwnerLiveData";
import { formatIDR } from "@/lib/utils";
import { bentoCardVariants, bentoContainerVariants, modalVariants } from "@/lib/motion/presets";

interface LivePurchasesPayload {
  suppliers: {
    id: string;
    name: string;
    contact_person: string | null;
    phone_wa: string | null;
    payment_terms_days: number;
  }[];
  purchaseOrders: {
    id: string;
    po_number: string;
    supplier_id: string;
    supplier_name: string;
    outlet_name: string;
    payment_type: "cash" | "credit";
    status: "draft" | "ordered" | "partial" | "received" | "cancelled";
    order_date: string;
    due_date: string | null;
    landed_cost: string | number;
    items: {
      product_id: string;
      product_name: string;
      conversion_factor: string | number;
      qty_ordered: string | number;
      unit_buy_price: string | number;
    }[];
  }[];
}

export default function OwnerPurchasesPage() {
  const { demoMode, me } = useOwnerSession();
  const { selectedOutletId } = useOwnerFilterStore();
  const queryClient = useQueryClient();
  const demoStore = useOperationsStore();

  const [receiveTarget, setReceiveTarget] = useState<PurchaseOrderRecord | null>(null);
  const [landedCostInput, setLandedCostInput] = useState<number>(0);
  const [bannerMsg, setBannerMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [supplierModalOpen, setSupplierModalOpen] = useState(false);

  const purchasesQuery = useQuery({
    queryKey: ["owner-purchases", selectedOutletId],
    queryFn: () =>
      lumaposApi.getOwnerPurchases(selectedOutletId || undefined) as Promise<LivePurchasesPayload>,
    enabled: !demoMode && Boolean(me?.businessId),
  });

  const productsQuery = useQuery({
    queryKey: ["owner-products", selectedOutletId],
    queryFn: () =>
      lumaposApi.getOwnerProducts(selectedOutletId || undefined) as Promise<{
        products: { id: string; sku: string; name: string }[];
      }>,
    enabled: !demoMode && Boolean(me?.businessId),
  });

  const financeQuery = useQuery({
    queryKey: ["owner-finance", selectedOutletId],
    queryFn: () =>
      lumaposApi.getOwnerFinance(selectedOutletId || undefined) as Promise<{
        accounts: { id: string; account_type: string }[];
      }>,
    enabled: !demoMode && Boolean(me?.businessId),
  });

  const suppliers: SupplierItem[] = useMemo(() => {
    if (demoMode) return demoStore.suppliers;
    const poList = purchasesQuery.data?.purchaseOrders ?? [];
    return (purchasesQuery.data?.suppliers ?? []).map((s) => ({
      id: s.id,
      name: s.name,
      contactPerson: s.contact_person ?? "-",
      phoneWa: s.phone_wa ?? "-",
      paymentTermsDays: s.payment_terms_days,
      totalOrders: poList.filter((p) => p.supplier_id === s.id).length,
    }));
  }, [demoMode, demoStore.suppliers, purchasesQuery.data]);

  const purchaseOrders: PurchaseOrderRecord[] = useMemo(() => {
    if (demoMode) return demoStore.purchaseOrders;
    return (purchasesQuery.data?.purchaseOrders ?? [])
      .filter((po) => po.status !== "cancelled")
      .map((po) => ({
        id: po.id,
        poNumber: po.po_number,
        supplierId: po.supplier_id,
        supplierName: po.supplier_name,
        outlet: po.outlet_name,
        paymentType: po.payment_type,
        status: po.status === "received" ? "received" : "ordered",
        orderDate: String(po.order_date).slice(0, 10),
        dueDate: po.due_date ? String(po.due_date).slice(0, 10) : "-",
        landedCost: Number(po.landed_cost ?? 0),
        items: (po.items ?? []).map((it, idx) => ({
          productId: it.product_id,
          sku: `${po.po_number}-${idx}`,
          name: it.product_name,
          unit: `x${Number(it.conversion_factor)}`,
          conversionFactor: Number(it.conversion_factor),
          qtyOrdered: Number(it.qty_ordered),
          unitBuyPrice: Number(it.unit_buy_price),
        })),
      }));
  }, [demoMode, demoStore.purchaseOrders, purchasesQuery.data?.purchaseOrders]);

  const selectableProducts = useMemo(() => {
    if (demoMode) {
      return demoStore.inventory.map((i) => ({ id: i.id, sku: i.sku, name: i.name, unit: i.unit }));
    }
    return (productsQuery.data?.products ?? []).map((p) => ({
      id: p.id,
      sku: p.sku,
      name: p.name,
      unit: "Unit",
    }));
  }, [demoMode, demoStore.inventory, productsQuery.data?.products]);

  // Quick PO form state
  const [poSupplierId, setPoSupplierId] = useState("");
  const [poPaymentType, setPoPaymentType] = useState<"cash" | "credit">("credit");
  const [poItemId, setPoItemId] = useState("");
  const [poQty, setPoQty] = useState(2);
  const [poBuyPrice, setPoBuyPrice] = useState(420000);
  const [poConv, setPoConv] = useState(12);

  // Quick Supplier form state
  const [supName, setSupName] = useState("");
  const [supPic, setSupPic] = useState("");
  const [supWa, setSupWa] = useState("628");
  const [supTerms, setSupTerms] = useState(14);

  const handleConfirmReceive = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!receiveTarget) return;
    setErrorMsg(null);

    if (demoMode) {
      const res = demoStore.receivePurchaseOrder(receiveTarget.id, landedCostInput);
      setBannerMsg(
        `PO ${receiveTarget.poNumber} diterima! Total ${formatIDR(
          res.totalCapitalized
        )} (termasuk Landed Cost) dikapitalisasi ke Persediaan (CoA 1201) dan HPP Moving Average ${res.updatedItems} item diperbarui.`
      );
      setReceiveTarget(null);
      return;
    }

    const bankAccount =
      financeQuery.data?.accounts.find((a) => a.account_type === "bank") ??
      financeQuery.data?.accounts[0];

    setBusy(true);
    try {
      const res = (await lumaposApi.receivePurchaseOrder({
        poId: receiveTarget.id,
        landedCost: landedCostInput,
        financialAccountId: receiveTarget.paymentType === "cash" ? bankAccount?.id ?? null : null,
      })) as { total_capitalized: number | string };

      setBannerMsg(
        `PO ${receiveTarget.poNumber} diterima! Total ${formatIDR(
          Number(res.total_capitalized ?? 0)
        )} dikapitalisasi ke Persediaan (CoA 1201), batch FIFO terbentuk, dan jurnal tercatat otomatis.`
      );
      setReceiveTarget(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["owner-purchases"] }),
        queryClient.invalidateQueries({ queryKey: ["owner-inventory"] }),
        queryClient.invalidateQueries({ queryKey: ["owner-finance"] }),
        queryClient.invalidateQueries({ queryKey: ["owner-accounting"] }),
        queryClient.invalidateQueries({ queryKey: ["pos-catalog"] }),
      ]);
    } catch (err) {
      setErrorMsg((err as Error).message || "Gagal menerima Purchase Order.");
    } finally {
      setBusy(false);
    }
  };

  const handleCreatePo = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const chosenSupId = poSupplierId || suppliers[0]?.id;
    const chosenProdId = poItemId || selectableProducts[0]?.id;
    const sup = suppliers.find((s) => s.id === chosenSupId);
    const prod = selectableProducts.find((i) => i.id === chosenProdId);
    if (!sup || !prod) {
      setErrorMsg("Tambahkan minimal 1 Supplier dan 1 Produk terlebih dahulu.");
      return;
    }

    const dueDate = new Date(Date.now() + sup.paymentTermsDays * 86_400_000)
      .toISOString()
      .slice(0, 10);

    if (demoMode) {
      demoStore.createPurchaseOrder({
        supplierId: sup.id,
        supplierName: sup.name,
        outlet: "Cabang Pusat",
        paymentType: poPaymentType,
        orderDate: new Date().toISOString().slice(0, 10),
        dueDate,
        landedCost: 0,
        items: [
          {
            productId: prod.id,
            sku: prod.sku,
            name: prod.name,
            unit: `Pack (${poConv} ${prod.unit})`,
            conversionFactor: poConv,
            qtyOrdered: poQty,
            unitBuyPrice: poBuyPrice,
          },
        ],
      });
      setCreateOpen(false);
      return;
    }

    setBusy(true);
    try {
      await lumaposApi.mutateOwnerPurchases({
        action: "create_po",
        outletId: selectedOutletId || me?.outletId || undefined,
        supplierId: sup.id,
        paymentType: poPaymentType,
        dueDate,
        items: [
          {
            productId: prod.id,
            conversionFactor: poConv,
            qtyOrdered: poQty,
            unitBuyPrice: poBuyPrice,
          },
        ],
      });
      await queryClient.invalidateQueries({ queryKey: ["owner-purchases"] });
      setCreateOpen(false);
    } catch (err) {
      setErrorMsg((err as Error).message || "Gagal menerbitkan Purchase Order.");
    } finally {
      setBusy(false);
    }
  };

  const handleCreateSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supName.trim()) return;
    setErrorMsg(null);
    setBusy(true);
    try {
      await lumaposApi.mutateOwnerPurchases({
        action: "create_supplier",
        name: supName.trim(),
        contactPerson: supPic.trim(),
        phoneWa: supWa.replace(/\D/g, ""),
        paymentTermsDays: supTerms,
      });
      await queryClient.invalidateQueries({ queryKey: ["owner-purchases"] });
      setSupName("");
      setSupPic("");
      setSupplierModalOpen(false);
    } catch (err) {
      setErrorMsg((err as Error).message || "Gagal menambah supplier.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <motion.div
      variants={bentoContainerVariants}
      initial="hidden"
      animate="visible"
      className="flex flex-col gap-5"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold tracking-tight text-ink-primary">
            Purchase Order (PO), Alokasi Landed Cost &amp; Supplier
          </h2>
          <p className="text-xs text-ink-secondary">
            Ongkir kargo dialokasikan proporsional ke HPP Moving Average &amp; otomatis membentuk jurnal/Hutang Usaha (AP)
          </p>
        </div>

        <div className="flex items-center gap-2">
          {!demoMode && (
            <button
              onClick={() => setSupplierModalOpen(true)}
              className="flex h-10 items-center gap-1.5 rounded-full border border-pastel-lavender bg-white/90 px-4 text-xs font-bold text-accent-violet"
            >
              <Plus className="h-4 w-4" strokeWidth={2} />
              <span>Tambah Supplier</span>
            </button>
          )}
          <button
            onClick={() => setCreateOpen(true)}
            className="cta-pastel-gradient flex h-10 items-center gap-1.5 rounded-full px-4 text-xs font-bold shadow-bento"
          >
            <Plus className="h-4 w-4" strokeWidth={2} />
            <span>Buat Purchase Order</span>
          </button>
        </div>
      </div>

      {bannerMsg && (
        <div className="rounded-2xl border border-semantic-up/30 bg-semantic-upBg px-4 py-3 text-xs font-semibold text-semantic-up">
          {bannerMsg}
        </div>
      )}

      {errorMsg && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-control border border-semantic-down/30 bg-semantic-downBg px-3.5 py-2.5 text-xs font-medium text-semantic-down"
        >
          <AlertCircle className="h-4 w-4 shrink-0" strokeWidth={1.75} />
          <span>{errorMsg}</span>
        </div>
      )}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Daftar PO */}
        <motion.section variants={bentoCardVariants} className="bento-card p-5 lg:col-span-8">
          <div className="mb-4 flex items-center gap-2">
            <ShoppingCart className="h-4 w-4 text-accent-violet" strokeWidth={1.75} />
            <h3 className="text-sm font-bold text-ink-primary">Daftar Purchase Order</h3>
          </div>

          <div className="max-h-[480px] space-y-3.5 overflow-y-auto pr-1">
            {purchaseOrders.length === 0 ? (
              <p className="py-10 text-center text-xs text-ink-muted">
                Belum ada Purchase Order. Tambahkan supplier lalu buat PO baru.
              </p>
            ) : (
              purchaseOrders.map((po) => {
                const subtotal = po.items.reduce((s, it) => s + it.qtyOrdered * it.unitBuyPrice, 0);
                const grandTotal = subtotal + po.landedCost;
                return (
                  <div
                    key={po.id}
                    className="rounded-2xl border border-pastel-lilac bg-white/90 p-4"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs font-bold text-accent-violet">
                            {po.poNumber}
                          </span>
                          <span
                            className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                              po.status === "received"
                                ? "bg-semantic-upBg text-semantic-up"
                                : "bg-semantic-warnBg text-semantic-warn"
                            }`}
                          >
                            {po.status === "received" ? "Diterima Penuh" : "Menunggu Penerimaan"}
                          </span>
                          <span className="rounded-full bg-pastel-periwinkle/35 px-2 py-0.5 text-[10px] font-semibold uppercase text-accent-periwinkle">
                            {po.paymentType === "credit" ? `Kredit • Tempo ${po.dueDate}` : "Tunai Bank"}
                          </span>
                        </div>
                        <p className="mt-1 text-xs font-bold text-ink-primary">{po.supplierName}</p>
                        <p className="mt-0.5 text-[11px] text-ink-secondary">
                          {po.items.map((it) => `${it.qtyOrdered} ${it.unit} ${it.name}`).join(" • ")}
                        </p>
                      </div>

                      <div className="text-right">
                        <p className="text-sm font-bold text-ink-primary tabular-nums">
                          {formatIDR(grandTotal)}
                        </p>
                        <p className="text-[10px] text-ink-muted tabular-nums">
                          Landed Cost: {formatIDR(po.landedCost)}
                        </p>
                        {po.status === "ordered" && (
                          <button
                            onClick={() => {
                              setReceiveTarget(po);
                              setLandedCostInput(po.landedCost);
                            }}
                            className="cta-pastel-gradient mt-2 inline-flex h-8 items-center gap-1.5 rounded-control px-3 text-[11px] font-bold"
                          >
                            <PackageCheck className="h-3.5 w-3.5" strokeWidth={2} />
                            <span>Terima Barang &amp; Hitung HPP</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </motion.section>

        {/* Direktori Supplier */}
        <motion.section variants={bentoCardVariants} className="bento-card p-5 lg:col-span-4">
          <div className="mb-4 flex items-center gap-2">
            <Building2 className="h-4 w-4 text-accent-violet" strokeWidth={1.75} />
            <h3 className="text-sm font-bold text-ink-primary">Direktori Supplier</h3>
          </div>
          <div className="max-h-[480px] space-y-3 overflow-y-auto pr-1">
            {suppliers.length === 0 ? (
              <p className="py-8 text-center text-xs text-ink-muted">
                Belum ada supplier terdaftar.
              </p>
            ) : (
              suppliers.map((s) => (
                <div key={s.id} className="rounded-2xl border border-pastel-lilac bg-white/90 p-3.5">
                  <p className="text-xs font-bold text-ink-primary">{s.name}</p>
                  <p className="mt-0.5 text-[11px] text-ink-secondary">
                    PIC: {s.contactPerson} • Tempo {s.paymentTermsDays} Hari
                  </p>
                  <p className="mt-1 font-mono text-[10px] text-ink-muted">
                    WA: +{s.phoneWa} • {s.totalOrders} PO tercatat
                  </p>
                </div>
              ))
            )}
          </div>
        </motion.section>
      </div>

      {/* Modal Receive PO + Alokasi Landed Cost Proporsional */}
      <AnimatePresence>
        {receiveTarget && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-ink-primary/25 p-4 backdrop-blur-sm"
          >
            <motion.form
              onSubmit={(e) => void handleConfirmReceive(e)}
              variants={modalVariants}
              initial="hidden"
              animate="visible"
              exit="exit"
              className="glass-app-shell w-full max-w-lg space-y-4 p-6"
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Truck className="h-5 w-5 text-accent-violet" strokeWidth={1.75} />
                  <div>
                    <h3 className="text-base font-bold text-ink-primary">
                      Penerimaan Barang {receiveTarget.poNumber}
                    </h3>
                    <p className="text-xs text-ink-secondary">{receiveTarget.supplierName}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setReceiveTarget(null)}
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-white text-ink-secondary"
                >
                  <X className="h-4 w-4" strokeWidth={1.75} />
                </button>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-ink-secondary">
                  Biaya Landed Cost / Ongkir Kargo (Rp)
                </label>
                <input
                  type="number"
                  min={0}
                  value={landedCostInput}
                  onChange={(e) => setLandedCostInput(Number(e.target.value))}
                  className="h-11 w-full rounded-control border border-pastel-lavender bg-white px-3.5 text-sm font-bold tabular-nums focus:border-accent-violet focus:outline-none"
                />
              </div>

              <div className="rounded-2xl border border-pastel-lilac bg-white/90 p-3.5 space-y-2">
                <p className="text-[11px] font-bold text-ink-secondary">
                  Pratinjau Alokasi Landed Cost &amp; HPP Masuk per Satuan Dasar
                </p>
                {(() => {
                  const totalSub = receiveTarget.items.reduce(
                    (s, i) => s.plus(new Decimal(i.qtyOrdered).times(i.unitBuyPrice)),
                    new Decimal(0)
                  );
                  return receiveTarget.items.map((it) => {
                    const lineSub = new Decimal(it.qtyOrdered).times(it.unitBuyPrice);
                    const alloc = totalSub.gt(0)
                      ? new Decimal(landedCostInput).times(lineSub.div(totalSub))
                      : new Decimal(0);
                    const baseQty = new Decimal(it.qtyOrdered).times(it.conversionFactor);
                    const unitCostBase = baseQty.gt(0)
                      ? lineSub.plus(alloc).div(baseQty).toDecimalPlaces(0).toNumber()
                      : 0;
                    return (
                      <div key={it.sku} className="flex justify-between text-xs">
                        <span className="text-ink-primary">
                          {it.name} ({baseQty.toNumber()} base unit)
                        </span>
                        <span className="font-bold text-accent-violet tabular-nums">
                          {formatIDR(unitCostBase)} / unit
                        </span>
                      </div>
                    );
                  });
                })()}
              </div>

              <div className="rounded-xl bg-pastel-lilac/45 px-3.5 py-2.5 text-[11px] text-ink-secondary">
                Jurnal Otomatis: <strong>Dr 1201 Persediaan</strong> •{" "}
                <strong>
                  Cr {receiveTarget.paymentType === "credit" ? "2101 Hutang Usaha (AP)" : "1103 Rekening Bank"}
                </strong>
              </div>

              <button
                type="submit"
                disabled={busy}
                className="cta-pastel-gradient flex h-11 w-full items-center justify-center gap-2 rounded-control text-xs font-bold disabled:opacity-55"
              >
                <CheckCircle2 className="h-4 w-4" strokeWidth={2} />
                <span>{busy ? "Memproses RPC..." : "Konfirmasi Penerimaan & Update HPP"}</span>
              </button>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Modal Buat PO Baru */}
      <AnimatePresence>
        {createOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-ink-primary/25 p-4 backdrop-blur-sm"
          >
            <motion.form
              onSubmit={(e) => void handleCreatePo(e)}
              variants={modalVariants}
              initial="hidden"
              animate="visible"
              exit="exit"
              className="glass-app-shell w-full max-w-md space-y-3.5 p-6"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-base font-bold text-ink-primary">Buat Purchase Order Baru</h3>
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-white text-ink-secondary"
                >
                  <X className="h-4 w-4" strokeWidth={1.75} />
                </button>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-ink-secondary">Supplier</label>
                <select value={poSupplierId || suppliers[0]?.id || ""} onChange={(e) => setPoSupplierId(e.target.value)} className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs">
                  {suppliers.map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-ink-secondary">Metode Bayar</label>
                  <select value={poPaymentType} onChange={(e) => setPoPaymentType(e.target.value as "cash" | "credit")} className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs">
                    <option value="credit">Kredit (Hutang AP)</option>
                    <option value="cash">Tunai / Bank</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-ink-secondary">Item Persediaan</label>
                  <select value={poItemId || selectableProducts[0]?.id || ""} onChange={(e) => setPoItemId(e.target.value)} className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs">
                    {selectableProducts.map((i) => (
                      <option key={i.id} value={i.id}>{i.name}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-ink-secondary">Qty Beli</label>
                  <input type="number" min={1} value={poQty} onChange={(e) => setPoQty(Number(e.target.value))} className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-2.5 text-xs font-bold tabular-nums" />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-ink-secondary">Isi/Pack</label>
                  <input type="number" min={1} value={poConv} onChange={(e) => setPoConv(Number(e.target.value))} className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-2.5 text-xs font-bold tabular-nums" />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-ink-secondary">Harga/Pack</label>
                  <input type="number" min={0} value={poBuyPrice} onChange={(e) => setPoBuyPrice(Number(e.target.value))} className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-2.5 text-xs font-bold tabular-nums" />
                </div>
              </div>

              <button type="submit" disabled={busy} className="cta-pastel-gradient h-11 w-full rounded-control text-xs font-bold disabled:opacity-55">
                {busy ? "Menyimpan..." : "Terbitkan Purchase Order"}
              </button>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Modal Tambah Supplier */}
      <AnimatePresence>
        {supplierModalOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-ink-primary/25 p-4 backdrop-blur-sm"
          >
            <motion.form
              onSubmit={(e) => void handleCreateSupplier(e)}
              variants={modalVariants}
              initial="hidden"
              animate="visible"
              exit="exit"
              className="glass-app-shell w-full max-w-md space-y-3.5 p-6"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-base font-bold text-ink-primary">Tambah Supplier Baru</h3>
                <button
                  type="button"
                  onClick={() => setSupplierModalOpen(false)}
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-white text-ink-secondary"
                >
                  <X className="h-4 w-4" strokeWidth={1.75} />
                </button>
              </div>
              <input required value={supName} onChange={(e) => setSupName(e.target.value)} placeholder="Nama Perusahaan / Supplier" className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs" />
              <div className="grid grid-cols-2 gap-3">
                <input value={supPic} onChange={(e) => setSupPic(e.target.value)} placeholder="Nama Kontak PIC" className="h-10 rounded-control border border-pastel-lilac bg-white px-3 text-xs" />
                <input value={supWa} onChange={(e) => setSupWa(e.target.value)} placeholder="No. WhatsApp" className="h-10 rounded-control border border-pastel-lilac bg-white px-3 font-mono text-xs" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink-secondary">Termin Kredit (Hari)</label>
                <input type="number" min={0} max={365} value={supTerms} onChange={(e) => setSupTerms(Number(e.target.value))} className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs font-bold tabular-nums" />
              </div>
              <button type="submit" disabled={busy} className="cta-pastel-gradient h-11 w-full rounded-control text-xs font-bold disabled:opacity-55">
                {busy ? "Menyimpan..." : "Simpan Supplier"}
              </button>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
