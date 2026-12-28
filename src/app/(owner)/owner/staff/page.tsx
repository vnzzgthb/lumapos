'use client';

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import Decimal from "decimal.js";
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
  Printer,
  Trash2,
  Clock,
  ExternalLink,
} from "lucide-react";
import { ShiftResolution } from "@/components/owner/ShiftResolution";
import { NumericInput } from "@/components/ui/NumericInput";
import {
  useAdminStore,
  type OutletConfig,
  type StaffMember,
  type StaffRole,
} from "@/stores/useAdminStore";
import { lumaposApi } from "@/lib/api/client";
import { useOwnerFilterStore, useOwnerSession, type LiveStaffPayload } from "@/hooks/useOwnerLiveData";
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

  const { selectedOutletId, today } = useOwnerFilterStore();
  const [selectedPayrollMonth, setPayrollMonth] = useState("");
  const payrollMonth = selectedPayrollMonth || today.slice(0, 7);
  const [adjModalStaff, setAdjModalStaff] = useState<{ id: string; fullName: string } | null>(null);
  const [adjType, setAdjType] = useState<"deduction" | "bonus" | "commission">("deduction");
  const [adjAmount, setAdjAmount] = useState<number>(0);
  const [adjReason, setAdjReason] = useState("");
  const [selfiePreview, setSelfiePreview] = useState<{ name: string; url: string; subtitle: string } | null>(null);


  const staffQuery = useQuery({
    queryKey: ["owner-staff", payrollMonth, selectedOutletId, me?.businessId, me?.userId, me?.outletId],
    queryFn: () =>
      lumaposApi.getOwnerStaff(
        payrollMonth,
        selectedOutletId || undefined
      ) as Promise<LiveStaffPayload>,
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

  const staffMembers: (StaffMember & {
    isOnShift?: boolean;
    lastSelfiePath?: string | null;
    lastCheckinLat?: number | null;
    lastCheckinLng?: number | null;
    autoShortageDeduction?: number;
    autoLateDeduction?: number;
    lateShiftsCount?: number;
    manualDeductions?: number;
  })[] = useMemo(() => {
    if (demoMode) return demoStore.staffMembers;
    return (staffQuery.data?.staffMemberships ?? []).map((m) => {
      const emailStr = m.email || "-";
      const displayLogin = emailStr.endsWith("@staff.lumapos.local")
        ? emailStr.replace(/(\.[a-f0-9]{8})?@staff\.lumapos\.local$/i, "")
        : emailStr;
      const autoShort = Number(m.auto_shortage_deduction ?? 0);
      const autoLate = Number(m.auto_late_deduction ?? 0);
      const manualDed = Number(m.manual_deductions ?? 0);
      const totalDed = new Decimal(autoShort).plus(autoLate).plus(manualDed).toNumber();
      const shiftsCount = Number(m.shifts_this_month ?? 0);
      const lastOpenStr = m.last_shift_opened_at
        ? new Date(m.last_shift_opened_at).toLocaleString("id-ID", {
            day: "2-digit",
            month: "short",
            hour: "2-digit",
            minute: "2-digit",
          })
        : null;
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
        accruedCommission: Number(m.accrued_commission ?? 0),
        deductions: totalDed,
        autoShortageDeduction: autoShort,
        autoLateDeduction: autoLate,
        lateShiftsCount: Number(m.late_shifts_count ?? 0),
        manualDeductions: manualDed,
        shiftsThisMonth: shiftsCount,
        isOnShift: Boolean(m.is_on_shift),
        lastSelfiePath: m.last_selfie_path ?? null,
        lastCheckinLat: m.last_checkin_lat ?? null,
        lastCheckinLng: m.last_checkin_lng ?? null,
        lastSelfieCheckin: lastOpenStr
          ? `${lastOpenStr}${m.last_selfie_path ? " (Selfie ada)" : " (Tanpa foto)"}`
          : "Belum ada shift",
      };
    });
  }, [demoMode, demoStore.staffMembers, staffQuery.data?.staffMemberships]);

  const shiftLogs = staffQuery.data?.shiftLogs ?? [];
  const payrollAdjustments = staffQuery.data?.payrollAdjustments ?? [];

  const [tab, setTab] = useState<"whitelist" | "payroll" | "outlets">("whitelist");

  // Form Buat User Login Pegawai Baru
  const [stFullName, setStFullName] = useState("");
  const [stLoginId, setStLoginId] = useState("");
  const [stPin, setStPin] = useState("");
  const [stRole, setStRole] = useState<Exclude<StaffRole, "owner">>("cashier");
  const [invOutletId, setInvOutletId] = useState("");
  useEffect(() => setInvOutletId(""), [selectedOutletId]);
  const [invMaxDisc, setInvMaxDisc] = useState(5);
  const [stBaseSalary, setStBaseSalary] = useState(2500000);

  // Modal Reset PIN Pegawai & Ubah Password Admin Utama
  const [resetTarget, setResetTarget] = useState<StaffMember | null>(null);
  const [resetPinValue, setResetPinValue] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<StaffMember | null>(null);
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
    shiftStartTime: string;
    lateToleranceMinutes: number;
    latePenaltyAmount: number;
    geofenceEnabled: boolean;
    geofenceLat: string;
    geofenceLng: string;
    geofenceRadiusM: number;
  } | null>(null);
  const [uploadingQris, setUploadingQris] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);

  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const activeOutlets = outlets.filter((o) => o.isActive !== false);
  const activeOutletId = activeOutlets.some((o) => o.id === invOutletId)
    ? invOutletId
    : activeOutlets.find((o) => o.id === selectedOutletId)?.id ??
      (activeOutlets.length === 1 ? activeOutlets[0].id : "");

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
    if (!activeOutletId) {
      setErrorMsg("Pilih cabang tugas pegawai terlebih dahulu.");
      return;
    }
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
      setInvOutletId("");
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
      const destination = activeOutlets.find(o => o.id === activeOutletId);
      const hidden = selectedOutletId && selectedOutletId !== activeOutletId;
      setFeedback(
        `Akun ${cleanName} dibuat di ${destination?.name}.${hidden ? " Ganti filter cabang untuk melihat pegawai ini." : ""}`
      );
      setInvOutletId("");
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

  const handleDeleteStaff = async () => {
    if (!deleteTarget) return;
    setErrorMsg(null);
    if (demoMode) {
      setDeleteTarget(null);
      return;
    }
    try {
      setBusy(true);
      await lumaposApi.mutateOwnerStaff({
        action: "delete_staff",
        membershipId: deleteTarget.id,
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["owner-staff"] }),
        queryClient.invalidateQueries({ queryKey: ["owner-security"] }),
      ]);
      setFeedback(
        `Akun pegawai "${deleteTarget.fullName}" berhasil dihapus. Sesi aktif dicabut & username kembali tersedia.`
      );
      setDeleteTarget(null);
    } catch (err) {
      setErrorMsg((err as Error).message || "Gagal menghapus akun pegawai.");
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
      shiftStartTime: raw?.shift_start_time ?? "",
      lateToleranceMinutes: Number(raw?.late_tolerance_minutes ?? 15),
      latePenaltyAmount: Number(raw?.late_penalty_amount ?? 0),
      geofenceEnabled: Boolean(o.geofenceEnabled),
      geofenceLat: raw?.geofence_lat != null ? String(raw.geofence_lat) : "",
      geofenceLng: raw?.geofence_lng != null ? String(raw.geofence_lng) : "",
      geofenceRadiusM: Number(o.geofenceRadiusM || 100),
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
        shiftStartTime: editOutlet.shiftStartTime.trim() || undefined,
        lateToleranceMinutes: editOutlet.lateToleranceMinutes,
        latePenaltyAmount: editOutlet.latePenaltyAmount,
        geofenceEnabled: editOutlet.geofenceEnabled,
        geofenceLat: editOutlet.geofenceLat.trim() || null,
        geofenceLng: editOutlet.geofenceLng.trim() || null,
        geofenceRadiusM: editOutlet.geofenceRadiusM,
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

  const handleAddPayrollAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjModalStaff || adjAmount <= 0 || !adjReason.trim()) return;
    setErrorMsg(null);
    if (demoMode) {
      setAdjModalStaff(null);
      setAdjAmount(0);
      setAdjReason("");
      return;
    }
    try {
      setBusy(true);
      await lumaposApi.mutateOwnerStaff({
        action: "add_payroll_adjustment",
        membershipId: adjModalStaff.id,
        periodMonth: payrollMonth,
        adjustmentType: adjType,
        amount: adjAmount,
        reason: adjReason.trim(),
      });
      await queryClient.invalidateQueries({ queryKey: ["owner-staff"] });
      setFeedback(
        `${adjType === "deduction" ? "Potongan" : adjType === "bonus" ? "Bonus" : "Komisi"} ${formatIDR(adjAmount)} untuk ${adjModalStaff.fullName} tersimpan.`
      );
      setAdjModalStaff(null);
      setAdjAmount(0);
      setAdjReason("");
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleDeletePayrollAdjustment = async (adjustmentId: string) => {
    setErrorMsg(null);
    if (demoMode) return;
    try {
      setBusy(true);
      await lumaposApi.mutateOwnerStaff({
        action: "delete_payroll_adjustment",
        adjustmentId,
      });
      await queryClient.invalidateQueries({ queryKey: ["owner-staff"] });
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleToggleShiftWaive = async (shiftId: string, waived: boolean) => {
    setErrorMsg(null);
    if (demoMode) return;
    try {
      setBusy(true);
      await lumaposApi.patchOwnerStaff({
        action: "toggle_shift_variance_waive",
        shiftId,
        waived,
      });
      await queryClient.invalidateQueries({ queryKey: ["owner-staff"] });
      setFeedback(
        waived
          ? "Potongan gaji dibebaskan. Saldo laci dan jurnal selisih kas tetap sama."
          : "Potongan selisih kas pada shift ini diaktifkan kembali ke payroll."
      );
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handlePrintPayslip = (st: (typeof staffMembers)[number]) => {
    const takeHome = new Decimal(st.baseSalary)
      .plus(st.accruedCommission)
      .minus(st.deductions)
      .toNumber();
    const esc = (s: string) =>
      s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const bizName = staffQuery.data?.business?.name || "LumaPOS UMKM";
    const win = window.open("", "_blank", "width=540,height=680");
    if (!win) return;
    win.document.open();
    win.document.write(`<!doctype html><html><head><meta charset="utf-8"/><title>Slip Gaji - ${esc(st.fullName)}</title>
      <style>body{font-family:system-ui,sans-serif;padding:24px;color:#1F1D36;max-width:460px;margin:0 auto;}h1{font-size:18px;margin:0;}p.sub{font-size:12px;color:#6B6885;margin:4px 0 16px;}table{width:100%;border-collapse:collapse;font-size:13px;margin:12px 0;}td{padding:8px 0;border-bottom:1px solid #eee;}td.r{text-align:right;font-variant-numeric:tabular-nums;}.tot{font-size:16px;font-weight:800;border-top:2px solid #1F1D36;padding-top:10px;}</style>
      </head><body>
      <h1>SLIP GAJI PEGAWAI</h1>
      <p class="sub">${esc(bizName)} • Periode ${esc(payrollMonth)}</p>
      <table>
        <tr><td>Nama Pegawai</td><td class="r"><strong>${esc(st.fullName)}</strong></td></tr>
        <tr><td>Jabatan / Cabang</td><td class="r">${esc(ROLE_LABELS[st.role])} • ${esc(st.outletName)}</td></tr>
        <tr><td>Kehadiran Shift</td><td class="r">${st.shiftsThisMonth} shift</td></tr>
        <tr><td>Gaji Pokok</td><td class="r">${formatIDR(st.baseSalary)}</td></tr>
        <tr><td>Komisi &amp; Bonus</td><td class="r" style="color:#168A68">+${formatIDR(st.accruedCommission)}</td></tr>
        <tr><td>Potongan Selisih Kas (Blind Closing)</td><td class="r" style="color:#D64560">-${formatIDR(st.autoShortageDeduction ?? 0)}</td></tr>
        <tr><td>Potongan Keterlambatan (${st.lateShiftsCount ?? 0}x)</td><td class="r" style="color:#D64560">-${formatIDR(st.autoLateDeduction ?? 0)}</td></tr>
        <tr><td>Potongan Manual (Kasbon/Denda)</td><td class="r" style="color:#D64560">-${formatIDR(st.manualDeductions ?? 0)}</td></tr>
        <tr><td class="tot">Total Diterima (Take Home Pay)</td><td class="r tot">${formatIDR(takeHome)}</td></tr>
      </table>
      <p class="sub" style="margin-top:24px;">Dicetak otomatis oleh LumaPOS pada ${new Date().toLocaleString("id-ID")}</p>
      <script>window.onload=function(){window.print();};</script></body></html>`);
    win.document.close();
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
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["owner-staff"] }),
        queryClient.invalidateQueries({ queryKey: ["owner-products"] }),
        queryClient.invalidateQueries({ queryKey: ["owner-finance"] }),
        queryClient.invalidateQueries({ queryKey: ["owner-overview"] }),
      ]);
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
                      <option value="" disabled>Pilih cabang tugas</option>
                      {activeOutlets.map((o) => (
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
                        <>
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
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(st)}
                            title={`Hapus akun ${st.fullName}`}
                            className="inline-flex h-8 items-center gap-1 rounded-control border border-semantic-down/25 bg-white px-2.5 text-[11px] font-bold text-semantic-down transition hover:bg-semantic-downBg"
                          >
                            <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                            <span>Hapus</span>
                          </button>
                        </>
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
        <div className="space-y-4">
          <motion.div variants={bentoCardVariants} className="bento-card overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-pastel-lilac px-5 py-3.5">
              <div className="flex items-center gap-2">
                <BadgeDollarSign className="h-5 w-5 text-accent-violet" strokeWidth={1.75} />
                <div>
                  <h2 className="text-sm font-bold text-ink-primary">
                    Rekap Absensi Selfie Shift, Komisi &amp; Potongan Otomatis
                  </h2>
                  <p className="text-[11px] text-ink-secondary">
                    Gaji Pokok + Komisi/Bonus - (Tekor Kas Blind Closing + Potongan Manual)
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <label className="text-[11px] font-semibold text-ink-secondary">Periode:</label>
                <input
                  type="month"
                  value={payrollMonth}
                  onChange={(e) => setPayrollMonth(e.target.value === today.slice(0, 7) ? "" : e.target.value)}
                  className="h-9 rounded-control border border-pastel-lilac bg-white px-3 text-xs font-bold text-ink-primary tabular-nums focus:border-accent-violet focus:outline-none"
                />
              </div>
            </div>

            <div className="max-h-[340px] overflow-auto">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 z-10 border-b border-pastel-lilac bg-pastel-lilac/90 backdrop-blur-sm text-[11px] font-bold uppercase text-ink-secondary">
                  <tr>
                    <th className="px-4 py-3">Staf &amp; Absensi Terakhir</th>
                    <th className="px-3 py-3 text-right">Shift</th>
                    <th className="px-3 py-3 text-right">Gaji Pokok</th>
                    <th className="px-3 py-3 text-right">Komisi / Bonus</th>
                    <th className="px-3 py-3 text-right">Potongan</th>
                    <th className="px-3 py-3 text-right">Take-Home</th>
                    <th className="px-4 py-3 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-pastel-lilac/70">
                  {staffMembers.map((st) => {
                    const takeHome = new Decimal(st.baseSalary)
                      .plus(st.accruedCommission)
                      .minus(st.deductions)
                      .toNumber();
                    return (
                      <tr key={st.id} className="hover:bg-pastel-lilac/20">
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2">
                            <p className="font-bold text-ink-primary">{st.fullName}</p>
                            {st.isOnShift && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-semantic-upBg px-2 py-0.5 text-[10px] font-bold text-semantic-up">
                                <Clock className="h-2.5 w-2.5" strokeWidth={2} />
                                Sedang Bertugas
                              </span>
                            )}
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-ink-muted">
                            <span className="inline-flex items-center gap-1">
                              <Camera className="h-3 w-3 text-accent-violet" strokeWidth={1.75} />
                              {st.lastSelfieCheckin}
                            </span>
                            {st.lastSelfiePath && (
                              <button
                                type="button"
                                onClick={() =>
                                  setSelfiePreview({
                                    name: st.fullName,
                                    url: lumaposApi.getUploadUrl(st.lastSelfiePath!),
                                    subtitle: st.lastSelfieCheckin,
                                  })
                                }
                                className="font-semibold text-accent-violet hover:underline"
                              >
                                Lihat Selfie
                              </button>
                            )}
                            {st.lastCheckinLat != null && st.lastCheckinLng != null && (
                              <a
                                href={`https://www.google.com/maps?q=${st.lastCheckinLat},${st.lastCheckinLng}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-0.5 font-semibold text-accent-periwinkle hover:underline"
                              >
                                <MapPin className="h-3 w-3" strokeWidth={1.75} />
                                GPS
                                <ExternalLink className="h-2.5 w-2.5" strokeWidth={1.75} />
                              </a>
                            )}
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-3 py-3 text-right font-semibold tabular-nums">
                          {st.shiftsThisMonth} shift
                        </td>
                        <td className="whitespace-nowrap px-3 py-3 text-right tabular-nums">
                          {formatIDR(st.baseSalary)}
                        </td>
                        <td className="whitespace-nowrap px-3 py-3 text-right font-semibold text-semantic-up tabular-nums">
                          +{formatIDR(st.accruedCommission)}
                        </td>
                        <td className="whitespace-nowrap px-3 py-3 text-right text-semantic-down tabular-nums">
                          {st.deductions > 0 ? (
                            <div>
                              <p className="font-bold">({formatIDR(st.deductions)})</p>
                              {(st.autoShortageDeduction ?? 0) > 0 && (
                                <p className="text-[10px] text-ink-muted">
                                  Tekor: {formatIDR(st.autoShortageDeduction ?? 0)}
                                </p>
                              )}
                              {(st.autoLateDeduction ?? 0) > 0 && (
                                <p className="text-[10px] text-semantic-warn">
                                  Telat ({st.lateShiftsCount ?? 0}x): {formatIDR(st.autoLateDeduction ?? 0)}
                                </p>
                              )}
                            </div>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td className="whitespace-nowrap px-3 py-3 text-right font-bold text-ink-primary tabular-nums">
                          {formatIDR(takeHome)}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setErrorMsg(null);
                                setAdjModalStaff({ id: st.id, fullName: st.fullName });
                                setAdjType("deduction");
                                setAdjAmount(0);
                                setAdjReason("");
                              }}
                              className="inline-flex h-7 items-center gap-1 rounded-control border border-pastel-lavender bg-white px-2 text-[11px] font-semibold text-accent-violet hover:bg-pastel-lilac/40"
                            >
                              <Plus className="h-3 w-3" strokeWidth={2} />
                              <span>Potongan/Bonus</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handlePrintPayslip(st)}
                              title="Cetak Slip Gaji"
                              className="inline-flex h-7 items-center gap-1 rounded-control border border-pastel-lilac bg-white px-2 text-[11px] font-semibold text-ink-secondary hover:text-accent-violet"
                            >
                              <Printer className="h-3 w-3" strokeWidth={1.75} />
                              <span>Slip</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </motion.div>

          {/* Log Riwayat Shift & Audit Blind Closing */}
          {!demoMode && (
            <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
              <motion.div variants={bentoCardVariants} className="bento-card overflow-hidden xl:col-span-8">
                <div className="flex items-center justify-between border-b border-pastel-lilac px-5 py-3">
                  <div>
                    <h3 className="text-xs font-bold text-ink-primary">
                      Log Riwayat Shift Kasir &amp; Audit Blind Closing ({shiftLogs.length})
                    </h3>
                    <p className="text-[11px] text-ink-secondary">
                      Pilih Atasi selisih untuk memeriksa atau menyelesaikan selisih penuh. Nilai tutup shift tetap tersimpan.
                    </p>
                  </div>
                </div>
                <div className="max-h-72 overflow-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 z-10 border-b border-pastel-lilac bg-pastel-lilac/90 text-[10px] font-bold uppercase text-ink-secondary">
                      <tr>
                        <th className="px-4 py-2.5">Kasir &amp; Waktu</th>
                        <th className="px-3 py-2.5 text-right">Ekspektasi</th>
                        <th className="px-3 py-2.5 text-right">Fisik</th>
                        <th className="px-3 py-2.5 text-right">Selisih</th>
                        <th className="px-4 py-2.5 text-right">Bukti / Aksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-pastel-lilac/60">
                      {shiftLogs.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="px-4 py-6 text-center text-xs text-ink-muted">
                            Belum ada riwayat shift kasir tercatat.
                          </td>
                        </tr>
                      ) : (
                        shiftLogs.map((sh) => {
                          const variance = Number(sh.cash_variance ?? 0);
                          const isShortage = sh.status === "closed" && variance < 0;
                          return (
                            <tr key={sh.id} className="hover:bg-pastel-lilac/15">
                              <td className="px-4 py-2.5">
                                <div className="flex items-center gap-1.5">
                                  <span className="font-bold text-ink-primary">{sh.cashier_name}</span>
                                  <span
                                    className={`rounded-full px-1.5 py-0.5 text-[9px] font-bold uppercase ${
                                      sh.status === "open"
                                        ? "bg-semantic-upBg text-semantic-up"
                                        : "bg-pastel-lilac text-ink-secondary"
                                    }`}
                                  >
                                    {sh.status === "open" ? "Aktif" : "Tutup"}
                                  </span>
                                  {(sh.late_minutes ?? 0) > 0 && (
                                    <span className="rounded-full bg-semantic-warnBg px-1.5 py-0.5 text-[9px] font-bold text-semantic-warn tabular-nums">
                                      Telat {sh.late_minutes} mnt
                                    </span>
                                  )}
                                </div>
                                <p className="text-[10px] text-ink-muted">
                                  {sh.outlet_name || "Cabang"} •{" "}
                                  {new Date(sh.opened_at).toLocaleString("id-ID", {
                                    day: "2-digit",
                                    month: "short",
                                    hour: "2-digit",
                                    minute: "2-digit",
                                  })}
                                  {sh.closed_at
                                    ? ` s/d ${new Date(sh.closed_at).toLocaleTimeString("id-ID", {
                                        hour: "2-digit",
                                        minute: "2-digit",
                                      })}`
                                    : ""}
                                </p>
                              </td>
                              <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums text-ink-secondary">
                                {sh.expected_cash != null ? formatIDR(Number(sh.expected_cash)) : "—"}
                              </td>
                              <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums font-semibold text-ink-primary">
                                {sh.actual_cash != null ? formatIDR(Number(sh.actual_cash)) : "—"}
                              </td>
                              <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">
                                {sh.status === "open" ? (
                                  <span className="text-[11px] text-ink-muted">Berjalan</span>
                                ) : (
                                  <div>
                                    <span
                                      className={`font-bold ${
                                        variance < 0
                                          ? "text-semantic-down"
                                          : variance > 0
                                          ? "text-semantic-up"
                                          : "text-ink-primary"
                                      }`}
                                    >
                                      {variance > 0 ? "+" : ""}
                                      {formatIDR(variance)}
                                    </span>
                                    {isShortage && !sh.variance_resolution && sh.variance_waived && (
                                      <p className="text-[9px] font-semibold text-accent-violet">
                                        Potongan Dibebaskan
                                      </p>
                                    )}
                                  </div>
                                )}
                              </td>
                              <td className="whitespace-nowrap px-4 py-2.5 text-right">
                                <div className="inline-flex items-center gap-1.5">
                                  {sh.checkin_selfie_path && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setSelfiePreview({
                                          name: sh.cashier_name,
                                          url: lumaposApi.getUploadUrl(sh.checkin_selfie_path!),
                                          subtitle: new Date(sh.opened_at).toLocaleString("id-ID"),
                                        })
                                      }
                                      className="rounded-md bg-pastel-lilac px-2 py-1 text-[10px] font-bold text-accent-violet"
                                    >
                                      Selfie
                                    </button>
                                  )}
                                  {sh.checkin_lat != null && sh.checkin_lng != null && (
                                    <a
                                      href={`https://www.google.com/maps?q=${sh.checkin_lat},${sh.checkin_lng}`}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="rounded-md bg-pastel-periwinkle/30 px-2 py-1 text-[10px] font-bold text-accent-periwinkle"
                                    >
                                      GPS
                                    </a>
                                  )}
                                  {sh.status === "closed" && variance !== 0 && (me?.role === "owner" || me?.role === "co_owner_finance") &&
                                    <ShiftResolution shift={sh} />}
                                  {isShortage && !sh.variance_resolution && !demoMode && (me?.role === "owner" || me?.role === "co_owner_finance") && (
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() => void handleToggleShiftWaive(sh.id, !sh.variance_waived)}
                                      className={`rounded-md border px-2 py-1 text-[10px] font-bold ${
                                        sh.variance_waived
                                          ? "border-semantic-down/30 bg-semantic-downBg text-semantic-down"
                                          : "border-pastel-lavender bg-white text-accent-violet"
                                      }`}
                                    >
                                      {sh.variance_waived ? "Potong Lagi" : "Bebaskan"}
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </motion.div>

              <motion.div variants={bentoCardVariants} className="bento-card overflow-hidden xl:col-span-4">
                <div className="border-b border-pastel-lilac px-4 py-3">
                  <h3 className="text-xs font-bold text-ink-primary">
                    Potongan &amp; Bonus Manual ({payrollMonth})
                  </h3>
                  <p className="text-[11px] text-ink-secondary">
                    Kasbon pegawai, denda telat, atau komisi tambahan
                  </p>
                </div>
                <div className="max-h-72 divide-y divide-pastel-lilac/60 overflow-y-auto">
                  {payrollAdjustments.length === 0 ? (
                    <p className="p-6 text-center text-xs text-ink-muted">
                      Belum ada catatan potongan/bonus manual pada periode ini.
                    </p>
                  ) : (
                    payrollAdjustments.map((adj) => (
                      <div key={adj.id} className="flex items-start justify-between gap-2 px-4 py-3 text-xs">
                        <div className="min-w-0">
                          <p className="font-bold text-ink-primary">{adj.staff_name}</p>
                          <p className="text-[11px] text-ink-secondary">{adj.reason}</p>
                          <span
                            className={`mt-1 inline-block font-bold tabular-nums ${
                              adj.adjustment_type === "deduction"
                                ? "text-semantic-down"
                                : "text-semantic-up"
                            }`}
                          >
                            {adj.adjustment_type === "deduction" ? "-" : "+"}
                            {formatIDR(Number(adj.amount))}
                          </span>
                        </div>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleDeletePayrollAdjustment(adj.id)}
                          className="rounded-lg p-1 text-ink-muted hover:bg-semantic-downBg hover:text-semantic-down"
                          aria-label="Hapus catatan"
                        >
                          <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </motion.div>
            </div>
          )}
        </div>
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
                  onClick={() => {
                    setResetTarget(null);
                    setErrorMsg(null);
                  }}
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-white text-ink-secondary"
                >
                  <X className="h-4 w-4" strokeWidth={1.75} />
                </button>
              </div>
              {errorMsg && (
                <div role="alert" className="rounded-control border border-semantic-down/30 bg-semantic-downBg px-3 py-2 text-xs font-medium text-semantic-down">
                  {errorMsg}
                </div>
              )}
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
                  onClick={() => {
                    setEditOutlet(null);
                    setErrorMsg(null);
                  }}
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-white text-ink-secondary"
                >
                  <X className="h-4 w-4" strokeWidth={1.75} />
                </button>
              </div>

              {errorMsg && (
                <div role="alert" className="rounded-control border border-semantic-down/30 bg-semantic-downBg px-3 py-2 text-xs font-medium text-semantic-down">
                  {errorMsg}
                </div>
              )}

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

              {/* Aturan Jam Masuk Shift & Denda Telat */}
              <div className="grid grid-cols-1 gap-3 rounded-2xl border border-pastel-lilac bg-pastel-lilac/25 p-3.5 sm:grid-cols-3">
                <div>
                  <div className="mb-1 flex items-center justify-between">
                    <label className="text-[11px] font-semibold text-ink-secondary">
                      Jam Masuk Shift (WIB)
                    </label>
                    {editOutlet.shiftStartTime && (
                      <button
                        type="button"
                        onClick={() => setEditOutlet({ ...editOutlet, shiftStartTime: "" })}
                        className="text-[10px] font-bold text-semantic-down hover:underline"
                      >
                        Reset
                      </button>
                    )}
                  </div>
                  <input
                    type="time"
                    value={editOutlet.shiftStartTime}
                    onChange={(e) =>
                      setEditOutlet({ ...editOutlet, shiftStartTime: e.target.value })
                    }
                    className="h-9 w-full rounded-control border border-pastel-lilac bg-white px-2.5 text-xs font-bold tabular-nums"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-ink-secondary">
                    Toleransi (Menit)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={180}
                    value={editOutlet.lateToleranceMinutes}
                    onChange={(e) =>
                      setEditOutlet({
                        ...editOutlet,
                        lateToleranceMinutes: Math.max(0, Number(e.target.value) || 0),
                      })
                    }
                    className="h-9 w-full rounded-control border border-pastel-lilac bg-white px-2.5 text-xs font-bold tabular-nums"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-ink-secondary">
                    Potongan Telat (Rp)
                  </label>
                  <NumericInput
                    value={editOutlet.latePenaltyAmount}
                    onChange={(v) => setEditOutlet({ ...editOutlet, latePenaltyAmount: v })}
                    placeholder="0"
                    className="h-9 w-full rounded-control border border-pastel-lilac bg-white px-2.5 text-xs font-bold tabular-nums"
                  />
                </div>
              </div>

              {/* Geofencing GPS Absensi Cabang */}
              <div className="space-y-2.5 rounded-2xl border border-pastel-lilac bg-white/80 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="flex cursor-pointer items-center gap-2 text-xs font-bold text-ink-primary">
                    <input
                      type="checkbox"
                      checked={editOutlet.geofenceEnabled}
                      onChange={(e) =>
                        setEditOutlet({ ...editOutlet, geofenceEnabled: e.target.checked })
                      }
                      className="h-4 w-4 accent-[#7C5CBF]"
                    />
                    <span>Aktifkan Geofence GPS Check-In</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      if (typeof navigator === "undefined" || !navigator.geolocation) {
                        setErrorMsg("Browser tidak mendukung deteksi GPS.");
                        return;
                      }
                      navigator.geolocation.getCurrentPosition(
                        (pos) => {
                          setEditOutlet((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  geofenceLat: pos.coords.latitude.toFixed(6),
                                  geofenceLng: pos.coords.longitude.toFixed(6),
                                }
                              : null
                          );
                          setErrorMsg(null);
                        },
                        () => setErrorMsg("Izin GPS ditolak atau koordinat gagal diambil."),
                        { enableHighAccuracy: true, timeout: 8000 }
                      );
                    }}
                    className="inline-flex items-center gap-1 rounded-full border border-pastel-lavender bg-pastel-lilac/40 px-2.5 py-1 text-[11px] font-bold text-accent-violet hover:bg-pastel-lilac"
                  >
                    <MapPin className="h-3 w-3" strokeWidth={1.75} />
                    <span>Ambil GPS Saat Ini</span>
                  </button>
                </div>
                <div className="grid grid-cols-3 gap-2.5">
                  <div>
                    <label className="mb-1 block text-[10px] font-semibold text-ink-secondary">
                      Latitude
                    </label>
                    <input
                      value={editOutlet.geofenceLat}
                      onChange={(e) => setEditOutlet({ ...editOutlet, geofenceLat: e.target.value })}
                      placeholder="-6.200000"
                      className="h-9 w-full rounded-control border border-pastel-lilac bg-white px-2.5 font-mono text-xs tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[10px] font-semibold text-ink-secondary">
                      Longitude
                    </label>
                    <input
                      value={editOutlet.geofenceLng}
                      onChange={(e) => setEditOutlet({ ...editOutlet, geofenceLng: e.target.value })}
                      placeholder="106.816666"
                      className="h-9 w-full rounded-control border border-pastel-lilac bg-white px-2.5 font-mono text-xs tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[10px] font-semibold text-ink-secondary">
                      Radius (m)
                    </label>
                    <input
                      type="number"
                      min={20}
                      max={5000}
                      value={editOutlet.geofenceRadiusM}
                      onChange={(e) =>
                        setEditOutlet({
                          ...editOutlet,
                          geofenceRadiusM: Math.max(20, Number(e.target.value) || 100),
                        })
                      }
                      className="h-9 w-full rounded-control border border-pastel-lilac bg-white px-2.5 text-xs font-bold tabular-nums"
                    />
                  </div>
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
                  onClick={() => {
                    setOutletModalOpen(false);
                    setErrorMsg(null);
                  }}
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-white text-ink-secondary"
                >
                  <X className="h-4 w-4" strokeWidth={1.75} />
                </button>
              </div>
              {errorMsg && (
                <div role="alert" className="rounded-control border border-semantic-down/30 bg-semantic-downBg px-3 py-2 text-xs font-medium text-semantic-down">
                  {errorMsg}
                </div>
              )}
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

      {/* Modal Input Potongan / Bonus Manual */}
      <AnimatePresence>
        {adjModalStaff && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-ink-primary/25 p-4 backdrop-blur-sm"
          >
            <motion.form
              onSubmit={(e) => void handleAddPayrollAdjustment(e)}
              variants={modalVariants}
              initial="hidden"
              animate="visible"
              exit="exit"
              className="glass-app-shell w-full max-w-sm space-y-3.5 p-6"
            >
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-bold text-ink-primary">Catat Potongan / Bonus</h3>
                  <p className="text-[11px] text-ink-secondary">
                    {adjModalStaff.fullName} • Periode {payrollMonth}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setAdjModalStaff(null);
                    setErrorMsg(null);
                  }}
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-white text-ink-secondary"
                >
                  <X className="h-4 w-4" strokeWidth={1.75} />
                </button>
              </div>
              {errorMsg && (
                <div role="alert" className="rounded-control border border-semantic-down/30 bg-semantic-downBg px-3 py-2 text-xs font-medium text-semantic-down">
                  {errorMsg}
                </div>
              )}
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink-secondary">Tipe Catatan</label>
                <select
                  value={adjType}
                  onChange={(e) => setAdjType(e.target.value as "deduction" | "bonus" | "commission")}
                  className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs font-semibold text-ink-primary"
                >
                  <option value="deduction">Potongan (Kasbon / Telat / Denda)</option>
                  <option value="bonus">Bonus / Lembur</option>
                  <option value="commission">Komisi Penjualan / Jasa</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink-secondary">Nominal (Rp)</label>
                <NumericInput
                  value={adjAmount}
                  onChange={setAdjAmount}
                  placeholder="Contoh: 50000"
                  className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs font-bold tabular-nums text-ink-primary focus:border-accent-violet focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink-secondary">Keterangan</label>
                <input
                  required
                  value={adjReason}
                  onChange={(e) => setAdjReason(e.target.value)}
                  placeholder="Contoh: Kasbon harian / Bonus target"
                  className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs text-ink-primary focus:border-accent-violet focus:outline-none"
                />
              </div>
              <button
                type="submit"
                disabled={busy || adjAmount <= 0}
                className="cta-pastel-gradient h-10 w-full rounded-control text-xs font-bold disabled:opacity-55"
              >
                {busy ? "Menyimpan..." : "Simpan ke Payroll"}
              </button>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Modal Preview Foto Selfie Absensi */}
      <AnimatePresence>
        {selfiePreview && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setSelfiePreview(null)}
            className="fixed inset-0 z-50 flex items-center justify-center bg-ink-primary/40 p-4 backdrop-blur-sm"
          >
            <motion.div
              onClick={(e) => e.stopPropagation()}
              variants={modalVariants}
              initial="hidden"
              animate="visible"
              exit="exit"
              className="glass-app-shell w-full max-w-sm space-y-3 p-5"
            >
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-bold text-ink-primary">Selfie Check-In: {selfiePreview.name}</h3>
                  <p className="text-[11px] text-ink-secondary">{selfiePreview.subtitle}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelfiePreview(null)}
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-white text-ink-secondary"
                >
                  <X className="h-4 w-4" strokeWidth={1.75} />
                </button>
              </div>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={selfiePreview.url}
                alt={`Selfie ${selfiePreview.name}`}
                className="max-h-80 w-full rounded-2xl border border-pastel-lilac object-cover"
              />
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
      {/* Modal Konfirmasi Hapus Akun Pegawai */}
      <AnimatePresence>
        {deleteTarget && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-ink-primary/35 p-4 backdrop-blur-sm"
            onClick={() => setDeleteTarget(null)}
          >
            <motion.div
              variants={modalVariants}
              initial="hidden"
              animate="visible"
              exit="exit"
              onClick={(e) => e.stopPropagation()}
              className="glass-card w-full max-w-sm rounded-card p-5"
            >
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-sm font-bold text-semantic-down">Hapus Akun Pegawai?</h2>
                <button
                  type="button"
                  onClick={() => {
                    setDeleteTarget(null);
                    setErrorMsg(null);
                  }}
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-white text-ink-secondary hover:text-ink-primary"
                >
                  <X className="h-4 w-4" strokeWidth={1.75} />
                </button>
              </div>
              {errorMsg && (
                <div role="alert" className="mb-3 rounded-control border border-semantic-down/30 bg-semantic-downBg px-3 py-2 text-xs font-medium text-semantic-down">
                  {errorMsg}
                </div>
              )}
              <p className="text-xs leading-relaxed text-ink-secondary">
                Akun <strong className="text-ink-primary">{deleteTarget.fullName}</strong> (
                <span className="font-mono">{deleteTarget.email}</span>) akan dihapus dari daftar
                pegawai, semua sesi loginnya langsung dicabut, dan kuota kasir Anda akan bertambah
                kembali. Riwayat transaksi &amp; shift lama tetap tersimpan aman.
              </p>
              <div className="mt-4 flex gap-2">
                <button
                  type="button"
                  onClick={() => setDeleteTarget(null)}
                  className="h-10 flex-1 rounded-control border border-pastel-lavender bg-white text-xs font-semibold text-ink-secondary hover:text-ink-primary"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleDeleteStaff()}
                  className="h-10 flex-1 rounded-control bg-semantic-down text-xs font-bold text-white shadow-sm hover:opacity-90 disabled:opacity-55"
                >
                  {busy ? "Menghapus..." : "Ya, Hapus Akun"}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
