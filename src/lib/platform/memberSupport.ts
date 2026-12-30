// Only call after verifying the owner and reading their active, non-deleted license.
export function memberWhatsApp(expiresAt: Date | string | null, restricted: boolean) {
  if (restricted || process.env.NEXT_PUBLIC_ENABLE_DEMO_PREVIEW === "true") return null;
  if (expiresAt !== null && !(new Date(expiresAt).getTime() > Date.now())) return null;

  // Read the legacy key only on the server for installations upgrading from stage 30.
  const env = process.env;
  const number = (env.ADMIN_WHATSAPP ?? env.NEXT_PUBLIC_ADMIN_WHATSAPP ?? "").trim().replace(/^\+/, "");
  return /^[1-9]\d{7,14}$/.test(number) ? number : null;
}
