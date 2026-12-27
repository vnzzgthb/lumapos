import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { X } from "lucide-react";
import { apiFetch } from "@/lib/api/client";
import { DAY, type LicenseEvent, type Tenant } from "@/lib/platform/licenses";

const actions: Record<LicenseEvent["action"], string> = {
  create: "Akun dibuat", edit: "Profil & kuota diperbarui", extend: "Diperpanjang",
  lifetime: "Beralih ke Lifetime", active: "Penangguhan dicabut",
  suspended: "Ditangguhkan", reset: "Sandi diatur ulang",
};

const formatter = new Intl.DateTimeFormat("id-ID", {
  timeZone: "Asia/Jakarta", dateStyle: "medium", timeStyle: "short",
});
export function dateWIB(value: string | number) {
  return formatter.format(new Date(value)) + " WIB";
}

const input = "mt-1 h-11 w-full rounded-control border border-pastel-lavender bg-white px-3 font-normal";
type Props = {
  row: Tenant;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  submit: (fields: Record<string, unknown>, message: string) => void;
};

export function LicenseDialog({row, busy, error, submit, onClose}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  const history = useQuery({
    queryKey: ["license-history", row.id, row.version],
    queryFn: () => apiFetch<LicenseEvent[]>("/api/superadmin/tenants?history=" + row.id),
    gcTime: 0,
  });
  const expires = row.expires_at;
  const [copyResult, setCopyResult] = useState("");
  const copyReminder = async () => {
    if (!expires) return;
    const expiry = Date.parse(expires) <= Date.now() ? "telah berakhir" : "akan berakhir";
    const message = `Halo ${row.full_name || row.username}, lisensi LumaPOS${row.plan_name ? " paket " + row.plan_name : ""} Anda ${expiry} pada ${dateWIB(expires)}. Silakan hubungi kami untuk perpanjangan. Terima kasih.`;
    try {
      await navigator.clipboard.writeText(message);
      setCopyResult("Pengingat disalin. Belum ada pesan yang dikirim.");
    } catch {
      setCopyResult(message);
    }
  };
  return (
    <dialog ref={dialog} aria-labelledby="license-title" onCancel={e => { e.preventDefault(); if (!busy) onClose(); }}
      className="m-auto max-h-[90dvh] w-[calc(100%-1.5rem)] max-w-lg overflow-y-auto overscroll-contain rounded-card bg-white text-sm text-ink-primary shadow-bento backdrop:bg-ink-primary/40">
      <div className="sticky top-0 z-10 border-b border-pastel-lilac bg-white px-5 py-3">
        <div className="flex items-center justify-between gap-2">
          <h2 id="license-title" className="break-all font-bold">Kelola {row.username}</h2>
          <button type="button" aria-label="Tutup" disabled={busy} onClick={onClose} className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-pastel-lilac">
            <X size={18} strokeWidth={1.75}/>
          </button>
        </div>
        <p className="break-words text-xs text-ink-secondary">{row.full_name} · {row.business_name || "Belum membuat toko"}</p>
        {error && <p role="alert" className="mt-2 text-xs font-bold text-semantic-down">{error}</p>}
      </div>
      <fieldset disabled={busy} className="min-w-0 space-y-5 p-5 text-xs">
        <section className="space-y-2 rounded-2xl bg-pastel-lilac/50 p-4">
          <h3 className="font-bold">{expires ? "Berlaku hingga " + dateWIB(expires) : "Lisensi Lifetime"}</h3>
          {row.status === "suspended" && <p>Akun tetap ditangguhkan sampai Anda mencabut penangguhan.</p>}
          {expires && row.status === "active" && (
            <div>
              <button type="button" onClick={copyReminder} className="min-h-10 font-bold text-accent-violet underline">Salin pengingat perpanjangan</button>
              <p role="status" className="break-words">{copyResult}</p>
            </div>
          )}
          {expires && <>
            <form className="flex items-end gap-2" onSubmit={e => {
              e.preventDefault();
              const days = Number(new FormData(e.currentTarget).get("days"));
              const until = Math.max(Date.now(), Date.parse(expires)) + days * DAY;
              if (window.confirm(`Perpanjang ${row.username} selama ${days} hari hingga sekitar ${dateWIB(until)}?`))
                submit({extendDays: days}, `Lisensi ${row.username} diperpanjang ${days} hari.`);
            }}>
              <label className="min-w-0 flex-1">Tambah hari
                <input name="days" type="number" min={1} max={3650} defaultValue={30} required className={input}/>
              </label>
              <button className="cta-pastel-gradient h-11 rounded-control px-4 font-bold">Perpanjang</button>
            </form>
            <button type="button" className="min-h-10 w-full rounded-control bg-white font-bold text-accent-violet"
              onClick={() => {
                if (window.confirm(`Jadikan ${row.username} Lifetime? Perubahan ini permanen.`))
                  submit({setLifetime:true}, `Lisensi ${row.username} kini Lifetime.`);
              }}>Jadikan Lifetime</button>
          </>}
        </section>
        <form className="space-y-3 font-semibold" onSubmit={e => {
          e.preventDefault();
          const fields = Object.fromEntries(new FormData(e.currentTarget));
          submit({...fields, edit:true, maxStaff:Number(fields.maxStaff), maxOutlets:Number(fields.maxOutlets)},
            `Profil dan kuota ${row.username} tersimpan.`);
        }}>
          <h3 className="text-sm font-bold">Profil pelanggan dan kuota</h3>
          <label className="block">Label usaha<input name="businessLabel" maxLength={120} defaultValue={row.business_label ?? ""} className={input}/></label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label>Nama paket<input name="planName" maxLength={60} defaultValue={row.plan_name ?? ""} className={input}/></label>
            <label>Nomor WhatsApp<input name="contactPhone" type="tel" pattern="[+]?[0-9]{7,15}" placeholder="081234567890" defaultValue={row.contact_phone ?? ""} className={input}/></label>
            <label>Kuota cabang ({row.outlet_count} aktif)<input name="maxOutlets" type="number" min={Math.max(1,row.outlet_count)} max={100} required defaultValue={row.max_outlets} className={input}/></label>
            <label>Kuota pegawai ({row.staff_count} aktif)<input name="maxStaff" type="number" min={Math.max(1,row.staff_count)} max={500} required defaultValue={row.max_staff} className={input}/></label>
          </div>
          <label className="block">Catatan internal<textarea name="notes" maxLength={300} defaultValue={row.notes ?? ""} className={input + " min-h-16 py-2"}/></label>
          <button className="cta-pastel-gradient min-h-11 w-full rounded-control font-bold">{busy ? "Menyimpan…" : "Simpan profil & kuota"}</button>
        </form>
        <section className="space-y-2 border-t border-pastel-lilac pt-4">
          <h3 className="font-bold">Riwayat lisensi</h3>
          <p>Dibuat {dateWIB(row.created_at)} · Login terakhir {row.last_login_at ? dateWIB(row.last_login_at) : "belum tercatat"}</p>
          {history.isError ? <p role="alert">Riwayat gagal dimuat.</p> : history.isPending ? <p>Memuat…</p> :
            !history.data.length ? <p>Belum ada perubahan tercatat.</p> :
            <ol className="divide-y divide-pastel-lilac">
              {history.data.map((item,i) => <li key={i} className="space-y-1 break-words py-3">
                <strong>{actions[item.action]} · {dateWIB(item.at)}</strong>
                <p className="text-ink-secondary">{item.actor} · {item.plan_name || "Tanpa nama paket"} · {item.max_outlets} cabang · {item.max_staff} pegawai</p>
                <p>{item.status === "suspended" && "Ditangguhkan · "}{item.expires_at ? "Hingga " + dateWIB(item.expires_at) : "Lifetime"}</p>
              </li>)}
            </ol>}
        </section>
      </fieldset>
    </dialog>
  );
}
