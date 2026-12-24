'use client';

import { use } from "react";
import { useQuery } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { AlertCircle, CheckCircle2, Clock, Printer, Star, Sparkles, XCircle } from "lucide-react";
import { lumaposApi } from "@/lib/api/client";
import { formatIDR, isDemoPreviewEnabled } from "@/lib/utils";
import { SILKY_EASE } from "@/lib/motion/presets";

export default function PublicReceiptPage({
  params,
}: {
  params: Promise<{ publicToken: string }>;
}) {
  const { publicToken } = use(params);
  const demoMode = isDemoPreviewEnabled();

  const receiptQuery = useQuery({
    queryKey: ["public-receipt", publicToken],
    queryFn: () => lumaposApi.getPublicReceipt(publicToken),
    enabled: !demoMode && Boolean(publicToken),
    retry: false,
  });

  if (!demoMode && receiptQuery.isLoading) {
    return (
      <main className="flex min-h-screen items-center justify-center p-4 sm:p-8">
        <div className="glass-app-shell w-full max-w-md space-y-4 p-6 sm:p-8">
          <div className="pastel-skeleton mx-auto h-12 w-12 rounded-2xl" />
          <div className="pastel-skeleton mx-auto h-5 w-48 rounded-lg" />
          <div className="pastel-skeleton h-28 w-full rounded-2xl" />
          <div className="pastel-skeleton h-32 w-full rounded-2xl" />
        </div>
      </main>
    );
  }

  if (!demoMode && (receiptQuery.isError || !receiptQuery.data)) {
    return (
      <main className="flex min-h-screen items-center justify-center p-4 sm:p-8">
        <div className="glass-app-shell w-full max-w-md p-8 text-center">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-semantic-downBg text-semantic-down">
            <AlertCircle className="h-6 w-6" strokeWidth={1.75} />
          </div>
          <h1 className="text-base font-bold text-ink-primary">Struk Digital Tidak Ditemukan</h1>
          <p className="mt-1 text-xs text-ink-secondary">
            Tautan struk tidak valid atau belum disinkronkan ke server.
          </p>
        </div>
      </main>
    );
  }

  const live = receiptQuery.data;
  const receipt = demoMode || !live
    ? {
        outletName: "LumaPOS — Cabang Pusat",
        outletAddress: "Jl. Lintas Timur No. 18, Talang Babat, Jambi",
        invoiceNumber: `INV-CBG1-${publicToken.slice(0, 6).toUpperCase()}`,
        date: "19 Des 2026 • 19:42 WIB",
        orderTypeLabel: "Kasir Rina",
        items: [
          { name: "Iced Matcha Oat Latte (Large)", qty: 2, lineTotal: 64000 },
          { name: "Butter Croissant Artisan", qty: 1, lineTotal: 24000 },
        ],
        subtotal: 88000,
        discount: 8800,
        serviceCharge: 0,
        tax: 7920,
        rounding: 0,
        paymentSurcharge: 0,
        netTotal: 87100,
        method: "QRIS",
        status: "completed",
        isKasbon: false,
        footer: "Terima kasih telah mendukung UMKM lokal!",
        reviewUrl: "",
      }
    : {
        outletName: live.outlet?.name ?? "LumaPOS",
        outletAddress: live.outlet?.address ?? "",
        invoiceNumber: live.invoice_number,
        date: new Date(live.created_at).toLocaleString("id-ID", {
          day: "2-digit",
          month: "short",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit",
        }),
        orderTypeLabel: live.order_type.toUpperCase(),
        items: (live.items ?? []).map((it) => ({
          name: it.variant ? `${it.name} (${it.variant})` : it.name,
          qty: Number(it.qty),
          lineTotal: Number(it.line_total),
        })),
        subtotal: Number(live.gross_amount),
        discount: Number(live.discount_amount),
        serviceCharge: Number(live.service_charge_amount ?? 0),
        tax: Number(live.tax_amount),
        rounding: Number((live as { rounding_amount?: number | string }).rounding_amount ?? 0),
        paymentSurcharge: Number(live.payment_surcharge_amount ?? 0),
        netTotal: Number(live.net_amount),
        method:
          (live.payments ?? []).length > 0
            ? (live.payments ?? []).map((p) => p.method.toUpperCase()).join(" + ")
            : "CASH",
        status: String((live as { status?: string }).status ?? "completed"),
        isKasbon: (live.payments ?? []).some((p) => p.method.toLowerCase() === "kasbon"),
        footer: live.outlet?.footer ?? "Terima kasih telah berbelanja!",
        reviewUrl: live.outlet?.google_review_url || "",
      };

  return (
    <main className="flex min-h-screen items-center justify-center p-4 sm:p-8">
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.34, ease: SILKY_EASE }}
        className="glass-app-shell w-full max-w-md p-6 sm:p-8"
      >
        <div id="thermal-receipt-print">
          <div className="text-center">
            <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-pastel-lilac text-accent-violet">
              <Sparkles className="h-6 w-6" strokeWidth={1.75} />
            </div>
            <h1 className="text-lg font-bold text-ink-primary">{receipt.outletName}</h1>
            {receipt.outletAddress && (
              <p className="mt-0.5 text-xs text-ink-secondary">{receipt.outletAddress}</p>
            )}
            {receipt.status === "voided" ? (
              <div className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-semantic-downBg px-3 py-1 text-xs font-bold text-semantic-down">
                <XCircle className="h-3.5 w-3.5" strokeWidth={2} />
                <span>Transaksi Dibatalkan (VOID)</span>
              </div>
            ) : receipt.isKasbon ? (
              <div className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-semantic-warnBg px-3 py-1 text-xs font-bold text-semantic-warn">
                <Clock className="h-3.5 w-3.5" strokeWidth={2} />
                <span>Belum Lunas — Piutang ({receipt.method})</span>
              </div>
            ) : (
              <div className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-semantic-upBg px-3 py-1 text-xs font-bold text-semantic-up">
                <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={2} />
                <span>Pembayaran Lunas ({receipt.method})</span>
              </div>
            )}
          </div>

          <div className="my-5 space-y-1 border-y border-dashed border-pastel-lavender py-3 text-xs text-ink-secondary">
            <div className="flex justify-between">
              <span>No. Faktur</span>
              <span className="font-mono font-bold text-ink-primary">{receipt.invoiceNumber}</span>
            </div>
            <div className="flex justify-between">
              <span>Waktu</span>
              <span>{receipt.date}</span>
            </div>
            <div className="flex justify-between">
              <span>{demoMode ? "Kasir" : "Tipe"}</span>
              <span>{receipt.orderTypeLabel}</span>
            </div>
          </div>

          <div className="space-y-2.5 text-xs">
            {receipt.items.map((it, idx) => (
              <div key={idx} className="flex justify-between gap-2">
                <div>
                  <p className="font-semibold text-ink-primary">{it.name}</p>
                  <p className="text-[11px] text-ink-muted tabular-nums">{it.qty}x</p>
                </div>
                <span className="font-bold text-ink-primary tabular-nums">
                  {formatIDR(it.lineTotal)}
                </span>
              </div>
            ))}
          </div>

          <div className="my-5 space-y-1.5 border-t border-dashed border-pastel-lavender pt-3.5 text-xs">
            <div className="flex justify-between text-ink-secondary">
              <span>Subtotal</span>
              <span className="tabular-nums">{formatIDR(receipt.subtotal)}</span>
            </div>
            {receipt.discount > 0 && (
              <div className="flex justify-between text-semantic-up">
                <span>Diskon</span>
                <span className="tabular-nums">-{formatIDR(receipt.discount)}</span>
              </div>
            )}
            {receipt.serviceCharge > 0 && (
              <div className="flex justify-between text-ink-secondary">
                <span>Service Charge</span>
                <span className="tabular-nums">{formatIDR(receipt.serviceCharge)}</span>
              </div>
            )}
            <div className="flex justify-between text-ink-secondary">
              <span>Pajak</span>
              <span className="tabular-nums">{formatIDR(receipt.tax)}</span>
            </div>
            {receipt.rounding !== 0 && (
              <div className="flex justify-between text-ink-muted">
                <span>Pembulatan</span>
                <span className="tabular-nums">{formatIDR(receipt.rounding)}</span>
              </div>
            )}
            {receipt.paymentSurcharge > 0 && (
              <div className="flex justify-between text-ink-secondary">
                <span>Biaya Admin QRIS / EDC</span>
                <span className="tabular-nums">{formatIDR(receipt.paymentSurcharge)}</span>
              </div>
            )}
            <div className="flex justify-between pt-2 text-base font-bold text-ink-primary">
              <span>{receipt.isKasbon ? "Total Tagihan" : "Total Dibayar"}</span>
              <span className="tabular-nums">{formatIDR(receipt.netTotal)}</span>
            </div>
          </div>

          <p className="text-center text-xs text-ink-secondary">{receipt.footer}</p>
        </div>

        <div className={`mt-6 grid gap-3 ${receipt.reviewUrl ? "grid-cols-2" : "grid-cols-1"}`}>
          <button
            onClick={() => window.print()}
            className="flex h-11 items-center justify-center gap-2 rounded-control border border-pastel-lavender bg-white text-xs font-semibold text-ink-primary"
          >
            <Printer className="h-4 w-4 text-accent-violet" strokeWidth={1.75} />
            <span>Simpan / Cetak</span>
          </button>
          {receipt.reviewUrl && (
            <a
              href={receipt.reviewUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="cta-pastel-gradient flex h-11 items-center justify-center gap-2 rounded-control text-xs font-bold"
            >
              <Star className="h-4 w-4" strokeWidth={2} />
              <span>Beri Ulasan</span>
            </a>
          )}
        </div>
      </motion.div>
    </main>
  );
}
