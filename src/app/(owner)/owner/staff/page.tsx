'use client';

import { useMemo, useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import {
  UserPlus,
  Store,
  MapPin,
  Camera,
  CheckCircle2,
  AlertTriangle,
  Ban,
  BadgeDollarSign,
  Plus,
  X,
  KeyRound,
  ShieldCheck,
  Smartphone,
  Lock,
  Settings2,
  Upload,
  QrCode,
} from "lucide-react";
import {
  useAdminStore,
  type OutletConfig,
  type StaffMember,
  type StaffRole,
} from "@/stores/useAdminStore";
import { lumaposApi } from "@/lib/api/client";
import { useOwnerSession, type LiveStaffPayload } from "@/hooks/useOwnerLiveData";
import { formatIDR } from "@/lib/utils";
import {
  bentoCardVariants,
  bentoContainerVariants,
  modalVariants,
  MOTION_SPRINGS,
} from "@/lib/motion/presets";

const ROLE_LABELS: Record<StaffRole, string> = {
  owner: "Admin Utama (Owner)",
  co_owner_finance: "Co-Owner / Finance",
  outlet_manager: "Manajer Cabang (POS Only)",
  cashier: "Kasir POS (Dashboard Diblokir)",
  warehouse_staff: "Staf Gudang (Dashboard Diblokir)",
};

export default function OwnerStaffPage() {
  const demoStore = useAdminStore();
  const { demoMode, me } = useOwnerSession();
  const queryClient = useQueryClient();

  const staffQuery = useQuery({
    queryKey: ["owner-staff"],
    queryFn: () => lumaposApi.getOwnerStaff() as Promise<LiveStaffPayload>,
    enabled: !demoMode && Boolean(me?.businessId),
  });

  const outlets: OutletConfig[] = useMemo(() => {
    if (demoMode) return demoStore.outlets;
    return (staffQuery.data?.outlets ?? []).map((o) => ({
      id: o.id,
      name: o.name,
      code: o.code,
      address: o.address || "Alamat belum diatur",
      taxRate: Number(o.tax_rate ?? 0),
      taxInclusive: Boolean(o.tax_inclusive),
      serviceChargeRate: Number(o.service_charge_rate ?? 0),
      enabledModes:
        Array.isArray(o.enabled_modes) && o.enabled_modes.length > 0
          ? o.enabled_modes
          : ["retail"],
      geofenceEnabled: Boolean(o.geofence_enabled),
      geofenceRadiusM: Number(o.geofence_radius_m ?? 100),
      isActive: Boolean(o.is_active),
    }));
  }, [demoMode, demoStore.outlets, staffQuery.data?.outlets]);

  const staffMembers: StaffMember[] = useMemo(() => {
    if (demoMode) return demoStore.staffMembers;
    return (staffQuery.data?.staffMemberships ?? []).map((m) => {
      const emailStr = m.email || "-";
      const displayLogin = emailStr.endsWith("@staff.lumapos.local")
        ? emailStr.replace(/(\.[a-f0-9]{8})?@staff\.lumapos\.local$/i, "")
        : emailStr;
      return {
        id: m.id,
        fullName: m.full_name || displayLogin || "Staf Terdaftar",
        username: displayLogin,
        email: emailStr,
        hasPin: Boolean(m.has_pin),
        lastLoginAt: m.last_login_at
          ? new Date(m.last_login_at).toLocaleString("id-ID", {
              day: "2-digit",
              month: "short",
              hour: "2-digit",
              minute: "2-digit",
            })
          : "Belum pernah login",
        activeSessionCount: Number(m.active_sessions_count ?? 0),
        role: m.role,
        outletName: m.outlet_name || "Semua Cabang",
        maxDiscountPct: Number(m.max_discount_pct ?? 0),
        isActive: Boolean(m.is_active),
        baseSalary: Number(m.base_salary ?? 0),
        accruedCommission: 0,
        deductions: 0,
        shiftsThisMonth: 0,
        lastSelfieCheckin: "Belum ada shift",
      };
    });
  }, [demoMode, demoStore.staffMembers, staffQuery.data?.staffMemberships]);

  const [tab, setTab] = useState<"whitelist" | "payroll" | "outlets">("whitelist");

  // Form Buat User Login Pegawai Baru
  const [stFullName, setStFullName] = useState("");
  const [stLoginId, setStLoginId] = useState("");
  const [stPin, setStPin] = useState("");
  const [stRole, setStRole] = useState<Exclude<StaffRole, "owner">>("cashier");
  const [invOutletId, setInvOutletId] = useState("");
  const [invMaxDisc, setInvMaxDisc] = useState(5);
  const [stBaseSalary, setStBaseSalary] = useState(2500000);

  // Modal Reset PIN Pegawai & Ubah Password Admin Utama
  const [resetTarget, setResetTarget] = useState<StaffMember | null>(null);
  const [resetPinValue, setResetPinValue] = useState("");
  const [ownerPassModal, setOwnerPassModal] = useState(false);
  const [newOwnerPass, setNewOwnerPass] = useState("");
  const [confirmOwnerPass, setConfirmOwnerPass] = useState("");

  // Modal Tambah Cabang
  const [outletModalOpen, setOutletModalOpen] = useState(false);
  const [newOutletName, setNewOutletName] = useState("");
  const [newOutletCode, setNewOutletCode] = useState("");
  const [newOutletAddr, setNewOutletAddr] = useState("");
  const [newOutletTax, setNewOutletTax] = useState(10);

  // Modal Pengaturan Struk, Mode POS, & QRIS Statis Cabang
  const [editOutlet, setEditOutlet] = useState<{
    id: string;
    code: string;
    name: string;
    phone: string;
    address: string;
    receiptFooter: string;
    googleReviewUrl: string;
    qrisImagePath: string;
    receiptLogoPath: string;
    taxRate: number;
    taxInclusive: boolean;
    serviceChargeRate: number;
    enabledModes: string[];
  } | null>(null);
  const [uploadingQris, setUploadingQris] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);

  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const activeOutletId = outlets.some((o) => o.id === invOutletId)
    ? invOutletId
    : outlets[0]?.id ?? "";

  const nonOwnerActiveCount = staffMembers.filter(
    (s) => s.isActive && s.role !== "owner"
  ).length;
  const storeCode = demoMode
    ? "DEMO01"
    : staffQuery.data?.business?.store_code || "UNSET";
  const maxOutletsQuota = staffQuery.data?.quotas?.maxOutlets ?? 5;
  const maxStaffQuota = staffQuery.data?.quotas?.maxStaff ?? 25;
  const onlineTerminalsCount = demoMode
    ? demoStore.activeSessions.filter((s) => !s.isRevoked).length
    : staffMembers.reduce((sum, s) => sum + (s.activeSessionCount ?? 0), 0);

  const handleCreateDirectAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = stFullName.trim();
    const cleanLogin = stLoginId.trim().toLowerCase();
    const cleanPin = stPin.trim();

    if (!cleanName || cleanLogin.length < 3 || !/^\d{6}$/.test(cleanPin)) {
      setErrorMsg("Nama pegawai, Username (min 3 karakter), dan PIN 6 digit angka wajib diisi.");
      return;
    }
    setErrorMsg(null);

    if (demoMode) {
      const outletName =
        outlets.find((o) => o.id === activeOutletId)?.name ?? "Cabang Pusat";
      demoStore.createStaffAccount({
        fullName: cleanName,
        username: cleanLogin,
        loginPin: cleanPin,
        role: stRole,
        outletName,
        maxDiscountPct: invMaxDisc,
        baseSalary: stBaseSalary,
      });
      setFeedback(
        `Akun pegawai "${cleanName}" (Username: ${cleanLogin} • PIN: ${cleanPin}) aktif! Pegawai dapat langsung login di /login dan aksesnya terkunci dari Dashboard Utama.`
      );
      setStFullName("");
      setStLoginId("");
      setStPin("");
      return;
    }

    try {
      setBusy(true);
      await lumaposApi.mutateOwnerStaff({
        action: "create_staff_account",
        fullName: cleanName,
        loginId: cleanLogin,
        pin: cleanPin,
        role: stRole,
        outletId: activeOutletId || null,
        maxDiscountPct: invMaxDisc,
        baseSalary: stBaseSalary,
      });
      await queryClient.invalidateQueries({ queryKey: ["owner-staff"] });
      setFeedback(
        `Akun pegawai "${cleanName}" (${cleanLogin}) berhasil dibuat di PostgreSQL. Pegawai hanya dapat masuk ke Panel Kasir.`
      );
      setStFullName("");
      setStLoginId("");
      setStPin("");
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleUpdateOwnerPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newOwnerPass.length < 8) {
      setErrorMsg("Password baru Admin Utama minimal 8 karakter.");
      return;
    }
    if (newOwnerPass !== confirmOwnerPass) {
      setErrorMsg("Konfirmasi password baru tidak sama.");
      return;
    }
    setErrorMsg(null);

    if (demoMode) {
      demoStore.updateOwnerPassword(newOwnerPass);
      setFeedback("Password login Admin Utama berhasil diperbarui.");
      setOwnerPassModal(false);
      setNewOwnerPass("");
      setConfirmOwnerPass("");
      return;
    }

    try {
      setBusy(true);
      await lumaposApi.patchOwnerStaff({
        action: "update_owner_password",
        newPassword: newOwnerPass,
      });
      setFeedback("Password login Admin Utama berhasil diperbarui di PostgreSQL.");
      setOwnerPassModal(false);
      setNewOwnerPass("");
      setConfirmOwnerPass("");
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleResetPinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget || !/^\d{6}$/.test(resetPinValue)) {
      setErrorMsg("PIN baru harus tepat 6 digit angka.");
      return;
    }
    setErrorMsg(null);

    if (demoMode) {
      demoStore.resetStaffPin(resetTarget.id, resetPinValue);
      setFeedback(`PIN login untuk ${resetTarget.fullName} berhasil diperbarui.`);
      setResetTarget(null);
      setResetPinValue("");
      return;
    }

    try {
      setBusy(true);
      await lumaposApi.patchOwnerStaff({
        action: "reset_staff_pin",
        membershipId: resetTarget.id,
        newPin: resetPinValue,
      });
      await queryClient.invalidateQueries({ queryKey: ["owner-staff"] });
      setFeedback(`PIN login untuk ${resetTarget.fullName} berhasil direset di PostgreSQL.`);
      setResetTarget(null);
      setResetPinValue("");
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleToggleStaffActive = async (st: StaffMember) => {
    setErrorMsg(null);
    if (demoMode) {
      demoStore.toggleStaffActive(st.id);
      setFeedback(
        `Status login ${st.fullName} diubah menjadi ${!st.isActive ? "Aktif" : "Nonaktif (Diblokir Login)"}.`
      );
      return;
    }
    try {
      await lumaposApi.patchOwnerStaff({
        action: "toggle_staff_active",
        membershipId: st.id,
        isActive: !st.isActive,
      });
      await queryClient.invalidateQueries({ queryKey: ["owner-staff"] });
    } catch (err) {
      setErrorMsg((err as Error).message);
    }
  };

  const handleToggleOutletGeofence = async (o: OutletConfig) => {
    setErrorMsg(null);
    if (demoMode) {
      demoStore.toggleOutletGeofence(o.id);
      return;
    }
    try {
      await lumaposApi.patchOwnerStaff({
        action: "update_outlet_geofence",
        outletId: o.id,
        geofenceEnabled: !o.geofenceEnabled,
        geofenceRadiusM: o.geofenceRadiusM,
      });
      await queryClient.invalidateQueries({ queryKey: ["owner-staff"] });
    } catch (err) {
      setErrorMsg((err as Error).message);
    }
  };

  const openEditOutletModal = (o: OutletConfig) => {
    const raw = staffQuery.data?.outlets.find((item) => item.id === o.id);
    setErrorMsg(null);
    setEditOutlet({
      id: o.id,
      code: o.code,
      name: o.name,
      phone: raw?.phone ?? "",
      address: raw?.address ?? (o.address === "Alamat belum diatur" ? "" : o.address),
      receiptFooter: raw?.receipt_footer ?? "",
      googleReviewUrl: raw?.google_review_url ?? "",
      qrisImagePath: raw?.qris_image_path ?? "",
      receiptLogoPath: raw?.receipt_logo_path ?? "",
      taxRate: o.taxRate,
      taxInclusive: o.taxInclusive,
      serviceChargeRate: o.serviceChargeRate,
      enabledModes: o.enabledModes.length > 0 ? [...o.enabledModes] : ["retail"],
    });
  };

  const handleUploadQris = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !editOutlet) return;
    if (demoMode) {
      setErrorMsg("Unggah QRIS statis hanya tersedia pada mode PostgreSQL live.");
      return;
    }
    try {
      setUploadingQris(true);
      setErrorMsg(null);
      const uploaded = await lumaposApi.uploadFile(file, "general");
      setEditOutlet((prev) => (prev ? { ...prev, qrisImagePath: uploaded.path } : null));
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setUploadingQris(false);
    }
  };

  const handleUploadReceiptLogo = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !editOutlet) return;
    if (demoMode) {
      setErrorMsg("Unggah logo struk hanya tersedia pada mode PostgreSQL live.");
      return;
    }
    try {
      setUploadingLogo(true);
      setErrorMsg(null);
      const uploaded = await lumaposApi.uploadFile(file, "general");
      setEditOutlet((prev) => (prev ? { ...prev, receiptLogoPath: uploaded.path } : null));
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setUploadingLogo(false);
    }
  };

  const handleSaveOutletProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editOutlet) return;
    if (editOutlet.enabledModes.length === 0) {
      setErrorMsg("Pilih minimal 1 mode POS aktif.");
      return;
    }
    setErrorMsg(null);
    if (demoMode) {
      setEditOutlet(null);
      setFeedback("Profil cabang & struk diperbarui (mode demo).");
      return;
    }
    try {
      setBusy(true);
      await lumaposApi.patchOwnerStaff({
        action: "update_outlet_profile",
        outletId: editOutlet.id,
        name: editOutlet.name.trim(),
        phone: editOutlet.phone.trim() || undefined,
        address: editOutlet.address.trim() || undefined,
        receiptFooter: editOutlet.receiptFooter.trim() || undefined,
        googleReviewUrl: editOutlet.googleReviewUrl.trim() || undefined,
        qrisImagePath: editOutlet.qrisImagePath.trim() || undefined,
        receiptLogoPath: editOutlet.receiptLogoPath.trim() || undefined,
        taxRate: editOutlet.taxRate,
        taxInclusive: editOutlet.taxInclusive,
        serviceChargeRate: editOutlet.serviceChargeRate,
        enabledModes: editOutlet.enabledModes,
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["owner-staff"] }),
        queryClient.invalidateQueries({ queryKey: ["pos-operations"] }),
      ]);
      setFeedback(`Pengaturan struk, mode POS, & QRIS cabang "${editOutlet.name}" tersimpan.`);
      setEditOutlet(null);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleCreateOutlet = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newOutletName.trim() || !newOutletCode.trim()) return;
    setErrorMsg(null);
    if (demoMode) {
      demoStore.addOutlet({
        name: newOutletName.trim(),
        code: newOutletCode.trim().toUpperCase(),
        address: newOutletAddr.trim() || "Alamat Cabang Baru",
        taxRate: newOutletTax,
        taxInclusive: false,
        serviceChargeRate: 0,
        geofenceEnabled: true,
        geofenceRadiusM: 100,
        enabledModes: ["retail", "fnb"],
      });
      setOutletModalOpen(false);
      setNewOutletName("");
      setNewOutletCode("");
      setNewOutletAddr("");
      setFeedback("Cabang baru berhasil ditambahkan.");
      return;
    }
    try {
      setBusy(true);
      await lumaposApi.mutateOwnerStaff({
        action: "create_outlet",
        name: newOutletName.trim(),
        code: newOutletCode.trim().toUpperCase(),
        address: newOutletAddr.trim() || undefined,
        taxRate: newOutletTax,
        taxInclusive: false,
        enabledModes: ["retail", "fnb"],
      });
      await queryClient.invalidateQueries({ queryKey: ["owner-staff"] });
      setOutletModalOpen(false);
      setNewOutletName("");
      setNewOutletCode("");
      setNewOutletAddr("");
      setFeedback("Cabang baru berhasil ditambahkan.");
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <motion.div
      variants={bentoContainerVariants}
      initial="hidden"
      animate="visible"
      className="flex flex-col gap-5"
    >
      {/* Top Staff Monitoring & RBAC Isolation Strip */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <motion.div variants={bentoCardVariants} className="bento-card min-w-0 p-4">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-pastel-lilac text-accent-violet">
              <UserPlus className="h-5 w-5" strokeWidth={1.75} />
            </span>
            <div className="min-w-0">
              <p className="text-xs text-ink-secondary">
                Kode Toko:{" "}
                <strong className="rounded bg-pastel-lilac px-1.5 py-0.5 font-mono text-accent-violet">
                  {storeCode}
                </strong>
              </p>
              <p className="mt-0.5 truncate text-base font-bold text-ink-primary tabular-nums">
                {nonOwnerActiveCount}/{maxStaffQuota} Pegawai • {outlets.length}/{maxOutletsQuota} Cabang
              </p>
            </div>
          </div>
        </motion.div>

        <motion.div variants={bentoCardVariants} className="bento-card flex min-w-0 flex-wrap items-center justify-between gap-2.5 p-4">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-semantic-upBg text-semantic-up">
              <Smartphone className="h-5 w-5" strokeWidth={1.75} />
            </span>
            <div className="min-w-0">
              <p className="text-xs text-ink-secondary">Terminal Pegawai</p>
              <p className="mt-0.5 text-base font-bold text-ink-primary tabular-nums">
                {onlineTerminalsCount} Sesi Online
              </p>
            </div>
          </div>
          <Link
            href="/owner/security"
            className="shrink-0 whitespace-nowrap rounded-full bg-pastel-lilac px-3 py-1.5 text-[11px] font-bold text-accent-violet transition hover:bg-pastel-lavender/50"
          >
            Kill Switch &amp; Log
          </Link>
        </motion.div>

        <motion.div variants={bentoCardVariants} className="bento-card flex min-w-0 flex-wrap items-center justify-between gap-2.5 p-4">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-pastel-periwinkle/35 text-accent-periwinkle">
              <ShieldCheck className="h-5 w-5" strokeWidth={1.75} />
            </span>
            <div className="min-w-0">
              <p className="text-xs text-ink-secondary">Keamanan Admin</p>
              <p className="mt-0.5 text-xs font-bold text-ink-primary">
                Admin Password • Pegawai PIN
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              setErrorMsg(null);
              setOwnerPassModal(true);
            }}
            className="shrink-0 whitespace-nowrap rounded-full border border-pastel-lavender bg-white px-3 py-1.5 text-[11px] font-bold text-accent-violet transition hover:bg-pastel-lilac/40"
          >
            Ubah Password
          </button>
        </motion.div>
      </div>

      {feedback && (
        <div className="flex items-center justify-between rounded-2xl border border-semantic-up/30 bg-semantic-upBg px-4 py-3 text-xs font-semibold text-semantic-up">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" strokeWidth={2} />
            <span>{feedback}</span>
          </span>
          <button onClick={() => setFeedback(null)} className="ml-3 shrink-0 underline">
            Tutup
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="flex items-center justify-between rounded-2xl border border-semantic-down/30 bg-semantic-downBg px-4 py-3 text-xs font-semibold text-semantic-down">
          <span className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" strokeWidth={2} />
            <span>{errorMsg}</span>
          </span>
          <button onClick={() => setErrorMsg(null)} className="ml-3 shrink-0 underline">
            Tutup
          </button>
        </div>
      )}

      {/* Tab Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex w-fit flex-wrap rounded-full border border-pastel-lilac bg-white/80 p-1">
          {[
            { id: "whitelist" as const, label: "Buat User Pegawai & Monitor Login" },
            { id: "payroll" as const, label: "Absensi Shift, Komisi & Estimasi Gaji" },
            { id: "outlets" as const, label: `Multi-Cabang & Geofencing (${outlets.length})` },
          ].map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`relative rounded-full px-4 py-2 text-xs font-semibold transition ${
                tab === t.id ? "text-accent-violet" : "text-ink-secondary"
              }`}
            >
              {tab === t.id && (
                <motion.span
                  layoutId="staffTabPill"
                  transition={MOTION_SPRINGS.navPill}
                  className="absolute inset-0 rounded-full bg-pastel-lilac"
                />
              )}
              <span className="relative z-10">{t.label}</span>
            </button>
          ))}
        </div>

        {tab === "outlets" && (
          <button
            type="button"
            onClick={() => setOutletModalOpen(true)}
            className="cta-pastel-gradient inline-flex h-10 items-center gap-1.5 rounded-full px-4 text-xs font-bold shadow-bento"
          >
            <Plus className="h-4 w-4" strokeWidth={2} />
            <span>Tambah Cabang</span>
          </button>
        )}
      </div>

      {/* TAB 1: BUAT USER LOGIN PEGAWAI & MONITOR STAF */}
      {tab === "whitelist" && (
        <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-12">
          <motion.div
            variants={bentoCardVariants}
            className="bento-card space-y-4 p-6 lg:col-span-5"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <UserPlus className="h-5 w-5 text-accent-violet" strokeWidth={1.75} />
                <div>
                  <h2 className="text-sm font-bold text-ink-primary">
                    Buat Akun Login Pegawai
                  </h2>
                  <p className="text-[11px] text-ink-secondary">
                    Buatkan user &amp; PIN sendiri untuk tiap kasir/pegawai
                  </p>
                </div>
              </div>
            </div>

              <form onSubmit={handleCreateDirectAccount} className="space-y-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-ink-secondary">
                    Nama Lengkap Pegawai
                  </label>
                  <input
                    required
                    value={stFullName}
                    onChange={(e) => setStFullName(e.target.value)}
                    placeholder="Contoh: Sari Dewi"
                    className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-ink-secondary">
                      Username Login
                    </label>
                    <input
                      required
                      value={stLoginId}
                      onChange={(e) =>
                        setStLoginId(e.target.value.replace(/\s+/g, "").toLowerCase())
                      }
                      placeholder="sari.kasir"
                      className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 font-mono text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-ink-secondary">
                      PIN Login (6 Digit)
                    </label>
                    <input
                      required
                      inputMode="numeric"
                      pattern="\d{6}"
                      maxLength={6}
                      value={stPin}
                      onChange={(e) => setStPin(e.target.value.replace(/\D/g, "").slice(0, 6))}
                      placeholder="654321"
                      className="h-10 w-full rounded-control border border-pastel-lavender bg-white px-3 font-mono text-xs font-bold tracking-widest tabular-nums"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-ink-secondary">
                    Peran &amp; Batas Akses
                  </label>
                  <select
                    value={stRole}
                    onChange={(e) => setStRole(e.target.value as Exclude<StaffRole, "owner">)}
                    className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs"
                  >
                    <option value="cashier">Kasir POS (Dashboard Utama &amp; HPP Diblokir)</option>
                    <option value="outlet_manager">Manajer Cabang (Dashboard Utama Diblokir)</option>
                    <option value="warehouse_staff">Staf Gudang (Dashboard Utama Diblokir)</option>
                    <option value="co_owner_finance">Co-Owner / Finance (Akses Akuntansi)</option>
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-ink-secondary">
                      Cabang Tugas
                    </label>
                    <select
                      value={activeOutletId}
                      onChange={(e) => setInvOutletId(e.target.value)}
                      className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-2.5 text-xs"
                    >
                      {outlets.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-ink-secondary">
                      Limit Diskon (%)
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={50}
                      value={invMaxDisc}
                      onChange={(e) => setInvMaxDisc(Number(e.target.value))}
                      className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs font-bold tabular-nums"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-ink-secondary">
                    Gaji Pokok Bulanan (Rp)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={stBaseSalary}
                    onChange={(e) => setStBaseSalary(Number(e.target.value))}
                    className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs font-bold tabular-nums"
                  />
                </div>

                <button
                  type="submit"
                  disabled={busy}
                  className="cta-pastel-gradient h-11 w-full rounded-control text-xs font-bold disabled:opacity-60"
                >
                  Buat Akun Login Pegawai Sekarang
                </button>
              </form>
          </motion.div>

          <motion.section
            variants={bentoCardVariants}
            className="bento-card p-6 lg:col-span-7"
          >
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-ink-primary">
                  Daftar User Pegawai &amp; Monitor Login
                </h2>
                <p className="text-[11px] text-ink-secondary">
                  Pantau login terakhir, reset PIN pegawai, atau matikan akses login seketika
                </p>
              </div>
              <Link
                href="/owner/security"
                className="inline-flex items-center gap-1 rounded-full border border-pastel-lavender bg-white px-3 py-1 text-[11px] font-bold text-accent-violet hover:bg-pastel-lilac/40"
              >
                <Lock className="h-3 w-3" strokeWidth={1.75} />
                <span>Audit &amp; Sesi Perangkat</span>
              </Link>
            </div>

            <div className="max-h-[380px] space-y-2.5 overflow-y-auto pr-1">
              {staffMembers.map((st) => {
                const loginHandle = st.username || st.email.split("@")[0];
                const isRestrictedToPos =
                  st.role !== "owner" && st.role !== "co_owner_finance";
                const isOnline = (st.activeSessionCount ?? 0) > 0;

                return (
                  <div
                    key={st.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-pastel-lilac bg-white/90 p-4"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-bold text-ink-primary">{st.fullName}</span>
                        <span className="rounded-full bg-pastel-lilac px-2.5 py-0.5 text-[10px] font-bold text-accent-violet">
                          {ROLE_LABELS[st.role] ?? st.role}
                        </span>
                        <span className="rounded-full bg-pastel-periwinkle/35 px-2.5 py-0.5 text-[10px] font-semibold text-accent-periwinkle">
                          {st.outletName}
                        </span>
                        {isOnline && st.isActive && (
                          <span className="rounded-full bg-semantic-upBg px-2 py-0.5 text-[10px] font-bold text-semantic-up">
                            Online
                          </span>
                        )}
                      </div>

                      <p className="mt-1.5 font-mono text-[11px] text-ink-secondary">
                        Username Login: <strong className="text-ink-primary">{loginHandle}</strong>{" "}
                        • Limit Diskon: <strong className="tabular-nums">{st.maxDiscountPct}%</strong>
                      </p>

                      <p className="mt-0.5 text-[11px] text-ink-muted">
                        Login Terakhir: <strong>{st.lastLoginAt ?? "Belum tercatat"}</strong>
                        {isRestrictedToPos ? " • Akses Dashboard Admin Diblokir" : ""}
                      </p>
                    </div>

                    <div className="flex items-center gap-2">
                      {st.role !== "owner" && (
                        <button
                          type="button"
                          onClick={() => {
                            setResetTarget(st);
                            setResetPinValue("");
                          }}
                          className="inline-flex h-8 items-center gap-1 rounded-control border border-pastel-lavender bg-white px-2.5 text-[11px] font-bold text-accent-violet hover:bg-pastel-lilac/40"
                        >
                          <KeyRound className="h-3.5 w-3.5" strokeWidth={1.75} />
                          <span>Reset PIN</span>
                        </button>
                      )}

                      {st.role !== "owner" && (
                        <button
                          type="button"
                          onClick={() => handleToggleStaffActive(st)}
                          className={`inline-flex h-8 items-center gap-1.5 rounded-control px-3 text-[11px] font-bold transition ${
                            st.isActive
                              ? "bg-semantic-upBg text-semantic-up hover:bg-semantic-downBg hover:text-semantic-down"
                              : "bg-semantic-downBg text-semantic-down"
                          }`}
                        >
                          {st.isActive ? (
                            <>
                              <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={2} />
                              <span>Aktif</span>
                            </>
                          ) : (
                            <>
                              <Ban className="h-3.5 w-3.5" strokeWidth={2} />
                              <span>Nonaktif</span>
                            </>
                          )}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </motion.section>
        </div>
      )}

      {/* TAB 2: ABSENSI SHIFT, KOMISI & GAJI */}
      {tab === "payroll" && (
        <motion.div variants={bentoCardVariants} className="bento-card overflow-hidden">
          <div className="flex items-center justify-between border-b border-pastel-lilac px-6 py-4">
            <div className="flex items-center gap-2">
              <BadgeDollarSign className="h-5 w-5 text-accent-violet" strokeWidth={1.75} />
              <div>
                <h2 className="text-sm font-bold text-ink-primary">
                  Rekap Absensi Selfie Shift, Komisi &amp; Estimasi Gaji Bulanan
                </h2>
                <p className="text-xs text-ink-secondary">
                  Formula: Gaji Pokok + Komisi Jasa/Produk - Potongan Kasbon/Denda
                </p>
              </div>
            </div>
          </div>

          <div className="max-h-[calc(100vh-360px)] overflow-auto">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 z-10 border-b border-pastel-lilac bg-pastel-lilac/90 backdrop-blur-sm text-[11px] font-bold uppercase text-ink-secondary">
                <tr>
                  <th className="px-5 py-3.5">Staf &amp; Absensi Terakhir</th>
                  <th className="px-4 py-3.5 text-right">Shift Bln Ini</th>
                  <th className="px-4 py-3.5 text-right">Gaji Pokok</th>
                  <th className="px-4 py-3.5 text-right">Komisi Jasa/POS</th>
                  <th className="px-4 py-3.5 text-right">Potongan</th>
                  <th className="px-5 py-3.5 text-right">Estimasi Take-Home</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-pastel-lilac/70">
                {staffMembers.map((st) => {
                  const takeHome = st.baseSalary + st.accruedCommission - st.deductions;
                  return (
                    <tr key={st.id} className="hover:bg-pastel-lilac/20">
                      <td className="px-5 py-4">
                        <p className="font-bold text-ink-primary">{st.fullName}</p>
                        <p className="mt-0.5 inline-flex items-center gap-1 text-[11px] text-ink-muted">
                          <Camera className="h-3 w-3 text-accent-violet" strokeWidth={1.75} />
                          Selfie: {st.lastSelfieCheckin}
                        </p>
                      </td>
                      <td className="px-4 py-4 text-right font-semibold tabular-nums">
                        {st.shiftsThisMonth} shift
                      </td>
                      <td className="px-4 py-4 text-right tabular-nums">
                        {formatIDR(st.baseSalary)}
                      </td>
                      <td className="px-4 py-4 text-right font-semibold text-semantic-up tabular-nums">
                        +{formatIDR(st.accruedCommission)}
                      </td>
                      <td className="px-4 py-4 text-right text-semantic-down tabular-nums">
                        {st.deductions > 0 ? `(${formatIDR(st.deductions)})` : "—"}
                      </td>
                      <td className="px-5 py-4 text-right font-bold text-ink-primary tabular-nums">
                        {formatIDR(takeHome)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </motion.div>
      )}

      {/* TAB 3: MULTI-OUTLETS & GEOFENCING */}
      {tab === "outlets" && (
        <div className="grid max-h-[calc(100vh-340px)] grid-cols-1 gap-4 overflow-y-auto pr-1 md:grid-cols-2">
          {outlets.map((o) => {
            const raw = staffQuery.data?.outlets.find((item) => item.id === o.id);
            const hasQris = Boolean(raw?.qris_image_path);
            return (
              <motion.div key={o.id} variants={bentoCardVariants} className="bento-card space-y-4 p-6">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-pastel-lilac text-accent-violet">
                      <Store className="h-5 w-5" strokeWidth={1.75} />
                    </span>
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm font-bold text-ink-primary">{o.name}</h3>
                        <span className="rounded bg-pastel-periwinkle/35 px-2 py-0.5 font-mono text-[10px] font-bold text-accent-periwinkle">
                          {o.code}
                        </span>
                        {hasQris && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-semantic-upBg px-2 py-0.5 text-[10px] font-bold text-semantic-up">
                            <QrCode className="h-3 w-3" strokeWidth={1.75} />
                            QRIS Aktif
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-xs text-ink-secondary">{o.address}</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => openEditOutletModal(o)}
                    className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-pastel-lavender bg-white px-3 text-[11px] font-bold text-accent-violet transition hover:bg-pastel-lilac/40"
                  >
                    <Settings2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                    <span>Struk &amp; QRIS</span>
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div className="rounded-xl bg-pastel-lilac/35 p-3">
                    <p className="text-[10px] text-ink-muted">Pajak &amp; Service</p>
                    <p className="mt-0.5 font-bold text-ink-primary tabular-nums">
                      PB1 {o.taxRate}% ({o.taxInclusive ? "Inklusif" : "Eksklusif"})
                    </p>
                  </div>
                  <div className="rounded-xl bg-pastel-periwinkle/25 p-3">
                    <p className="text-[10px] text-ink-muted">Mode POS Aktif</p>
                    <p className="mt-0.5 font-bold uppercase text-accent-periwinkle">
                      {o.enabledModes.join(", ")}
                    </p>
                  </div>
                </div>

                <div className="flex items-center justify-between border-t border-pastel-lilac pt-3.5">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink-primary">
                    <MapPin className="h-4 w-4 text-accent-violet" strokeWidth={1.75} />
                    Geofencing GPS Shift ({o.geofenceRadiusM}m)
                  </span>
                  <button
                    onClick={() => handleToggleOutletGeofence(o)}
                    className={`rounded-full px-3.5 py-1 text-xs font-bold transition ${
                      o.geofenceEnabled
                        ? "bg-semantic-upBg text-semantic-up"
                        : "bg-pastel-rose/70 text-ink-secondary"
                    }`}
                  >
                    {o.geofenceEnabled ? "Aktif" : "Nonaktif"}
                  </button>
                </div>
              </motion.div>
            );
          })}
        </div>
      )}

      {/* Modal Ubah Password Admin Utama */}
      <AnimatePresence>
        {ownerPassModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-ink-primary/25 p-4 backdrop-blur-sm"
          >
            <motion.form
              onSubmit={handleUpdateOwnerPassword}
              variants={modalVariants}
              initial="hidden"
              animate="visible"
              exit="exit"
              className="glass-app-shell w-full max-w-sm space-y-3.5 p-6"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-ink-primary">
                  Ubah Password Login Admin Utama
                </h3>
                <button
                  type="button"
                  onClick={() => setOwnerPassModal(false)}
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-white text-ink-secondary"
                >
                  <X className="h-4 w-4" strokeWidth={1.75} />
                </button>
              </div>
              <input
                type="password"
                required
                minLength={8}
                maxLength={72}
                value={newOwnerPass}
                onChange={(e) => setNewOwnerPass(e.target.value)}
                placeholder="Password baru (minimal 8 karakter)"
                className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3.5 text-xs"
              />
              <input
                type="password"
                required
                minLength={8}
                maxLength={72}
                value={confirmOwnerPass}
                onChange={(e) => setConfirmOwnerPass(e.target.value)}
                placeholder="Ulangi password baru"
                className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3.5 text-xs"
              />
              <button
                type="submit"
                disabled={busy}
                className="cta-pastel-gradient h-10 w-full rounded-control text-xs font-bold disabled:opacity-60"
              >
                Simpan Password Admin
              </button>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Modal Reset PIN Pegawai */}
      <AnimatePresence>
        {resetTarget && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-ink-primary/25 p-4 backdrop-blur-sm"
          >
            <motion.form
              onSubmit={handleResetPinSubmit}
              variants={modalVariants}
              initial="hidden"
              animate="visible"
              exit="exit"
              className="glass-app-shell w-full max-w-sm space-y-4 p-6"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-ink-primary">
                  Reset PIN Login: {resetTarget.fullName}
                </h3>
                <button
                  type="button"
                  onClick={() => setResetTarget(null)}
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-white text-ink-secondary"
                >
                  <X className="h-4 w-4" strokeWidth={1.75} />
                </button>
              </div>
              <input
                required
                inputMode="numeric"
                pattern="\d{6}"
                maxLength={6}
                value={resetPinValue}
                onChange={(e) => setResetPinValue(e.target.value.replace(/\D/g, "").slice(0, 6))}
                placeholder="Masukkan 6 digit PIN baru"
                className="h-11 w-full rounded-control border border-pastel-lavender bg-white px-3.5 text-center font-mono text-base font-bold tracking-widest tabular-nums"
              />
              <button
                type="submit"
                disabled={busy}
                className="cta-pastel-gradient h-10 w-full rounded-control text-xs font-bold disabled:opacity-60"
              >
                Simpan PIN Baru
              </button>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Modal Pengaturan Struk, Mode POS, & QRIS Statis Cabang */}
      <AnimatePresence>
        {editOutlet && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-ink-primary/25 p-4 backdrop-blur-sm"
          >
            <motion.form
              onSubmit={handleSaveOutletProfile}
              variants={modalVariants}
              initial="hidden"
              animate="visible"
              exit="exit"
              className="glass-app-shell max-h-[90vh] w-full max-w-lg space-y-3.5 overflow-y-auto p-6"
            >
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-base font-bold text-ink-primary">
                    Pengaturan Struk, Mode POS &amp; QRIS
                  </h3>
                  <p className="text-[11px] text-ink-secondary">
                    Cabang {editOutlet.code} • Perubahan langsung berlaku di Panel Kasir
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setEditOutlet(null)}
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-white text-ink-secondary"
                >
                  <X className="h-4 w-4" strokeWidth={1.75} />
                </button>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-ink-secondary">
                    Nama Cabang (Header Struk)
                  </label>
                  <input
                    required
                    value={editOutlet.name}
                    onChange={(e) => setEditOutlet({ ...editOutlet, name: e.target.value })}
                    className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-ink-secondary">
                    Telepon / WhatsApp Toko
                  </label>
                  <input
                    value={editOutlet.phone}
                    onChange={(e) => setEditOutlet({ ...editOutlet, phone: e.target.value })}
                    placeholder="0812-xxxx-xxxx"
                    className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-semibold text-ink-secondary">
                  Alamat Cabang (Tampil di Struk)
                </label>
                <input
                  value={editOutlet.address}
                  onChange={(e) => setEditOutlet({ ...editOutlet, address: e.target.value })}
                  placeholder="Jl. Raya Merdeka No. 12, Jakarta"
                  className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-ink-secondary">
                    Pesan Footer Struk
                  </label>
                  <input
                    value={editOutlet.receiptFooter}
                    onChange={(e) => setEditOutlet({ ...editOutlet, receiptFooter: e.target.value })}
                    placeholder="Terima kasih telah berbelanja!"
                    className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-ink-secondary">
                    Link Google Review (Opsional)
                  </label>
                  <input
                    value={editOutlet.googleReviewUrl}
                    onChange={(e) =>
                      setEditOutlet({ ...editOutlet, googleReviewUrl: e.target.value })
                    }
                    placeholder="https://g.page/r/..."
                    className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-ink-secondary">
                    Pajak PB1/PPN (%)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={25}
                    step="0.5"
                    value={editOutlet.taxRate}
                    onChange={(e) =>
                      setEditOutlet({ ...editOutlet, taxRate: Number(e.target.value) })
                    }
                    className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs font-bold tabular-nums"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-ink-secondary">
                    Service (%)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={25}
                    step="0.5"
                    value={editOutlet.serviceChargeRate}
                    onChange={(e) =>
                      setEditOutlet({ ...editOutlet, serviceChargeRate: Number(e.target.value) })
                    }
                    className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs font-bold tabular-nums"
                  />
                </div>
                <div className="flex items-end pb-1">
                  <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-ink-primary">
                    <input
                      type="checkbox"
                      checked={editOutlet.taxInclusive}
                      onChange={(e) =>
                        setEditOutlet({ ...editOutlet, taxInclusive: e.target.checked })
                      }
                      className="h-4 w-4 accent-accent-violet"
                    />
                    <span>Pajak Inklusif</span>
                  </label>
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-[11px] font-semibold text-ink-secondary">
                  Mode POS Aktif (Menyaring Menu Sidebar Kasir)
                </label>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {[
                    { id: "retail", label: "Ritel" },
                    { id: "fnb", label: "F&B / Meja" },
                    { id: "wholesale", label: "Grosir" },
                    { id: "service", label: "Jasa / SPK" },
                  ].map((mode) => {
                    const checked = editOutlet.enabledModes.includes(mode.id);
                    return (
                      <button
                        key={mode.id}
                        type="button"
                        onClick={() => {
                          const next = checked
                            ? editOutlet.enabledModes.filter((m) => m !== mode.id)
                            : [...editOutlet.enabledModes, mode.id];
                          setEditOutlet({ ...editOutlet, enabledModes: next });
                        }}
                        className={`rounded-control border px-2.5 py-2 text-xs font-bold transition ${
                          checked
                            ? "border-accent-violet bg-pastel-lilac/70 text-accent-violet"
                            : "border-pastel-lilac bg-white text-ink-secondary"
                        }`}
                      >
                        {mode.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="rounded-2xl border border-pastel-lilac bg-white/80 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-bold text-ink-primary">Logo Atas Struk Pembayaran</p>
                    <p className="text-[11px] text-ink-secondary">
                      Tampil di bagian atas struk thermal 58mm &amp; struk digital
                    </p>
                  </div>
                  <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-pastel-lavender bg-white px-3 text-[11px] font-bold text-accent-violet hover:bg-pastel-lilac/40">
                    <Upload className="h-3.5 w-3.5" strokeWidth={1.75} />
                    <span>{uploadingLogo ? "Mengunggah..." : "Upload Logo"}</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      disabled={uploadingLogo}
                      onChange={handleUploadReceiptLogo}
                      className="hidden"
                    />
                  </label>
                </div>
                {editOutlet.receiptLogoPath && (
                  <div className="mt-3 flex items-center gap-3">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={lumaposApi.getUploadUrl(editOutlet.receiptLogoPath)}
                      alt="Preview Logo Struk"
                      className="h-14 max-w-[120px] rounded-xl border border-pastel-lilac bg-white object-contain p-1.5"
                    />
                    <div className="text-[11px] text-ink-secondary">
                      <p className="font-semibold text-semantic-up">Logo siap tampil di atas struk</p>
                      <button
                        type="button"
                        onClick={() => setEditOutlet({ ...editOutlet, receiptLogoPath: "" })}
                        className="mt-1 font-semibold text-semantic-down underline"
                      >
                        Hapus Logo
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <div className="rounded-2xl border border-pastel-lilac bg-white/80 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-bold text-ink-primary">Gambar QRIS Statis Toko</p>
                    <p className="text-[11px] text-ink-secondary">
                      Tampil otomatis di layar kasir saat pelanggan pilih bayar QRIS
                    </p>
                  </div>
                  <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-pastel-lavender bg-white px-3 text-[11px] font-bold text-accent-violet hover:bg-pastel-lilac/40">
                    <Upload className="h-3.5 w-3.5" strokeWidth={1.75} />
                    <span>{uploadingQris ? "Mengunggah..." : "Upload QRIS"}</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      disabled={uploadingQris}
                      onChange={handleUploadQris}
                      className="hidden"
                    />
                  </label>
                </div>
                {editOutlet.qrisImagePath && (
                  <div className="mt-3 flex items-center gap-3">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={lumaposApi.getUploadUrl(editOutlet.qrisImagePath)}
                      alt="Preview QRIS Statis"
                      className="h-20 w-20 rounded-xl border border-pastel-lilac bg-white object-contain p-1"
                    />
                    <div className="text-[11px] text-ink-secondary">
                      <p className="font-semibold text-semantic-up">QRIS siap ditampilkan di Kasir</p>
                      <button
                        type="button"
                        onClick={() => setEditOutlet({ ...editOutlet, qrisImagePath: "" })}
                        className="mt-1 font-semibold text-semantic-down underline"
                      >
                        Hapus QRIS
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <button
                type="submit"
                disabled={busy || uploadingQris}
                className="cta-pastel-gradient h-11 w-full rounded-control text-xs font-bold disabled:opacity-60"
              >
                Simpan Pengaturan Cabang
              </button>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Modal Tambah Cabang Baru */}
      <AnimatePresence>
        {outletModalOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-ink-primary/25 p-4 backdrop-blur-sm"
          >
            <motion.form
              onSubmit={handleCreateOutlet}
              variants={modalVariants}
              initial="hidden"
              animate="visible"
              exit="exit"
              className="glass-app-shell w-full max-w-md space-y-3.5 p-6"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-base font-bold text-ink-primary">Tambah Cabang Baru</h3>
                <button
                  type="button"
                  onClick={() => setOutletModalOpen(false)}
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-white text-ink-secondary"
                >
                  <X className="h-4 w-4" strokeWidth={1.75} />
                </button>
              </div>
              <input
                required
                value={newOutletName}
                onChange={(e) => setNewOutletName(e.target.value)}
                placeholder="Nama Cabang (Misal: Cabang Kemang)"
                className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3.5 text-xs"
              />
              <div className="grid grid-cols-2 gap-3">
                <input
                  required
                  value={newOutletCode}
                  onChange={(e) => setNewOutletCode(e.target.value.toUpperCase())}
                  placeholder="Kode Cabang (KMG01)"
                  className="h-10 rounded-control border border-pastel-lilac bg-white px-3 font-mono text-xs uppercase"
                />
                <input
                  type="number"
                  min={0}
                  max={25}
                  value={newOutletTax}
                  onChange={(e) => setNewOutletTax(Number(e.target.value))}
                  placeholder="Tarif Pajak (%)"
                  className="h-10 rounded-control border border-pastel-lilac bg-white px-3 text-xs font-bold tabular-nums"
                />
              </div>
              <input
                value={newOutletAddr}
                onChange={(e) => setNewOutletAddr(e.target.value)}
                placeholder="Alamat Cabang (Opsional)"
                className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3.5 text-xs"
              />
              <button
                type="submit"
                disabled={busy}
                className="cta-pastel-gradient h-11 w-full rounded-control text-xs font-bold disabled:opacity-60"
              >
                Simpan Cabang
              </button>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
