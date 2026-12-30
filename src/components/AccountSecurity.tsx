"use client";
import { useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { ChevronDown, ShieldCheck } from "lucide-react";
import { apiFetch } from "@/lib/api/client";
import { dateWIB } from "@/lib/platform/billing";

type Device = { id: string; device_name: string; created_at: string; current: boolean; active: boolean };
type Info = { ready: boolean; enabled: boolean; remaining: number; devices: Device[] };
type Setup = { secret: string; account: string };
const field = "mt-1 block w-full rounded-control border border-pastel-lavender bg-white px-3 py-2 text-base";
const button = "min-h-11 rounded-control bg-accent-violet px-4 font-semibold text-white disabled:opacity-50";
const path = "/api/auth/account";

export default function AccountSecurity() {
  const [open, setOpen] = useState(false);
  const [info, setInfo] = useState<Info>();
  const [setup, setSetup] = useState<Setup>();
  const [codes, setCodes] = useState<string[]>();
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  async function run(action: string, data: Record<string, string> = {}) {
    if (busy) return;
    setBusy(true);
    setNotice("");
    try {
      if (action !== "view") {
        const result = await apiFetch<Setup & { codes?: string[] }>(path, {
          method: "POST",
          body: JSON.stringify({ action, ...data }),
        });
        if (action === "begin") {
          setSetup(result);
          return;
        }
        setSetup(undefined);
        if (result.codes) setCodes(result.codes);
        setNotice(
          action === "confirm"
            ? "Verifikasi dua langkah aktif."
            : action === "disable"
              ? "Verifikasi dua langkah dinonaktifkan."
              : "Sesi lain yang dipilih telah diputus.",
        );
      }
      setInfo(await apiFetch<Info>(path, { cache: "no-store" }));
    } catch (err) {
      setNotice((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="bento-card min-w-0 p-4 text-sm text-ink-primary">
      <button
        type="button"
        disabled={busy}
        aria-expanded={open}
        className="flex min-h-11 w-full items-center gap-3 text-left"
        onClick={() => {
          if (open && codes && !confirm("Kode tidak dapat dilihat lagi. Sudah disimpan?")) return;
          setSetup(undefined);
          setCodes(undefined);
          setInfo(undefined);
          setOpen(!open);
          if (!open) void run("view");
        }}
      >
        <ShieldCheck strokeWidth={1.75} className="shrink-0 text-accent-violet" />
        <span className="flex-1">
          <strong className="block text-base">Keamanan akun</strong>Verifikasi dua langkah dan perangkat saya
        </span>
        <ChevronDown className={open ? "rotate-180" : ""} strokeWidth={1.75} />
      </button>
      {open && (
        <>
          {busy && <p role="status">Memproses…</p>}
          {notice && (
            <p className="my-3 rounded-xl bg-pastel-lilac p-3" role="status">
              {notice}
            </p>
          )}
          {info && (
            <div className="mt-4 grid gap-5 border-t border-pastel-lilac pt-4 lg:grid-cols-2">
              <div className="min-w-0 space-y-3">
                <h3 className="font-bold">Google Authenticator · {info.enabled ? "Aktif" : "Belum aktif"}</h3>
                {codes ? (
                  <div className="space-y-3">
                    <p>
                      Simpan 8 kode ini di tempat aman di luar HP. Setiap kode hanya berlaku sekali dan hanya
                      ditampilkan sekarang.
                    </p>
                    <ul className="select-all rounded-xl bg-pastel-lilac p-3 font-mono text-sm">
                      {codes.map((c) => (
                        <li key={c}>{c}</li>
                      ))}
                    </ul>
                    <button className={button} onClick={() => setCodes(undefined)}>
                      Saya sudah menyimpan kode
                    </button>
                  </div>
                ) : !info.ready ? (
                  <p>Pengelola perlu menyiapkan kunci Authenticator di server.</p>
                ) : (
                  <form
                    key={setup ? "confirm" : info.enabled ? "disable" : "begin"}
                    className="space-y-3"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const form = e.currentTarget;
                      const f = new FormData(form);
                      if (
                        info.enabled &&
                        !confirm("Nonaktifkan verifikasi dua langkah dan hapus semua kode pemulihan?")
                      )
                        return;
                      void run(setup ? "confirm" : info.enabled ? "disable" : "begin", {
                        password: String(f.get("password") ?? ""),
                        code: String(f.get("code") ?? ""),
                      });
                      form.reset();
                    }}
                  >
                    {setup ? (
                      <div className="space-y-3">
                        <p>
                          Pindai di Google Authenticator atau masukkan kunci secara manual. Selesaikan dalam
                          10 menit. Jangan bagikan QR atau kunci ini.
                        </p>
                        <QRCodeSVG
                          className="mx-auto max-w-full"
                          size={200}
                          marginSize={4}
                          title="Pemasangan Google Authenticator"
                          value={`otpauth://totp/LumaPOS:${encodeURIComponent(setup.account)}?secret=${setup.secret}&issuer=LumaPOS&algorithm=SHA1&digits=6&period=30`}
                        />
                        <code className="block select-all break-all rounded-xl bg-pastel-lilac p-3">
                          {setup.secret}
                        </code>
                      </div>
                    ) : (
                      <>
                        {info.enabled ? (
                          <p>
                            Tersisa {info.remaining} kode pemulihan. Untuk mengganti perangkat, nonaktifkan
                            lalu pasang ulang.
                          </p>
                        ) : (
                          <p>
                            Tambahkan kode sekali pakai saat login. Siapkan aplikasi Authenticator di HP Anda.
                          </p>
                        )}
                        <label className="block">
                          Kata sandi saat ini
                          <input
                            required
                            type="password"
                            autoComplete="current-password"
                            className={field}
                            name="password"
                          />
                        </label>
                      </>
                    )}
                    {(setup || info.enabled) && (
                      <label className="block">
                        Kode Authenticator{info.enabled ? " atau pemulihan" : ""}
                        <input
                          required
                          className={field}
                          autoComplete="one-time-code"
                          name="code"
                          inputMode={setup ? "numeric" : "text"}
                          maxLength={setup ? 6 : 32}
                        />
                      </label>
                    )}
                    <p className="text-xs">Saat 2FA diaktifkan atau dinonaktifkan, sesi lain akan diputus.</p>
                    <button disabled={busy} className={button}>
                      {setup
                        ? "Verifikasi dan aktifkan"
                        : info.enabled
                          ? "Nonaktifkan 2FA"
                          : "Pasang Authenticator"}
                    </button>
                    {setup && (
                      <button
                        type="button"
                        disabled={busy}
                        className="min-h-11 px-3 underline"
                        onClick={() => setSetup(undefined)}
                      >
                        Batal
                      </button>
                    )}
                  </form>
                )}
              </div>
              <div className="min-w-0">
                <div className="flex items-center justify-between">
                  <h3 className="font-bold">Riwayat perangkat</h3>
                  <button className="min-h-11 underline" disabled={busy} onClick={() => run("view")}>
                    Perbarui
                  </button>
                </div>
                <p className="text-xs">
                  Maksimal 12 sesi terakhir. Nama perangkat adalah perkiraan dari browser.
                </p>
                {info.devices.map((d) => (
                  <div
                    key={d.id}
                    className="flex flex-wrap items-center justify-between gap-2 border-b border-pastel-lilac py-3"
                  >
                    <div className="min-w-0 break-words">
                      <b>{d.device_name || "Browser"}</b>
                      <p>{dateWIB(d.created_at)}</p>
                    </div>
                    {d.current ? (
                      "Perangkat ini"
                    ) : d.active ? (
                      <button
                        className="min-h-11 font-bold underline"
                        disabled={busy}
                        onClick={() => run("revoke", { target: d.id })}
                      >
                        Putuskan sesi
                      </button>
                    ) : (
                      "Berakhir"
                    )}
                  </div>
                ))}
                <button
                  disabled={busy}
                  className="mt-3 min-h-11 font-bold underline"
                  onClick={() => {
                    if (confirm("Keluar dari semua sesi lain milik Anda?")) void run("others");
                  }}
                >
                  Keluar dari perangkat lain
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
