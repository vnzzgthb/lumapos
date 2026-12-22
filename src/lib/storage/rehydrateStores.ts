'use client';

import { isDemoPreviewEnabled } from "@/lib/utils";
import {
  clearActiveStorageScope,
  getActiveStorageScope,
  setActiveStorageScope,
} from "@/lib/storage/tenantStorage";
import { useAdminStore } from "@/stores/useAdminStore";
import { useFinanceStore } from "@/stores/useFinanceStore";
import { useOperationsStore } from "@/stores/useOperationsStore";
import { usePosCartStore } from "@/stores/usePosCartStore";
import { useShiftStore } from "@/stores/useShiftStore";

/**
 * Mengaktifkan isolasi memori per tenant (businessId) dan per akun (userId),
 * lalu memuat ulang (rehydrate) store Zustand aktif milik akun tersebut.
 */
export function syncTenantStorageScope(
  businessId: string | null | undefined,
  userId: string | null | undefined
) {
  const prev = getActiveStorageScope();
  const next = setActiveStorageScope(businessId, userId);

  if (prev.businessId !== next.businessId || prev.userId !== next.userId) {
    void usePosCartStore.persist.rehydrate();
    if (isDemoPreviewEnabled()) {
      void useShiftStore.persist.rehydrate();
      void useAdminStore.persist.rehydrate();
      void useFinanceStore.persist.rehydrate();
      void useOperationsStore.persist.rehydrate();
    }
  }
}

export function resetTenantSessionScope() {
  clearActiveStorageScope();
}
