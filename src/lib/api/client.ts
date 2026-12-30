import type { LiveAccountingResponse } from "@/hooks/useOwnerLiveData";
import type { ReportShift } from "@/lib/exports/periodReports";
import { compressImageIfNeeded } from "@/lib/uploads/compressImage";

export async function apiFetch<T>(url: string, options?: RequestInit): Promise<T> {
  const isFormData = typeof FormData !== "undefined" && options?.body instanceof FormData;
  const res = await fetch(url, {
    ...options,
    headers: {
      ...(isFormData ? {} : { "Content-Type": "application/json" }),
      ...(options?.headers ?? {}),
    },
  });

  if (res.status === 204) {
    return null as T;
  }

  let json: Record<string, unknown> | null = null;
  const contentType = res.headers.get("content-type") ?? "";
  if (contentType.includes("application/json")) {
    try {
      json = (await res.json()) as Record<string, unknown>;
    } catch {
      json = null;
    }
  } else {
    const rawText = await res.text().catch(() => "");
    if (rawText.trim()) {
      try {
        json = JSON.parse(rawText) as Record<string, unknown>;
      } catch {
        json = null;
      }
    }
  }

  if (!res.ok) {
    const errText =
      typeof json?.error === "string" && json.error.trim()
        ? json.error
        : res.status >= 500
        ? `Server sementara bermasalah (HTTP ${res.status}). Coba lagi sesaat.`
        : `Permintaan ke server gagal (HTTP ${res.status}).`;

    if (typeof window !== "undefined") {
      const path = window.location.pathname;
      if (res.status === 401 && !path.startsWith("/login") && !path.startsWith("/receipt")) {
        const reason = errText.includes("SESSION_REVOKED") ? "session_revoked" : "idle_timeout";
        window.location.assign(`/login?reason=${reason}`);
      } else if (
        res.status === 423 &&
        errText.includes("PIN_LOCKED") &&
        !path.startsWith("/pin-lock")
      ) {
        window.location.assign("/pin-lock");
      } else if (
        res.status === 403 &&
        errText.includes("MUST_CHANGE_PASSWORD") &&
        !path.startsWith("/change-password")
      ) {
        window.location.assign("/change-password");
      }
    }
    throw Object.assign(new Error(errText), { status: res.status });
  }

  if (json && "data" in json) {
    return json.data as T;
  }
  return json as T;
}

export interface ApiSessionUser {
  userId: string;
  email: string;
  fullName: string;
  role: "owner" | "co_owner_finance" | "outlet_manager" | "cashier" | "warehouse_staff";
  businessId: string | null;
  outletId: string | null;
  sessionId?: string | null;
  isPlatformAdmin?: boolean;
  mustChangePassword?: boolean;
  licenseExpiresAt?: string | null;
}

export interface UploadResult {
  path: string;
  url: string;
  size: number;
  mimeType: string;
}

function queryStr(params?: Record<string, string | undefined>): string {
  if (!params) return "";
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v) q.set(k, v);
  }
  const str = q.toString();
  return str ? `?${str}` : "";
}

// Only return a complete period. Reject overlapping or missing pages during a refresh.
async function collectPages<T extends { id: string }>(
  first: T[], total: number, next: (page: number) => Promise<T[]>
) {
  const rows = [...first];
  for (let page = 2; rows.length < total; page++) {
    const batch = await next(page);
    if (!batch.length) break;
    rows.push(...batch);
  }
  if (rows.length !== total || new Set(rows.map((row) => row.id)).size !== total) {
    throw new Error("Data laporan berubah selama pemuatan. Muat ulang laporan.");
  }
  return rows;
}

// Refresh once the first pending approval is due, even without an SSE event.
export function approvalRefreshDelay(expiries: (string | undefined)[]) {
  let earliest = Infinity;
  for (const expiry of expiries) {
    if (expiry && Date.parse(expiry) < earliest) earliest = Date.parse(expiry);
  }
  return Number.isFinite(earliest) ? Math.max(1000, earliest - Date.now() + 100) : false;
}

