'use client';
import Image from "next/image";
import { Star } from "lucide-react";
import { DashboardPrivacy, OwnerShortcuts } from "@/components/owner/OwnerShortcuts";
import { useDeviceList } from "@/hooks/useDeviceList";
import { SubscriptionNotice, useOwnerSubscription } from "@/components/owner/SubscriptionNotice";
import { FilterScope, useActiveOutlets } from "@/components/owner/FilterScope";
import { useCallback, useEffect, useState } from "react";
import { BackToTop, useActiveRail } from "@/components/motion/ScrollControls";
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
  QrCode,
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
} from "@/hooks/useOwnerLiveData";
import { useAdminStore } from "@/stores/useAdminStore";
import { usePosCartStore } from "@/stores/usePosCartStore";
import { SessionIdleGuard } from "@/components/guards/SessionIdleGuard";
import { BeginnerContext, HelpCenter, usePreference } from "@/components/owner/Beginner";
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
  { label: "Bisnis & Kanal", href: "/owner/commerce", icon: Store, title: "Bisnis & Kanal", subtitle: "QRIS toko, prediksi stok, pelanggan, tutup buku bulanan, menu QR dan pesanan mitra." },
  { label: "CRM & Promo", href: "/owner/crm", icon: Users, title: "CRM RFM & Promo", subtitle: "Segmentasi pelanggan otomatis, poin loyalti, limit kasbon & kampanye voucher." },
  { label: "SDM & Cabang", href: "/owner/staff", icon: UserCheck, title: "SDM, Komisi & Cabang", subtitle: "Kelola akun login pegawai (Username + PIN), absensi shift, gaji/komisi dan struk." },
  { label: "Security Hub", href: "/owner/security", icon: ShieldCheck, title: "Security & Anti-Fraud", subtitle: "Remote approval, active devices kill switch, immutable audit trail & cart audit." },
];

const simplePages: Record<string, [string, string]> = {
  "/owner": ["Beranda", "Pantau penjualan, keuntungan dan stok cabang."],
  "/owner/products": ["Produk", "Atur barang atau jasa, harga jual dan stok awal."],
  "/owner/inventory": ["Stok", "Lihat sisa barang dan cocokkan dengan hitungan fisik."],
  "/owner/finance": ["Uang masuk & keluar", "Catat biaya, modal dan perpindahan uang."],
  "/owner/reports": ["Laporan", "Lihat keuntungan dan penjualan sesuai periode."],
  "/owner/commerce": ["Saran & pesanan", "Kelola QRIS toko, pantau kebutuhan stok, pelanggan dan pesanan."],
  "/owner/staff": ["Pegawai & cabang", "Atur akun kasir, shift dan struk cabang."],
  "/owner/security": ["Keamanan", "Periksa permintaan persetujuan dan perangkat yang masuk."],
};
const simpleNav = OWNER_NAV_ITEMS.filter(item => simplePages[item.href]).map(item => {
  const [label, subtitle] = simplePages[item.href];
  return { ...item, label, title: label, subtitle };
});

export default function OwnerLayout({ children }: { children: React.ReactNode }) {
  return <FilterScope><OwnerShell>{children}</OwnerShell></FilterScope>;
}

