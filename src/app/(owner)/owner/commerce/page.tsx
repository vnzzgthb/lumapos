"use client";

import { NativeQrisPanel } from "@/components/owner/NativeQrisPanel";
import { useActiveOutlets } from "@/components/owner/FilterScope";
import Link from "next/link";
import { useAdminStore } from "@/stores/useAdminStore";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Boxes, HeartHandshake, NotebookTabs, QrCode, Store } from "lucide-react";
import { ChannelInbox } from "@/components/pos/ChannelInbox";
import { useOwnerFilterStore, useOwnerSession } from "@/hooks/useOwnerLiveData";
import { apiFetch } from "@/lib/api/client";
import { formatIDR } from "@/lib/utils";

type Summary = {
  journals: number;
  debit: string;
  credit: string;
  profit: string;
  exceptions: number;
  shifts: number;
  past: boolean;
  closed: boolean;
};
type Insights = {
  branches: { name: string; sales: number; total: string; gross_profit: string; members: number }[];
  stock: {
    branch: string;
    product: string;
    qty: string;
    sold: string;
    days: string | null;
    restock: string;
  }[];
  members: { name: string; points: string; visits: number; inactive: number }[];
  summary: Summary | null;
};
const heading = "flex items-center gap-2 text-base font-bold";
const row = "flex flex-wrap items-center justify-between gap-2 border-t border-ink-primary/10 py-3";
const numeric = (value: string) => Number(value).toLocaleString("id-ID");
const money = (value: string) => formatIDR(Number(value));

function Closing({ summary: s, month, refresh }: { summary: Summary; month: string; refresh: () => void }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const title = s.closed ? "Buka kembali" : "Tutup buku";
  async function save() {
    if (!confirm(title + " bulan " + month + " untuk semua cabang?")) return;
    setBusy(true);
    try {
      await apiFetch("/api/owner/insights", {
        method: "POST",
        body: JSON.stringify({
          month,
          action: s.closed ? "reopen" : "close",
          reason,
          confirm: true,
          debit: s.debit,
          journals: s.journals,
        }),
      });
      setReason("");
      setNotice("Status buku diperbarui dan dicatat di riwayat audit.");
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Periksa status buku.");
    } finally {
      refresh();
      setBusy(false);
    }
  }
  const locked = !s.past || (!s.closed && (!!s.exceptions || !!s.shifts || !s.journals));
  return (
    <section className="bento-card space-y-3 p-5">
      <h2 className={heading}>
        <NotebookTabs strokeWidth={1.75} />
        Buku {month} · {s.closed ? "Terkunci" : "Terbuka"}
      </h2>
      <p>
        Periode mengikuti bulan tanggal awal filter, dalam WIB. Menutup buku mengunci jurnal seluruh cabang.
      </p>
      <div className="grid grid-cols-2 gap-3 rounded-2xl bg-pastel-lilac/40 p-4 lg:grid-cols-4">
        {[
          ["Jurnal", s.journals],
          ["Debit", money(s.debit)],
          ["Kredit", money(s.credit)],
          ["Laba bersih", money(s.profit)],
        ].map(([label, value]) => (
          <p key={label}>
            {label}
            <strong className="block">{value}</strong>
          </p>
        ))}
      </div>
      {locked ? (
        <p>
          {!s.past
            ? "Pilih bulan yang sudah berakhir untuk menutup buku."
            : !s.journals
              ? "Belum ada jurnal."
              : `Periksa ${s.exceptions} jurnal bermasalah dan ${s.shifts} shift terbuka.`}
        </p>
      ) : (
        <div className="flex flex-wrap gap-2">
          <input
            className="min-h-11 min-w-0 flex-1 rounded-control border px-3"
            aria-label="Alasan perubahan periode"
            maxLength={240}
            placeholder="Alasan untuk catatan audit"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <button
            className="cta-pastel-gradient min-h-11 rounded-control px-4 font-bold disabled:opacity-50"
            disabled={busy || reason.trim().length < 5}
            onClick={() => void save()}
          >
            {title}
          </button>
        </div>
      )}
      {notice && <p role="status">{notice}</p>}
    </section>
  );
}

function Preview() {
  const { outlets, customers } = useAdminStore();
  return (
    <section className="bento-card space-y-3 p-5 tabular-nums">
      <h1 className="text-xl font-bold">Contoh rekomendasi toko</h1>
      <p>
        {outlets
          .filter((o) => o.isActive)
          .map((o) => o.name)
          .join(" · ")}
      </p>
      <h2 className={heading}>Ajak pelanggan kembali</h2>
      {customers
        .filter((c) => c.rfmSegment === "at_risk")
        .map((c) => (
          <p key={c.id}>
            {c.name} · {c.pointsBalance} poin · Terakhir belanja {c.lastVisit}
          </p>
        ))}
      <p>Masuk ke usaha Anda untuk melihat penjualan, membuat kode QR dan menutup buku.</p>
    </section>
  );
}

