'use client';

import { useState } from "react";
import { useRouter } from "next/navigation";
import { motion } from "framer-motion";
import { LockKeyhole, Delete, ArrowLeft } from "lucide-react";
import { lumaposApi } from "@/lib/api/client";
import { SILKY_EASE } from "@/lib/motion/presets";
import { isDemoPreviewEnabled } from "@/lib/utils";

export default function PinLockPage() {
  const router = useRouter();
  const demoMode = isDemoPreviewEnabled();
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
    }, 380);
  };

  const handleDigit = async (digit: string) => {
    if (pin.length >= 6 || busy) return;
    const nextPin = pin + digit;
    setPin(nextPin);
    setErrorText(null);

    if (nextPin.length === 6) {
      if (demoMode) {
        if (nextPin === "123456") {
          router.push("/pos");
        } else {
          triggerFailure("PIN salah. Demo PIN: 123456 (Lockout otomatis setelah 5x gagal).");
        }
        return;
      }

      setBusy(true);
      try {
        if (setupMode) {
          const setRes = await lumaposApi.setShiftPin(nextPin);
          if (setRes.ok) {
            router.push("/pos");
          } else {
            triggerFailure(setRes.error || "Gagal menyimpan PIN baru.");
          }
          return;
        }

        const res = await lumaposApi.verifyShiftPin(nextPin);
        if (res.ok) {
          router.push("/pos");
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
        initial={{ opacity: 0, scale: 0.97 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.28, ease: SILKY_EASE }}
        className="glass-app-shell w-full max-w-sm p-8 text-center"
      >
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-pastel-lilac text-accent-violet">
          <LockKeyhole className="h-5 w-5" strokeWidth={1.75} />
        </div>
        <h1 className="text-lg font-bold text-ink-primary">
          {setupMode ? "Buat PIN Shift Baru" : "Kunci Shift Kasir"}
        </h1>
        <p className="mt-1 text-xs text-ink-secondary">
          {setupMode
            ? "Masukkan 6-digit angka sebagai PIN Shift personal Anda"
            : "Masukkan 6-digit PIN personal untuk melanjutkan transaksi"}
        </p>

        <motion.div
          animate={shake ? { x: [0, -8, 8, -5, 5, 0] } : { x: 0 }}
          transition={{ duration: 0.32 }}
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
              className="flex h-16 w-16 items-center justify-center rounded-2xl border border-pastel-lilac bg-white/90 text-lg font-bold text-ink-primary shadow-bento transition hover:border-pastel-lavender disabled:opacity-55"
            >
              {d}
            </motion.button>
          ))}
          <motion.button
            whileTap={{ scale: 0.94 }}
            onClick={() => router.push("/owner")}
            title="Kembali ke Panel Pemilik"
            className="flex h-16 w-16 items-center justify-center rounded-2xl border border-pastel-lilac bg-pastel-lilac/50 text-ink-secondary hover:text-accent-violet"
          >
            <ArrowLeft className="h-5 w-5" strokeWidth={1.75} />
          </motion.button>
          <motion.button
            whileTap={{ scale: 0.94 }}
            disabled={busy}
            onClick={() => void handleDigit("0")}
            className="flex h-16 w-16 items-center justify-center rounded-2xl border border-pastel-lilac bg-white/90 text-lg font-bold text-ink-primary shadow-bento transition hover:border-pastel-lavender disabled:opacity-55"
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