function OwnerShell({ children }: { children: React.ReactNode }) {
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
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [liveToast, setLiveToast] = useState<LiveOwnerAlert | null>(null);

  const isWarehouseStaff = me?.role === "warehouse_staff";
  const canOpenPos = demoMode || me?.role === "owner";
  const modeKey = demoMode ? "demo" : me?.businessId && me.role === "owner" ? me.businessId + ":" + me.userId : "";
  const [simple, setSimple] = usePreference(modeKey ? "lumapos:beginner:" + modeKey : "", true);
  const beginner = Boolean(modeKey) && simple && !isWarehouseStaff;
  const advancedPage = beginner && !simpleNav.some(i => i.href === pathname) ? OWNER_NAV_ITEMS.find(i => i.href === pathname) : undefined;
  const visibleNavItems = isWarehouseStaff
    ? OWNER_NAV_ITEMS.filter((i) => i.href === "/owner/inventory" || i.href === "/owner/purchases")
    : advancedPage ? [...simpleNav, advancedPage] : beginner ? simpleNav : OWNER_NAV_ITEMS;
  const deviceScope = demoMode ? "demo" : me?.businessId && me.userId
    ? [me.businessId, me.userId, me.role, me.outletId ?? "central"].join(":") : "";
  const pins = useDeviceList(deviceScope && "lumapos:pins:" + deviceScope);
  const privacy = useDeviceList(deviceScope && "lumapos:privacy:" + deviceScope);
  const hidden = !privacy.ready || privacy.ids.includes("hidden");
  const maskDashboard = hidden && pathname === "/owner";
  const pinned = pins.ids.includes(pathname);
  const orderedNav = [...visibleNavItems].sort((a, b) =>
    Number(pins.ids.includes(b.href)) - Number(pins.ids.includes(a.href)));
  const navRef = useActiveRail(pathname + ":" + pins.ids.join(","), calendarReady ? visibleNavItems.length : 0);
  const query = quickSearch.trim().toLowerCase();
  // Search both familiar terms and accounting labels without exposing other roles' menus.
  const results = beginner ? [...simpleNav, ...OWNER_NAV_ITEMS.filter(item => !simplePages[item.href])] : visibleNavItems;
  const resultsForSearch = [...results];
  if (me?.role === "owner" && !demoMode && query.includes("qris")) {
    // The first QRIS result opens store settings. Settlement remains under Finance.
    resultsForSearch.splice(resultsForSearch.findIndex(item => item.href === "/owner/commerce"), 1);
    resultsForSearch.unshift({
      label: "Pengaturan QRIS toko", title: "QRIS statis dan dinamis per cabang",
      subtitle: "Atur pembayaran QRIS kasir, unggah gambar dan aktifkan nominal otomatis",
      href: "/owner/commerce", icon: QrCode,
    });
  }
  const matches = query ? resultsForSearch.filter(item => {
    const full = OWNER_NAV_ITEMS.find(entry => entry.href === item.href);
    const keywords = [item.label, item.title, item.subtitle, full?.label, full?.title, full?.subtitle,
      ...(simplePages[item.href] ?? [])].join(" ").toLowerCase();
    return query.split(/\s+/).every(word => keywords.includes(word));
  }).slice(0, 6) : [];
  function openResult(href: string) {
    if (beginner && !simplePages[href]) setSimple(false);
    setQuickSearch("");
    router.push(href);
  }

  const liveOutlets = useActiveOutlets();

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

  const outletList = demoMode
    ? demoOutlets.map((o) => ({ id: o.id, name: o.name }))
    : liveOutlets.map((o) => ({ id: o.id, name: o.name }));
  const outletCount = demoMode ? demoOutlets.length : liveOutlets.length;

  const pendingApprovals = demoMode
    ? demoApprovals.filter((a) => a.status === "pending").length
    : (securityQuery.data?.approvals ?? []).filter((a) => a.status === "pending").length;

  const activeMeta =
    visibleNavItems.find(i => i.href === pathname) ?? OWNER_NAV_ITEMS.find((i) => i.href === pathname) ?? OWNER_NAV_ITEMS[0];

  const subscription = useOwnerSubscription(me?.businessId, !demoMode && me?.role === "owner");
  const member = !demoMode && me?.role === "owner" && !subscription.isError ? subscription.data : null;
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
      className="min-h-screen p-1.5 sm:p-4 lg:px-6 lg:py-6"
    >
      <a href="#owner-content" className="sr-only focus:not-sr-only focus:block focus:bg-white focus:p-3">Lewati navigasi</a>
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
            role="status"
            className={`fixed inset-x-3 bottom-20 z-40 mx-auto flex max-w-sm items-start gap-3 rounded-2xl border bg-white p-4 shadow-shell sm:inset-x-auto sm:right-5 ${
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
              <p className="text-xs font-bold text-ink-primary">{maskDashboard ? "Pemberitahuan usaha" : liveToast.title}</p>
              <p className="mt-0.5 text-[11px] text-ink-secondary">{maskDashboard ? "Buka menu terkait untuk melihat detail." : liveToast.detail}</p>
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
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-ink-secondary hover:bg-pastel-lilac"
            >
              <X className="h-4 w-4" strokeWidth={1.75} />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="glass-app-shell mx-auto flex min-h-[calc(100vh-3rem)] w-full max-w-[1680px] flex-col overflow-clip md:flex-row">
        <aside className="scroll-panel md:sticky md:top-5 md:self-start md:max-h-[calc(100dvh-2.5rem)] md:overflow-y-auto md:overscroll-contain flex w-full flex-col justify-between border-b border-white/70 bg-white/45 p-3 md:w-[196px] lg:w-[210px] md:shrink-0 md:border-b-0 md:border-r md:p-3.5">
          <div>
            <div className="mb-2 flex items-center justify-between gap-2 px-1 md:mb-4 md:px-2">
              <Link href="/owner" className="flex items-center gap-2">
                <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-pastel-lilac text-accent-violet">
                  <Image src="/icon.svg" width={36} height={36} alt="LumaPOS" />
                </div>
                <span className="text-base font-bold tracking-tight text-ink-primary">LumaPOS</span>
              </Link>
              {canOpenPos && (
                <Link href="/pos" className="cta-pastel-gradient inline-flex min-h-10 items-center justify-center gap-1 rounded-full px-4 text-xs font-bold md:hidden">
                  Kasir POS <ChevronRight className="size-4" strokeWidth={1.75} />
                </Link>
              )}
            </div>
            <nav ref={navRef} aria-label="Menu pengelola" className="scroll-panel flex gap-1 overflow-x-auto pb-1.5 md:flex-col md:overflow-visible md:pb-0">
              {orderedNav.map((item) => {
                const Icon = item.icon;
                const isActive =
                  item.href === "/owner"
                    ? pathname === "/owner"
                    : pathname.startsWith(item.href);

                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    aria-current={isActive ? "page" : undefined}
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
                      {pins.ids.includes(item.href) && <Star aria-hidden size={13} fill="currentColor" strokeWidth={1.75} />}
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
            {modeKey && !isWarehouseStaff && (
              <div className="mx-auto mt-1 flex w-full items-center gap-2 md:mt-3 md:max-w-48 md:flex-col md:border-t md:border-pastel-lilac md:pt-3">
                <div role="group" aria-label="Mode tampilan" aria-describedby="mode-help" className="grid flex-1 grid-cols-2 md:w-full rounded-full border border-pastel-lavender/50 bg-pastel-lilac/80 p-0.5">
                  {[true, false].map(value => (
                    <button key={String(value)} type="button" aria-pressed={value === beginner}
                      className={`min-h-10 rounded-full px-1.5 text-xs font-semibold text-ink-primary transition-colors focus-visible:outline-offset-2 md:min-h-9 ${value === beginner ? "bg-white shadow-sm" : "hover:bg-white/40"}`}
                      onClick={() => setSimple(value)}>{value ? "Pemula" : "Lanjutan"}</button>
                  ))}
                </div>
                <p id="mode-help" className="sr-only">Pemula menampilkan menu utama. Lanjutan menampilkan semua menu. Data usaha dan pilihan cabang tetap sama.</p>
                <HelpCenter scope={member ? modeKey : undefined} />
              </div>
            )}
            {!isWarehouseStaff && deviceScope && <OwnerShortcuts scope={deviceScope} path={pathname} menus={visibleNavItems} />}
          </div>

          <div className="mt-2 hidden flex-col gap-2 md:flex">
            {canOpenPos && (
              <div className="rounded-card border border-white/90 bg-white/80 p-4 shadow-bento">
                <div className="mb-2 flex h-8 w-8 items-center justify-center rounded-xl bg-pastel-periwinkle/35 text-accent-periwinkle">
                  <Clock className="h-4 w-4" strokeWidth={1.75} />
                </div>
                <p className="text-xs font-bold text-ink-primary">Status kasir</p>
                <p className="mt-1 text-[11px] leading-relaxed text-ink-secondary">
                  {outletCount} cabang • {pendingApprovals} permintaan persetujuan.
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
          <header className="flex flex-wrap items-center justify-between gap-2 border-b border-white/60 px-3 py-2 md:gap-3 md:px-5 md:py-3">
            <div>
              <div className="flex items-center gap-1">
                <h1 className="text-xl font-bold tracking-tight text-ink-primary">{activeMeta.title}</h1>
                {pins.ready && visibleNavItems.some(item => item.href === pathname) && (
                  <button type="button" aria-label="Favorit menu ini" aria-pressed={pinned}
                    title={pinned ? "Lepas dari favorit" : "Sematkan menu di atas"} onClick={() => pins.toggle(pathname)}
                    className="grid size-10 shrink-0 place-items-center rounded-full text-ink-secondary hover:bg-pastel-lilac aria-pressed:text-accent-violet">
                    <Star size={18} strokeWidth={1.75} fill={pinned ? "currentColor" : "none"} />
                  </button>
                )}
              </div>
              <p className="hidden text-xs text-ink-secondary sm:block">{activeMeta.subtitle}</p>
            </div>

            <div className="flex min-w-0 w-full flex-wrap items-center gap-2 sm:w-auto">
              {!isWarehouseStaff && (
                <button type="button" aria-expanded={assistantOpen} aria-label="Asisten Audit AI"
                  onClick={() => setAssistantOpen(!assistantOpen)}
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-pastel-lilac text-ink-primary md:hidden">
                  <Sparkles size={17} strokeWidth={1.75} />
                </button>
              )}
              <div className="relative flex min-w-0 flex-1 basis-[calc(100%-3rem)] items-center sm:flex-none sm:basis-auto">
                <Search
                  className="pointer-events-none absolute left-3.5 h-4 w-4 text-ink-muted"
                  strokeWidth={1.75}
                />
                <input
                  type="search"
                  value={quickSearch}
                  onChange={(e) => setQuickSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      setQuickSearch("");
                      return;
                    }
                    if (e.key === "Enter" && matches[0] && !e.nativeEvent.isComposing) {
                      openResult(matches[0].href);
                    }
                  }}
                  placeholder="Cari menu, fitur..."
                  aria-label="Cari menu atau fitur"
                  className="h-11 w-full rounded-full border border-white/90 bg-white/80 pl-10 pr-4 text-base sm:text-sm text-ink-primary placeholder:text-ink-muted focus:border-accent-violet focus:outline-none sm:w-52"
                />
                {quickSearch.trim().length > 0 && (
                  <div className="absolute left-0 top-12 z-40 max-h-[50dvh] w-full overflow-y-auto overscroll-contain rounded-2xl border border-pastel-lavender bg-white/95 sm:w-64 p-1.5 shadow-shell backdrop-blur-md">
                    {matches.map((item) => {
                      const Icon = item.icon;
                      return (
                        <button
                          key={item.href}
                          type="button"
                          onClick={() => openResult(item.href)}
                          className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs transition hover:bg-pastel-lilac/60"
                        >
                          <Icon className="h-4 w-4 shrink-0 text-accent-violet" strokeWidth={1.75} />
                          <div className="min-w-0">
                            <p className="truncate font-bold text-ink-primary">{item.label}</p>
                            <p className="text-[11px] text-ink-secondary">{beginner && !simplePages[item.href] ? "Buka di mode Lanjutan" : item.title}</p>
                          </div>
                        </button>
                      );
                    })}
                    {matches.length === 0 && (
                      <p className="px-3 py-2 text-[11px] text-ink-muted">
                        Menu tidak ditemukan.
                      </p>
                    )}
                  </div>
                )}
              </div>

              <div className="relative flex h-10 min-w-[9.5rem] flex-1 items-center rounded-full sm:max-w-56 sm:flex-initial border border-white/90 bg-white/80 px-3 text-xs font-medium text-ink-primary transition hover:border-pastel-lavender">
                <Store className="hidden min-[360px]:block mr-1.5 h-3.5 w-3.5 shrink-0 text-accent-violet" strokeWidth={1.75} />
                <select
                  aria-label="Filter Cabang"
                  value={selectedOutletId}
                  onChange={(e) => setSelectedOutletId(e.target.value)}
                  className="min-w-0 w-full bg-transparent pr-1 text-xs font-medium text-ink-primary focus:outline-none"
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
                aria-label="Mode Cepat"
                aria-pressed={performanceMode === "lite"}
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

              <div className="relative w-auto" onKeyDown={event => { if (event.key === "Escape") setDateOpen(false); }}>
                <button
                  type="button"
                  aria-expanded={dateOpen}
                  onClick={() => setDateOpen((v) => !v)}
                  aria-label={"Periode laporan " + startDate + " sampai " + endDate}
                  className="flex h-10 items-center gap-1.5 rounded-full border border-white/90 bg-white/80 px-2 text-[11px] sm:text-xs font-medium text-ink-primary transition hover:border-pastel-lavender"
                >
                  <Calendar className="h-3.5 w-3.5 text-accent-violet" strokeWidth={1.75} />
                  <span className="tabular-nums">
                    {demoMode ? "Desember 2026" : `${startDate} s/d ${endDate}`}
                  </span>
                  <ChevronDown className="hidden min-[360px]:block h-3.5 w-3.5 text-ink-muted" strokeWidth={1.75} />
                </button>

                {dateOpen && (
                  <div className="absolute left-0 top-12 z-40 w-72 max-w-[calc(100vw-3.75rem)] space-y-3 xl:left-auto xl:right-0 rounded-2xl border border-pastel-lilac bg-white/95 p-4 shadow-shell backdrop-blur-md">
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
                    <div className="grid gap-2 min-[360px]:grid-cols-2 text-[11px]">
                      <div>
                        <label className="mb-1 block font-semibold text-ink-secondary">Mulai</label>
                        <input
                          type="date" aria-label="Mulai"
                          value={startDate}
                          onChange={(e) => {
                            const nextStart = e.target.value;
                            if (!nextStart) return;
                            setDateRange(nextStart, nextStart > endDate ? nextStart : endDate);
                          }}
                          className="h-9 min-w-0 w-full rounded-control border border-pastel-lilac bg-white px-2 text-xs tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block font-semibold text-ink-secondary">Sampai</label>
                        <input
                          type="date" aria-label="Sampai"
                          value={endDate}
                          onChange={(e) => {
                            const nextEnd = e.target.value;
                            if (!nextEnd) return;
                            setDateRange(nextEnd < startDate ? nextEnd : startDate, nextEnd);
                          }}
                          className="h-9 min-w-0 w-full rounded-control border border-pastel-lilac bg-white px-2 text-xs tabular-nums"
                        />
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => void handleLogout()}
                title="Keluar Sesi" aria-label="Keluar Sesi"
                className="flex h-10 w-10 items-center justify-center rounded-full border border-white/90 bg-white/80 text-ink-secondary transition hover:text-semantic-down lg:hidden"
              >
                <LogOut className="h-4 w-4" strokeWidth={1.75} />
              </button>
            </div>
          </header>

          {!demoMode && me?.businessId && (
            <SubscriptionNotice owner={me.role === "owner"} businessId={me.businessId} overview={pathname === "/owner"}
              hidden={maskDashboard} data={member} expiryDays={expiryDaysLeft} />
          )}

          <main id="owner-content" tabIndex={-1} className="min-w-0 flex-1 px-3 pt-3 pb-20 sm:px-4 sm:pt-4 md:pb-5">
            {advancedPage && (
              <p role="status" className="mb-3 rounded-xl bg-pastel-lilac/70 px-3 py-2 text-xs leading-relaxed">
                {advancedPage.label} tetap terbuka. Pilih Lanjutan untuk melihat semua menu.
              </p>
            )}
            <DashboardPrivacy.Provider value={{ hidden, toggle: () => privacy.toggle("hidden") }}>
              <BeginnerContext.Provider value={beginner}>{children}</BeginnerContext.Provider>
            </DashboardPrivacy.Provider>
          </main>
        </div>
      </div>
      <BackToTop className="bottom-5 left-5 md:hidden" />
      {!isWarehouseStaff && <OwnerAiAssistant adminWa={member?.adminWa} demoMode={demoMode} open={assistantOpen} setOpen={setAssistantOpen} />}
    </div>
  );
}