export default function CommercePage() {
  const { me, demoMode } = useOwnerSession();
  const outlets = useActiveOutlets();
  const { selectedOutletId: outletId, setSelectedOutletId, startDate } = useOwnerFilterStore();
  const scope = me?.businessId + ":" + me?.userId;
  const month = startDate.slice(0, 7);
  const owner = me?.role === "owner";
  const query = useQuery({
    queryKey: ["insights", scope, outletId, month],
    queryFn: () => apiFetch<Insights>("/api/owner/insights?month=" + month + "&outletId=" + outletId),
    enabled: !!me && !demoMode && !!month && (owner || me.role === "co_owner_finance"),
  });
  const data = query.data;
  if (demoMode) return <Preview />;
  return (
    <div className="space-y-4 text-sm tabular-nums [overflow-wrap:anywhere]">
      {owner && (
        <div id="kanal" className="scroll-mt-4 space-y-3">
          {outletId ? (
            <>
              <nav aria-label="Pintasan bisnis" className="flex flex-wrap gap-x-5 font-semibold">
                <a href="#kinerja" className="py-3 underline">
                  Kinerja cabang
                </a>
                <a href="#pesanan" className="py-3 underline">
                  Menu QR & pesanan
                </a>
              </nav>
              <NativeQrisPanel key={"qris:" + scope + outletId} scope={scope} outletId={outletId} />
            </>
          ) : (
            <section className="bento-card flex flex-wrap items-center gap-4 p-5">
              <div className="min-w-0 flex-1 basis-72 space-y-2">
                <h2 className={heading}>
                  <QrCode size={22} strokeWidth={1.75} /> Pengaturan QRIS toko
                </h2>
                <p>
                  Pilih cabang untuk mengatur QRIS statis atau dinamis, menu QR dan pesanan. Pilihan ini juga
                  berlaku untuk laporan di dasbor.
                </p>
              </div>
              {outlets.length ? (
                <label className="min-w-0 grow basis-48 font-semibold lg:max-w-sm">
                  Cabang toko
                  <select
                    className="mt-1 block min-h-11 w-full rounded-control border border-pastel-lavender bg-pastel-lilac/50 px-3"
                    value={outletId}
                    onChange={(event) => setSelectedOutletId(event.target.value)}
                  >
                    <option value="">Pilih cabang</option>
                    {outlets.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <Link className="py-3 font-semibold underline" href="/owner/staff">
                  Periksa cabang aktif
                </Link>
              )}
            </section>
          )}
        </div>
      )}
      <h2 id="kinerja" className="scroll-mt-4 text-xl font-bold">
        Kinerja 30 hari terakhir
      </h2>
      {query.isError && (
        <p role="alert">
          Data belum tersedia.{" "}
          <button onClick={() => void query.refetch()} className="underline">
            Muat ulang
          </button>
        </p>
      )}
      {query.isLoading && <p>Memeriksa transaksi…</p>}
      {data && (
        <>
          <section className="bento-card space-y-3 p-5">
            <h2 className={heading}>
              <Store strokeWidth={1.75} />
              Perbandingan cabang
            </h2>
            {data.branches.map((b, i) => (
              <div key={i} className="grid grid-cols-2 gap-2 border-t py-3 lg:grid-cols-4">
                <strong>{b.name}</strong>
                <span>
                  {b.sales} nota · {b.members} member
                </span>
                <span>
                  Total tagihan <b className="block">{money(b.total)}</b>
                </span>
                <span>
                  Laba kotor <b className="block">{money(b.gross_profit)}</b>
                </span>
              </div>
            ))}
            {!data.branches.length && <p>Belum ada cabang aktif.</p>}
          </section>
          <div className="grid items-start gap-4 lg:grid-cols-2">
            <section className="bento-card flex min-w-0 flex-col gap-3 p-5">
              <h2 className={heading}>
                <Boxes strokeWidth={1.75} />
                Rencana stok
              </h2>
              <p className="text-ink-secondary">
                Saran pembelian mengikuti kebutuhan 14 hari atau batas minimum stok, mana yang lebih besar.
              </p>
              <div className="max-h-80 flex-1 overflow-y-auto">
                {data.stock.map((s, i) => (
                  <div key={i} className={row}>
                    <div>
                      <b>{s.product}</b>
                      <p>
                        {s.branch} · Sisa {numeric(s.qty)} · Terjual {numeric(s.sold)}
                      </p>
                    </div>
                    <div>
                      {s.days !== null && <p>≈ {numeric(s.days)} hari lagi</p>}
                      <b>{Number(s.restock) > 0 ? "Tambah " + numeric(s.restock) : "Coba promo"}</b>
                    </div>
                  </div>
                ))}
                {!data.stock.length && <p>Belum ada stok yang perlu ditinjau.</p>}
              </div>
              <Link className="self-start py-2 font-semibold underline" href="/owner/inventory">
                Periksa stok
              </Link>
            </section>
            <section className="bento-card flex min-w-0 flex-col gap-3 p-5">
              <h2 className={heading}>
                <HeartHandshake strokeWidth={1.75} />
                Ajak pelanggan kembali
              </h2>
              <p className="text-ink-secondary">
                Member yang terakhir belanja lebih dari 30 hari lalu. Prioritaskan pelanggan yang sering
                kembali.
              </p>
              <div className="max-h-80 flex-1 overflow-y-auto">
                {data.members.map((m, i) => (
                  <div key={i} className={row}>
                    <div>
                      <b>{m.name}</b>
                      <p>
                        {m.visits} nota · {numeric(m.points)} poin
                      </p>
                    </div>
                    <span>{m.inactive} hari lalu</span>
                  </div>
                ))}
                {!data.members.length && <p>Belum ada member yang perlu dihubungi.</p>}
              </div>
              <Link className="self-start py-2 font-semibold underline" href="/owner/crm">
                Kelola member & voucher
              </Link>
            </section>
          </div>
          {data.summary && (
            <Closing
              key={scope + month}
              summary={data.summary}
              month={month}
              refresh={() => void query.refetch()}
            />
          )}
        </>
      )}
      {owner && outletId && (
        <div id="pesanan" className="scroll-mt-4">
          <ChannelInbox key={scope + outletId} scope={scope} outletId={outletId} manage />
        </div>
      )}
    </div>
  );
}
