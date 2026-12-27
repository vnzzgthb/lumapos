import { createJSONStorage, type StateStorage } from "zustand/middleware";

const SCOPE_KEY = "lumapos_active_scope";

export interface StorageScope {
  businessId: string;
  userId: string;
}

let activeScope: StorageScope = {
  businessId: "default",
  userId: "anon",
};

function sanitizeSegment(raw: string | null | undefined, fallback: string): string {
  const clean = String(raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "");
  return clean || fallback;
}

export function getActiveStorageScope(): StorageScope {
  if (typeof window !== "undefined") {
    try {
      const saved = window.sessionStorage.getItem(SCOPE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as Partial<StorageScope>;
        if (parsed.businessId && parsed.userId) {
          activeScope = {
            businessId: sanitizeSegment(parsed.businessId, "default"),
            userId: sanitizeSegment(parsed.userId, "anon"),
          };
        }
      }
    } catch {
      // Gunakan scope in-memory
    }
  }
  return activeScope;
}

export function setActiveStorageScope(
  businessId: string | null | undefined,
  userId: string | null | undefined
): StorageScope {
  activeScope = {
    businessId: sanitizeSegment(businessId, "default"),
    userId: sanitizeSegment(userId, "anon"),
  };
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.setItem(SCOPE_KEY, JSON.stringify(activeScope));
    } catch {
      // noop
    }
  }
  return activeScope;
}

export function clearActiveStorageScope() {
  activeScope = { businessId: "default", userId: "anon" };
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.removeItem(SCOPE_KEY);
      window.sessionStorage.removeItem("lumapos:queue-summary");
    } catch {
      // noop
    }
  }
}

export function buildScopedStorageKey(baseName: string, level: "business" | "user"): string {
  const scope = getActiveStorageScope();
  if (level === "business") {
    return `lumapos:biz:${scope.businessId}:${baseName}`;
  }
  return `lumapos:user:${scope.businessId}:${scope.userId}:${baseName}`;
}

/**
 * Storage Zustand terisolasi per tenant (business_id) dan per user (user_id).
 * Saat akun lain login di browser yang sama, memori akun sebelumnya tetap tersimpan
 * di namespace sendiri dan tidak pernah bocor/bentrok antar akun.
 * Opsi `demoOnly: true` mematikan tulis/baca localStorage pada mode live PostgreSQL
 * agar data dummy tidak membebani RAM & disk browser.
 */
export function createScopedStorage(
  level: "business" | "user",
  options?: { demoOnly?: boolean }
) {
  const isNoopInLive =
    options?.demoOnly === true && process.env.NEXT_PUBLIC_ENABLE_DEMO_PREVIEW !== "true";

  const rawStorage: StateStorage = {
    getItem: (name) => {
      if (typeof window === "undefined" || isNoopInLive) return null;
      return window.localStorage.getItem(buildScopedStorageKey(name, level));
    },
    setItem: (name, value) => {
      if (typeof window === "undefined" || isNoopInLive) return;
      window.localStorage.setItem(buildScopedStorageKey(name, level), value);
    },
    removeItem: (name) => {
      if (typeof window === "undefined" || isNoopInLive) return;
      window.localStorage.removeItem(buildScopedStorageKey(name, level));
    },
  };
  return createJSONStorage(() => rawStorage);
}
