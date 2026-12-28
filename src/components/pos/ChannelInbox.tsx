"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { QRCodeSVG } from "qrcode.react";
import { QrCode, RefreshCw } from "lucide-react";
import { apiFetch } from "@/lib/api/client";
import { channels, channelNames, type Inbox, type Channel } from "@/lib/commerce";
import { formatIDR } from "@/lib/utils";

const button =
  "min-h-11 rounded-control border border-ink-primary/10 bg-white px-4 text-sm font-semibold disabled:opacity-50";
const states: Record<string, string> = {
  new: "Baru",
  accepted: "Diterima",
  cancelled: "Dibatalkan",
  completed: "Selesai",
};

export function ChannelInbox({
  outletId,
  scope,
  manage = false,
}: {
  outletId: string;
  scope: string;
  manage?: boolean;
}) {
  const cache = useQueryClient();
  const [channel, setChannel] = useState<Channel>("menu");
  const [label, setLabel] = useState("");
  const [access, setAccess] = useState<{ url: string; menu: boolean }>();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<Record<string, string>>({});
  const query = useQuery({
    queryKey: ["channel-inbox", scope, outletId, manage],
    queryFn: () => apiFetch<Inbox>("/api/commerce?outletId=" + outletId),
    refetchInterval: 10000,
  });
  const data = query.data;

  async function send(action: string, fields: Record<string, unknown>) {
    if (busy) return;
    setBusy(true);
    setMessage("");
    try {
      const result = await apiFetch<{ key?: string; invoice?: string }>("/api/commerce", {
        method: "POST",
        body: JSON.stringify({ action, outletId, ...fields }),
      });
      if (result.key) {
        const menu = fields.channel === "menu";
        setAccess({ menu, url: menu ? location.origin + "/pesan#" + result.key : result.key });
        setLabel("");
      }
      if (action === "disconnect") setAccess(undefined);
      if (action === "complete") {
        setMessage(result.invoice ? "Nota " + result.invoice + " tercatat." : "Pesanan sudah tercatat.");
        void cache.invalidateQueries({
          predicate: (q) => /^(pos-|owner-|insights)/.test(String(q.queryKey[0])),
        });
      }
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Periksa koneksi dan status pesanan.");
    } finally {
      await query.refetch();
      setBusy(false);
    }
  }

  return (
    <section className="space-y-4 text-sm tabular-nums">
      {manage && (
        <div className="bento-card space-y-3 p-5">
          <h2 className="flex items-center gap-2 text-lg font-bold">
            <QrCode strokeWidth={1.75} /> Hubungkan kanal
          </h2>
          <div className="flex flex-wrap gap-2">
            <select
              className={button}
              aria-label="Kanal"
              disabled={busy}
              value={channel}
              onChange={(e) => setChannel(e.target.value as Channel)}
            >
              {channels.map((c) => (
                <option key={c} value={c}>
                  {channelNames[c]}
                </option>
              ))}
            </select>
            {channel === "menu" && (
              <input
                className={button + " min-w-0 flex-1"}
                aria-label="Nomor meja"
                placeholder="Nomor meja atau kosong untuk ambil di toko"
                maxLength={40}
                value={label}
                onChange={(e) => setLabel(e.target.value)}
              />
            )}
            <button
              className={button + " cta-pastel-gradient"}
              disabled={busy || !!access}
              onClick={() => void send("connect", { channel, label })}
            >
              {channel === "menu" ? "Buat QR" : "Buat kunci"}
            </button>
          </div>
          <p className="text-ink-secondary">
            {channel === "menu"
              ? "Pelanggan bisa memesan dari ponsel dan membayar tunai di kasir."
              : "Perlu penghubung API mitra. Membuat kunci belum mengaktifkan sinkronisasi."}
          </p>
          {access && (
            <div className="space-y-3 rounded-2xl bg-pastel-lilac/40 p-4">
              <p>
                {access.menu
                  ? "Simpan QR untuk dipasang di toko."
                  : "Rahasiakan kunci ini dan berikan hanya ke penghubung resmi Anda."}{" "}
                Hanya ditampilkan sekali.
              </p>
              {access.menu && (
                <QRCodeSVG
                  id="shop-menu-code"
                  value={access.url}
                  marginSize={4}
                  size={208}
                  title="Pindai untuk memesan"
                />
              )}
              <input
                aria-label={access.menu ? "Tautan menu" : "Kunci kanal"}
                className="min-h-11 w-full rounded-control px-3 font-mono"
                readOnly
                value={access.url}
                onFocus={(e) => e.target.select()}
              />
              <div className="flex flex-wrap gap-2">
                {access.menu && (
                  <button
                    className={button}
                    onClick={() => {
                      const svg = document.getElementById("shop-menu-code");
                      if (!svg) return;
                      const file = URL.createObjectURL(
                        new Blob([new XMLSerializer().serializeToString(svg)], { type: "image/svg+xml" }),
                      );
                      const link = document.createElement("a");
                      link.href = file;
                      link.download = "menu.svg";
                      link.click();
                      setTimeout(() => URL.revokeObjectURL(file), 1000);
                    }}
                  >
                    Unduh QR
                  </button>
                )}
                <button className={button} onClick={() => setAccess(undefined)}>
                  Sudah disimpan
                </button>
              </div>
            </div>
          )}
          {data?.links.map((l) => (
            <div className="flex items-center justify-between gap-2 border-t pt-2" key={l.id}>
              <span className="break-all">
                {channelNames[l.channel]} {l.label && "· Meja " + l.label}
              </span>
              <button
                className={button}
                disabled={busy}
                onClick={() => {
                  if (confirm("Cabut akses ini? Tautan atau kunci lama akan berhenti berfungsi."))
                    void send("disconnect", { id: l.id });
                }}
              >
                Cabut
              </button>
            </div>
          ))}
        </div>
      )}
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-bold">Antrean pesanan</h2>
        <button
          className={button + " flex items-center gap-2"}
          onClick={() => void query.refetch()}
          disabled={query.isFetching}
        >
          <RefreshCw size={16} strokeWidth={1.75} />
          Perbarui
        </button>
      </div>
      <p className="text-ink-secondary">
        Cek stok dan pembayaran sebelum menyelesaikan pesanan. Nota dan stok diperbarui saat transaksi selesai.
      </p>
      {message && (
        <p role="status" className="rounded-xl bg-pastel-lilac p-3">
          {message}
        </p>
      )}
      {query.isError && <p role="alert">Gagal memuat antrean. Periksa koneksi.</p>}
      {!data ? (
        query.isLoading && <p>Memuat pesanan…</p>
      ) : !data.tickets.length ? (
        <p className="bento-card p-6">Belum ada pesanan masuk.</p>
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          {data.tickets.map((t) => {
            const accounts = data.accounts.filter(
              (a) => t.channel !== "menu" || a.account_type === "cash_drawer",
            );
            const account = accounts.find(
              (a) => a.id === (selected[t.id] ?? (accounts.length === 1 ? accounts[0].id : "")),
            );
            return (
              <article key={t.id} className="bento-card min-w-0 space-y-3 p-5">
                <div className="flex flex-wrap justify-between gap-2 font-bold">
                  <span className="break-all">
                    {channelNames[t.channel]} {t.label && "· Meja " + t.label} ·{" "}
                    {t.channel === "menu" ? t.external_id.slice(0, 8).toUpperCase() : t.external_id}
                  </span>
                  <span className="rounded-full bg-pastel-lilac px-3 py-1 text-xs">{states[t.state]}</span>
                </div>
                <p className="text-xs text-ink-secondary">
                  {new Date(t.created_at).toLocaleString("id-ID")} {t.invoice_number}
                </p>
                <ul>
                  {t.items.map((i) => (
                    <li className="break-words" key={i.variant_id ?? i.product_id}>
                      {i.qty} × {i.name}
                    </li>
                  ))}
                </ul>
                <p className="border-t pt-2 text-lg font-bold">{formatIDR(Number(t.total))}</p>
                {t.state === "accepted" &&
                  (!data.shift ? (
                    <p>Buka shift kasir untuk menyelesaikan pesanan.</p>
                  ) : (
                    <select
                      aria-label="Rekening penerimaan"
                      className={button + " w-full"}
                      value={account?.id ?? ""}
                      onChange={(e) => setSelected({ ...selected, [t.id]: e.target.value })}
                    >
                      <option value="">Pilih rekening penerimaan</option>
                      {accounts.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name}
                        </option>
                      ))}
                    </select>
                  ))}
                {["new", "accepted"].includes(t.state) && (
                  <div className="flex flex-wrap gap-2">
                    <button
                      className={button}
                      disabled={busy}
                      onClick={() => {
                        if (confirm("Batalkan pesanan ini?")) void send("cancel", { id: t.id });
                      }}
                    >
                      Batalkan
                    </button>
                    {t.state === "new" ? (
                      <button
                        className={button + " cta-pastel-gradient"}
                        disabled={busy}
                        onClick={() => void send("accept", { id: t.id })}
                      >
                        Terima
                      </button>
                    ) : (
                      <button
                        className={button + " cta-pastel-gradient"}
                        disabled={busy || !account || !data.shift}
                        onClick={() => {
                          if (
                            account &&
                            confirm(
                              "Pembayaran " +
                                formatIDR(Number(t.total)) +
                                " sudah terverifikasi di " +
                                account.name +
                                "? Stok akan berkurang.",
                            )
                          ) {
                            void send("complete", {
                              id: t.id,
                              accountId: account.id,
                              total: Number(t.total),
                              shiftId: data.shift,
                              confirm: true,
                            });
                          }
                        }}
                      >
                        Catat pembayaran
                      </button>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
