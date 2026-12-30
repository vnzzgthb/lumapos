'use client';
import Image from "next/image";

import { FilterScope } from "@/components/owner/FilterScope";
import { useEffect, useRef, useState } from "react";
import { BackToTop, useActiveRail } from "@/components/motion/ScrollControls";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { motion } from "framer-motion";
import {
  ShoppingBag,
  Inbox,
  Clock,
  ReceiptText,
  UtensilsCrossed,
  Wrench,
  CreditCard,
  ChefHat,
  LockKeyhole,
  LayoutDashboard,
  Zap,
  LogOut,
  KeyRound,
} from "lucide-react";
import { MOTION_SPRINGS } from "@/lib/motion/presets";
import { lumaposApi } from "@/lib/api/client";
import { isKdsItemVisible } from "@/lib/pos/kdsRouting";
import { usePosCartStore } from "@/stores/usePosCartStore";
import { usePosLiveData } from "@/hooks/usePosLiveData";
import { useRealtimeSync } from "@/hooks/useRealtimeSync";
import { startOfflineSyncEngine } from "@/lib/offline/syncEngine";
import { SessionIdleGuard } from "@/components/guards/SessionIdleGuard";
import {
  resetTenantSessionScope,
  syncTenantStorageScope,
} from "@/lib/storage/rehydrateStores";

const POS_RAIL_ITEMS = [
  { label: "Kasir POS", short: "Kasir", href: "/pos", icon: ShoppingBag, requiresMode: null },
  { label: "Shift & Blind Closing", short: "Shift", href: "/pos/shift", icon: Clock, requiresMode: null },
  { label: "Meja F&B", short: "Meja", href: "/pos/tables", icon: UtensilsCrossed, requiresMode: "fnb" as const },
  { label: "KDS Dapur Live", short: "Dapur", href: "/pos/kds", icon: ChefHat, requiresMode: "fnb" as const },
  { label: "Job Board Jasa", short: "Jasa", href: "/pos/jobs", icon: Wrench, requiresMode: "service" as const },
  { label: "Riwayat & Void", short: "Riwayat", href: "/pos/history", icon: ReceiptText, requiresMode: null },
  { label: "Kasbon & Cicilan", short: "Kasbon", href: "/pos/receivables", icon: CreditCard, requiresMode: null },
  { label: "Pesanan Kanal", short: "Kanal", href: "/pos/channels", icon: Inbox, requiresMode: null },
];

export default function PosLayout({ children }: { children: React.ReactNode }) {
  return <FilterScope><PosShell>{children}</PosShell></FilterScope>;
}

function PosShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { performanceMode, setPerformanceMode } = usePosCartStore();
  const { demoMode, me, ops, effectiveOutletId } = usePosLiveData();
  const [busyAction, setBusyAction] = useState(false);
  const [lockFailed, setLockFailed] = useState(false);

  const enabledModes = ops?.outlet?.enabled_modes;
  const visibleRailItems = POS_RAIL_ITEMS.filter((item) => {
    if (!item.requiresMode || demoMode || !enabledModes || enabledModes.length === 0) {
      return true;
    }
    return enabledModes.includes("hybrid") || enabledModes.includes(item.requiresMode);
  });

  const navRef = useActiveRail(pathname, visibleRailItems.length);
  const contentRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    contentRef.current?.scrollTo({ top: 0, behavior: "instant" });
  }, [pathname]);

  const canAccessOwnerDashboard =
    me?.role === "owner" || me?.role === "co_owner_finance";

  const staffInitials =
    (me?.fullName || "KS")
      .split(" ")
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() ?? "")
      .join("") || "KS";

  useEffect(() => {
    if (me?.userId) {
      syncTenantStorageScope(me.businessId, me.userId);
    }
  }, [me?.businessId, me?.userId]);

  useRealtimeSync({
    mode: "pos",
    businessId: me?.businessId ?? undefined,
    userId: me?.userId,
    sessionId: me?.sessionId,
  });

  useEffect(() => {
    if (demoMode || !me?.businessId || !effectiveOutletId) return;
    return startOfflineSyncEngine({ businessId: me.businessId, outletId: effectiveOutletId, userId: me.userId }, () => {
      void queryClient.invalidateQueries({ queryKey: ["pos-catalog"] });
      void queryClient.invalidateQueries({ queryKey: ["pos-operations"] });
    });
  }, [demoMode, me?.businessId, me?.userId, effectiveOutletId, queryClient]);

  const handleLockPin = async () => {
    if (busyAction) return;
    setBusyAction(true);
    setLockFailed(false);
    try {
      const result = await lumaposApi.lockShiftPinScreen();
      if (result?.ok) router.replace("/pin-lock");
      else setLockFailed(true);
    } catch {
      setLockFailed(true);
    } finally {
      setBusyAction(false);
    }
  };

  const handleLogout = async () => {
    if (busyAction) return;
    setBusyAction(true);
    try {
      await lumaposApi.logout();
    } finally {
      queryClient.clear();
      resetTenantSessionScope();
      window.location.assign("/login");
    }
  };

  return (
    <div
      data-performance-mode={performanceMode}
      className="min-h-dvh p-1.5 sm:p-3 lg:px-8 lg:py-4"
    >
      <SessionIdleGuard />
      {lockFailed && (
        <p role="alert" className="rounded-control bg-semantic-downBg px-4 py-3 text-sm font-semibold text-semantic-down">
          Layar belum terkunci. Jangan tinggalkan kasir. Periksa koneksi dan tekan tombol kunci lagi.
        </p>
      )}
      <div className="glass-app-shell mx-auto flex min-h-[calc(100dvh-0.75rem)] sm:min-h-[calc(100dvh-1.5rem)] md:min-h-0 max-w-[1360px] flex-col overflow-hidden md:h-[calc(100dvh-1.5rem)] md:flex-row lg:h-[calc(100dvh-2rem)]">
        <aside className="scroll-panel flex flex-col items-center justify-between gap-1.5 border-b border-white/70 bg-white/45 px-2 py-2 md:w-[74px] md:shrink-0 md:overflow-y-auto md:overscroll-contain md:border-b-0 md:border-r md:py-3">
          <div className="flex w-full shrink-0 items-center md:flex-col md:gap-2">
            <Link
              href="/pos"
              title="LumaPOS Terminal Kasir"
              className="hidden h-10 w-10 shrink-0 items-center justify-center rounded-2xl md:flex bg-pastel-lilac text-accent-violet"
            >
              <Image src="/icon.svg" width={36} height={36} alt="LumaPOS" />
            </Link>

            <nav ref={navRef} aria-label="Menu kasir" className="scroll-panel flex w-full items-center gap-1 overflow-x-auto md:flex-col md:overflow-visible">
              {visibleRailItems.map((item) => {
                const Icon = item.icon;
                const isActive =
                  item.href === "/pos"
                    ? pathname === "/pos"
                    : pathname.startsWith(item.href);
                const badgeCount =
                  item.href === "/pos/kds"
                    ? (ops?.orders ?? []).filter((o) => {
                        if (o.status !== "completed" || !o.kds_status || o.kds_status === "served") {
                          return false;
                        }
                        return o.items.some((it) =>
                          isKdsItemVisible(o.order_type, it.kitchen_station)
                        );
                      }).length
                    : item.href === "/pos/jobs"
                    ? (ops?.jobs ?? []).filter(
                        (j) => j.status === "queued" || j.status === "in_progress"
                      ).length
                    : item.href === "/pos/tables"
                    ? (ops?.tables ?? []).filter((t) => t.status !== "available").length
                    : 0;

                return (
                  <Link
                    key={item.label}
                    href={item.href}
                    aria-current={isActive ? "page" : undefined}
                    aria-label={badgeCount > 0 ? `${item.label} (${badgeCount} aktif)` : item.label}
                    title={badgeCount > 0 ? `${item.label} (${badgeCount} aktif)` : item.label}
                    className={`relative flex h-12 min-w-14 flex-1 flex-col items-center justify-center gap-0.5 rounded-control transition-colors md:h-14 md:w-full md:min-w-0 md:flex-none ${
                      isActive
                        ? "text-accent-violet"
                        : "text-ink-secondary hover:text-ink-primary"
                    }`}
                  >
                    {isActive && (
                      <motion.span
                        layoutId="posActiveRailPill"
                        transition={MOTION_SPRINGS.navPill}
                        className="absolute inset-0 rounded-control bg-gradient-to-br from-pastel-lilac to-pastel-rose/80"
                      />
                    )}
                    <Icon className="relative z-10 h-5 w-5" strokeWidth={1.75} />
                    <span className="relative max-w-full truncate text-[10px] font-semibold">{item.short}</span>
                    {badgeCount > 0 && (
                      <span className="absolute right-1 top-1 z-20 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-semantic-down px-1 text-[9px] font-bold text-white tabular-nums shadow-sm">
                        {badgeCount > 99 ? "99+" : badgeCount}
                      </span>
                    )}
                  </Link>
                );
              })}
            </nav>
          </div>

          <div className="order-first flex w-full shrink-0 items-center justify-between gap-1 md:order-last md:flex-col md:gap-1.5">
            {me && (
              <div
                title={`User Aktif: ${me.fullName} (${me.role})`}
                className="flex h-10 w-10 items-center justify-center rounded-full bg-gradient-to-br from-pastel-lavender to-pastel-periwinkle text-[11px] font-bold text-ink-primary shadow-sm"
              >
                {staffInitials}
              </div>
            )}

            <button
              type="button"
              onClick={() =>
                setPerformanceMode(performanceMode === "full" ? "lite" : "full")
              }
              aria-pressed={performanceMode === "lite"}
              title={`Mode Performa: ${
                performanceMode === "full" ? "Glass Penuh" : "Mode Ringan Cepat (Hemat GPU)"
              }`}
              className={`flex h-10 w-10 items-center justify-center rounded-control border transition ${
                performanceMode === "lite"
                  ? "border-pastel-peach bg-semantic-warnBg text-semantic-warn"
                  : "border-white/80 bg-white/75 text-ink-secondary hover:text-accent-violet"
              }`}
            >
              <Zap className="h-4 w-4" strokeWidth={1.75} />
            </button>

            {canAccessOwnerDashboard && (
              <Link
                href="/owner"
                title="Beralih ke Dashboard Admin Utama (Khusus Owner/Finance)"
                className="flex h-10 w-10 items-center justify-center rounded-control border border-white/80 bg-white/75 text-ink-secondary transition hover:text-accent-violet"
              >
                <LayoutDashboard className="h-4 w-4" strokeWidth={1.75} />
              </Link>
            )}

            <Link
              href="/change-password"
              title="Ganti Password Akun"
              className="flex h-10 w-10 items-center justify-center rounded-control border border-white/80 bg-white/75 text-ink-secondary transition hover:text-accent-violet"
            >
              <KeyRound className="h-4 w-4" strokeWidth={1.75} />
            </Link>

            <button
              type="button"
              disabled={busyAction}
              onClick={() => void handleLockPin()}
              title="Kunci Layar PIN Kasir"
              className="flex h-10 w-10 items-center justify-center rounded-control border border-pastel-lavender/60 bg-pastel-lilac/70 text-accent-violet transition hover:bg-pastel-lilac disabled:opacity-50"
            >
              <LockKeyhole className="h-4 w-4" strokeWidth={1.75} />
            </button>

            <button
              type="button"
              disabled={busyAction}
              onClick={() => void handleLogout()}
              title="Keluar / Ganti User Kasir"
              className="flex h-10 w-10 items-center justify-center rounded-control border border-semantic-down/25 bg-semantic-downBg text-semantic-down transition hover:bg-pastel-peach/50 disabled:opacity-50"
            >
              <LogOut className="h-4 w-4" strokeWidth={1.75} />
            </button>
          </div>
        </aside>

        <div ref={contentRef} className="scroll-panel flex flex-1 flex-col min-w-0 min-h-0 md:overflow-y-auto">{children}</div>
      </div>
      <BackToTop className="bottom-[calc(4.5rem+env(safe-area-inset-bottom))] right-3 md:hidden" />
    </div>
  );
}
