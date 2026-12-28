export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.LUMAPOS_BILLING_WORKER === "true" &&
      process.env.NEXT_PHASE !== "phase-production-build" && process.env.NEXT_PUBLIC_ENABLE_DEMO_PREVIEW !== "true") {
    const { startBillingWorker } = await import("./lib/platform/worker");
    startBillingWorker();
  }
}
