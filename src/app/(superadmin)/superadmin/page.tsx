'use client';

import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import {
  ShieldCheck,
  UserPlus,
  Building2,
  CheckCircle2,
  Ban,
  Trash2,
  LogOut,
  AlertTriangle,
  Sparkles,
  RefreshCw,
  Copy,
  KeyRound,
  CalendarClock,
  Infinity as InfinityIcon,
  X,
} from "lucide-react";
import { lumaposApi } from "@/lib/api/client";
import { SessionIdleGuard } from "@/components/guards/SessionIdleGuard";
import { resetTenantSessionScope } from "@/lib/storage/rehydrateStores";
import { bentoCardVariants, bentoContainerVariants, modalVariants } from "@/lib/motion/presets";

interface PlatformTenantRow {
  id: string;
  user_id: string | null;
  username: string;
  email: string;
  full_name: string | null;
  must_change_password: boolean | null;
  business_label: string | null;
  status: "active" | "suspended";
  max_outlets: number;
  max_staff: number;
  expires_at: string | null;
  notes: string | null;
  created_at: string;
  business_id: string | null;
  business_name: string | null;
  store_code: string | null;
  last_login_at: string | null;
  outlet_count: number | null;
  staff_count: number | null;
}

type DurationPreset = "7" | "30" | "90" | "365" | "custom" | "lifetime";

