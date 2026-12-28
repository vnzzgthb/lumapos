"use client";

import { useEffect, useState } from "react";

// A working network adapter alone does not mean the checkout server is reachable.
export function useTillConnection(demoMode: boolean) {
  const [status, setStatus] = useState<"checking" | "online" | "offline">("checking");
  useEffect(() => {
    let current: AbortController | undefined;
    let next: number;
    let recovering = false;
    function stop() {
      clearTimeout(next);
      current?.abort();
      current = undefined;
    }
    async function check() {
      stop();
      if (!navigator.onLine) return offline();
      if (demoMode) return setStatus("online");
      if (document.hidden) return;
      const probe = new AbortController();
      current = probe;
      const timeout = window.setTimeout(() => probe.abort(), 5000);
      let up = false;
      try {
        const res = await fetch("/api/health", { signal: probe.signal, cache: "no-store", credentials: "omit" });
        up = res.ok && (await res.json()).database === "connected";
      } catch { /* Retry while the register is visible. */ }
      finally { clearTimeout(timeout); }
      if (current !== probe) return;
      if (up && recovering) window.dispatchEvent(new Event("lumapos:server-restored"));
      recovering = !up;
      setStatus(up ? "online" : "offline");
      next = window.setTimeout(check, up ? 60000 : 12000);
    }
    function offline() { stop(); recovering = true; setStatus("offline"); }
    void check();
    window.addEventListener("online", check);
    window.addEventListener("offline", offline);
    window.addEventListener("lumapos:check-server", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      stop();
      window.removeEventListener("online", check);
      window.removeEventListener("offline", offline);
      window.removeEventListener("lumapos:check-server", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [demoMode]);
  return status;
}
