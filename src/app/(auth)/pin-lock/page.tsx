'use client';

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { LockKeyhole, Delete, LogOut } from "lucide-react";
import { lumaposApi } from "@/lib/api/client";
import { resetTenantSessionScope } from "@/lib/storage/rehydrateStores";
import { useAdminStore } from "@/stores/useAdminStore";
import { SILKY_EASE } from "@/lib/motion/presets";
import { isDemoPreviewEnabled } from "@/lib/utils";

export default function PinLockPage() {
  const router = useRouter();
  const demoMode = isDemoPreviewEnabled();
  const { staffMembers } = useAdminStore();

  const meQuery = useQuery({
    queryKey: ["auth-me"],
    queryFn: lumaposApi.getMe,
    staleTime: 30_000,
  });
  const me = meQuery.data;

  const [pin, setPin] = useState("");
  const [shake, setShake] = useState(false);
  const [busy, setBusy] = useState(false);
  const [setupMode, setSetupMode] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  const triggerFailure = (msg: string) => {
    setShake(true);
    setErrorText(msg);
    setTimeout(() => {
      setShake(false);
      setPin("");
    }, 340);
  };

  const handleSwitchAccount = async () => {
    setBusy(true);
    try {
      await lumaposApi.logout();
    } finally {
      resetTenantSessionScope();
      window.location.assign("/login");
    }
  };

  const destinationAfterUnlock =
    me?.isPlatformAdmin && !me?.businessId
      ? "/superadmin"
      : me?.role === "warehouse_staff"
      ? "/owner/inventory"
      : me?.role === "owner" || me?.role === "co_owner_finance"
      ? "/owner"
      : "/pos";

  const handleDigit = async (digit: string) => {
    if (pin.length >= 6 || busy) return;
    const nextPin = pin + digit;
    setPin(nextPin);
    setErrorText(null);

    if (nextPin.length === 6) {
      setBusy(true);
      try {
        if (demoMode) {
          const staffRecord = staffMembers.find(
            (s) => s.id === me?.userId || s.email.toLowerCase() === (me?.email ?? "").toLowerCase()
          );
          const expectedPin = staffRecord?.loginPin ?? "123456";
          if (nextPin === expectedPin) {
            await lumaposApi.unlockDemoPinScreen();
            router.replace(destinationAfterUnlock);
          } else {
            triggerFailure("PIN tidak sesuai dengan akun yang sedang aktif.");
          }
          return;
        }

        if (setupMode) {
          const setRes = await lumaposApi.setShiftPin(nextPin);
          if (setRes.ok) {
            router.replace(destinationAfterUnlock);
          } else {
            triggerFailure(setRes.error || "Gagal menyimpan PIN baru.");
          }
          return;
        }

        const res = await lumaposApi.verifyShiftPin(nextPin);
        if (res.ok) {
          router.replace(destinationAfterUnlock);
          return;
        }
        if (res.error === "PIN_BELUM_DIATUR") {
          setSetupMode(true);
          setPin("");
          setErrorText("PIN belum diatur. Masukkan 6 digit untuk membuat PIN baru.");
          return;
        }
        if (res.error === "PIN_TERKUNCI") {
          triggerFailure("PIN terkunci 15 menit karena 5x percobaan gagal.");
          return;
        }
        const rem =
          typeof res.remaining_attempts === "number"
            ? ` (Sisa percobaan: ${res.remaining_attempts}x)`
            : "";
        triggerFailure(`PIN salah.${rem}`);
      } catch (err) {
        triggerFailure((err as Error).message || "Verifikasi PIN gagal.");
      } finally {
        setBusy(false);
      }
    }
  };

  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <motion.div
        initial={{ opacity: 0, scale: 0.98 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.2, ease: SILKY_EASE }}
        className="glass-app-shell w-full max-w-sm p-8 text-center"
      >
        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-pastel-lilac text-accent-violet">
          <LockKeyhole className="h-5 w-5" strokeWidth={1.75} />
        </div>
        <h1 className="text-lg font-bold text-ink-primary">
          {setupMode ? "Buat PIN Shift Baru" : "Layar Terminal Terkunci"}
        </h1>
        {me && (
          <p className="mt-1 inline-block rounded-full bg-pastel-lilac px-3 py-0.5 text-[11px] font-bold text-accent-violet">
            {me.fullName} • {me.role}
          </p>
        )}
        <p className="mt-1.5 text-xs text-ink-secondary">
          {setupMode
            ? "Masukkan 6-digit angka sebagai PIN personal Anda"
            : "Masukkan 6-digit PIN akun aktif atau klik tombol kiri bawah untuk ganti user kasir"}
        </p>

        <motion.div
          animate={shake ? { x: [0, -8, 8, -5, 5, 0] } : { x: 0 }}
          transition={{ duration: 0.3 }}
          className="my-6 flex items-center justify-center gap-3"
        >
          {Array.from({ length: 6 }).map((_, idx) => {
            const filled = idx < pin.length;
            return (
              <span
                key={idx}
                className={`h-3.5 w-3.5 rounded-full border transition-all duration-150 ${
                  shake
                    ? "border-semantic-down bg-semantic-down"
                    : filled
                    ? "scale-110 border-accent-violet bg-accent-violet"
                    : "border-pastel-lavender bg-white/80"
                }`}
              />
            );
          })}
        </motion.div>

        {errorText && (
          <p className="mb-4 text-xs font-medium text-semantic-down">{errorText}</p>
        )}

        <div className="mx-auto grid max-w-[248px] grid-cols-3 gap-3">
          {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => (
            <motion.button
              key={d}
              whileTap={{ scale: 0.94 }}
              disabled={busy}
              onClick={() => void handleDigit(d)}
              className="flex h-16 w-16 items-center justify-center rounded-2xl border border-pastel-lilac bg-white/90 text-lg font-bold text-ink-primary shadow-bento transition hover:border-pastel-lavender disabled:opacity-55 tabular-nums"
            >
              {d}
            </motion.button>
          ))}
          <motion.button
            whileTap={{ scale: 0.94 }}
            disabled={busy}
            onClick={() => void handleSwitchAccount()}
            title="Logout / Ganti Akun Kasir"
            className="flex h-16 w-16 flex-col items-center justify-center gap-0.5 rounded-2xl border border-semantic-down/25 bg-semantic-downBg text-[10px] font-bold text-semantic-down"
          >
            <LogOut className="h-4 w-4" strokeWidth={1.75} />
            <span>Ganti</span>
          </motion.button>
          <motion.button
            whileTap={{ scale: 0.94 }}
            disabled={busy}
            onClick={() => void handleDigit("0")}
            className="flex h-16 w-16 items-center justify-center rounded-2xl border border-pastel-lilac bg-white/90 text-lg font-bold text-ink-primary shadow-bento transition hover:border-pastel-lavender disabled:opacity-55 tabular-nums"
          >
            0
          </motion.button>
          <motion.button
            whileTap={{ scale: 0.94 }}
            disabled={busy}
            onClick={() => setPin((p) => p.slice(0, -1))}
            className="flex h-16 w-16 items-center justify-center rounded-2xl border border-pastel-lilac bg-pastel-rose/50 text-ink-secondary hover:text-semantic-down disabled:opacity-55"
          >
            <Delete className="h-5 w-5" strokeWidth={1.75} />
          </motion.button>
        </div>
      </motion.div>
    </main>
  );
}
