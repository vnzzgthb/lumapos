import { refreshPending } from "./snap";
import { platformQuery } from "@/lib/db/pool";

const runtime = globalThis as typeof globalThis & { billingTimer?: NodeJS.Timeout };

export function startBillingWorker() {
  if (runtime.billingTimer) return;
  let running = false;
  async function run() {
    if (running) return;
    running = true;
    try {
      if (!process.env.PLATFORM_DATABASE_URL) throw new Error();
      await platformQuery("SELECT public.issue_platform_invoices('worker')");
      await refreshPending();
    } catch {
      console.error(
        "Penagihan otomatis gagal. Periksa koneksi platform dan migrasi 28. Dicoba lagi dalam satu jam.",
      );
    } finally {
      running = false;
    }
  }
  runtime.billingTimer = setInterval(run, 3600000);
  runtime.billingTimer.unref();
  void run();
}
