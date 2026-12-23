'use client';

import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { ShieldCheck, Lock, Eye, EyeOff, AlertTriangle, LogOut, ArrowRight, ArrowLeft } from "lucide-react";
import { lumaposApi } from "@/lib/api/client";
import { resetTenantSessionScope } from "@/lib/storage/rehydrateStores";
import { SILKY_EASE } from "@/lib/motion/presets";

export default function ChangePasswordPage() {
  const [mustChange, setMustChange] = useState(true);
  const [isStaffPinMode, setIsStaffPinMode] = useState(false);
  const [backPath, setBackPath] = useState("/owner");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPass, setShowPass] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    void lumaposApi
      .getMe()
      .then((me) => {
        const forceChange = Boolean(me.mustChangePassword);
        setMustChange(forceChange);
        setIsStaffPinMode(!forceChange && me.role !== "owner" && !me.isPlatformAdmin);
        setBackPath(
          me.isPlatformAdmin && !me.businessId
            ? "/superadmin"
            : me.role === "warehouse_staff"
            ? "/owner/inventory"
            : ["owner", "co_owner_finance"].includes(me.role)
            ? "/owner"
            : "/pos"
        );
      })
      .catch(() => {});
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!mustChange && !currentPassword.trim()) {
      setErrorMsg(
        isStaffPinMode
          ? "Masukkan PIN 6 digit saat ini terlebih dahulu."
          : "Masukkan password saat ini terlebih dahulu."
      );
      return;
    }
    if (isStaffPinMode) {
      if (!/^\d{6}$/.test(newPassword.trim())) {
        setErrorMsg("PIN login pegawai baru wajib tepat 6 digit angka.");
        return;
      }
    } else if (
      newPassword.length < 8 ||
      newPassword.length > 72 ||
      !/[A-Za-z]/.test(newPassword) ||
      !/\d/.test(newPassword)
    ) {
      setErrorMsg("Password baru wajib 8–72 karakter dan mengandung kombinasi huruf serta angka.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setErrorMsg(isStaffPinMode ? "Konfirmasi PIN baru tidak cocok." : "Konfirmasi password tidak cocok.");
      return;
    }

    setBusy(true);
    try {
      const res = await lumaposApi.changeInitialPassword(
        isStaffPinMode ? newPassword.trim() : newPassword,
        mustChange ? undefined : currentPassword
      );
      window.location.assign(res.destination || backPath || "/onboarding");
    } catch (err) {
      setErrorMsg((err as Error).message || "Gagal memperbarui kredensial.");
    } finally {
      setBusy(false);
    }
  };

  const handleLogout = async () => {
    try {
      await lumaposApi.logout();
    } finally {
      resetTenantSessionScope();
      window.location.assign("/login");
    }
  };

  return (
    <main className="flex min-h-screen items-center justify-center p-4 sm:p-8">
      <motion.div
        initial={{ opacity: 0, y: 10, scale: 0.99 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.2, ease: SILKY_EASE }}
        className="glass-app-shell w-full max-w-md p-7 sm:p-9"
      >
        <div className="mb-5 flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-pastel-lilac text-accent-violet">
            <ShieldCheck className="h-5 w-5" strokeWidth={1.75} />
          </div>
          <div>
            <h1 className="text-lg font-bold tracking-tight text-ink-primary">
              {mustChange
                ? "Buat Password Pribadi Baru"
                : isStaffPinMode
                ? "Ganti PIN Login (6 Digit)"
                : "Ganti Password Akun"}
            </h1>
            <p className="text-xs text-ink-secondary">
              {mustChange
                ? "Wajib pada login pertama demi privasi & keamanan akun usaha Anda"
                : isStaffPinMode
                ? "Masukkan PIN 6 digit saat ini sebelum menyimpan PIN baru"
                : "Masukkan password saat ini sebelum menyimpan password baru"}
            </p>
          </div>
        </div>

        {errorMsg && (
          <div className="mb-4 flex items-start gap-2 rounded-2xl border border-semantic-down/30 bg-semantic-downBg px-3.5 py-2.5 text-xs font-semibold text-semantic-down">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.75} />
            <span>{errorMsg}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3.5">
          {!mustChange && (
            <div>
              <label className="mb-1 block text-xs font-semibold text-ink-secondary">
                {isStaffPinMode ? "PIN 6 Digit Saat Ini" : "Password Saat Ini"}
              </label>
              <input
                type={showPass ? "text" : "password"}
                required
                inputMode={isStaffPinMode ? "numeric" : undefined}
                maxLength={isStaffPinMode ? 6 : 72}
                autoComplete="current-password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder={isStaffPinMode ? "Masukkan 6 digit PIN saat ini" : "Masukkan password saat ini"}
                className="h-11 w-full rounded-control border border-pastel-lilac bg-white px-3.5 text-xs font-medium text-ink-primary focus:border-accent-violet focus:outline-none"
              />
            </div>
          )}
          <div>
            <label className="mb-1 block text-xs font-semibold text-ink-secondary">
              {isStaffPinMode
                ? "PIN Baru (Tepat 6 digit angka)"
                : "Password Baru (Min. 8 karakter, huruf & angka)"}
            </label>
            <div className="relative">
              <Lock
                className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
                strokeWidth={1.75}
              />
              <input
                type={showPass ? "text" : "password"}
                required
                inputMode={isStaffPinMode ? "numeric" : undefined}
                minLength={isStaffPinMode ? 6 : 8}
                maxLength={isStaffPinMode ? 6 : 72}
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) =>
                  setNewPassword(isStaffPinMode ? e.target.value.replace(/\D/g, "").slice(0, 6) : e.target.value)
                }
                placeholder={isStaffPinMode ? "Contoh: 654321" : "Contoh: KopiMaju2026!"}
                className="h-11 w-full rounded-control border border-pastel-lilac bg-white pl-10 pr-10 text-xs font-medium text-ink-primary focus:border-accent-violet focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowPass((v) => !v)}
                aria-label={showPass ? "Sembunyikan sandi" : "Lihat sandi"}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-ink-muted hover:text-ink-primary"
              >
                {showPass ? (
                  <EyeOff className="h-4 w-4" strokeWidth={1.75} />
                ) : (
                  <Eye className="h-4 w-4" strokeWidth={1.75} />
                )}
              </button>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-ink-secondary">
              {isStaffPinMode ? "Ulangi PIN Baru" : "Ulangi Password Baru"}
            </label>
            <input
              type={showPass ? "text" : "password"}
              required
              inputMode={isStaffPinMode ? "numeric" : undefined}
              minLength={isStaffPinMode ? 6 : 8}
              maxLength={isStaffPinMode ? 6 : 72}
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(e) =>
                setConfirmPassword(isStaffPinMode ? e.target.value.replace(/\D/g, "").slice(0, 6) : e.target.value)
              }
              placeholder={isStaffPinMode ? "Ketik ulang 6 digit PIN baru" : "Ketik ulang password baru"}
              className="h-11 w-full rounded-control border border-pastel-lilac bg-white px-3.5 text-xs font-medium text-ink-primary focus:border-accent-violet focus:outline-none"
            />
          </div>

          <button
            type="submit"
            disabled={busy}
            className="cta-pastel-gradient flex h-11 w-full items-center justify-center gap-2 rounded-control text-xs font-bold shadow-bento disabled:opacity-60"
          >
            <span>
              {busy
                ? "Menyimpan..."
                : isStaffPinMode
                ? "Simpan PIN Baru & Lanjutkan"
                : "Simpan Password & Lanjutkan"}
            </span>
            <ArrowRight className="h-4 w-4" strokeWidth={1.75} />
          </button>
          {!mustChange && (
            <button
              type="button"
              onClick={() => window.location.assign(backPath)}
              className="flex h-10 w-full items-center justify-center gap-1.5 rounded-control border border-pastel-lavender/70 bg-white text-xs font-semibold text-ink-secondary hover:text-ink-primary"
            >
              <ArrowLeft className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>Batal &amp; Kembali</span>
            </button>
          )}
        </form>

        <button
          type="button"
          onClick={() => void handleLogout()}
          className="mt-4 flex h-9 w-full items-center justify-center gap-1.5 rounded-control text-xs font-semibold text-ink-secondary hover:text-semantic-down"
        >
          <LogOut className="h-3.5 w-3.5" strokeWidth={1.75} />
          <span>Keluar &amp; Kembali ke Login</span>
        </button>
      </motion.div>
    </main>
  );
}
