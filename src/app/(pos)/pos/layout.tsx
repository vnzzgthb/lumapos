'use client';

import { useEffect } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { motion } from "framer-motion";
import {
  ShoppingBag,
  Clock,
  ReceiptText,
  UtensilsCrossed,
  Wrench,
  CreditCard,
  ChefHat,
  LockKeyhole,
  LayoutDashboard,
  Sparkles,
  Zap,
} from "lucide-react";
import { MOTION_SPRINGS } from "@/lib/motion/presets";
import { usePosCartStore } from "@/stores/usePosCartStore";
import { usePosLiveData } from "@/hooks/usePosLiveData";
import { useRealtimeSync } from "@/hooks/useRealtimeSync";
import { startOfflineSyncEngine } from "@/lib/offline/syncEngine";

const POS_RAIL_ITEMS = [
  { label: "Kasir POS", href: "/pos", icon: ShoppingBag },
  { label: "Shift & Blind Closing", href: "/pos/shift", icon: Clock },
  { label: "Meja F&B", href: "/pos/tables", icon: UtensilsCrossed },
  { label: "KDS Dapur Live", href: "/pos/kds", icon: ChefHat },
  { label: "Job Board Jasa", href: "/pos/jobs", icon: Wrench },
  { label: "Riwayat & Void", href: "/pos/history", icon: ReceiptText },
  { label: "Kasbon & Cicilan", href: "/pos/receivables", icon: CreditCard },
];

export default function PosLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const queryClient = useQueryClient();
  const { performanceMode, setPerformanceMode } = usePosCartStore();
  const { demoMode, me } = usePosLiveData();

  useRealtimeSync({
    mode: "pos",
    businessId: me?.businessId ?? undefined,
    userId: me?.userId,
  });

  useEffect(() => {
    if (demoMode) return;
    return startOfflineSyncEngine(() => {
      void queryClient.invalidateQueries({ queryKey: ["pos-catalog"] });
      void queryClient.invalidateQueries({ queryKey: ["pos-operations"] });
    });
  }, [demoMode, queryClient]);

  return (
    <div
      data-performance-mode={performanceMode}
      className="min-h-screen p-2.5 sm:p-4 lg:p-5"
    >
      <div className="glass-app-shell mx-auto flex min-h-[calc(100vh-2.5rem)] max-w-[1520px] flex-col overflow-hidden lg:flex-row">
        <aside className="flex items-center justify-between border-b border-white/70 bg-white/45 px-3 py-2.5 lg:w-[76px] lg:shrink-0 lg:flex-col lg:border-b-0 lg:border-r lg:py-5">
          <div className="flex items-center gap-2 lg:flex-col lg:gap-4">
            <Link
              href="/pos"
              title="LumaPOS Kasir"
              className="flex h-10 w-10 items-center justify-center rounded-2xl bg-pastel-lilac text-accent-violet"
            >
              <Sparkles className="h-5 w-5" strokeWidth={1.75} />
            </Link>

            <nav className="flex items-center gap-1 lg:flex-col">
              {POS_RAIL_ITEMS.map((item) => {
                const Icon = item.icon;
                const isActive =
                  item.href === "/pos"
                    ? pathname === "/pos"
                    : pathname.startsWith(item.href);

                return (
                  <Link
                    key={item.label}
                    href={item.href}
                    title={item.label}
                    className={`relative flex h-11 w-11 items-center justify-center rounded-control transition-colors ${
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
                  </Link>
                );
              })}
            </nav>
          </div>

          <div className="flex items-center gap-2 lg:flex-col">
            <button
              onClick={() =>
                setPerformanceMode(performanceMode === "full" ? "lite" : "full")
              }
              title={`Mode Performa: ${performanceMode === "full" ? "Glass Penuh" : "Mode Ringan Hemat GPU"}`}
              className={`flex h-10 w-10 items-center justify-center rounded-control border transition ${
                performanceMode === "lite"
                  ? "border-pastel-peach bg-semantic-warnBg text-semantic-warn"
                  : "border-white/80 bg-white/75 text-ink-secondary hover:text-accent-violet"
              }`}
            >
              <Zap className="h-4 w-4" strokeWidth={1.75} />
            </button>
            <Link
              href="/owner"
              title="Beralih ke Panel Pemilik"
              className="flex h-10 w-10 items-center justify-center rounded-control border border-white/80 bg-white/75 text-ink-secondary transition hover:text-accent-violet"
            >
              <LayoutDashboard className="h-4 w-4" strokeWidth={1.75} />
            </Link>
            <Link
              href="/pin-lock"
              title="Kunci Layar PIN Kasir"
              className="flex h-10 w-10 items-center justify-center rounded-control border border-pastel-lavender/60 bg-pastel-lilac/70 text-accent-violet transition hover:bg-pastel-lilac"
            >
              <LockKeyhole className="h-4 w-4" strokeWidth={1.75} />
            </Link>
          </div>
        </aside>

        <div className="flex flex-1 flex-col min-w-0">{children}</div>
      </div>
    </div>
  );
}