export const lumaposApi = {
  getMe: () => apiFetch<ApiSessionUser>("/api/auth/me"),
  completeOnboarding: (payload: Record<string, unknown>) =>
    apiFetch<{ businessId: string; outletId: string }>("/api/onboarding", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  getOwnerOverview: (params?: { outletId?: string; startDate?: string; endDate?: string }) =>
    apiFetch(`/api/owner/overview${queryStr(params)}`),
  getOwnerProducts: (outletId?: string) =>
    apiFetch(`/api/owner/products${queryStr({ outletId })}`),
  createOwnerProduct: (payload: Record<string, unknown>) =>
    apiFetch<{ id: string }>("/api/owner/products", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateOwnerProduct: (payload: Record<string, unknown>) =>
    apiFetch<{ id: string }>("/api/owner/products", {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  getOwnerInventory: (outletId?: string, startDate?: string, endDate?: string, report = false) =>
    apiFetch(`/api/owner/inventory${queryStr({ outletId, startDate, endDate, view: report ? "report" : undefined })}`),
  mutateOwnerInventory: (payload: Record<string, unknown>) =>
    apiFetch("/api/owner/inventory", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  getOwnerPurchases: (outletId?: string, startDate?: string, endDate?: string, report = false) =>
    apiFetch(`/api/owner/purchases${queryStr({ outletId, startDate, endDate, view: report ? "report" : undefined })}`),
  mutateOwnerPurchases: (payload: Record<string, unknown>) =>
    apiFetch("/api/owner/purchases", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  receivePurchaseOrder: (payload: {
    poId: string;
    landedCost?: number | string;
    financialAccountId?: string | null;
  }) =>
    apiFetch("/api/owner/purchases/receive", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  getOwnerFinance: (outletId?: string, startDate?: string, endDate?: string) =>
    apiFetch(`/api/owner/finance${queryStr({ outletId, startDate, endDate })}`),
  mutateOwnerFinance: (payload: Record<string, unknown>) =>
    apiFetch("/api/owner/finance", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  getOwnerCrm: () => apiFetch("/api/owner/crm"),
  mutateOwnerCrm: (payload: Record<string, unknown>) =>
    apiFetch("/api/owner/crm", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  toggleVoucher: (voucherId: string, isActive: boolean) =>
    apiFetch("/api/owner/crm", {
      method: "PATCH",
      body: JSON.stringify({ voucherId, isActive }),
    }),
  getOutletDirectory: () =>
    apiFetch<{ outlets: { id: string; name: string; is_active: boolean }[] }>("/api/owner/staff?view=outlets"),
  getOwnerStaff: (month?: string, outletId?: string) =>
    apiFetch(`/api/owner/staff${queryStr({ month, outletId })}`),
  mutateOwnerStaff: (payload: Record<string, unknown>) =>
    apiFetch("/api/owner/staff", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  patchOwnerStaff: (payload: Record<string, unknown>) =>
    apiFetch("/api/owner/staff", {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  getOwnerSecurity: (outletId?: string, options?: {
    startDate?: string; endDate?: string; view?: "pending" | "report"; page?: string; section?: string;
  }) => apiFetch(`/api/owner/security${queryStr({ outletId, ...options })}`),
  mutateOwnerSecurity: (payload: Record<string, unknown>) =>
    apiFetch("/api/owner/security", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  getPosCatalog: (outletId: string) => apiFetch(`/api/pos/catalog?outletId=${outletId}`),
  getPosOperations: (params?: { outletId?: string; shiftId?: string }) =>
    apiFetch(`/api/pos/operations${queryStr(params)}`),
  mutatePosOperations: (payload: Record<string, unknown>) =>
    apiFetch("/api/pos/operations", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  patchPosOperations: (payload: Record<string, unknown>) =>
    apiFetch("/api/pos/operations", {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  checkoutPos: async (payload: Record<string, unknown>) => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30000);
    try {
      const result = await apiFetch<{ order_id: string; invoice_number: string; status?: string }>("/api/pos/checkout", {
        method: "POST", body: JSON.stringify(payload), signal: controller.signal,
      });
      if (!result?.order_id || !result.invoice_number) throw new TypeError("Konfirmasi server tidak lengkap.");
      return result;
    } finally {
      clearTimeout(timeout);
    }
  },
  openShift: (payload: Record<string, unknown>) =>
    apiFetch("/api/pos/shift", {
      method: "POST",
      body: JSON.stringify({ action: "open", ...payload }),
    }),
  closeShiftBlind: (payload: Record<string, unknown>) =>
    apiFetch("/api/pos/shift", {
      method: "POST",
      body: JSON.stringify({ action: "close_blind", ...payload }),
    }),
  verifyShiftPin: (pin: string) =>
    apiFetch<{
      ok: boolean;
      error?: string;
      remaining_attempts?: number;
      locked_until?: string;
    }>("/api/pos/pin", {
      method: "POST",
      body: JSON.stringify({ pin, action: "verify" }),
    }),
  setShiftPin: (pin: string) =>
    apiFetch<{ ok: boolean; error?: string }>("/api/pos/pin", {
      method: "POST",
      body: JSON.stringify({ pin, action: "set" }),
    }),
  lockShiftPinScreen: () =>
    apiFetch<{ ok: boolean }>("/api/pos/pin", {
      method: "POST",
      body: JSON.stringify({ action: "lock" }),
    }),
  unlockDemoPinScreen: () =>
    apiFetch<{ ok: boolean }>("/api/pos/pin", {
      method: "POST",
      body: JSON.stringify({ action: "verify", demoVerified: true }),
    }),
  loginWithCredentials: (payload: Record<string, unknown>) =>
    apiFetch<{
      role: ApiSessionUser["role"];
      fullName: string;
      destination: string;
      factorRequired?: boolean;
    }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  changeInitialPassword: (newPassword: string, currentPassword?: string) =>
    apiFetch<{ ok: boolean; destination: string }>("/api/auth/change-password", {
      method: "POST",
      body: JSON.stringify({ newPassword, ...(currentPassword ? { currentPassword } : {}) }),
    }),
  getSuperAdminTenants: () => apiFetch("/api/superadmin/tenants"),
  upsertSuperAdminTenant: (payload: Record<string, unknown>) =>
    apiFetch("/api/superadmin/tenants", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateSuperAdminTenant: (payload: Record<string, unknown>) =>
    apiFetch("/api/superadmin/tenants", {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  deleteSuperAdminTenant: (id: string, confirmUsername: string, businessId: string | null, proof: { confirmPassword: string; confirmCode: string }) =>
    apiFetch<{ deleted: boolean; archived: boolean }>(`/api/superadmin/tenants?id=${encodeURIComponent(id)}`, {
      method: "DELETE",
      body: JSON.stringify({ confirmUsername, businessId, ...proof }),
    }),
  getPublicReceipt: (publicToken: string) =>
    apiFetch<{
      invoice_number: string;
      created_at: string;
      order_type: string;
      gross_amount: number | string;
      discount_amount: number | string;
      tax_amount: number | string;
      service_charge_amount: number | string;
      rounding_amount: number | string;
      payment_surcharge_amount?: number | string;
      net_amount: number | string;
      paid_amount: number | string;
      change_amount: number | string;
      status: string;
      outlet: {
        name: string;
        address: string | null;
        phone: string | null;
        footer: string | null;
        google_review_url: string | null;
      } | null;
      items:
        | {
            name: string;
            variant: string | null;
            qty: number | string;
            unit_price: number | string;
            line_total: number | string;
          }[]
        | null;
      payments: { method: string; amount: number | string }[] | null;
    }>(`/api/receipt/${encodeURIComponent(publicToken)}`),
  uploadFile: async (
    file: File,
    category: "receipts" | "selfies" | "products" | "expenses" | "voids" | "general" = "general"
  ) => {
    const optimized = await compressImageIfNeeded(file);
    const form = new FormData();
    form.set("file", optimized);
    form.set("category", category);
    return apiFetch<UploadResult>("/api/uploads", { method: "POST", body: form });
  },
  getUploadUrl: (filePath: string) => `/api/uploads?path=${encodeURIComponent(filePath)}`,
  getShiftReport: async (startDate: string, endDate: string, outletId?: string) => {
    const load = (page: number) => apiFetch<{ shifts: ReportShift[]; total: number }>(
      `/api/owner/shifts${queryStr({ startDate, endDate, outletId, page: String(page) })}`
    );
    const first = await load(1);
    return collectPages(first.shifts, first.total, async (page) => {
      const batch = await load(page);
      return batch.total === first.total ? batch.shifts : [];
    });
  },
  getFinancialStatements: async (startDate: string, endDate: string, outletId?: string, details = true, integrity = false) => {
    const load = (page: number) => apiFetch<LiveAccountingResponse>(
      `/api/owner/accounting${queryStr({ startDate, endDate, outletId, page: String(page), view: details ? undefined : "summary", integrity: integrity && page === 1 ? "1" : undefined })}`
    );
    const first = await load(1);
    if (!details) return first;
    const journals = await collectPages(first.journals ?? [], first.journal_count ?? -1,
      async (page) => (await load(page)).journals ?? []);
    return { ...first, journals };
  },
  createManualJournal: (payload: {
    entryDate?: string;
    description: string;
    outletId?: string | null;
    lines: { accountCode: string; debit: number; credit: number; memo?: string; financialAccountId?: string }[];
  }) =>
    apiFetch<{ id: string; entryNumber: string }>("/api/owner/accounting", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  logout: () => apiFetch("/api/auth/logout", { method: "POST" }),
};
