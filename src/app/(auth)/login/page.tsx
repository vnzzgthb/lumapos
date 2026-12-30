'use client';
import Image from "next/image";

import { InstallApp } from "@/components/Subscription";
import Link from "next/link";
import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import {
  ArrowRight,
  Lock,
  UserCheck,
  Building2,
  KeyRound,
  AlertTriangle,
  Eye,
  EyeOff,
  MessageCircle,
} from "lucide-react";
import { lumaposApi } from "@/lib/api/client";
import { useAdminStore } from "@/stores/useAdminStore";
import { SILKY_EASE, MOTION_SPRINGS } from "@/lib/motion/presets";
import { isDemoPreviewEnabled } from "@/lib/utils";

type LoginTab = "staff" | "owner";

export default function LoginPage() {
  const demoMode = isDemoPreviewEnabled();
  const { staffMembers, outlets, ownerPassword, recordStaffLogin } = useAdminStore();

  const [tab, setTab] = useState<LoginTab>("staff");
  const [storeCode, setStoreCode] = useState(demoMode ? "DEMO01" : "");
  const [identifier, setIdentifier] = useState("");
  const [staffPin, setStaffPin] = useState("");
  const [factor,setFactor]=useState<string|null>(null);
  const [adminPassword, setAdminPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const adminWa = (process.env.NEXT_PUBLIC_ADMIN_WHATSAPP ?? "").replace(/\D/g, "");

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if(params.get("owner")==="1")setTab("owner");
    const reason = params.get("reason");
    if (reason === "idle_timeout") {
      setErrorMsg(
        "Sesi Anda dihapus otomatis karena tidak digunakan selama 15 menit. Silakan login kembali."
      );
    } else if (reason === "session_revoked") {
      setErrorMsg("Sesi perangkat Anda telah diputus oleh Admin Utama (Kill Switch).");
    }
  }, []);

  const switchTab = (next: LoginTab) => {
    setFactor(null);
    setTab(next);
    setIdentifier("");
    setStaffPin("");
    setAdminPassword("");
    setShowPassword(false);
    setErrorMsg(null);
  };

  const handleCredentialLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanId = identifier.trim().toLowerCase();

    if (tab === "staff") {
      const cleanPin = staffPin.trim();
      if (!cleanId || !/^\d{6}$/.test(cleanPin)) {
        setErrorMsg("Masukkan Kode Toko, Username Pegawai, dan 6 digit angka PIN login.");
        return;
      }

      setErrorMsg(null);
      setBusy(true);
      try {
        if (demoMode) {
          const matchedStaff = staffMembers.find((s) => {
            const uname = (s.username ?? s.email.split("@")[0]).toLowerCase();
            return s.email.toLowerCase() === cleanId || uname === cleanId;
          });

          if (!matchedStaff) {
            setErrorMsg("User pegawai tidak ditemukan. Hubungi Admin Utama untuk dibuatkan akun.");
            return;
          }
          if (!matchedStaff.isActive) {
            setErrorMsg("Akun pegawai ini sedang dinonaktifkan oleh Admin Utama.");
            return;
          }
          const expectedPin = matchedStaff.loginPin ?? "123456";
          if (cleanPin !== expectedPin) {
            setErrorMsg("PIN login pegawai salah.");
            return;
          }

          const deviceLabel =
            typeof navigator !== "undefined"
              ? `${navigator.platform || "Desktop"} • Terminal POS`
              : "Terminal Browser POS";
          const sessionId = recordStaffLogin(matchedStaff.id, deviceLabel);
          const matchedOutlet = outlets.find((o) =>
            o.name.toLowerCase().includes(matchedStaff.outletName.toLowerCase())
          );

          const res = await lumaposApi.loginWithCredentials({
            demoSession: {
              loginKind: "staff",
              id: matchedStaff.id,
              fullName: matchedStaff.fullName,
              email: matchedStaff.email,
              role: matchedStaff.role,
              outletId: matchedOutlet?.id ?? outlets[0]?.id ?? "out-1",
              sessionId,
            },
          });
          window.location.assign(res.destination);
          return;
        }

        const res = await lumaposApi.loginWithCredentials({
          loginKind: "staff",
          storeCode: storeCode.trim().toUpperCase(),
          identifier: cleanId,
          secret: cleanPin,
        });
        window.location.assign(res.destination);
      } catch (err) {
        setErrorMsg((err as Error).message || "Gagal masuk ke terminal POS.");
      } finally {
        setBusy(false);
      }
      return;
    }

    // Tab Admin Utama (Owner UMKM / Super Admin) -> Username & Password Normal
    if (!cleanId || adminPassword.length < 6) {
      setErrorMsg("Masukkan Username dan Password Admin Utama (minimal 6 karakter).");
      return;
    }

    setErrorMsg(null);
    setBusy(true);
    try {
      if (demoMode && cleanId !== "superadmin") {
        const expectedOwnerPass = ownerPassword || "Admin123!";
        if (adminPassword !== expectedOwnerPass) {
          setErrorMsg("Username atau Password Admin Utama salah.");
          return;
        }
        const res = await lumaposApi.loginWithCredentials({
          demoSession: {
            loginKind: "owner",
            identifier: cleanId,
            secret: adminPassword,
            passwordVerified: true,
          },
        });
        window.location.assign(res.destination);
        return;
      }

      const res = await lumaposApi.loginWithCredentials({
        loginKind: "owner",
        identifier: cleanId,
        secret: adminPassword,
        factor,
      });
      if(res.factorRequired){setFactor("");return;}
      window.location.assign(res.destination);
    } catch (err) {
      setErrorMsg((err as Error).message || "Gagal masuk ke Dashboard Admin Utama.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="flex min-h-screen items-center justify-center p-4 sm:p-8">
      <motion.div
        initial={{ opacity: 0, y: 10, scale: 0.99 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.2, ease: SILKY_EASE }}
        className="w-full max-w-md rounded-[28px] border border-white bg-white/95 p-6 shadow-bento sm:p-9"
      >
        <div className="mb-6 flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-pastel-lilac text-accent-violet">
            <Image src="/icon.svg" width={36} height={36} alt="LumaPOS" />
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight text-ink-primary">LumaPOS</h1>
            <p className="text-xs font-medium text-ink-secondary">
              Masuk untuk mengelola toko atau membuka kasir
            </p>
          </div>
        </div>

        {/* Pemilih Portal Login: Pegawai POS (Kode Toko + PIN) vs Admin Utama (Username + Password) */}
        <div className="mb-5 grid grid-cols-2 rounded-full border border-pastel-lilac bg-white/85 p-1">
          <button
            type="button"
            onClick={() => switchTab("staff")}
            className={`relative flex items-center justify-center gap-1.5 rounded-full py-2 text-xs font-bold transition ${
              tab === "staff" ? "text-accent-violet" : "text-ink-secondary"
            }`}
          >
            {tab === "staff" && (
              <motion.span
                layoutId="loginRoleTab"
                transition={MOTION_SPRINGS.navPill}
                className="absolute inset-0 rounded-full bg-pastel-lilac"
              />
            )}
            <UserCheck className="relative z-10 h-3.5 w-3.5" strokeWidth={1.75} />
            <span className="relative z-10">Pegawai / Kasir</span>
          </button>

          <button
            type="button"
            onClick={() => switchTab("owner")}
            className={`relative flex items-center justify-center gap-1.5 rounded-full py-2 text-xs font-bold transition ${
              tab === "owner" ? "text-accent-violet" : "text-ink-secondary"
            }`}
          >
            {tab === "owner" && (
              <motion.span
                layoutId="loginRoleTab"
                transition={MOTION_SPRINGS.navPill}
                className="absolute inset-0 rounded-full bg-pastel-lilac"
              />
            )}
            <Building2 className="relative z-10 h-3.5 w-3.5" strokeWidth={1.75} />
            <span className="relative z-10">Admin Utama</span>
          </button>
        </div>

        <div className="mb-5">
          <h2 className="text-lg font-bold tracking-tight text-ink-primary">
            {tab === "staff" ? "Login Terminal Pegawai & Kasir" : "Login Dashboard Admin Utama"}
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-ink-secondary">
            {tab === "staff"
              ? "Gunakan Kode Toko, Username, dan 6-digit PIN yang dibuatkan oleh Pemilik Usaha."
              : "Gunakan email atau username dan kata sandi pemilik usaha."}
          </p>
        </div>

        {errorMsg && (
          <div className="mb-4 flex items-start gap-2 rounded-2xl border border-semantic-down/30 bg-semantic-downBg px-3.5 py-2.5 text-xs font-semibold text-semantic-down">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.75} />
            <span>{errorMsg}</span>
          </div>
        )}

        <form onSubmit={handleCredentialLogin} className="space-y-3.5">
          {tab === "staff" && (
            <div>
              <label className="mb-1 block text-xs font-semibold text-ink-secondary">
                Kode Toko (Dari Pemilik Usaha)
              </label>
              <input
                type="text"
                required={!demoMode}
                value={storeCode}
                onChange={(e) =>
                  setStoreCode(
                    e.target.value.replace(/[^a-zA-Z0-9_-]/g, "").toUpperCase().slice(0, 20)
                  )
                }
                placeholder="Contoh: CBG1A2"
                className="h-11 w-full rounded-control border border-pastel-lilac bg-white px-3.5 font-mono text-xs font-bold uppercase tracking-wider text-ink-primary focus:border-accent-violet focus:outline-none"
              />
            </div>
          )}

          <div>
            <label className="mb-1 block text-xs font-semibold text-ink-secondary">
              {tab === "staff" ? "Username Pegawai" : "Email atau username Admin Utama"}
            </label>
            <input
              type="text"
              required
              autoComplete="username"
              value={identifier}
              onChange={(e) => {setFactor(null);setIdentifier(e.target.value);}}
              placeholder={tab === "staff" ? "Contoh: rina.kasir" : "Contoh: kopisenja"}
              className="h-11 w-full rounded-control border border-pastel-lilac bg-white px-3.5 text-xs font-medium text-ink-primary focus:border-accent-violet focus:outline-none"
            />
          </div>

          {tab === "staff" ? (
            <div>
              <label className="mb-1 block text-xs font-semibold text-ink-secondary">
                PIN Login Pegawai (6 Digit Angka)
              </label>
              <div className="relative">
                <KeyRound
                  className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
                  strokeWidth={1.75}
                />
                <input
                  type="password"
                  inputMode="numeric"
                  pattern="\d{6}"
                  maxLength={6}
                  required
                  autoComplete="current-password"
                  value={staffPin}
                  onChange={(e) => setStaffPin(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  placeholder="6 digit angka"
                  className="h-11 w-full rounded-control border border-pastel-lilac bg-white pl-10 pr-3.5 font-mono text-sm font-bold tracking-widest text-ink-primary tabular-nums focus:border-accent-violet focus:outline-none"
                />
              </div>
            </div>
          ) : (
            <div>
              <label className="mb-1 block text-xs font-semibold text-ink-secondary">
                Password Admin Utama
              </label>
              <div className="relative">
                <Lock
                  className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
                  strokeWidth={1.75}
                />
                <input
                  type={showPassword ? "text" : "password"}
                  required
                  minLength={6}
                  maxLength={72}
                  autoComplete="current-password"
                  value={adminPassword}
                  onChange={(e) => {setFactor(null);setAdminPassword(e.target.value);}}
                  placeholder="Masukkan password Admin Utama"
                  className="h-11 w-full rounded-control border border-pastel-lilac bg-white pl-10 pr-10 text-xs font-medium text-ink-primary focus:border-accent-violet focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? "Sembunyikan password" : "Lihat password"}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-ink-muted hover:text-ink-primary"
                >
                  {showPassword ? (
                    <EyeOff className="h-4 w-4" strokeWidth={1.75} />
                  ) : (
                    <Eye className="h-4 w-4" strokeWidth={1.75} />
                  )}
                </button>
              </div>
            </div>
          )}

          {tab==="owner" && factor!==null && (
            <label className="block text-sm font-bold">
              Kode Authenticator atau pemulihan
              <input autoFocus required autoComplete="one-time-code" autoCapitalize="none" maxLength={32}
                value={factor} onChange={e=>setFactor(e.target.value)} placeholder="Kode 6 digit atau kode cadangan"
                className="mt-2 h-12 w-full rounded-control border border-pastel-lavender px-3 text-base font-normal tabular-nums"/>
              <span className="mt-1 block text-xs font-normal text-ink-secondary">Kode pemulihan hanya bisa dipakai sekali.</span>
            </label>
          )}
          <motion.button
            whileTap={{ scale: 0.985 }}
            type="submit"
            disabled={busy}
            className="cta-pastel-gradient flex h-11 w-full items-center justify-center gap-2 rounded-control text-xs font-bold shadow-bento disabled:opacity-60"
          >
            <Lock className="h-4 w-4" strokeWidth={1.75} />
            <span>
              {busy
                ? "Memverifikasi Akses..."
                : tab === "staff"
                ? "Masuk sebagai Pegawai / Kasir"
                : factor!==null ? "Verifikasi dan masuk" : "Masuk ke Dashboard Admin Utama"}
            </span>
            <ArrowRight className="h-4 w-4" strokeWidth={1.75} />
          </motion.button>
        </form>

        <div className="mt-4 space-y-2 border-t border-pastel-lilac pt-4 text-center">
          <p className="text-[11px] leading-relaxed text-ink-secondary">
            {tab === "staff"
              ? "Belum punya akun kasir? Minta Pemilik Usaha Anda membuatkan akun di menu SDM & Cabang."
              : "Masuk dengan email atau username dan kata sandi pemilik usaha."}
          </p>
          {!demoMode && tab==="owner" && <Link className="inline-flex min-h-11 items-center text-sm font-semibold underline" href="/reset">Lupa kata sandi?</Link>}
          {!demoMode && <Link prefetch={false} href="/" className="block py-2 text-center text-sm font-semibold underline">Lihat paket dan demo kasir</Link>}
          {!demoMode && <Link href="/signup" className="flex min-h-11 items-center justify-center rounded-control bg-pastel-lilac text-sm font-bold text-accent-violet">Daftar usaha baru</Link>}
          {adminWa && (
            <a
              href={`https://wa.me/${adminWa}?text=${encodeURIComponent(
                "Halo Admin LumaPOS, saya ingin mendaftar akun usaha LumaPOS."
              )}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-9 w-full items-center justify-center gap-2 rounded-control border border-semantic-up/30 bg-semantic-upBg px-3 text-xs font-bold text-semantic-up transition hover:brightness-95"
            >
              <MessageCircle className="h-4 w-4" strokeWidth={1.75} />
              <span>Hubungi WhatsApp Admin / Pemilik</span>
            </a>
          )}
        </div>

        {demoMode && (
          <div className="mt-5 rounded-2xl border border-pastel-lilac bg-white/85 p-3.5 text-[11px] text-ink-secondary">
            <p className="font-bold text-ink-primary">
              Akun Siap Uji Lokal (Mode Simulasi Terproteksi):
            </p>
            <div className="mt-1.5 space-y-1 font-mono text-[11px]">
              <p>
                • Admin Utama: <strong className="text-accent-violet">admin</strong> / Password{" "}
                <strong>{ownerPassword || "Admin123!"}</strong>
              </p>
              <p>
                • Kasir 1 (PIN): <strong className="text-accent-periwinkle">rina.kasir</strong> / PIN{" "}
                <strong className="tabular-nums">123456</strong>
              </p>
              <p>
                • Kasir 2 (PIN): <strong className="text-accent-periwinkle">ayu.pos2</strong> / PIN{" "}
                <strong className="tabular-nums">222222</strong>
              </p>
            </div>
          </div>
        )}
        <InstallApp/>
      </motion.div>
    </main>
  );
}
