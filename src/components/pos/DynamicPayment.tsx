"use client";

import { useEffect, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api/client";
import { formatIDR } from "@/lib/utils";

type Payment = {
  id: string;
  amount: string;
  image: string | null;
  invoice?: string;
  delayed?: boolean;
  state: "creating" | "pending" | "settled" | "failed" | "review";
};
type Gateway = { enabled: boolean; sandbox?: boolean; payment?: Payment | null };
const messages = {
  creating: "Memeriksa pembuatan kode",
  pending: "Menunggu pembayaran",
  settled: "Pembayaran terverifikasi",
  failed: "Pembayaran tidak berhasil",
  review: "Perlu pemeriksaan pemilik",
};

export function useDynamicPayment(outletId: string | null, scope: string, enabled: boolean) {
  const cache = useQueryClient();
  const key = "lumapos:charge:" + scope + ":" + outletId;
  const queryKey = ["pos-gateway", key];
  const post = (body: object, signal?: AbortSignal) =>
    apiFetch<Gateway>("/api/pos/gateway", {
      method: "POST",
      body: JSON.stringify({ ...body, outletId }),
      signal,
    });
  const query = useQuery({
    queryKey,
    enabled: !!outletId && enabled,
    queryFn: async ({ signal }) => {
      let id: string | null = null;
      try {
        id = localStorage.getItem(key);
      } catch {}
      const current = await post({ id }, signal);
      if (!id && current.payment) {
        try {
          localStorage.setItem(key, current.payment.id);
        } catch {}
      }
      if (id && current.enabled && !current.payment) {
        const active = await post({}, signal);
        if (active.payment) localStorage.setItem(key, active.payment.id);
        else localStorage.removeItem(key);
        return active;
      }
      return current;
    },
    refetchInterval: ({ state }) => {
      const payment = state.data?.payment;
      if (!payment || ["failed", "settled"].includes(payment.state)) return false;
      return payment.state === "review" ? 30000 : 6000;
    },
    retry: 1,
  });
  async function charge(payload: Record<string, unknown>) {
    await cache.cancelQueries({ queryKey });
    const id = String(payload.idempotency_key);
    try {
      localStorage.setItem(key, id);
    } catch {
      throw new Error("Izinkan penyimpanan agar status pembayaran bisa dipulihkan.");
    }
    try {
      const current = await post({ action: "charge", payload });
      if (!current.payment) throw new Error("QRIS dinamis tidak aktif.");
      cache.setQueryData(queryKey, current);
    } catch (error) {
      const status = (error as { status?: number }).status;
      if (status && status < 500) {
        localStorage.removeItem(key);
        await query.refetch();
        throw error;
      }
      cache.setQueryData(queryKey, {
        ...query.data,
        payment: {
          id,
          amount: String((payload.payments as { amount: number }[])[0].amount),
          delayed: true,
          state: "creating",
          image: null,
        },
      });
    }
  }
  function dismiss() {
    localStorage.removeItem(key);
    cache.setQueryData(queryKey, { ...query.data, payment: null });
  }
  return {
    data: enabled ? query.data : undefined,
    charge,
    dismiss,
    refresh: query.refetch,
    busy: query.isFetching,
    error: query.isError,
  };
}

export function DynamicPayment({
  gateway,
  finish,
}: {
  gateway: ReturnType<typeof useDynamicPayment>;
  finish: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const payment = gateway.data?.payment;
  useEffect(() => {
    if (payment) dialog.current?.showModal();
    else dialog.current?.close();
  }, [payment]);
  if (!payment) return null;
  return (
    <dialog
      ref={dialog}
      aria-labelledby="payment-title"
      onCancel={(e) => e.preventDefault()}
      className="m-auto w-[min(92vw,24rem)] rounded-3xl p-6 text-center tabular-nums text-ink-primary backdrop:bg-black/50"
    >
      {payment && (
        <div className="space-y-4">
          {gateway.data?.sandbox && <strong>MODE UJI · Jangan terima uang asli</strong>}
          <h2 id="payment-title" role="status" className="font-bold">
            {messages[payment.state]}
          </h2>
          <b className="block text-2xl tabular-nums">{formatIDR(Number(payment.amount))}</b>
          {payment.image && !payment.delayed && !gateway.error && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={payment.image}
              referrerPolicy="no-referrer"
              width={250}
              height={250}
              className="mx-auto"
              alt="QRIS dinamis untuk tagihan ini"
            />
          )}
          <p className="break-all text-xs">{payment.invoice ?? payment.id}</p>
          {["settled", "failed"].includes(payment.state) ? (
            <>
              {payment.state === "settled" && <p>Nota tersedia di Riwayat.</p>}
              <button
                className="cta-pastel-gradient min-h-11 w-full rounded-control font-bold"
                onClick={() => {
                  if (payment.state === "settled") finish();
                  gateway.dismiss();
                }}
              >
                {payment.state === "settled" ? "Selesai" : "Kembali ke pembayaran"}
              </button>
            </>
          ) : (
            <>
              <p className="text-sm">
                {(gateway.error || payment.delayed) && "Status belum dapat diperbarui. "}Jangan tagih ulang.
                Jika status tertunda, cocokkan referensi di dasbor penyedia.
              </p>
              <button
                disabled={gateway.busy}
                className="min-h-11 rounded-control border px-4"
                onClick={() => void gateway.refresh()}
              >
                Periksa status
              </button>
            </>
          )}
        </div>
      )}
    </dialog>
  );
}
