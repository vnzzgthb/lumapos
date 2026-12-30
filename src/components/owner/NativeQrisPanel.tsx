"use client";

import Link from "next/link";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { QrCode, ScanLine } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { apiFetch, lumaposApi } from "@/lib/api/client";
import { convertQris, inspectQris } from "@/lib/pos/nativeQris";
import { readQrisImage } from "@/lib/pos/readQrisImage";
import { computeMdrPreview } from "@/lib/pos/mdr";
import { formatIDR, formatSettlementIDR } from "@/lib/utils";

type Branch = {
  name: string;
  image: string | null;
  payload: string | null;
  accountId: string | null;
  revision: string | null;
  accounts: { id: string; name: string; mdr_rate_pct: string; mdr_min_amount: string | null }[];
};
const endpoint = "/api/owner/native-qris";
const button =
  "min-h-11 rounded-control px-4 font-semibold border border-pastel-lavender bg-white disabled:opacity-50";

export function NativeQrisPanel({ outletId, scope }: { outletId: string; scope: string }) {
  const cache = useQueryClient();
  const query = useQuery({
    queryKey: ["owner-native-qris", scope, outletId],
    queryFn: () => apiFetch<Branch>(endpoint + "?outletId=" + outletId),
  });
  const branch = query.data;
  const [draft, setDraft] = useState<string>();
  const [account, setAccount] = useState("");
  const [amount, setAmount] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const source = draft ?? branch?.payload;
  const accountId =
    account || branch?.accountId || (branch?.accounts.length === 1 ? branch.accounts[0].id : "");
  const selected = branch?.accounts.find((a) => a.id === accountId);
  const merchant = source ? inspectQris(source) : null;
  const result = (() => {
    if (!source || !/^[0-9]{1,8}$/.test(amount)) return null;
    try {
      return convertQris(source, Number(amount));
    } catch {
      return null;
    }
  })();

  const preview =
    selected && result
      ? computeMdrPreview(result.amount, Number(selected.mdr_rate_pct), Number(selected.mdr_min_amount ?? 0))
      : null;

  async function updateStatic(file?: File) {
    if (!branch || busy) return;
    if (
      !confirm(
        (file ? "Simpan gambar QRIS statis untuk " : "Hapus gambar statis dari ") +
          branch.name +
          "? Pengaturan dinamis tidak berubah.",
      )
    )
      return;
    setBusy(true);
    setNotice("");
    try {
      const image = file ? (await lumaposApi.uploadFile(file, "general")).path : null;
      await apiFetch(endpoint, {
        method: "POST",
        body: JSON.stringify({
          action: "static",
          confirm: true,
          outletId,
          image,
          previous: branch.image,
          revision: branch.revision,
        }),
      });
      setDraft(undefined);
      setAmount("");
      await cache.invalidateQueries({ queryKey: ["owner-staff"] });
      setNotice("Gambar statis diperbarui. Muat ulang kasir yang sudah terbuka.");
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "Gambar belum tersimpan.");
    } finally {
      await query.refetch();
      setBusy(false);
    }
  }

  async function scan(file?: File) {
    setBusy(true);
    setNotice("");
    setDraft("");
    setAmount("");
    try {
      let blob: Blob;
      if (file) blob = file;
      else {
        if (!branch?.image) return;
        const r = await fetch(lumaposApi.getUploadUrl(branch.image), { cache: "no-store" });
        if (!r.ok) throw new Error("Gambar cabang tidak tersedia.");
        blob = await r.blob();
      }
      const data = await readQrisImage(blob);
      setDraft(data.payload);
      setNotice("Periksa nama, kota dan NMID dengan aplikasi merchant Anda.");
    } catch (err) {
      setNotice(
        err instanceof Error && !(err instanceof DOMException)
          ? err.message
          : "Gambar tidak terbaca. Pilih berkas lain.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function save(activate: boolean) {
    if (!branch || busy || (activate && (!merchant || !selected))) return;
    const prompt = activate
      ? `Aktifkan ${merchant?.merchant} (${merchant?.nmid}) untuk ${branch.name} pada rekening ${selected?.name}? Pastikan penyedia mengizinkan QRIS nominal dan tujuan sudah cocok.`
      : `Nonaktifkan QRIS nominal di ${branch.name}? QR yang pernah disalin masih bisa dipindai.`;
    if (!confirm(prompt)) return;
    setBusy(true);
    setNotice("");
    try {
      await apiFetch(endpoint, {
        method: "POST",
        body: JSON.stringify({
          action: activate ? "activate" : "disable",
          outletId,
          confirm: true,
          revision: branch.revision,
          ...(activate ? { accountId, payload: source, nmid: merchant?.nmid } : {}),
        }),
      });
      setDraft(undefined);
      setAccount("");
      setAmount("");
      await cache.invalidateQueries({ queryKey: ["pos-operations"] });
      setNotice(
        activate
          ? "QRIS nominal disimpan. Muat ulang kasir yang sudah terbuka."
          : "QRIS nominal dinonaktifkan. Muat ulang kasir yang sudah terbuka.",
      );
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Pengaturan belum tersimpan.");
    } finally {
      await query.refetch();
      setBusy(false);
    }
  }

  return (
    <section className="bento-card space-y-4 p-4 sm:p-5 text-sm tabular-nums">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-lg font-bold">
          <QrCode strokeWidth={1.75} />
          Pengaturan QRIS toko
        </h2>
        {branch && (
          <span className="rounded-full bg-pastel-lilac px-3 py-1 text-xs font-semibold">
            {branch.name} ·{" "}
            {branch.payload ? "Dinamis aktif" : branch.image ? "Statis aktif" : "Belum diatur"}
          </span>
        )}
      </div>
      {query.isLoading && <p role="status">Memuat QRIS cabang.</p>}
      <div className="grid gap-3 lg:grid-cols-2">
        {branch && (
          <div className="flex flex-wrap items-center gap-4 rounded-2xl bg-pastel-lilac/50 p-4">
            {branch.image && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={lumaposApi.getUploadUrl(branch.image)}
                alt="QRIS statis cabang"
                className="h-28 w-28 rounded-lg bg-white object-contain p-1"
              />
            )}
            <div className="min-w-0 flex-1 basis-52 space-y-2">
              <h3 className="font-bold">Statis · pelanggan mengisi nominal</h3>
              <p className="text-xs leading-relaxed">
                Gambar ini tampil saat QRIS dinamis nonaktif. Periksa tujuan pembayaran sebelum digunakan.
                Mengganti gambar tidak mengubah QRIS dinamis yang aktif.
              </p>
              <div className="flex flex-wrap gap-2">
                <label className={button + " flex cursor-pointer items-center focus-within:ring-2"}>
                  {branch.image ? "Ganti gambar statis" : "Unggah gambar statis"}
                  <input
                    className="sr-only"
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    disabled={busy}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = "";
                      if (f) void updateStatic(f);
                    }}
                  />
                </label>
                {branch.image && (
                  <button className={button} disabled={busy} onClick={() => void updateStatic()}>
                    Hapus gambar statis
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
        <div className="min-w-0 space-y-3 rounded-2xl bg-pastel-periwinkle/20 p-4">
          <h3 className="font-bold">Dinamis · nominal otomatis dari kasir</h3>
          <p className="text-xs leading-relaxed">
            Baca satu QRIS statis untuk memasukkan nominal belanja. Gambar diproses di perangkat. Kasir tetap
            memeriksa pembayaran di aplikasi merchant.
          </p>
          {query.isError && (
            <p role="alert">
              Gagal memuat konfigurasi.{" "}
              <button className="underline" onClick={() => void query.refetch()}>
                Coba lagi
              </button>
            </p>
          )}
          {branch && (
            <>
              <div className="flex flex-wrap gap-2">
                <label className={button + " flex cursor-pointer items-center gap-2 focus-within:ring-2"}>
                  <ScanLine size={18} strokeWidth={1.75} />
                  {busy ? "Memproses…" : "Pilih gambar QRIS"}
                  <input
                    className="sr-only"
                    type="file"
                    disabled={busy}
                    accept="image/png,image/jpeg,image/webp"
                    aria-label="Pilih gambar QRIS"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = "";
                      if (f) void scan(f);
                    }}
                  />
                </label>
                {branch.image && (
                  <button className={button} disabled={busy} onClick={() => void scan()}>
                    Baca gambar cabang
                  </button>
                )}
                {draft !== undefined && (
                  <button
                    className={button}
                    disabled={busy}
                    onClick={() => {
                      setDraft(undefined);
                      setNotice("");
                      setAccount("");
                      setAmount("");
                    }}
                  >
                    Batal
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      </div>
      {branch && (
        <>
          {notice && (
            <p role="status" className="rounded-xl bg-pastel-lilac/60 p-3">
              {notice}
            </p>
          )}
          {merchant && (
            <div className="grid gap-5 lg:grid-cols-2">
              <div className="min-w-0 space-y-3">
                <div className="break-words rounded-xl bg-pastel-lilac/50 p-4">
                  <b>{merchant.merchant}</b>
                  <p>
                    {merchant.city} · {merchant.nmid}
                  </p>
                  {draft && <p className="mt-2 font-semibold">Pratinjau · belum disimpan</p>}
                </div>
                <label className="block">
                  Rekening settlement QRIS
                  <select
                    className={button + " mt-1 w-full"}
                    value={accountId}
                    disabled={busy}
                    onChange={(e) => setAccount(e.target.value)}
                  >
                    <option value="">Pilih rekening cabang</option>
                    {branch.accounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                </label>
                {!selected && (
                  <p>
                    Gunakan rekening settlement QRIS 1104 aktif.{" "}
                    <Link href="/owner/finance" className="font-semibold underline">
                      Buka keuangan
                    </Link>{" "}
                    lalu pilih Rekening & pencairan QRIS atau Multi-Kas & Transfer.
                  </p>
                )}
                <p className="text-xs text-ink-secondary">
                  Gunakan hanya QRIS usaha sendiri dengan persetujuan penyedia. Periksa nama penerima dan
                  nominal di aplikasi pembayar sebelum digunakan.
                </p>
                <button
                  disabled={!selected || busy || (!draft && branch.accountId === accountId)}
                  className={button + " cta-pastel-gradient w-full"}
                  onClick={() => void save(true)}
                >
                  Aktifkan di kasir
                </button>
              </div>
              <div className="rounded-2xl border border-pastel-lilac bg-white p-4 text-center">
                <label className="block text-left font-semibold">
                  Nominal uji (Rp)
                  <input
                    className={button + " mt-1 w-full"}
                    value={amount}
                    placeholder="Contoh 38000"
                    inputMode="numeric"
                    maxLength={8}
                    onChange={(e) => setAmount(e.target.value)}
                  />
                </label>
                {amount && !result && (
                  <p className="mt-2" role="alert">
                    Masukkan angka bulat 1 sampai 10.000.000 tanpa tanda baca.
                  </p>
                )}
                {result && (
                  <>
                    <QRCodeSVG
                      className="mx-auto mt-2 h-auto max-w-full"
                      level="M"
                      marginSize={4}
                      size={272}
                      value={result.code}
                      title="Pratinjau QRIS nominal"
                    />
                    <strong className="text-xl tabular-nums">{formatIDR(result.amount)}</strong>
                    {preview && selected && (
                      <div className="mt-2 space-y-1 text-left text-xs tabular-nums" aria-live="polite">
                        <p className="flex justify-between gap-2">
                          <span>
                            MDR toko (
                            {preview.isFreeByThreshold ? "bebas" : Number(selected.mdr_rate_pct) + "%"})
                          </span>
                          <span>{formatSettlementIDR(preview.fee)}</span>
                        </p>
                        <p className="flex justify-between gap-2 font-semibold">
                          <span>Bersih ke settlement</span>
                          <span>{formatSettlementIDR(preview.netSettle)}</span>
                        </p>
                        <p className="text-ink-secondary">
                          Atur tarif rekening di Keuangan atau sesuaikan saat transaksi di kasir.
                        </p>
                      </div>
                    )}
                  </>
                )}
                <p className="mt-2 text-xs text-ink-secondary">
                  Pindai untuk memeriksa hasil. Jangan lanjutkan pembayaran. Pratinjau ini tidak mencatat
                  penjualan.
                </p>
              </div>
            </div>
          )}
          {branch.payload && (
            <button
              className="min-h-11 font-semibold underline"
              disabled={busy}
              onClick={() => void save(false)}
            >
              Nonaktifkan QRIS nominal
            </button>
          )}
        </>
      )}
    </section>
  );
}
