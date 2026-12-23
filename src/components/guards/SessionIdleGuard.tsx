'use client';

import { useEffect, useRef } from "react";

const IDLE_LIMIT_MS = 15 * 60 * 1000;
const CHECK_INTERVAL_MS = 15_000;
const KEEPALIVE_INTERVAL_MS = 4 * 60 * 1000;
const ACTIVITY_STORAGE_KEY = "lumapos_last_activity_ts";

/**
 * Menghapus sesi otomatis ketika user tidak beraktivitas selama 15 menit
 * di SEMUA tab (memakai localStorage lintas tab agar tab kerja aktif tidak
 * diputus oleh tab lain yang diam) sekaligus menyinkronkan cookie server via ping ringan.
 */
export function SessionIdleGuard() {
  const lastActivityRef = useRef<number>(Date.now());
  const lastKeepaliveRef = useRef<number>(Date.now());
  const loggingOutRef = useRef<boolean>(false);

  useEffect(() => {
    const now = Date.now();
    lastActivityRef.current = now;
    lastKeepaliveRef.current = now;
    try {
      localStorage.setItem(ACTIVITY_STORAGE_KEY, String(now));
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

    const readLatestActivity = (): number => {
      let recorded = lastActivityRef.current;
      try {
        const stored = Number(localStorage.getItem(ACTIVITY_STORAGE_KEY) || "0");
        if (Number.isFinite(stored) && stored > recorded) {
          recorded = stored;
          lastActivityRef.current = stored;
        }
      } catch {
        // noop
      }
      return recorded;
    };

    const markActive = () => {
      const ts = Date.now();
      if (ts - lastActivityRef.current < 1000) return;
      lastActivityRef.current = ts;
      try {
        localStorage.setItem(ACTIVITY_STORAGE_KEY, String(ts));
      } catch {
        // noop
      }
    };

    const onStorage = (e: StorageEvent) => {
      if (e.key !== ACTIVITY_STORAGE_KEY || !e.newValue) return;
      const ts = Number(e.newValue);
      if (Number.isFinite(ts) && ts > lastActivityRef.current) {
        lastActivityRef.current = ts;
      }
    };

    const checkIdle = () => {
      const recorded = readLatestActivity();
      const nowTs = Date.now();
      if (nowTs - recorded >= IDLE_LIMIT_MS) {
        void triggerAutoLogout("idle_timeout");
        return;
      }
      // Segarkan cookie httpOnly lumapos_last_active di server jika user aktif tanpa klik navigasi
      if (
        nowTs - recorded < KEEPALIVE_INTERVAL_MS &&
        nowTs - lastKeepaliveRef.current >= KEEPALIVE_INTERVAL_MS
      ) {
        lastKeepaliveRef.current = nowTs;
        void fetch("/api/auth/me", { method: "GET", cache: "no-store" }).catch(() => {});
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
    window.addEventListener("storage", onStorage);
    document.addEventListener("visibilitychange", checkIdle);
    const timer = window.setInterval(checkIdle, CHECK_INTERVAL_MS);

    return () => {
      for (const evt of events) {
        window.removeEventListener(evt, markActive);
      }
      window.removeEventListener("storage", onStorage);
      document.removeEventListener("visibilitychange", checkIdle);
      window.clearInterval(timer);
    };
  }, []);

  return null;
}
