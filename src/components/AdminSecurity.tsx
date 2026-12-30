"use client";

import { useQuery } from "@tanstack/react-query";
import { ShieldCheck } from "lucide-react";
import { useRef, useState } from "react";

type Proof = { confirmPassword: string; confirmCode: string };

export function useAdminConfirmation() {
  const box = useRef<HTMLDialogElement>(null);
  const pending = useRef<((proof: Proof | null) => void) | null>(null);
  const [action, setAction] = useState("");
  function confirmAction(text: string) {
    return new Promise<Proof | null>((resolve) => {
      const el = box.current;
      if (!el || pending.current) return resolve(null);
      pending.current = resolve;
      setAction(text);
      el.showModal();
    });
  }
  function finish(value: Proof | null) {
    box.current?.querySelector("form")?.reset();
    box.current?.close();
    pending.current?.(value);
    pending.current = null;
  }
  const dialog = (
    <dialog
      ref={box}
      aria-labelledby="confirmation-title"
      onCancel={(e) => {
        e.preventDefault();
        finish(null);
      }}
      className="mx-auto w-[min(92vw,26rem)] rounded-2xl bg-white p-5 text-ink-primary shadow-xl backdrop:bg-ink-primary/40"
    >
      <form
        className="grid gap-4 text-sm"
        onSubmit={(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          finish({ confirmPassword: String(data.get("password")), confirmCode: String(data.get("factor")) });
        }}
      >
        <div>
          <h2 id="confirmation-title" className="text-lg font-bold">
            Konfirmasi Super Admin
          </h2>
          <p className="mt-1 break-words">{action}</p>
        </div>
        <label className="grid gap-1 font-semibold">
          Kata sandi Super Admin
          <input
            name="password"
            required
            type="password"
            autoComplete="current-password"
            maxLength={512}
            className="h-11 min-w-0 rounded-control border px-3 text-base"
          />
        </label>
        <label className="grid gap-1 font-semibold">
          Kode Authenticator jika aktif
          <input
            name="factor"
            type="password"
            autoComplete="one-time-code"
            maxLength={64}
            className="h-11 min-w-0 rounded-control border px-3 text-base"
          />
          <span className="text-xs font-normal text-ink-secondary">
            Gunakan kode baru atau satu kode pemulihan.
          </span>
        </label>
        <div className="flex justify-end gap-2">
          <button type="button" className="min-h-11 rounded-control border px-4" onClick={() => finish(null)}>
            Batal
          </button>
          <button type="submit" className="min-h-11 rounded-control bg-ink-primary px-4 font-bold text-white">
            Konfirmasi
          </button>
        </div>
      </form>
    </dialog>
  );
  return { confirmAction, dialog };
}

const labels: Record<string, string> = {
  limit_login: "Batas percobaan masuk terlampaui",
  limit_recovery: "Batas pemulihan terlampaui",
  limit_account: "Batas verifikasi keamanan terlampaui",
  confirm_failed: "Konfirmasi Super Admin gagal",
  factor_disabled: "Authenticator dinonaktifkan",
  recovery_used: "Kode pemulihan digunakan",
  factor_enabled: "Authenticator diaktifkan",
  admin_login: "Super Admin masuk",
  admin_revoked: "Sesi Super Admin dicabut",
  tenant_status: "Status akses pelanggan diubah",
  tenant_retired: "Akun diarsipkan atau dihapus",
  tenant_license: "Masa berlaku lisensi diubah",
  password_changed: "Kata sandi diubah",
};
type Feed = { total: number; alerts: number; events: { kind: string; occurred_at: string }[] };

export function SecurityMonitor() {
  const [alertsOnly, setAlertsOnly] = useState(false);
  const feed = useQuery({
    queryKey: ["admin-security-events", alertsOnly],
    queryFn: async (): Promise<Feed> => {
      const r = await fetch("/api/superadmin/security" + (alertsOnly ? "?view=alerts" : ""), {
        cache: "no-store",
      });
      if (!r.ok) throw new Error("unavailable");
      return (await r.json()).data;
    },
    refetchInterval: 60000,
    retry: false,
    gcTime: 0,
  });
  const data = feed.data;
  return (
    <details className="rounded-2xl border bg-white p-4 text-sm text-ink-primary">
      <summary className="cursor-pointer font-bold">
        <ShieldCheck className="mr-1 inline" size={17} strokeWidth={1.75} /> Aktivitas keamanan · 24 jam
        <span
          className={`ml-2 inline-block rounded-full px-2 py-1 text-xs tabular-nums ${data?.alerts ? "bg-pastel-rose text-ink-primary" : "bg-pastel-lilac"}`}
        >
          {feed.isError ? "Data belum tersedia" : data ? `${data.alerts} perlu ditinjau` : "Memuat…"}
        </span>
      </summary>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-ink-secondary">
          {feed.isError
            ? "Gagal memuat aktivitas terbaru."
            : data
              ? `${data.events.length} dari ${alertsOnly ? data.alerts : data.total} peristiwa · WIB`
              : "Memuat aktivitas…"}
        </p>
        <button
          type="button"
          onClick={() => void feed.refetch()}
          disabled={feed.isFetching}
          className="min-h-10 rounded-control border px-3 font-semibold"
        >
          Perbarui aktivitas
        </button>
      </div>
      <p className="mb-2 text-xs text-ink-secondary">
        Tinjau kegagalan verifikasi, pembatasan akses, penonaktifan Authenticator dan pemakaian kode
        pemulihan. Jika tidak dikenali, periksa perangkat dan cabut sesi asing.
      </p>
      <label className="flex min-h-10 items-center gap-2 font-semibold">
        <input
          type="checkbox"
          checked={alertsOnly}
          onChange={(event) => setAlertsOnly(event.target.checked)}
        />
        Hanya yang perlu ditinjau
      </label>
      <ul className="max-h-64 divide-y overflow-auto">
        {!feed.isError &&
          data?.events.map((e, i) => (
            <li className="flex items-start justify-between gap-2 py-2" key={i}>
              {labels[e.kind] ?? "Aktivitas akun"}
              <time className="shrink-0 text-xs tabular-nums" dateTime={e.occurred_at}>
                {new Date(e.occurred_at).toLocaleString("id-ID", {
                  timeZone: "Asia/Jakarta",
                  day: "2-digit",
                  month: "short",
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </time>
            </li>
          ))}
      </ul>
    </details>
  );
}
