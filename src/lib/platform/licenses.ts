export interface License {
  status: "active" | "suspended";
  max_outlets: number;
  max_staff: number;
  expires_at: string | null;
  plan_name: string | null;
}

export type LicenseEvent = License & {
  action: "create" | "edit" | "extend" | "lifetime" | "suspended" | "active" | "reset" | "billing" | "issue" | "paid" | "cancel";
  actor: string;
  at: string;
};

export interface Tenant extends License {
  id: string;
  version: string;
  username: string;
  full_name: string | null;
  must_change_password: boolean | null;
  business_label: string | null;
  contact_phone: string | null;
  notes: string | null;
  created_at: string;
  business_id: string | null;
  business_name: string | null;
  store_code: string | null;
  last_login_at: string | null;
  outlet_count: number;
  staff_count: number;
}

export const DAY = 86_400_000;
export function licenseState(row: License, now: number) {
  if (row.status === "suspended") return "suspended";
  if (!row.expires_at) return "lifetime";
  const left = Date.parse(row.expires_at) - now;
  return left <= 0 ? "expired" : left <= 7 * DAY ? "soon" : "active";
}

export function matchesTenant(t: Tenant, term: string) {
  const q = term.trim().toLowerCase();
  return !q || [t.username, t.full_name, t.business_label, t.business_name, t.store_code,
    t.plan_name, t.contact_phone, t.notes].some(value => value?.toLowerCase().includes(q));
}

export function validQuota(outlets: unknown, staff: unknown) {
  return typeof outlets === "number" && Number.isInteger(outlets) && outlets >= 1 && outlets <= 100 &&
    typeof staff === "number" && Number.isInteger(staff) && staff >= 1 && staff <= 500;
}

export function validProfile(body: Record<string, unknown>) {
  const text = (value: unknown, max: number) =>
    value === undefined || (typeof value === "string" && value.trim().length <= max);
  return text(body.planName, 60) && text(body.businessLabel, 120) && text(body.notes, 300) &&
    text(body.contactPhone, 24) && (!body.contactPhone || /^\+?\d{7,15}$/.test(String(body.contactPhone).trim()));
}
