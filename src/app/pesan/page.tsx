"use client";

import { useEffect, useState } from "react";
import { Minus, Plus, ShoppingBag } from "lucide-react";
import Decimal from "decimal.js";
import { apiFetch } from "@/lib/api/client";
import { formatIDR } from "@/lib/utils";
import type { Menu } from "@/lib/commerce";

const stages: Record<string, string> = {
  new: "Menunggu toko menerima pesanan",
  accepted: "Pesanan diterima",
  completed: "Transaksi tercatat",
  cancelled: "Pesanan dibatalkan",
};
export default function MenuPage() {
  const [menu, setMenu] = useState<Menu>();
  const [key, setKey] = useState("");
  const [qty, setQty] = useState<Record<string, number>>({});
  const [notice, setNotice] = useState("");
  const [ref, setRef] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const token = location.hash.slice(1);
    if (!/^[a-f0-9]{64}$/.test(token)) {
      setNotice("Pindai kembali kode QR dari toko.");
      return;
    }
    setKey(token);
    try {
      setRef(sessionStorage.getItem("order:" + token) ?? "");
    } catch {}
    void apiFetch<Menu>("/api/channel", {
      method: "POST",
      headers: { Authorization: "Bearer " + token },
      body: JSON.stringify({ channel: "menu" }),
    })
      .then(setMenu)
      .catch(() => setNotice("Menu tidak tersedia. Periksa kode atau koneksi."));
  }, []);
  useEffect(() => {
    if (!key || !ref || ["completed", "cancelled"].includes(status)) return;
    let stopped = false;
    const refresh = async () => {
      if (document.hidden) return;
      try {
        const order = await apiFetch<{ status: string }>("/api/channel", {
          method: "POST",
          headers: { Authorization: "Bearer " + key },
          body: JSON.stringify({ channel: "menu", reference: ref }),
        });
        if (!stopped) {
          setStatus(order.status);
          setNotice("");
        }
      } catch {
        if (!stopped) setNotice("Konfirmasi belum tersedia. Periksa ke kasir sebelum memesan ulang.");
      }
    };
    void refresh();
    const timer = setInterval(refresh, 10000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [key, ref, status]);

  const products = menu?.products ?? [];
  const total = products.reduce(
    (sum, p) => sum.plus(new Decimal(p.price).times(qty[p.id] ?? 0)),
    new Decimal(0),
  );
  const [pending, setPending] = useState("");
  async function send() {
    if (busy || ref) return;
    const reference = pending || crypto.randomUUID();
    const items = products.filter((p) => qty[p.id]).map((p) => ({ id: p.id, qty: qty[p.id] }));
    setBusy(true);
    setPending(reference);
    try {
      sessionStorage.setItem("order:" + key, reference);
    } catch {}
    try {
      const result = await apiFetch<{ status: string }>("/api/channel", {
        method: "POST",
        headers: { Authorization: "Bearer " + key },
        body: JSON.stringify({ channel: "menu", reference, items }),
      });

      setStatus(result.status);
      setRef(reference);
      setQty({});
      setPending("");
      setNotice("");
    } catch (err) {
      const rejected = (err as { status?: number }).status === 400;
      if (rejected) {
        try {
          sessionStorage.removeItem("order:" + key);
        } catch {}
        setPending("");
      }
      setNotice(
        rejected && err instanceof Error
          ? err.message
          : "Koneksi terputus. Ulangi pengiriman dengan nomor yang sama.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="mx-auto min-h-dvh max-w-xl px-4 py-7 text-ink-primary tabular-nums">
      <div className="mb-5 flex items-center gap-3">
        <span className="rounded-2xl bg-pastel-lavender p-3">
          <ShoppingBag strokeWidth={1.75} />
        </span>
        <div>
          <h1 className="break-words text-xl font-bold">{menu?.shop ?? "LumaPOS"}</h1>
          <p className="text-sm text-ink-secondary">{menu?.label ? "Meja " + menu.label : "Ambil di toko"}</p>
        </div>
      </div>
      {notice && (
        <p className="mb-3 rounded-xl bg-semantic-warnBg p-3 text-sm" role="alert">
          {notice}
        </p>
      )}
      {ref ? (
        <section className="bento-card p-6">
          <p className="text-sm">Nomor pesanan</p>
          <b className="text-3xl">{ref.slice(0, 8).toUpperCase()}</b>
          <p role="status" className="my-4">
            {stages[status] ?? "Memeriksa pesanan…"}
          </p>
          {["completed", "cancelled"].includes(status) ? (
            <button
              className="cta-pastel-gradient min-h-11 rounded-control px-4"
              onClick={() => {
                try {
                  sessionStorage.removeItem("order:" + key);
                } catch {}
                setStatus("");
                setRef("");
              }}
            >
              Pesan lagi
            </button>
          ) : (
            <p className="text-sm">
              Tunjukkan nomor ini kepada kasir. Bayar di toko setelah jumlahnya dikonfirmasi.
            </p>
          )}
          {!status && notice && (
            <button
              className="min-h-11 underline"
              onClick={() => {
                if (confirm("Kasir sudah memastikan pesanan ini tidak masuk?")) {
                  try {
                    sessionStorage.removeItem("order:" + key);
                  } catch {}
                  setRef("");
                  setNotice("");
                }
              }}
            >
              Kembali setelah cek ke kasir
            </button>
          )}
        </section>
      ) : (
        menu && (
          <>
            <h2 className="mb-3 font-bold">Pilih menu</h2>
            {!products.length && <p>Belum ada menu.</p>}
            <ul className="space-y-3">
              {products.map((p) => (
                <li key={p.id} className="bento-card flex flex-wrap items-center justify-between gap-2 p-4">
                  <div className="min-w-0 flex-1 break-words">
                    <b>{p.name}</b>
                    <p>{formatIDR(p.price)}</p>
                  </div>
                  {p.available ? (
                    <div className="flex items-center gap-2">
                      {[-1, 1].map((step) => (
                        <div key={step} className="flex items-center gap-2">
                          {step === 1 && <b>{qty[p.id] ?? 0}</b>}
                          <button
                            aria-label={(step === 1 ? "Tambah " : "Kurangi ") + p.name}
                            className="grid size-11 place-items-center rounded-full bg-pastel-lilac disabled:opacity-40"
                            disabled={busy || !!pending || (step < 0 ? !qty[p.id] : qty[p.id] >= 999)}
                            onClick={() => setQty((q) => ({ ...q, [p.id]: (q[p.id] ?? 0) + step }))}
                          >
                            {step === 1 ? (
                              <Plus strokeWidth={1.75} size={17} />
                            ) : (
                              <Minus strokeWidth={1.75} size={17} />
                            )}
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <span className="text-sm">Habis</span>
                  )}
                </li>
              ))}
            </ul>
            <footer className="sticky bottom-2 mt-4 space-y-2 rounded-2xl bg-white p-4 shadow-shell">
              <div className="flex justify-between">
                <span>Subtotal</span>
                <b>{formatIDR(total.toNumber())}</b>
              </div>
              <p className="text-xs text-ink-secondary">
                Harga akhir, pajak dan layanan dikonfirmasi di kasir.
              </p>
              <button
                disabled={busy || total.lte(0)}
                onClick={() => void send()}
                className="cta-pastel-gradient min-h-12 w-full rounded-control font-bold disabled:opacity-50"
              >
                {busy ? "Mengirim…" : pending ? "Coba kirim ulang" : "Kirim pesanan"}
              </button>
            </footer>
          </>
        )
      )}
    </main>
  );
}
