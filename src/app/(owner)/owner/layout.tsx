'use client';

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import {
  LayoutDashboard,
  Wallet,
  Clock,
  ShoppingCart,
  Package,
  Boxes,
  BookOpenCheck,
  Users,
  UserCheck,
  BarChart3,
  ShieldCheck,
  Sparkles,
  Search,
  Bell,
  Calendar,
  ChevronDown,
  Store,
  ChevronRight,
  LogOut,
  ShieldAlert,
  X,
  Zap,
  KeyRound,
} from "lucide-react";
import { MOTION_SPRINGS } from "@/lib/motion/presets";
import { approvalRefreshDelay, lumaposApi } from "@/lib/api/client";
import { useRealtimeSync, type LiveOwnerAlert } from "@/hooks/useRealtimeSync";
import {
  useOwnerFilterStore,
  useOwnerSession,
  type LiveStaffPayload,
} from "@/hooks/useOwnerLiveData";
import { useAdminStore } from "@/stores/useAdminStore";
import { usePosCartStore } from "@/stores/usePosCartStore";
import { SessionIdleGuard } from "@/components/guards/SessionIdleGuard";
import { OwnerAiAssistant } from "@/components/owner/OwnerAiAssistant";
import {
  resetTenantSessionScope,
  syncTenantStorageScope,
} from "@/lib/storage/rehydrateStores";

const OWNER_NAV_ITEMS = [
  { label: "Overview", href: "/owner", icon: LayoutDashboard, title: "Overview", subtitle: "Pantau omzet, laba bersih, dan operasional cabang secara real-time." },
  { label: "Produk & BOM", href: "/owner/products", icon: Package, title: "Produk & BOM", subtitle: "Master katalog universal, harga grosir, konversi UoM, dan kalkulator HPP." },
  { label: "Stok & Opname", href: "/owner/inventory", icon: Boxes, title: "Inventaris & Opname", subtitle: "Saldo stok real-time, batch kedaluwarsa FIFO, transfer cabang, dan stock opname." },
  { label: "Pembelian (PO)", href: "/owner/purchases", icon: ShoppingCart, title: "Pembelian & Supplier", subtitle: "Purchase order, alokasi landed cost ke HPP, dan direktori pemasok." },
  { label: "Kas & Keuangan", href: "/owner/finance", icon: Wallet, title: "Keuangan & Multi-Kas", subtitle: "Rekening bank/QRIS, transfer kas, OPEX berulang, aset tetap, prive & AP." },
  { label: "Akuntansi", href: "/owner/accounting", icon: BookOpenCheck, title: "Akuntansi SAK EMKM", subtitle: "29 CoA, jurnal double-entry otomatis, Laba Rugi, Neraca, Arus Kas & PPh 0,5%." },
  { label: "Laporan (23)", href: "/owner/reports", icon: BarChart3, title: "Pusat 23 Laporan", subtitle: "Analisis lengkap penjualan, stok, anti-fraud, SAK EMKM & ekspor PDF/Excel." },
  { label: "CRM & Promo", href: "/owner/crm", icon: Users, title: "CRM RFM & Promo", subtitle: "Segmentasi pelanggan otomatis, poin loyalti, limit kasbon & kampanye voucher." },
  { label: "SDM & Cabang", href: "/owner/staff", icon: UserCheck, title: "SDM, Komisi & Cabang", subtitle: "Kelola akun login pegawai (Username + PIN), absensi shift, gaji/komisi, struk & QRIS." },
  { label: "Security Hub", href: "/owner/security", icon: ShieldCheck, title: "Security & Anti-Fraud", subtitle: "Remote approval, active devices kill switch, immutable audit trail & cart audit." },
];

