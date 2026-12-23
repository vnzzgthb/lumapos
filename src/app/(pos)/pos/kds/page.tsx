'use client';

import { useEffect, useMemo, useState } from "react";
import { motion } from "framer-motion";
import { ChefHat, Clock, CheckCircle2, ArrowRight, AlertCircle } from "lucide-react";
import { useAdminStore, type KdsTicket } from "@/stores/useAdminStore";
import { lumaposApi } from "@/lib/api/client";
import { usePosLiveData } from "@/hooks/usePosLiveData";
import { bentoCardVariants, bentoContainerVariants } from "@/lib/motion/presets";

type KdsStation = KdsTicket["station"];
type LiveKdsTicket = KdsTicket & { stations: KdsStation[] };

export default function PosKdsPage() {
  const { demoMode, ops, invalidatePos } = usePosLiveData();
  const { kdsTickets: demoTickets, advanceKdsTicket } = useAdminStore();
  const [stationFilter, setStationFilter] = useState<"Semua" | "Bar" | "Dapur">("Semua");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());

  // Timer "x mnt lalu" tetap berjalan walau tidak ada refetch data
  useEffect(() => {
    const id = window.setInterval(() => setNowTick(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  const tickets: LiveKdsTicket[] = useMemo(() => {
    if (demoMode) return demoTickets.map((t) => ({ ...t, stations: [t.station] }));
    const isKitchenChannel = (t: string) =>
      ["dine_in", "takeaway", "ojol", "delivery"].includes(t);
    return (ops?.orders ?? [])
      .filter((o) => o.status === "completed")
      .map((o) => {
        const kdsItems = o.items.filter((it) => {
          const st = it.kitchen_station?.toLowerCase();
          if (st === "none") return false;
          if (st === "kitchen" || st === "bar") return true;
          return isKitchenChannel(o.order_type);
        });
        if (kdsItems.length === 0) return null;
        const hasBar = kdsItems.some((it) => it.kitchen_station?.toLowerCase() === "bar");
        const hasKitchen = kdsItems.some((it) => it.kitchen_station?.toLowerCase() !== "bar");
        const stations: KdsStation[] = [...(hasBar ? ["Bar" as const] : []), ...(hasKitchen ? ["Dapur" as const] : [])];
        const mins = Math.max(
          0,
          Math.floor((nowTick - new Date(o.created_at).getTime()) / 60_000)
        );
        return {
          id: o.id,
          invoiceNumber: o.invoice_number,
          tableOrChannel: o.table_number ? `Meja ${o.table_number}` : o.order_type.toUpperCase(),
          station: hasBar && !hasKitchen ? "Bar" : "Dapur",
          stations,
          items: kdsItems.map((it) => {
            const suffix = [it.variant, it.unit_short].filter(Boolean).join(" • ");
            return {
              name: suffix ? `${it.name} (${suffix})` : it.name,
              qty: Number(it.qty),
              notes: it.kitchen_notes ?? undefined,
            };
          }),
          status: o.kds_status ?? "queued",
          minutesAgo: mins,
        } as LiveKdsTicket;
      })
      .filter((t): t is LiveKdsTicket => t !== null);
  }, [demoMode, demoTickets, ops?.orders, nowTick]);

  // Tiket campuran Bar + Dapur tampil di kedua filter
  const visible = tickets.filter(
    (t) => t.status !== "served" && (stationFilter === "Semua" || t.stations.includes(stationFilter))
  );

  const nextAction: Record<KdsTicket["status"], { next: KdsTicket["status"]; label: string } | null> = {
    queued: { next: "preparing", label: "Mulai Siapkan" },
    preparing: { next: "ready", label: "Siap Saji" },
    ready: { next: "served", label: "Selesai Diantar" },
    served: null,
  };

  const handleAdvance = async (ticketId: string, nextStatus: KdsTicket["status"]) => {
    setErrorMsg(null);
    if (demoMode) {
      advanceKdsTicket(ticketId, nextStatus);
      return;
    }
    if (busyId) return;
    setBusyId(ticketId);
    try {
      await lumaposApi.patchPosOperations({
        action: "update_kds_status",
        orderId: ticketId,
        kdsStatus: nextStatus,
      });
      invalidatePos();
    } catch (err) {
      setErrorMsg((err as Error).message || "Gagal memperbarui status KDS.");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <motion.div
      variants={bentoContainerVariants}
      initial="hidden"
      animate="visible"
      className="flex flex-1 flex-col gap-5 p-4 sm:p-6 overflow-y-auto"
    >
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-pastel-lilac text-accent-violet">
            <ChefHat className="h-5 w-5" strokeWidth={1.75} />
          </span>
          <div>
            <h1 className="text-xl font-bold tracking-tight text-ink-primary">
              Kitchen Display System (KDS Live)
            </h1>
            <p className="text-xs text-ink-secondary">
              Antrean pesanan Bar &amp; Dapur real-time dari terminal kasir
            </p>
          </div>
        </div>

        <div className="flex gap-2">
          {(["Semua", "Bar", "Dapur"] as const).map((s) => (
            <button
              key={s}
              onClick={() => setStationFilter(s)}
              className={`rounded-full px-4 py-1.5 text-xs font-semibold transition ${
                stationFilter === s
                  ? "border border-pastel-lavender bg-pastel-lilac text-accent-violet"
                  : "bg-white/80 text-ink-secondary"
              }`}
            >
              {s}
            </button>
          ))}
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

      {visible.length === 0 ? (
        <div className="bento-card flex flex-1 flex-col items-center justify-center p-12 text-center">
          <CheckCircle2 className="mb-2 h-10 w-10 text-semantic-up" strokeWidth={1.5} />
          <p className="text-sm font-bold text-ink-primary">Semua Pesanan Sudah Disajikan</p>
          <p className="mt-1 text-xs text-ink-secondary">Tiket pesanan baru dari POS akan muncul otomatis di sini.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {visible.map((ticket) => {
            const action = nextAction[ticket.status];
            return (
              <motion.div
                key={ticket.id}
                layout
                variants={bentoCardVariants}
                className="bento-card flex flex-col justify-between gap-4 p-5"
              >
                <div>
                  <div className="flex items-center justify-between border-b border-pastel-lilac pb-3">
                    <div>
                      <span className="font-mono text-xs font-bold text-accent-violet">
                        {ticket.invoiceNumber}
                      </span>
                      <p className="text-sm font-bold text-ink-primary">{ticket.tableOrChannel}</p>
                    </div>
                    <div className="text-right">
                      <span className="rounded-full bg-pastel-periwinkle/35 px-2.5 py-0.5 text-[10px] font-bold text-accent-periwinkle">
                        {ticket.stations.join(" + ")}
                      </span>
                      <p className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-semantic-warn tabular-nums">
                        <Clock className="h-3 w-3" strokeWidth={2} />
                        {ticket.minutesAgo} mnt lalu
                      </p>
                    </div>
                  </div>

                  <div className="mt-3 space-y-2">
                    {ticket.items.map((it, i) => (
                      <div key={i} className="rounded-xl bg-pastel-lilac/35 px-3 py-2">
                        <p className="text-xs font-bold text-ink-primary">
                          {it.qty}x {it.name}
                        </p>
                        {it.notes && (
                          <p className="mt-0.5 text-[11px] font-medium text-semantic-warn">
                            Catatan: {it.notes}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                </div>

                {action && (
                  <button
                    onClick={() => void handleAdvance(ticket.id, action.next)}
                    disabled={busyId === ticket.id}
                    className={`flex h-11 w-full items-center justify-center gap-2 rounded-control text-xs font-bold transition disabled:opacity-55 ${
                      ticket.status === "ready"
                        ? "bg-semantic-upBg text-semantic-up hover:brightness-95"
                        : "cta-pastel-gradient"
                    }`}
                  >
                    <span>{busyId === ticket.id ? "Memproses..." : action.label}</span>
                    <ArrowRight className="h-4 w-4" strokeWidth={2} />
                  </button>
                )}
              </motion.div>
            );
          })}
        </div>
      )}
    </motion.div>
  );
}
