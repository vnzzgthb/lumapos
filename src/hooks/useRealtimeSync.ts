'use client';

import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { isDemoPreviewEnabled } from "@/lib/utils";
import { resetTenantSessionScope } from "@/lib/storage/rehydrateStores";

export interface LiveOwnerAlert {
  id: string;
  title: string;
  detail: string;
  href: string;
  linkLabel: string;
  tone: "info" | "warn" | "danger";
}

interface RealtimeSyncOptions {
  businessId?: string;
  userId?: string;
  sessionId?: string | null;
  mode: "owner" | "pos";
  onApprovalRequest?: (payload: Record<string, unknown>) => void;
  onLiveAlert?: (alert: LiveOwnerAlert) => void;
}

/**
 * Listener Real-Time berbasis Server-Sent Events (/api/events -> PostgreSQL LISTEN/NOTIFY).
 * Bebas Supabase Realtime dan langsung menangani update KPI, shift, petty cash, anti-fraud, katalog POS, serta Remote Kill Switch & Single-Session.
 */
export function useRealtimeSync({
  businessId,
  userId,
  sessionId,
  mode,
  onApprovalRequest,
  onLiveAlert,
}: RealtimeSyncOptions) {
  const queryClient = useQueryClient();

  useEffect(() => {
    if (isDemoPreviewEnabled() || !businessId) return;

    const evtSource = new EventSource("/api/events");

    evtSource.onmessage = async (event) => {
      try {
        const data = JSON.parse(event.data) as {
          event: string;
          user_id?: string;
          [key: string]: unknown;
        };

        if (mode === "owner" && data.event === "order_created") {
          queryClient.invalidateQueries({ queryKey: ["owner-overview"] });
          queryClient.invalidateQueries({ queryKey: ["owner-accounting"] });
          queryClient.invalidateQueries({ queryKey: ["owner-finance"] });
          queryClient.invalidateQueries({ queryKey: ["owner-inventory"] });
          queryClient.invalidateQueries({ queryKey: ["owner-products"] });
          queryClient.invalidateQueries({ queryKey: ["owner-crm"] });
        }

        if (mode === "owner" && data.event === "approval_updated") {
          queryClient.invalidateQueries({ queryKey: ["owner-security"] });
          queryClient.invalidateQueries({ queryKey: ["owner-overview"] });
          queryClient.invalidateQueries({ queryKey: ["approvals", businessId] });
          if (onApprovalRequest) onApprovalRequest(data);
        }

        if (mode === "owner" && data.event === "shift_updated") {
          queryClient.invalidateQueries({ queryKey: ["owner-staff"] });
          queryClient.invalidateQueries({ queryKey: ["owner-overview"] });
          const status = String(data.status ?? "open");
          const variance = Number(data.cash_variance ?? 0);
          if (onLiveAlert) {
            if (status === "closed" && variance < 0) {
              onLiveAlert({
                id: `shift-${String(data.shift_id ?? Date.now())}`,
                title: "Peringatan Selisih Kas (Tekor) Blind Closing",
                detail: `Shift kasir ditutup dengan selisih -Rp ${Math.abs(variance).toLocaleString("id-ID")}. Otomatis masuk potongan.`,
                href: "/owner/staff",
                linkLabel: "Periksa Log Shift & Potongan",
                tone: "danger",
              });
            } else {
              onLiveAlert({
                id: `shift-${String(data.shift_id ?? Date.now())}-${status}`,
                title: status === "open" ? "Kasir Membuka Shift Baru" : "Shift Kasir Ditutup",
                detail:
                  status === "open"
                    ? "Absensi check-in kasir baru saja tercatat di PostgreSQL."
                    : "Blind closing selesai tanpa selisih minus.",
                href: "/owner/staff",
                linkLabel: "Lihat Absensi Shift",
                tone: "info",
              });
            }
          }
        }

        if (mode === "owner" && data.event === "cash_log_created") {
          queryClient.invalidateQueries({ queryKey: ["owner-finance"] });
          queryClient.invalidateQueries({ queryKey: ["owner-accounting"] });
          queryClient.invalidateQueries({ queryKey: ["owner-overview"] });
          const amt = Number(data.amount ?? 0);
          const logType = String(data.log_type ?? "petty_cash_out");
          const label =
            logType === "cash_drop"
              ? "Cash Drop Brankas"
              : logType === "cash_in"
              ? "Kas Masuk Laci"
              : "Petty Cash Keluar";
          if (onLiveAlert) {
            onLiveAlert({
              id: `cashlog-${String(data.log_id ?? Date.now())}`,
              title: `Mutasi Kas Kasir: ${label}`,
              detail: `Rp ${amt.toLocaleString("id-ID")} — ${String(data.notes ?? "Tanpa catatan")}`,
              href: "/owner/finance",
              linkLabel: "Buka Kas & Keuangan",
              tone: "warn",
            });
          }
        }

        if (mode === "owner" && data.event === "cart_cancel_logged") {
          queryClient.invalidateQueries({ queryKey: ["owner-security"] });
          const val = Number(data.cancelled_value ?? 0);
          if (onLiveAlert && val >= 50000) {
            onLiveAlert({
              id: `cancel-${Date.now()}`,
              title: "Anti-Fraud: Hapus Item Keranjang Bernilai Besar",
              detail: `${String(data.product_name ?? "Item")} (Rp ${val.toLocaleString("id-ID")}) dibatalkan sebelum bayar.`,
              href: "/owner/security",
              linkLabel: "Cek Log Anti-Fraud",
              tone: "danger",
            });
          }
        }

        if (mode === "owner" && data.event === "ops_updated") {
          queryClient.invalidateQueries({ queryKey: ["owner-staff"] });
          queryClient.invalidateQueries({ queryKey: ["owner-crm"] });
          queryClient.invalidateQueries({ queryKey: ["owner-overview"] });
        }

        if (mode === "pos" && (data.event === "catalog_updated" || data.event === "order_created")) {
          queryClient.invalidateQueries({ queryKey: ["pos-catalog", businessId] });
        }

        if (
          mode === "pos" &&
          (data.event === "order_created" ||
            data.event === "approval_updated" ||
            data.event === "ops_updated" ||
            data.event === "shift_updated" ||
            data.event === "cash_log_created")
        ) {
          queryClient.invalidateQueries({ queryKey: ["pos-operations"] });
        }

        if (
          data.event === "session_revoked" &&
          ((sessionId && data.session_id === sessionId) ||
            (!sessionId && userId && data.user_id === userId))
        ) {
          await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
          queryClient.clear();
          resetTenantSessionScope();
          window.location.assign("/login?reason=session_revoked");
        }
      } catch {
        // Abaikan ping / pesan non-JSON
      }
    };

    return () => {
      evtSource.close();
    };
  }, [businessId, userId, sessionId, mode, queryClient, onApprovalRequest, onLiveAlert]);
}
