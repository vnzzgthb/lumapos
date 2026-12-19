'use client';

import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { isDemoPreviewEnabled } from "@/lib/utils";

interface RealtimeSyncOptions {
  businessId?: string;
  userId?: string;
  mode: "owner" | "pos";
  onApprovalRequest?: (payload: Record<string, unknown>) => void;
}

/**
 * Listener Real-Time berbasis Server-Sent Events (/api/events -> PostgreSQL LISTEN/NOTIFY).
 * Bebas Supabase Realtime dan langsung menangani update KPI, katalog POS, serta Remote Kill Switch.
 */
export function useRealtimeSync({
  businessId,
  userId,
  mode,
  onApprovalRequest,
}: RealtimeSyncOptions) {
  const queryClient = useQueryClient();
  const router = useRouter();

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
        }

        if (mode === "owner" && data.event === "approval_updated") {
          queryClient.invalidateQueries({ queryKey: ["owner-security"] });
          queryClient.invalidateQueries({ queryKey: ["owner-overview"] });
          queryClient.invalidateQueries({ queryKey: ["approvals", businessId] });
          if (onApprovalRequest) onApprovalRequest(data);
        }

        if (mode === "pos" && data.event === "catalog_updated") {
          queryClient.invalidateQueries({ queryKey: ["pos-catalog", businessId] });
        }

        if (mode === "pos" && (data.event === "order_created" || data.event === "approval_updated")) {
          queryClient.invalidateQueries({ queryKey: ["pos-operations"] });
        }

        if (mode === "pos" && data.event === "session_revoked" && data.user_id === userId) {
          await fetch("/api/auth/logout", { method: "POST" });
          router.replace("/login?reason=session_revoked");
        }
      } catch {
        // Abaikan ping / pesan non-JSON
      }
    };

    return () => {
      evtSource.close();
    };
  }, [businessId, userId, mode, queryClient, router, onApprovalRequest]);
}