function generateStrongTempPassword(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";
  let out = "LP";
  for (let i = 0; i < 8; i += 1) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

function formatRemaining(expiresAt: string | null): { label: string; expired: boolean } {
  if (!expiresAt) return { label: "Lifetime", expired: false };
  const diffMs = new Date(expiresAt).getTime() - Date.now();
  if (diffMs <= 0) return { label: `Habis (${expiresAt.slice(0, 10)})`, expired: true };
  const daysLeft = Math.ceil(diffMs / 86_400_000);
  return { label: `${daysLeft} hari lagi (${expiresAt.slice(0, 10)})`, expired: false };
}

export default function SuperAdminPage() {
  const queryClient = useQueryClient();

  // Form Buat Akun Pembeli Baru
  const [fullName, setFullName] = useState("");
  const [username, setUsername] = useState("");
  const [tempPassword, setTempPassword] = useState(() => generateStrongTempPassword());
  const [businessLabel, setBusinessLabel] = useState("");
  const [durationPreset, setDurationPreset] = useState<DurationPreset>("30");
  const [customDays, setCustomDays] = useState(45);
  const [maxOutlets, setMaxOutlets] = useState(1);
  const [maxStaff, setMaxStaff] = useState(3);
  const [notes, setNotes] = useState("");

  const deleteDialog = useRef<HTMLDialogElement>(null);
  const [deleteTarget, setDeleteTarget] = useState<PlatformTenantRow | null>(null);
  const [confirmation, setConfirmation] = useState("");

  // Modal Perpanjang / Lifetime
  const [extendTarget, setExtendTarget] = useState<PlatformTenantRow | null>(null);
  const [extendDays, setExtendDays] = useState(30);

  // Kredensial sementara untuk disalin & dikirim ke pembeli via WA
  const [issuedCred, setIssuedCred] = useState<{
    username: string;
    password: string;
    durationText: string;
  } | null>(null);

  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const tenantsQuery = useQuery({
    queryKey: ["superadmin-tenants"],
    queryFn: () =>
      lumaposApi.getSuperAdminTenants() as Promise<{ tenants: PlatformTenantRow[] }>,
  });

  const tenants = tenantsQuery.data?.tenants ?? [];
  const activeCount = tenants.filter((t) => {
    const expired = t.expires_at !== null && new Date(t.expires_at).getTime() < Date.now();
    return t.status === "active" && !expired;
  }).length;
  const onboardedCount = tenants.filter((t) => Boolean(t.business_id)).length;
  const totalStaffCount = tenants.reduce((s, t) => s + Number(t.staff_count ?? 0), 0);

  const handleCreateOwner = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setFeedback(null);
    setBusy(true);

    const isLifetime = durationPreset === "lifetime";
    const resolvedDays = isLifetime
      ? null
      : durationPreset === "custom"
      ? customDays
      : Number(durationPreset);

    try {
      const res = (await lumaposApi.upsertSuperAdminTenant({
        fullName: fullName.trim(),
        username: username.trim().toLowerCase(),
        password: tempPassword,
        businessLabel: businessLabel.trim() || fullName.trim(),
        isLifetime,
        durationDays: resolvedDays,
        maxOutlets,
        maxStaff,
        notes: notes.trim() || undefined,
      })) as { username: string; tempPassword: string };

      await queryClient.invalidateQueries({ queryKey: ["superadmin-tenants"] });
      const durationText = isLifetime ? "Lifetime (Selamanya)" : `${resolvedDays} Hari`;
      setIssuedCred({
        username: res.username,
        password: res.tempPassword,
        durationText,
      });
      setFeedback(
        `Akun Owner "${res.username}" aktif (${durationText}). Pembeli wajib ganti password saat login pertama.`
      );
      setFullName("");
      setUsername("");
      setBusinessLabel("");
      setNotes("");
      setTempPassword(generateStrongTempPassword());
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleToggleStatus = async (row: PlatformTenantRow) => {
    setErrorMsg(null);
    const nextStatus = row.status === "active" ? "suspended" : "active";
    try {
      await lumaposApi.updateSuperAdminTenant({ id: row.id, status: nextStatus });
      await queryClient.invalidateQueries({ queryKey: ["superadmin-tenants"] });
      setFeedback(
        `Status ${row.username} diubah menjadi ${nextStatus === "active" ? "Aktif" : "Suspended"}.`
      );
    } catch (err) {
      setErrorMsg((err as Error).message);
    }
  };

  const handleResetOwnerPassword = async (row: PlatformTenantRow) => {
    setErrorMsg(null);
    const nextPass = generateStrongTempPassword();
    try {
      await lumaposApi.updateSuperAdminTenant({ id: row.id, resetPassword: nextPass });
      await queryClient.invalidateQueries({ queryKey: ["superadmin-tenants"] });
      setIssuedCred({
        username: row.username,
        password: nextPass,
        durationText: formatRemaining(row.expires_at).label,
      });
      setFeedback(
        `Password sementara baru untuk "${row.username}" dibuat (wajib diganti saat login berikutnya).`
      );
    } catch (err) {
      setErrorMsg((err as Error).message);
    }
  };

  const handleExtendDays = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!extendTarget) return;
    setErrorMsg(null);
    setBusy(true);
    try {
      await lumaposApi.updateSuperAdminTenant({
        id: extendTarget.id,
        extendDays,
      });
      await queryClient.invalidateQueries({ queryKey: ["superadmin-tenants"] });
      setFeedback(`Masa aktif "${extendTarget.username}" diperpanjang +${extendDays} hari.`);
      setExtendTarget(null);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleSetLifetime = async (row: PlatformTenantRow) => {
    setErrorMsg(null);
    setBusy(true);
    try {
      await lumaposApi.updateSuperAdminTenant({ id: row.id, setLifetime: true });
      await queryClient.invalidateQueries({ queryKey: ["superadmin-tenants"] });
      setFeedback(`Akun "${row.username}" diubah ke paket Lifetime (tanpa batas waktu).`);
      setExtendTarget(null);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy || !deleteTarget || confirmation.trim() !== deleteTarget.username) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const { id, username, business_id } = deleteTarget;
      const { archived } = await lumaposApi.deleteSuperAdminTenant(id, confirmation.trim(), business_id);
      if (issuedCred?.username === username) setIssuedCred(null);
      deleteDialog.current?.close();
      setFeedback(archived
        ? `Akses "${username}" dicabut. Data usaha tetap tersimpan.`
        : `Akun "${username}" berhasil dihapus.`);
      await queryClient.invalidateQueries({ queryKey: ["superadmin-tenants"] });
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const copyCredentialText = () => {
    if (!issuedCred) return;
    const origin = typeof window !== "undefined" ? window.location.origin : "";
    const msg = [
      "Akun LumaPOS Admin Utama Anda sudah aktif:",
      `Link Login: ${origin}/login`,
      `Tab: Admin Utama`,
      `Username: ${issuedCred.username}`,
      `Password Sementara: ${issuedCred.password}`,
      `Masa Aktif: ${issuedCred.durationText}`,
      "Catatan: Anda wajib mengganti password pribadi saat login pertama kali.",
    ].join("\n");
    void navigator.clipboard.writeText(msg);
    setFeedback("Pesan kredensial login berhasil disalin (siap ditempel ke WhatsApp).");
  };

  const handleLogout = async () => {
    try {
      await lumaposApi.logout();
    } finally {
      queryClient.clear();
      resetTenantSessionScope();
      window.location.assign("/login");
    }
  };

  return (
    <div data-performance-mode="lite" className="min-h-screen p-3 sm:p-6">
      <SessionIdleGuard />
      <motion.div
        variants={bentoContainerVariants}
        initial="hidden"
        animate="visible"
        className="glass-app-shell mx-auto max-w-[1340px] space-y-5 p-6 sm:p-8"
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-pastel-lilac pb-5">
          <div className="flex items-center gap-3">
            <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-pastel-lilac text-accent-violet">
              <Sparkles className="h-5 w-5" strokeWidth={1.75} />
            </span>
            <div>
              <h1 className="text-xl font-bold text-ink-primary">
                LumaPOS Super Admin — Manajemen Lisensi &amp; Akun UMKM
              </h1>
              <p className="text-xs text-ink-secondary">
                Buat akun Username &amp; Password pembeli, atur durasi aktif (Custom Hari / Lifetime), kuota cabang &amp; kasir.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void handleLogout()}
            className="inline-flex h-10 items-center gap-1.5 rounded-full border border-semantic-down/25 bg-semantic-downBg px-4 text-xs font-bold text-semantic-down"
          >
            <LogOut className="h-4 w-4" strokeWidth={1.75} />
            <span>Keluar Super Admin</span>
          </button>
        </div>

        {/* KPI Strip */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <motion.div variants={bentoCardVariants} className="bento-card p-5">
            <p className="text-xs text-ink-secondary">Lisensi UMKM Aktif</p>
            <p className="mt-1 text-2xl font-bold text-ink-primary tabular-nums">
              {activeCount} / {tenants.length}
            </p>
          </motion.div>
          <motion.div variants={bentoCardVariants} className="bento-card p-5">
            <p className="text-xs text-ink-secondary">Toko Sudah Onboarding</p>
            <p className="mt-1 text-2xl font-bold text-accent-violet tabular-nums">
              {onboardedCount} Toko
            </p>
          </motion.div>
          <motion.div variants={bentoCardVariants} className="bento-card p-5">
            <p className="text-xs text-ink-secondary">Total Akun Kasir Turunan</p>
            <p className="mt-1 text-2xl font-bold text-semantic-up tabular-nums">
              {totalStaffCount} Kasir
            </p>
          </motion.div>
        </div>

        {/* Kartu Kredensial Sekali Salin */}
        {issuedCred && (
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-accent-violet/35 bg-pastel-lilac/65 p-4 text-xs">
            <div className="space-y-1">
              <p className="font-bold text-accent-violet">
                Kredensial Login Sementara (Kirim ke Pembeli — Wajib Ganti Password Saat Login Pertama)
              </p>
              <p className="font-mono text-ink-primary">
                Username: <strong>{issuedCred.username}</strong> • Password:{" "}
                <strong>{issuedCred.password}</strong> • Masa Aktif:{" "}
                <strong>{issuedCred.durationText}</strong>
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={copyCredentialText}
                className="cta-pastel-gradient inline-flex h-9 items-center gap-1.5 rounded-control px-3.5 text-xs font-bold"
              >
                <Copy className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span>Salin Pesan WA</span>
              </button>
              <button
                type="button"
                onClick={() => setIssuedCred(null)}
                className="flex h-9 w-9 items-center justify-center rounded-control bg-white text-ink-secondary"
              >
                <X className="h-4 w-4" strokeWidth={1.75} />
              </button>
            </div>
          </div>
        )}

        {feedback && (
          <div className="flex items-center justify-between rounded-2xl border border-semantic-up/30 bg-semantic-upBg px-4 py-3 text-xs font-semibold text-semantic-up">
            <span className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 shrink-0" strokeWidth={2} />
              {feedback}
            </span>
            <button onClick={() => setFeedback(null)} className="underline">
              Tutup
            </button>
          </div>
        )}

        {errorMsg && (
          <div className="flex items-center justify-between rounded-2xl border border-semantic-down/30 bg-semantic-downBg px-4 py-3 text-xs font-semibold text-semantic-down">
            <span className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0" strokeWidth={2} />
              {errorMsg}
            </span>
            <button onClick={() => setErrorMsg(null)} className="underline">
              Tutup
            </button>
          </div>
        )}

        {/* Main Grid */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {/* Form Buat Akun Owner UMKM */}
          <motion.form
            onSubmit={handleCreateOwner}
            variants={bentoCardVariants}
            className="bento-card space-y-3.5 p-6 lg:col-span-5"
          >
            <div className="flex items-center gap-2">
              <UserPlus className="h-5 w-5 text-accent-violet" strokeWidth={1.75} />
              <div>
                <h2 className="text-sm font-bold text-ink-primary">
                  Buat Akun Pembeli (Owner UMKM)
                </h2>
                <p className="text-[11px] text-ink-secondary">
                  Otomatis memaksa pembeli mengganti password pribadi saat login pertama
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink-secondary">
                  Nama Pemilik
                </label>
                <input
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Contoh: Budi Santoso"
                  className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink-secondary">
                  Label Usaha / Paket
                </label>
                <input
                  value={businessLabel}
                  onChange={(e) => setBusinessLabel(e.target.value)}
                  placeholder="Kopi Senja (Pro)"
                  className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-ink-secondary">
                Username Login Owner
              </label>
              <input
                required
                value={username}
                onChange={(e) =>
                  setUsername(e.target.value.replace(/\s+/g, "").toLowerCase())
                }
                placeholder="Contoh: kopisenja"
                className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 font-mono text-xs"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-ink-secondary">
                Password Sementara (Min. 8 karakter)
              </label>
              <div className="flex gap-2">
                <input
                  required
                  minLength={8}
                  maxLength={72}
                  value={tempPassword}
                  onChange={(e) => setTempPassword(e.target.value)}
                  className="h-10 flex-1 rounded-control border border-pastel-lavender bg-white px-3 font-mono text-xs font-bold"
                />
                <button
                  type="button"
                  onClick={() => setTempPassword(generateStrongTempPassword())}
                  title="Acak Password Kuat"
                  className="inline-flex h-10 items-center gap-1 rounded-control border border-pastel-lilac bg-pastel-lilac/40 px-3 text-xs font-bold text-accent-violet"
                >
                  <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.75} />
                  <span>Acak</span>
                </button>
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-semibold text-ink-secondary">
                Jangka Waktu Aktif Akun
              </label>
              <div className="grid grid-cols-3 gap-1.5">
                {[
                  { id: "7" as const, label: "Trial 7 Hr" },
                  { id: "30" as const, label: "30 Hari" },
                  { id: "90" as const, label: "90 Hari" },
                  { id: "365" as const, label: "1 Tahun" },
                  { id: "custom" as const, label: "Custom Hari" },
                  { id: "lifetime" as const, label: "Lifetime" },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setDurationPreset(opt.id)}
                    className={`h-9 rounded-control border text-[11px] font-bold transition ${
                      durationPreset === opt.id
                        ? "border-accent-violet bg-pastel-lilac text-accent-violet"
                        : "border-pastel-lilac bg-white text-ink-secondary"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              {durationPreset === "custom" && (
                <div className="mt-2 flex items-center gap-2">
                  <input
                    type="number"
                    min={1}
                    max={3650}
                    required
                    value={customDays}
                    onChange={(e) => setCustomDays(Number(e.target.value))}
                    className="h-10 w-28 rounded-control border border-pastel-lavender bg-white px-3 text-xs font-bold tabular-nums"
                  />
                  <span className="text-xs text-ink-secondary">hari aktif sejak dibuat</span>
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink-secondary">
                  Kuota Cabang
                </label>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={maxOutlets}
                  onChange={(e) => setMaxOutlets(Number(e.target.value))}
                  className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs font-bold tabular-nums"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink-secondary">
                  Kuota Akun Kasir
                </label>
                <input
                  type="number"
                  min={1}
                  max={500}
                  value={maxStaff}
                  onChange={(e) => setMaxStaff(Number(e.target.value))}
                  className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs font-bold tabular-nums"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-ink-secondary">
                Catatan Pembeli (WA / Pembayaran)
              </label>
              <input
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="WA 0812xxx • Transfer BCA"
                className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs"
              />
            </div>

            <button
              type="submit"
              disabled={busy}
              className="cta-pastel-gradient h-11 w-full rounded-control text-xs font-bold disabled:opacity-60"
            >
              {busy ? "Membuat Akun..." : "Buat Akun Owner & Aktifkan Lisensi"}
            </button>
          </motion.form>

          {/* Daftar UMKM */}
          <motion.section
            variants={bentoCardVariants}
            className="bento-card p-6 lg:col-span-7"
          >
            <div className="mb-4 flex items-center gap-2">
              <Building2 className="h-5 w-5 text-accent-violet" strokeWidth={1.75} />
              <h2 className="text-sm font-bold text-ink-primary">
                Daftar Akun UMKM &amp; Kontrol Masa Aktif
              </h2>
            </div>

            {tenantsQuery.isError ? (
              <div className="flex items-center gap-2 rounded-2xl border border-semantic-down/30 bg-semantic-downBg px-4 py-3 text-xs font-semibold text-semantic-down">
                <AlertTriangle className="h-4 w-4 shrink-0" strokeWidth={2} />
                <span>
                  Gagal memuat daftar UMKM: {(tenantsQuery.error as Error)?.message || "Kesalahan server"}
                </span>
              </div>
            ) : tenantsQuery.isLoading ? (
              <p className="py-8 text-center text-xs text-ink-muted">Memuat daftar UMKM...</p>
            ) : tenants.length === 0 ? (
              <p className="py-8 text-center text-xs text-ink-muted">
                Belum ada akun pembeli UMKM yang dibuat.
              </p>
            ) : (
              <div className="max-h-[540px] space-y-3 overflow-y-auto pr-1">
                {tenants.map((t) => {
                  const rem = formatRemaining(t.expires_at);
                  const isActive = t.status === "active" && !rem.expired;
                  return (
                    <div
                      key={t.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-pastel-lilac bg-white/90 p-4"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-bold text-ink-primary">
                            {t.business_name || t.business_label || t.full_name || t.username}
                          </span>
                          {t.store_code && (
                            <span className="rounded bg-pastel-periwinkle/35 px-2 py-0.5 font-mono text-[10px] font-bold text-accent-periwinkle">
                              Kode: {t.store_code}
                            </span>
                          )}
                          <span
                            className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                              isActive
                                ? "bg-semantic-upBg text-semantic-up"
                                : "bg-semantic-downBg text-semantic-down"
                            }`}
                          >
                            {rem.expired ? "Kedaluwarsa" : t.status === "active" ? "Aktif" : "Suspended"}
                          </span>
                          {t.must_change_password && (
                            <span className="rounded-full bg-semantic-warnBg px-2 py-0.5 text-[10px] font-bold text-semantic-warn">
                              Belum Ganti Pass
                            </span>
                          )}
                        </div>

                        <p className="mt-1 font-mono text-[11px] text-ink-secondary">
                          Username: <strong className="text-ink-primary">{t.username}</strong> • Masa Aktif:{" "}
                          <strong className={rem.expired ? "text-semantic-down" : "text-accent-violet"}>
                            {rem.label}
                          </strong>
                        </p>
                        <p className="mt-0.5 text-[11px] text-ink-muted tabular-nums">
                          Cabang: <strong>{t.outlet_count ?? 0}/{t.max_outlets}</strong> • Kasir:{" "}
                          <strong>{t.staff_count ?? 0}/{t.max_staff}</strong>
                          {t.notes ? ` • ${t.notes}` : ""}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setErrorMsg(null);
                            setExtendTarget(t);
                            setExtendDays(30);
                          }}
                          className="inline-flex h-8 items-center gap-1 rounded-control border border-pastel-lavender bg-white px-2.5 text-[11px] font-bold text-accent-violet hover:bg-pastel-lilac/40"
                        >
                          <CalendarClock className="h-3.5 w-3.5" strokeWidth={1.75} />
                          <span>Durasi</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => void handleResetOwnerPassword(t)}
                          className="inline-flex h-8 items-center gap-1 rounded-control border border-pastel-lilac bg-white px-2.5 text-[11px] font-bold text-ink-secondary hover:text-accent-violet"
                        >
                          <KeyRound className="h-3.5 w-3.5" strokeWidth={1.75} />
                          <span>Reset Pass</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => void handleToggleStatus(t)}
                          className={`inline-flex h-8 items-center gap-1 rounded-control px-2.5 text-[11px] font-bold ${
                            t.status === "active"
                              ? "bg-semantic-downBg text-semantic-down"
                              : "bg-semantic-upBg text-semantic-up"
                          }`}
                        >
                          {t.status === "active" ? (
                            <>
                              <Ban className="h-3.5 w-3.5" strokeWidth={1.75} />
                              <span>Suspend</span>
                            </>
                          ) : (
                            <>
                              <ShieldCheck className="h-3.5 w-3.5" strokeWidth={1.75} />
                              <span>Aktifkan</span>
                            </>
                          )}
                        </button>

                        <button
                          type="button"
                          disabled={busy}
                          aria-label={`Hapus Akun ${t.username}`}
                          onClick={() => {
                            setFeedback(null);
                            setErrorMsg(null);
                            setConfirmation("");
                            setDeleteTarget(t);
                            deleteDialog.current?.showModal();
                          }}
                          className="inline-flex h-8 items-center gap-1 rounded-control border border-semantic-down/30 bg-white px-2.5 text-[11px] font-bold text-semantic-down hover:bg-semantic-downBg"
                        >
                          <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                          Hapus Akun
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </motion.section>
        </div>

        <dialog
          ref={deleteDialog}
          aria-labelledby="delete-title"
          onCancel={(event) => { if (busy) event.preventDefault(); }}
          onClose={() => { setDeleteTarget(null); setErrorMsg(null); setConfirmation(""); }}
          className="m-auto w-[calc(100%-2rem)] max-w-sm rounded-card bg-white p-6 text-ink-primary shadow-bento backdrop:bg-ink-primary/40"
        >
          {deleteTarget && (
            <form onSubmit={handleDelete} className="space-y-4 break-words text-sm">
              <h3 id="delete-title" className="font-bold">Hapus akun {deleteTarget.username}?</h3>
              <p className="text-ink-secondary">
                {deleteTarget.business_id
                  ? `Akun akan diarsipkan. Pemilik dan staf ${deleteTarget.business_name} kehilangan akses. Stok dan transaksi tetap tersimpan. Username tidak bisa dipakai ulang. Untuk menutup akses sementara, pilih Suspend.`
                  : "Akun ini belum memiliki usaha dan akan dihapus permanen. Tindakan ini tidak dapat dibatalkan."}
              </p>
              <label className="block">
                Ketik <strong>{deleteTarget.username}</strong> untuk konfirmasi
                <input
                  required autoComplete="off" autoCapitalize="none" spellCheck={false}
                  value={confirmation} disabled={busy}
                  onChange={(event) => setConfirmation(event.target.value)}
                  className="mt-2 h-11 w-full rounded-control border border-pastel-lavender px-3"
                />
              </label>
              {errorMsg && <p role="alert" className="text-xs text-semantic-down">{errorMsg}</p>}
              <div className="flex justify-end gap-2 text-xs font-bold">
                <button type="button" disabled={busy} onClick={() => deleteDialog.current?.close()}
                  className="rounded-control border border-pastel-lavender px-4 py-3">Batal</button>
                <button type="submit" disabled={busy || confirmation.trim() !== deleteTarget.username}
                  className="rounded-control bg-semantic-downBg px-4 py-3 text-semantic-down disabled:opacity-50">
                  {busy ? "Memproses…" : deleteTarget.business_id ? "Cabut akses & arsipkan" : "Hapus permanen"}
                </button>
              </div>
            </form>
          )}
        </dialog>

        {/* Modal Perpanjang Custom Hari / Set Lifetime */}
        <AnimatePresence>
          {extendTarget && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 z-50 flex items-center justify-center bg-ink-primary/25 p-4 backdrop-blur-sm"
            >
              <motion.form
                onSubmit={handleExtendDays}
                variants={modalVariants}
                initial="hidden"
                animate="visible"
                exit="exit"
                className="glass-app-shell max-h-[calc(100dvh-2rem)] w-full max-w-sm space-y-4 overflow-y-auto overscroll-contain p-6"
              >
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-ink-primary">
                    Atur Durasi: {extendTarget.username}
                  </h3>
                  <button
                    type="button"
                    onClick={() => {
                      setErrorMsg(null);
                      setExtendTarget(null);
                    }}
                    className="flex h-8 w-8 items-center justify-center rounded-full bg-white text-ink-secondary"
                  >
                    <X className="h-4 w-4" strokeWidth={1.75} />
                  </button>
                </div>

                {errorMsg && (
                  <div className="flex items-center gap-2 rounded-xl border border-semantic-down/30 bg-semantic-downBg px-3 py-2 text-[11px] font-semibold text-semantic-down">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
                    <span>{errorMsg}</span>
                  </div>
                )}

                <div>
                  <label className="mb-1 block text-xs font-semibold text-ink-secondary">
                    Tambah Masa Aktif (Hari Custom)
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="number"
                      min={1}
                      max={3650}
                      required
                      value={extendDays}
                      onChange={(e) => setExtendDays(Number(e.target.value))}
                      className="h-10 flex-1 rounded-control border border-pastel-lavender bg-white px-3 text-sm font-bold tabular-nums"
                    />
                    <button
                      type="submit"
                      disabled={busy}
                      className="cta-pastel-gradient h-10 rounded-control px-4 text-xs font-bold disabled:opacity-60"
                    >
                      +{extendDays} Hari
                    </button>
                  </div>
                </div>

                <div className="border-t border-pastel-lilac pt-3">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleSetLifetime(extendTarget)}
                    className="flex h-10 w-full items-center justify-center gap-2 rounded-control border border-accent-violet/35 bg-pastel-lilac/60 text-xs font-bold text-accent-violet transition hover:bg-pastel-lilac disabled:opacity-60"
                  >
                    <InfinityIcon className="h-4 w-4" strokeWidth={1.75} />
                    <span>Jadikan Paket Lifetime (Selamanya)</span>
                  </button>
                </div>
              </motion.form>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
    </div>
  );
}
