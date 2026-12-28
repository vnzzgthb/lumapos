'use client';

import { useCallback } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { approvalRefreshDelay, lumaposApi } from "@/lib/api/client";
import { isDemoPreviewEnabled } from "@/lib/utils";
import { useOwnerFilterStore } from "@/hooks/useOwnerLiveData";

export interface LiveOutletInfo {
  id: string;
  name: string;
  code: string;
  address?: string | null;
  phone?: string | null;
  tax_rate: string | number;
  tax_inclusive: boolean;
  service_charge_rate: string | number;
  geofence_enabled: boolean;
  enabled_modes?: string[] | null;
  receipt_footer?: string | null;
  native_qris?: import("@/lib/pos/nativeQris").NativeQris | null;
  qris_image_path?: string | null;
  receipt_logo_path?: string | null;
  rounding_unit: string | number;
}

export interface LiveActiveShift {
  id: string;
  outlet_id: string;
  status: "open" | "closed";
  opening_cash: string | number;
  checkin_selfie_path: string | null;
  checkin_lat: number | null;
  checkin_lng: number | null;
  opened_at: string;
}

export interface LivePosTableRow {
  id: string;
  outlet_id: string;
  table_number: string;
  zone_name: string | null;
  capacity: number;
  status: "available" | "occupied" | "awaiting_payment";
  active_held_order_id: string | null;
  order_label: string | null;
  estimated_total: string | number | null;
  held_snapshot: { guestCount?: number; items?: unknown[] } | unknown[] | null;
  occupied_since: string | null;
}

export interface LiveServiceJobRow {
  id: string;
  job_number: string;
  object_label: string;
  object_details: {
    customerName?: string;
    phoneWa?: string;
    serviceName?: string;
    assignedStaff?: string;
    commissionPct?: number;
    amount?: number;
    estimatedDone?: string;
  } | null;
  status: "queued" | "in_progress" | "completed" | "picked_up" | "cancelled";
  estimated_done_at: string | null;
  wa_notified_at: string | null;
  created_at: string;
}

export interface LiveHeldOrderRow {
  id: string;
  label: string;
  table_id: string | null;
  order_type: "retail" | "dine_in" | "ojol" | "service" | "wholesale" | "takeaway" | "delivery";
  cart_snapshot: unknown;
  estimated_total: string | number;
  created_at: string;
}

export interface LiveShiftCashLogRow {
  id: string;
  log_type: "cash_in" | "petty_cash_out" | "cash_drop";
  category_coa_code: string | null;
  amount: string | number;
  notes: string;
  receipt_photo_path: string | null;
  created_at: string;
}

export interface LivePosOrderRow {
  id: string;
  shift_id?: string | null;
  invoice_number: string;
  public_receipt_token: string;
  order_type: string;
  table_number: string | null;
  net_amount: string | number;
  paid_amount: string | number;
  change_amount: string | number;
  reprint_count: number;
  status: "completed" | "voided" | "refunded_partial" | "refunded_full";
  kds_status: "queued" | "preparing" | "ready" | "served" | null;
  payment_method: string;
  created_at: string;
  items: {
    id: string;
    product_id: string;
    name: string;
    variant: string | null;
    unit_short?: string | null;
    qty: string | number;
    unit_price: string | number;
    line_total: string | number;
    kitchen_notes: string | null;
    kitchen_station: string | null;
  }[];
  pending_void: {
    expires_at: string;
    id: string;
    reason: string;
    disposition: "restock" | "write_off";
  } | null;
}

export interface LiveReceivableRow {
  id: string;
  customer_id: string;
  customer_name: string;
  phone_wa: string;
  credit_limit: string | number;
  invoice_number: string;
  original_amount: string | number;
  paid_amount: string | number;
  remaining_amount: string | number;
  due_date: string;
  status: "unpaid" | "partial" | "paid" | "overdue";
}

export interface LivePosOperationsData {
  outlet: LiveOutletInfo | null;
  activeShift: LiveActiveShift | null;
  tables: LivePosTableRow[];
  jobs: LiveServiceJobRow[];
  heldOrders: LiveHeldOrderRow[];
  shiftCashLogs: LiveShiftCashLogRow[];
  cashApprovals: {
    id: string;
    label: string;
    amount: string;
    expires_at: string;
    status: "pending" | "approved" | "rejected" | "expired";
  }[];
  orders: LivePosOrderRow[];
  receivables: LiveReceivableRow[];
  categories: {
    id: string;
    name: string;
    color_token: string | null;
    kitchen_station: string | null;
  }[];
  financialAccounts: {
    id: string;
    name: string;
    account_type: string;
    coa_code: string;
    mdr_rate_pct?: string | number;
    allow_pos_qris_mdr?: boolean;
    mdr_min_amount?: string | number;
  }[];
  customers: {
    id: string;
    name: string;
    phone_wa: string;
    points_balance: number;
    credit_enabled: boolean;
    credit_limit: string | number;
    current_debt: string | number;
  }[];
  vouchers?: {
    id: string;
    code: string;
    discount_type: "percentage" | "fixed_amount";
    discount_value: string | number;
    max_discount_amount: string | number | null;
    min_order_amount: string | number;
  }[];
}

export function usePosLiveData() {
  const demoMode = isDemoPreviewEnabled();
  const queryClient = useQueryClient();

  const meQuery = useQuery({
    queryKey: ["auth-me"],
    queryFn: lumaposApi.getMe,
    staleTime: 60_000,
  });

  const me = meQuery.data;
  const { selectedOutletId } = useOwnerFilterStore();
  const canSwitchOutlet = me?.role === "owner" || me?.role === "co_owner_finance";
  const requestedOutletId =
    canSwitchOutlet && selectedOutletId ? selectedOutletId : me?.outletId ?? undefined;

  const opsQuery = useQuery({
    queryKey: ["pos-operations", me?.businessId, me?.userId, requestedOutletId ?? "default"],
    queryFn: () =>
      lumaposApi.getPosOperations({
        outletId: requestedOutletId,
      }) as Promise<LivePosOperationsData>,
    refetchInterval: (q) => approvalRefreshDelay([
      ...(q.state.data?.orders.map((o) => o.pending_void?.expires_at) ?? []),
      ...(q.state.data?.cashApprovals?.filter((a) => a.status === "pending").map((a) => a.expires_at) ?? []),
    ]),
    enabled: !demoMode && Boolean(me?.businessId),
  });

  const effectiveOutletId = opsQuery.data?.outlet?.id ?? requestedOutletId ?? null;

  const invalidatePos = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ["pos-operations"] });
    void queryClient.invalidateQueries({ queryKey: ["pos-catalog"] });
  }, [queryClient]);

  return {
    demoMode,
    me,
    ops: opsQuery.data,
    opsLoading: !demoMode && (meQuery.isLoading || opsQuery.isLoading),
    effectiveOutletId,
    invalidatePos,
  };
}
