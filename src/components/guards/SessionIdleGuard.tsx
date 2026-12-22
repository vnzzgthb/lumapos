'use client';

import { useEffect, useRef } from "react";

const IDLE_LIMIT_MS = 15 * 60 * 1000;
const CHECK_INTERVAL_MS = 15_000;
const ACTIVITY_STORAGE_KEY = "lumapos_last_activity_ts";

/**
 * Menghapus sesi otomatis ketika user tidak beraktivitas selama 15 menit
 * (termasuk saat tab dibiarkan lama atau laptop bangun dari sleep).
 * Tidak memicu re-render React agar animasi UI tetap 60fps.
 */
export function SessionIdleGuard() {
  const lastActivityRef = useRef<number>(Date.now());
  const loggingOutRef = useRef<boolean>(false);

  useEffect(() => {
    const now = Date.now();
    lastActivityRef.current = now;
    try {
      sessionStorage.setItem(ACTIVITY_STORAGE_KEY, String(now));
    } catch {
      // Abaikan bila storage dibatasi
    }

    const triggerAutoLogout = async (reason: "idle_timeout") => {
      if (loggingOutRef.current) return;
      loggingOutRef.current = true;
      try {
        await fetch("/api/auth/logout", { method: "POST" });
      } finally {
        window.location.assign(`/login?reason=${reason}`);
      }
    };

    const markActive = () => {
      const ts = Date.now();
      if (ts - lastActivityRef.current < 1000) return;
      lastActivityRef.current = ts;
      try {
        sessionStorage.setItem(ACTIVITY_STORAGE_KEY, String(ts));
      } catch {
        // noop
      }
    };

    const checkIdle = () => {
      let recorded = lastActivityRef.current;
      try {
        const stored = Number(sessionStorage.getItem(ACTIVITY_STORAGE_KEY) || "0");
        if (stored > recorded) recorded = stored;
      } catch {
        // noop
      }
      if (Date.now() - recorded >= IDLE_LIMIT_MS) {
        void triggerAutoLogout("idle_timeout");
      }
    };

    const events: (keyof WindowEventMap)[] = [
      "pointerdown",
      "keydown",
      "mousemove",
      "scroll",
      "touchstart",
    ];
    for (const evt of events) {
      window.addEventListener(evt, markActive, { passive: true });
    }
    document.addEventListener("visibilitychange", checkIdle);
    const timer = window.setInterval(checkIdle, CHECK_INTERVAL_MS);

    return () => {
      for (const evt of events) {
        window.removeEventListener(evt, markActive);
      }
      document.removeEventListener("visibilitychange", checkIdle);
      window.clearInterval(timer);
    };
  }, []);

  return null;
}
