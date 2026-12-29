import { queueReminders, sendQueued } from "./mail";
import { refreshPending } from "./snap";
import { platformQuery } from "@/lib/db/pool";

const runtime = globalThis as typeof globalThis & { billingTimer?: NodeJS.Timeout };

export function startBillingWorker() {
  if (runtime.billingTimer) return;
  let running = false;
  let nextIssue = 0;
  async function run() {
    if (running) return;
    running = true;
    try {
      if (!process.env.PLATFORM_DATABASE_URL) throw new Error();
      if (Date.now() >= nextIssue) {
        await platformQuery("SELECT public.issue_platform_invoices('worker')");
        await queueReminders();
        nextIssue = Date.now() + 3600000;
      }
      await Promise.all([refreshPending(), sendQueued()]);
    } catch {
      console.error(
        "Penagihan otomatis gagal. Periksa koneksi platform dan migrasi 29. Dicoba lagi dalam satu menit.",
      );
    } finally {
      running = false;
    }
  }
  runtime.billingTimer = setInterval(run, 60000);
  runtime.billingTimer.unref();
  void run();
}