export default function OwnerLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { demoMode, me } = useOwnerSession();
  const { approvals: demoApprovals, outlets: demoOutlets } = useAdminStore();
  const { performanceMode, setPerformanceMode } = usePosCartStore();

  useEffect(() => {
    if (me?.userId) {
      syncTenantStorageScope(me.businessId, me.userId);
    }
  }, [me?.businessId, me?.userId]);
  const {
    selectedOutletId,
    startDate,
    endDate,
    setSelectedOutletId,
    setDateRange,
    today,
    followMonth,
    selectMonth,
    syncToday,
  } = useOwnerFilterStore();

  useEffect(() => {
    if (demoMode) return;
    let alarm: number;
    const sync = () => {
      window.clearTimeout(alarm);
      const now = new Date();
      syncToday(now);
      const date = useOwnerFilterStore.getState().today;
      const nextMidnight = Date.parse(date + "T00:00:00+07:00") + 86_400_000;
      alarm = window.setTimeout(sync, nextMidnight - now.getTime() + 100);
    };
    sync();
    window.addEventListener("pageshow", sync);
    window.addEventListener("focus", sync);
    document.addEventListener("visibilitychange", sync);
    return () => {
      window.clearTimeout(alarm);
      window.removeEventListener("pageshow", sync);
      window.removeEventListener("focus", sync);
      document.removeEventListener("visibilitychange", sync);
    };
  }, [demoMode, syncToday]);

  // The static build can predate the user's WIB calendar by days or months.
  const [calendarReady, setCalendarReady] = useState(false);
  useEffect(() => setCalendarReady(true), []);
  const [dateOpen, setDateOpen] = useState(false);
  const [quickSearch, setQuickSearch] = useState("");
  const [loggingOut, setLoggingOut] = useState(false);
  const [liveToast, setLiveToast] = useState<LiveOwnerAlert | null>(null);

  const isWarehouseStaff = me?.role === "warehouse_staff";
  const canOpenPos = demoMode || me?.role === "owner";
  const visibleNavItems = isWarehouseStaff
    ? OWNER_NAV_ITEMS.filter((i) => i.href === "/owner/inventory" || i.href === "/owner/purchases")
    : OWNER_NAV_ITEMS;

  const staffQuery = useQuery({
    queryKey: ["owner-staff", "directory", me?.businessId, today.slice(0, 7)],
    queryFn: () => lumaposApi.getOwnerStaff() as Promise<LiveStaffPayload>,
    enabled: !demoMode && Boolean(me?.businessId) && !isWarehouseStaff,
  });

  const securityQuery = useQuery({
    queryKey: ["owner-security", me?.businessId, "pending", selectedOutletId, today],
    queryFn: () =>
      lumaposApi.getOwnerSecurity(selectedOutletId || undefined, { view: "pending" }) as Promise<{
        approvals: { id: string; status: string; expires_at: string }[];
      }>,
    refetchInterval: (q) => approvalRefreshDelay(
      q.state.data?.approvals?.filter((a) => a.status === "pending").map((a) => a.expires_at) ?? []
    ),
    enabled: !demoMode && Boolean(me?.businessId) && !isWarehouseStaff,
  });

  const handleApprovalNotification = useCallback((payload: Record<string, unknown>) => {
    setLiveToast({
      id: String(payload.request_id ?? Date.now()),
      title: `Pembaruan Remote Approval (${String(payload.request_type ?? "void_order")
        .replace(/_/g, " ")
        .toUpperCase()})`,
      detail: `Status: ${String(payload.status ?? "pending")}. Periksa di Security Hub.`,
      href: "/owner/security",
      linkLabel: "Buka Antrean Approval",
      tone: "warn",
    });
  }, []);

  const handleLiveAlert = useCallback((alert: LiveOwnerAlert) => {
    setLiveToast(alert);
  }, []);

  useRealtimeSync({
    mode: "owner",
    businessId: me?.businessId ?? undefined,
    userId: me?.userId,
    sessionId: me?.sessionId,
    onApprovalRequest: handleApprovalNotification,
    onLiveAlert: handleLiveAlert,
  });

  const liveOutlets = staffQuery.data?.outlets ?? [];
  const outletList = demoMode
    ? demoOutlets.map((o) => ({ id: o.id, name: o.name }))
    : liveOutlets.map((o) => ({ id: o.id, name: o.name }));
  const outletCount = demoMode ? demoOutlets.length : liveOutlets.length;

  const pendingApprovals = demoMode
    ? demoApprovals.filter((a) => a.status === "pending").length
    : (securityQuery.data?.approvals ?? []).filter((a) => a.status === "pending").length;

  const activeMeta =
    OWNER_NAV_ITEMS.find((i) => i.href === pathname) ?? OWNER_NAV_ITEMS[0];

  const adminWa = (process.env.NEXT_PUBLIC_ADMIN_WHATSAPP ?? "").replace(/\D/g, "");
  const expiryDaysLeft = (() => {
    if (demoMode || !me?.licenseExpiresAt) return null;
    const diff = new Date(me.licenseExpiresAt).getTime() - Date.now();
    const days = Math.ceil(diff / 86_400_000);
    return days <= 7 ? Math.max(0, days) : null;
  })();

  const userDisplayName = me?.fullName || "Pemilik Usaha";
  const userRoleLabel =
    me?.role === "warehouse_staff"
      ? "Staf Gudang • Inventaris"
      : me?.role === "co_owner_finance"
      ? "Co-Owner Finance • Admin"
      : "Admin Utama (Owner)";
  const userInitials =
    userDisplayName
      .split(" ")
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() ?? "")
      .join("") || "OW";

  const handleLogout = async () => {
    setLoggingOut(true);
    try {
      await lumaposApi.logout();
    } finally {
      queryClient.clear();
      resetTenantSessionScope();
      window.location.assign("/login");
    }
  };

  const applyPresetRange = (days: number | "month") => {
    const fmtWib = (d: Date) =>
      new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(d);
    const now = new Date();
    const end = fmtWib(now);
    if (days === "month") {
      syncToday(now);
      selectMonth(end.slice(0, 7));
    } else {
      const start = fmtWib(new Date(now.getTime() - (days - 1) * 86_400_000));
      setDateRange(start, end);
    }
    setDateOpen(false);
  };

  if (!calendarReady) return <main role="status" className="p-5 text-sm text-ink-secondary">Memuat dasbor…</main>;

  return (
    <div
      data-performance-mode={performanceMode}
      className="min-h-screen p-3 sm:p-5 lg:px-10 lg:py-6"
    >
      <SessionIdleGuard />
      {/* Real-Time Owner Alert Toast (Approval, Shift, Petty Cash, Anti-Fraud) */}
      <AnimatePresence>
        {liveToast && (
          <motion.div
            key={liveToast.id}
            initial={{ opacity: 0, y: -14, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -10, scale: 0.96 }}
            transition={MOTION_SPRINGS.toast}
            className={`fixed right-5 top-5 z-50 flex max-w-sm items-start gap-3 rounded-2xl border bg-white/95 p-4 shadow-shell backdrop-blur-md ${
              liveToast.tone === "danger"
                ? "border-semantic-down/40"
                : liveToast.tone === "warn"
                ? "border-pastel-peach"
                : "border-pastel-lavender"
            }`}
          >
            <span
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                liveToast.tone === "danger"
                  ? "bg-semantic-downBg text-semantic-down"
                  : liveToast.tone === "warn"
                  ? "bg-semantic-warnBg text-semantic-warn"
                  : "bg-pastel-lilac text-accent-violet"
              }`}
            >
              <ShieldAlert className="h-4 w-4" strokeWidth={1.75} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-bold text-ink-primary">{liveToast.title}</p>
              <p className="mt-0.5 text-[11px] text-ink-secondary">{liveToast.detail}</p>
              <Link
                href={liveToast.href}
                onClick={() => setLiveToast(null)}
                className="mt-1.5 inline-block text-[11px] font-bold text-accent-violet hover:underline"
              >
                {liveToast.linkLabel}
              </Link>
            </div>
            <button
              onClick={() => setLiveToast(null)}
              aria-label="Tutup notifikasi"
              className="text-ink-muted hover:text-ink-primary"
            >
              <X className="h-4 w-4" strokeWidth={1.75} />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="glass-app-shell mx-auto flex min-h-[calc(100vh-3rem)] max-w-[1320px] flex-col overflow-hidden md:flex-row">
        <aside className="flex w-full flex-col justify-between border-b border-white/70 bg-white/45 p-3 md:w-[196px] lg:w-[210px] md:shrink-0 md:border-b-0 md:border-r md:p-3.5">
          <div>
            <div className="mb-3 flex items-center justify-between gap-2 px-1 md:mb-4 md:px-2">
              <Link href="/owner" className="flex items-center gap-2">
                <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-pastel-lilac text-accent-violet">
                  <Sparkles className="h-4 w-4" strokeWidth={1.75} />
                </div>
                <span className="text-base font-bold tracking-tight text-ink-primary">LumaPOS</span>
              </Link>
              {canOpenPos && (
                <Link
                  href="/pos"
                  className="cta-pastel-gradient inline-flex h-8 items-center gap-1 rounded-full px-3 text-[11px] font-bold md:hidden"
                >
                  <span>Kasir POS</span>
                  <ChevronRight className="h-3.5 w-3.5" strokeWidth={2} />
                </Link>
              )}
            </div>

            <nav className="flex gap-1 overflow-x-auto pb-1.5 md:flex-col md:overflow-visible md:pb-0">
              {visibleNavItems.map((item) => {
                const Icon = item.icon;
                const isActive =
                  item.href === "/owner"
                    ? pathname === "/owner"
                    : pathname.startsWith(item.href);

                return (
                  <Link
                    key={item.label}
                    href={item.href}
                    className={`relative flex shrink-0 items-center justify-between gap-2 rounded-control px-3 py-2 text-[13px] font-medium transition-colors ${
                      isActive
                        ? "text-accent-violet"
                        : "text-ink-secondary hover:text-ink-primary"
                    }`}
                  >
                    {isActive && (
                      <motion.span
                        layoutId="ownerActiveNavPill"
                        transition={MOTION_SPRINGS.navPill}
                        className="absolute inset-0 rounded-control bg-gradient-to-r from-pastel-lilac to-pastel-rose/70"
                      />
                    )}
                    <span className="relative z-10 flex items-center gap-3">
                      <Icon className="h-[18px] w-[18px]" strokeWidth={1.75} />
                      <span>{item.label}</span>
                    </span>
                    {item.href === "/owner/security" && pendingApprovals > 0 && (
                      <span className="relative z-10 flex h-5 min-w-[20px] items-center justify-center rounded-full bg-semantic-down px-1.5 text-[10px] font-bold text-white tabular-nums">
                        {pendingApprovals}
                      </span>
                    )}
                  </Link>
                );
              })}
            </nav>
          </div>

          <div className="mt-4 hidden flex-col gap-3 md:flex">
            {canOpenPos && (
              <div className="rounded-card border border-white/90 bg-white/80 p-4 shadow-bento">
                <div className="mb-2 flex h-8 w-8 items-center justify-center rounded-xl bg-pastel-periwinkle/35 text-accent-periwinkle">
                  <Clock className="h-4 w-4" strokeWidth={1.75} />
                </div>
                <p className="text-xs font-bold text-ink-primary">Operasional POS Live</p>
                <p className="mt-1 text-[11px] leading-relaxed text-ink-secondary">
                  {outletCount} cabang aktif • {pendingApprovals} approval menunggu.
                </p>
                <Link
                  href="/pos"
                  className="cta-pastel-gradient mt-3 flex h-9 w-full items-center justify-center gap-1.5 rounded-control text-xs font-semibold"
                >
                  <span>Buka Panel Kasir</span>
                  <ChevronRight className="h-3.5 w-3.5" strokeWidth={2} />
                </Link>
                {me?.isPlatformAdmin && (
                  <Link
                    href="/superadmin"
                    className="mt-2 flex h-8 w-full items-center justify-center rounded-control border border-pastel-lavender bg-pastel-lilac/40 text-[11px] font-bold text-accent-violet transition hover:bg-pastel-lilac/70"
                  >
                    Super Admin Whitelist
                  </Link>
                )}
              </div>
            )}

            <div className="flex items-center justify-between gap-2 rounded-2xl border border-white/80 bg-white/70 px-3 py-2.5">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-pastel-lavender to-pastel-periwinkle text-xs font-bold text-ink-primary">
                  {userInitials}
                </div>
                <div className="min-w-0">
                  <p className="truncate text-xs font-bold text-ink-primary">{userDisplayName}</p>
                  <p className="truncate text-[11px] text-ink-secondary">{userRoleLabel}</p>
                </div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <Link
                  href="/change-password"
                  title="Ganti Password Akun"
                  aria-label="Ganti Password Akun"
                  className="flex h-8 w-8 items-center justify-center rounded-xl text-ink-secondary transition hover:bg-pastel-lilac/60 hover:text-accent-violet"
                >
                  <KeyRound className="h-4 w-4" strokeWidth={1.75} />
                </Link>
                <button
                  type="button"
                  disabled={loggingOut}
                  onClick={() => void handleLogout()}
                  title="Keluar Sesi"
                  aria-label="Keluar Sesi"
                  className="flex h-8 w-8 items-center justify-center rounded-xl text-ink-secondary transition hover:bg-semantic-downBg hover:text-semantic-down disabled:opacity-50"
                >
                  <LogOut className="h-4 w-4" strokeWidth={1.75} />
                </button>
              </div>
            </div>
          </div>
        </aside>

        <div className="flex flex-1 flex-col min-w-0">
          <header className="flex flex-wrap items-center justify-between gap-3 border-b border-white/60 px-4 py-3 sm:px-5">
            <div>
              <h1 className="text-xl font-bold tracking-tight text-ink-primary">
                {activeMeta.title}
              </h1>
              <p className="text-[11px] text-ink-secondary">{activeMeta.subtitle}</p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <div className="relative flex items-center">
                <Search
                  className="pointer-events-none absolute left-3.5 h-4 w-4 text-ink-muted"
                  strokeWidth={1.75}
                />
                <input
                  type="text"
                  value={quickSearch}
                  onChange={(e) => setQuickSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      setQuickSearch("");
                      return;
                    }
                    if (e.key === "Enter" && quickSearch.trim()) {
                      const q = quickSearch.trim().toLowerCase();
                      const match = OWNER_NAV_ITEMS.find(
                        (item) =>
                          item.label.toLowerCase().includes(q) ||
                          item.title.toLowerCase().includes(q) ||
                          item.subtitle.toLowerCase().includes(q)
                      );
                      setQuickSearch("");
                      router.push(match ? match.href : "/owner/products");
                    }
                  }}
                  placeholder="Cari menu, fitur..."
                  className="h-10 w-44 rounded-full border border-white/90 bg-white/80 pl-10 pr-4 text-xs text-ink-primary placeholder:text-ink-muted focus:border-accent-violet focus:outline-none sm:w-52"
                />
                {quickSearch.trim().length > 0 && (
                  <div className="absolute left-0 top-12 z-40 w-64 rounded-2xl border border-pastel-lavender bg-white/95 p-1.5 shadow-shell backdrop-blur-md">
                    {OWNER_NAV_ITEMS.filter((item) => {
                      const q = quickSearch.trim().toLowerCase();
                      return (
                        item.label.toLowerCase().includes(q) ||
                        item.title.toLowerCase().includes(q) ||
                        item.subtitle.toLowerCase().includes(q)
                      );
                    })
                      .slice(0, 6)
                      .map((item) => {
                        const Icon = item.icon;
                        return (
                          <button
                            key={item.href}
                            type="button"
                            onClick={() => {
                              setQuickSearch("");
                              router.push(item.href);
                            }}
                            className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs transition hover:bg-pastel-lilac/60"
                          >
                            <Icon className="h-4 w-4 shrink-0 text-accent-violet" strokeWidth={1.75} />
                            <div className="min-w-0">
                              <p className="truncate font-bold text-ink-primary">{item.label}</p>
                              <p className="truncate text-[10px] text-ink-muted">{item.title}</p>
                            </div>
                          </button>
                        );
                      })}
                    {OWNER_NAV_ITEMS.filter((item) => {
                      const q = quickSearch.trim().toLowerCase();
                      return (
                        item.label.toLowerCase().includes(q) ||
                        item.title.toLowerCase().includes(q) ||
                        item.subtitle.toLowerCase().includes(q)
                      );
                    }).length === 0 && (
                      <p className="px-3 py-2 text-[11px] text-ink-muted">
                        Menu tidak ditemukan. Tekan Enter untuk ke Produk &amp; BOM.
                      </p>
                    )}
                  </div>
                )}
              </div>

              <div className="relative flex h-10 items-center rounded-full border border-white/90 bg-white/80 px-3 text-xs font-medium text-ink-primary transition hover:border-pastel-lavender">
                <Store className="mr-1.5 h-3.5 w-3.5 shrink-0 text-accent-violet" strokeWidth={1.75} />
                <select
                  aria-label="Filter Cabang"
                  value={selectedOutletId}
                  onChange={(e) => setSelectedOutletId(e.target.value)}
                  className="bg-transparent pr-1 text-xs font-medium text-ink-primary focus:outline-none"
                >
                  <option value="">Semua Cabang ({outletCount})</option>
                  {outletList.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
                </select>
              </div>

              <button
                type="button"
                onClick={() =>
                  setPerformanceMode(performanceMode === "full" ? "lite" : "full")
                }
                title={
                  performanceMode === "lite"
                    ? "Mode Ringan Cepat Aktif (Klik untuk Efek Glass Blur)"
                    : "Mode Glass Blur Aktif (Klik untuk Mode Ringan Cepat)"
                }
                className={`flex h-10 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition ${
                  performanceMode === "lite"
                    ? "border-pastel-peach bg-semantic-warnBg text-semantic-warn"
                    : "border-white/90 bg-white/80 text-ink-secondary hover:border-pastel-lavender"
                }`}
              >
                <Zap className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span className="hidden sm:inline">
                  {performanceMode === "lite" ? "Mode Cepat" : "Glass"}
                </span>
              </button>

              <Link
                href="/owner/security"
                aria-label="Notifikasi Approval"
                className="relative flex h-10 w-10 items-center justify-center rounded-full border border-white/90 bg-white/80 text-ink-primary transition hover:border-pastel-lavender"
              >
                <Bell className="h-4 w-4" strokeWidth={1.75} />
                {pendingApprovals > 0 && (
                  <span className="absolute right-2 top-2 flex h-4 w-4 items-center justify-center rounded-full bg-semantic-down text-[10px] font-bold text-white tabular-nums">
                    {pendingApprovals}
                  </span>
                )}
              </Link>

              <div className="relative w-full sm:w-auto">
                <button
                  type="button"
                  aria-expanded={dateOpen}
                  onClick={() => setDateOpen((v) => !v)}
                  className="flex h-10 items-center gap-2 rounded-full border border-white/90 bg-white/80 px-3.5 text-xs font-medium text-ink-primary transition hover:border-pastel-lavender"
                >
                  <Calendar className="h-3.5 w-3.5 text-accent-violet" strokeWidth={1.75} />
                  <span className="tabular-nums">
                    {demoMode ? "Desember 2026" : `${startDate} s/d ${endDate}`}
                  </span>
                  <ChevronDown className="h-3.5 w-3.5 text-ink-muted" strokeWidth={1.75} />
                </button>

                {dateOpen && (
                  <div className="absolute left-0 top-12 z-40 w-72 max-w-full space-y-3 sm:left-auto sm:right-0 sm:max-w-none rounded-2xl border border-pastel-lilac bg-white/95 p-4 shadow-shell backdrop-blur-md">
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        onClick={() => applyPresetRange(7)}
                        className="flex-1 rounded-full bg-pastel-lilac/70 py-1 text-[11px] font-semibold text-accent-violet"
                      >
                        7 Hari
                      </button>
                      <button
                        type="button"
                        onClick={() => applyPresetRange("month")}
                        className="flex-1 rounded-full bg-pastel-lilac/70 py-1 text-[11px] font-semibold text-accent-violet"
                      >
                        Bulan Ini
                      </button>
                      <button
                        type="button"
                        onClick={() => applyPresetRange(30)}
                        className="flex-1 rounded-full bg-pastel-lilac/70 py-1 text-[11px] font-semibold text-accent-violet"
                      >
                        30 Hari
                      </button>
                    </div>
                    {!demoMode && (
                      <label className="block text-[11px] font-semibold text-ink-secondary">
                        Riwayat bulanan · WIB
                        <input type="month" min="1000-01" max={today.slice(0, 7)} value={startDate.slice(0, 7)}
                          onChange={(e) => { if (e.target.value) { selectMonth(e.target.value); setDateOpen(false); } }}
                          className="mt-1 block h-9 w-full rounded-control border border-pastel-lilac bg-white px-2 text-xs tabular-nums" />
                        <span className="mt-1 block font-normal">
                          {followMonth ? "Bulan ini diperbarui otomatis." : "Rentang tetap. Pilih Bulan Ini untuk kembali otomatis."}
                        </span>
                      </label>
                    )}
                    <div className="grid grid-cols-2 gap-2 text-[11px]">
                      <div>
                        <label className="mb-1 block font-semibold text-ink-secondary">Mulai</label>
                        <input
                          type="date"
                          value={startDate}
                          onChange={(e) => {
                            const nextStart = e.target.value;
                            if (!nextStart) return;
                            setDateRange(nextStart, nextStart > endDate ? nextStart : endDate);
                          }}
                          className="h-9 w-full rounded-control border border-pastel-lilac bg-white px-2 text-xs tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block font-semibold text-ink-secondary">Sampai</label>
                        <input
                          type="date"
                          value={endDate}
                          onChange={(e) => {
                            const nextEnd = e.target.value;
                            if (!nextEnd) return;
                            setDateRange(nextEnd < startDate ? nextEnd : startDate, nextEnd);
                          }}
                          className="h-9 w-full rounded-control border border-pastel-lilac bg-white px-2 text-xs tabular-nums"
                        />
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => void handleLogout()}
                title="Keluar Sesi"
                className="flex h-10 w-10 items-center justify-center rounded-full border border-white/90 bg-white/80 text-ink-secondary transition hover:text-semantic-down lg:hidden"
              >
                <LogOut className="h-4 w-4" strokeWidth={1.75} />
              </button>
            </div>
          </header>

          {expiryDaysLeft !== null && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-semantic-warn/25 bg-semantic-warnBg px-5 py-2.5 text-xs font-semibold text-semantic-warn sm:px-7">
              <span>
                Masa aktif lisensi usaha Anda tersisa{" "}
                <strong className="tabular-nums">{expiryDaysLeft} hari</strong> (berakhir{" "}
                {me?.licenseExpiresAt?.slice(0, 10)}). Perpanjang lebih awal agar kasir tidak terhenti.
              </span>
              {adminWa && (
                <a
                  href={`https://wa.me/${adminWa}?text=${encodeURIComponent(
                    `Halo Admin LumaPOS, saya ingin memperpanjang masa aktif akun ${me?.email ?? ""}.`
                  )}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="rounded-full bg-white px-3 py-1 text-[11px] font-bold text-accent-violet shadow-sm"
                >
                  Perpanjang via WA Admin
                </a>
              )}
            </div>
          )}

          <main className="flex-1 p-3.5 sm:p-4">{children}</main>
        </div>
      </div>
      {!isWarehouseStaff && <OwnerAiAssistant demoMode={demoMode} />}
    </div>
  );
}
