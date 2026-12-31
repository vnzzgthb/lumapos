'use client';
import { SecurityMonitor, useAdminConfirmation } from "@/components/AdminSecurity";
import EmailCenter from "./EmailCenter";
import SupportDesk from "@/components/SupportDesk";
import AccountSecurity from "@/components/AccountSecurity";
import Image from "next/image";

import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { motion } from "framer-motion";
import {
  ShieldCheck,
  UserPlus,
  Building2,
  CheckCircle2,
  Ban,
  Trash2,
  LogOut,
  AlertTriangle,
  RefreshCw,
  Copy,
  KeyRound,
  CalendarClock,
  X,
} from "lucide-react";
import { lumaposApi } from "@/lib/api/client";
import { SessionIdleGuard } from "@/components/guards/SessionIdleGuard";
import { resetTenantSessionScope } from "@/lib/storage/rehydrateStores";
import { bentoCardVariants, bentoContainerVariants } from "@/lib/motion/presets";

import { DAY, licenseState, matchesTenant, type Tenant as PlatformTenantRow } from "@/lib/platform/licenses";
import { BillingDialog, BillingSummary } from "./Billing";
import { LicenseDialog, dateWIB } from "./LicenseDialog";

type DurationPreset = "7" | "30" | "90" | "365" | "custom" | "lifetime";

function generateStrongTempPassword(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return "LP" + Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
}

const PAGE_SIZE = 10;

export default function SuperAdminPage() {
  const queryClient = useQueryClient();

  // Form Buat Akun Pembeli Baru
  const [fullName, setFullName] = useState("");
  const [username, setUsername] = useState("");
  const [tempPassword, setTempPassword] = useState("");
  useEffect(() => setTempPassword(generateStrongTempPassword()), []);
  const [planName, setPlanName] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [businessLabel, setBusinessLabel] = useState("");
  const [durationPreset, setDurationPreset] = useState<DurationPreset>("30");
  const [customDays, setCustomDays] = useState(45);
  const [maxOutlets, setMaxOutlets] = useState(1);
  const [maxStaff, setMaxStaff] = useState(3);
  const [notes, setNotes] = useState("");

  const deleteDialog = useRef<HTMLDialogElement>(null);
  const [deleteTarget, setDeleteTarget] = useState<PlatformTenantRow | null>(null);
  const [confirmation, setConfirmation] = useState("");

  const [desk,setDesk] = useState(false);
  const [billing, setBilling] = useState<PlatformTenantRow | null>(null);
  const [selected, setSelected] = useState<PlatformTenantRow | null>(null);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const [sort, setSort] = useState("recent");
  const [page, setPage] = useState(0);
  const list = useRef<HTMLElement>(null);
  const selectFilter = (value: string) => { setFilter(value); setPage(0); };

  // Kredensial sementara untuk disalin & dikirim ke pembeli via WA
  const [issuedCred, setIssuedCred] = useState<{
    username: string;
    password: string;
    durationText: string;
  } | null>(null);

  const { confirmAction, dialog } = useAdminConfirmation();
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const tenantsQuery = useQuery({
    queryKey: ["superadmin-tenants"],
    refetchInterval: 60_000,
    gcTime: 0,
    queryFn: () =>
      lumaposApi.getSuperAdminTenants() as Promise<{ tenants: PlatformTenantRow[] }>,
  });

  const tenants = tenantsQuery.data?.tenants ?? [];
  const now = Date.now();
  const counts = { active: 0, soon: 0, expired: 0, suspended: 0, lifetime: 0 };
  const matches = tenants.filter(t => {
    const state = licenseState(t, now);
    counts[state]++;
    if (!matchesTenant(t, search)) return false;
    if (filter === "valid") return state !== "expired" && state !== "suspended";
    if (filter === "new") return !t.business_id;
    if (filter === "full") return t.outlet_count >= t.max_outlets || t.staff_count >= t.max_staff;
    return filter === "all" || state === filter;
  });
  const activeCount = counts.active + counts.soon + counts.lifetime;
  const expiry = (t: PlatformTenantRow) => t.expires_at ? Date.parse(t.expires_at) : Infinity;
  if (sort === "expiry") matches.sort((a,b) => expiry(a) - expiry(b));
  if (sort === "name") matches.sort((a,b) => (a.full_name || a.username).localeCompare(b.full_name || b.username,"id"));
  const lastPage = Math.max(0, Math.ceil(matches.length / PAGE_SIZE)-1);
  const current = Math.min(page,lastPage);
  const visible = matches.slice(current * PAGE_SIZE, (current+1) * PAGE_SIZE);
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
        planName: planName.trim(), contactPhone: contactPhone.trim(),
        isLifetime,
        durationDays: resolvedDays,
        maxOutlets,
        maxStaff,
        notes: notes.trim() || undefined,
      })) as { username: string };

      await queryClient.invalidateQueries({ queryKey: ["superadmin-tenants"] });
      const durationText = isLifetime ? "Lifetime (Selamanya)" : `${resolvedDays} Hari`;
      setIssuedCred({
        username: res.username,
        password: tempPassword,
        durationText,
      });
      setFeedback(
        `Akun Owner "${res.username}" aktif (${durationText}). Pembeli wajib ganti password saat login pertama.`
      );
      selectFilter("all"); setSearch(""); setSort("recent");
      setPlanName(""); setContactPhone("");
      window.scrollTo(0,0);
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

  const save = async (row: PlatformTenantRow, fields: Record<string,unknown>, message: string) => {
    if (busy) return;
    setErrorMsg(null);
    setFeedback(null);
    setBusy(true);
    try {
      const action = fields.resetPassword ? "Atur ulang sandi dan keluarkan pemilik dari semua perangkat" :
        fields.status ? (fields.status === "active" ? "Aktifkan kembali akses" : "Tangguhkan akses pemilik dan pegawai") :
        fields.setLifetime ? "Aktifkan lisensi tanpa batas waktu" :
        fields.extendDays ? `Perpanjang lisensi ${fields.extendDays} hari` : "Simpan perubahan profil dan batas akun";
      const proof = await confirmAction(`${action} untuk ${row.username}`);
      if (!proof) return;
      await lumaposApi.updateSuperAdminTenant({ id:row.id, version:row.version, ...fields, ...proof });
      setSelected(null);
      setFeedback(message);
      if (typeof fields.resetPassword === "string") {
        setIssuedCred({ username:row.username, password:fields.resetPassword,
          durationText: row.expires_at ? dateWIB(row.expires_at) : "Lifetime" });
        window.scrollTo(0,0);
      } else if (issuedCred?.username === row.username) setIssuedCred(null);
      await queryClient.invalidateQueries({ queryKey: ["superadmin-tenants"] });
    } catch (err) {
      setErrorMsg((err as Error).message);
      void tenantsQuery.refetch();
    } finally {
      setBusy(false);
    }
  };

  const handleToggleStatus = (row: PlatformTenantRow) => {
    const suspend = row.status === "active";
    void save(row, {status:suspend ? "suspended" : "active"}, suspend ?
      `Akses ${row.username} ditangguhkan.` : `Penangguhan ${row.username} dicabut.`);
  };

  const handleResetOwnerPassword = (row: PlatformTenantRow) => {
    void save(row, {resetPassword:generateStrongTempPassword()}, `Sandi sementara untuk ${row.username} dibuat.`);
  };

  const handleDelete = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy || !deleteTarget || confirmation.trim() !== deleteTarget.username) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const { id, username, business_id } = deleteTarget;
      const proof = await confirmAction(`${business_id ? "Arsipkan usaha dan cabut akses" : "Hapus akun"} ${username}`);
      if (!proof) return;
      const { archived } = await lumaposApi.deleteSuperAdminTenant(id, confirmation.trim(), business_id, proof);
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

  const copyCredentialText = async () => {
    if (!issuedCred) return;
    const origin = typeof window !== "undefined" ? window.location.origin : "";
    const msg = [
      "Informasi akun LumaPOS Admin Utama Anda",
      `Link Login: ${origin}/login`,
      `Tab: Admin Utama`,
      `Username: ${issuedCred.username}`,
      `Password Sementara: ${issuedCred.password}`,
      `Masa Aktif: ${issuedCred.durationText}`,
      "Catatan: Anda wajib mengganti password pribadi saat login pertama kali.",
    ].join("\n");
    try {
      await navigator.clipboard.writeText(msg);
      setFeedback("Pesan disalin. Kirim hanya ke pemilik melalui jalur privat.");
    } catch {
      setErrorMsg("Izin salin tidak tersedia. Salin informasi akun secara manual.");
    }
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
        className="glass-app-shell mx-auto max-w-[1340px] space-y-5 p-3 sm:p-8"
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-pastel-lilac pb-5">
          <div className="flex items-center gap-3">
            <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-pastel-lilac text-accent-violet">
              <Image src="/icon.svg" width={36} height={36} alt="LumaPOS" />
            </span>
            <div>
              <h1 className="text-xl font-bold text-ink-primary">
                Pelanggan &amp; lisensi
              </h1>
              <p className="text-xs text-ink-secondary">
                LumaPOS Super Admin · Kelola akun, paket, dan akses usaha.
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

        {process.env.NEXT_PUBLIC_ENABLE_DEMO_PREVIEW!=="true" && <><AccountSecurity /><SecurityMonitor /></>}
        {dialog}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {([
            ["valid", "Lisensi aktif", activeCount],
            ["soon", "Habis ≤ 7 hari", counts.soon],
            ["expired", "Kedaluwarsa", counts.expired],
            ["suspended", "Ditangguhkan", counts.suspended],
          ] as const).map(([key,label,count]) => (
            <button type="button" key={key} aria-pressed={filter === key}
              onClick={() => { selectFilter(filter === key ? "all" : key); list.current?.scrollIntoView({block:"start"}); }}
              className="bento-card p-4 text-left aria-pressed:ring-2 aria-pressed:ring-accent-violet">
              <span className="text-xs font-semibold text-ink-secondary">{label}</span>
              <strong className="mt-1 block text-2xl tabular-nums text-ink-primary">{tenantsQuery.data ? count : "—"}</strong>
            </button>
          ))}
        </div>
        {tenantsQuery.data && <section className="bento-card p-4">
          <button type="button" aria-expanded={desk} className="min-h-11 w-full text-left text-sm font-bold" onClick={()=>setDesk(!desk)}>
            {desk ? "Tutup daftar tiket" : "Buka tiket bantuan member"}
          </button>
          {desk && <SupportDesk admin scope="superadmin"/>}
        </section>}
        {tenantsQuery.data && <EmailCenter confirm={confirmAction} />}
        <BillingSummary tenants={tenants} onOpen={setBilling} />
        {/* Kartu Kredensial Sekali Salin */}
        {issuedCred && (
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-accent-violet/35 bg-pastel-lilac/65 p-4 text-xs">
            <div className="min-w-0 space-y-1 [overflow-wrap:anywhere]">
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
                aria-label="Tutup kredensial"
                onClick={() => setIssuedCred(null)}
                className="flex h-9 w-9 items-center justify-center rounded-control bg-white text-ink-secondary"
              >
                <X className="h-4 w-4" strokeWidth={1.75} />
              </button>
            </div>
          </div>
        )}

        {feedback && (
          <div role="status" className="flex items-center justify-between rounded-2xl border border-semantic-up/30 bg-semantic-upBg px-4 py-3 text-xs font-semibold text-semantic-up">
            <span className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 shrink-0" strokeWidth={2} />
              {feedback}
            </span>
            <button onClick={() => setFeedback(null)} className="underline">
              Tutup
            </button>
          </div>
        )}

        {errorMsg && !selected && !deleteTarget && (
          <div role="alert" className="flex items-center justify-between rounded-2xl border border-semantic-down/30 bg-semantic-downBg px-4 py-3 text-xs font-semibold text-semantic-down">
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
            className="bento-card order-last min-w-0 space-y-3.5 p-4 lg:order-first lg:col-span-5 lg:p-6" id="create-owner"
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

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="create-fullName" className="mb-1 block text-xs font-semibold text-ink-secondary">
                  Nama Pemilik
                </label>
                <input
                  required
                  id="create-fullName" value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Contoh: Budi Santoso"
                  className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs"
                />
              </div>
              <div>
                <label htmlFor="create-businessLabel" className="mb-1 block text-xs font-semibold text-ink-secondary">
                  Label usaha
                </label>
                <input
                  maxLength={120} id="create-businessLabel" value={businessLabel}
                  onChange={(e) => setBusinessLabel(e.target.value)}
                  placeholder="Kopi Senja"
                  className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs"
                />
              </div>
            </div>

            <div className="grid gap-3 text-xs font-semibold sm:grid-cols-2">
              <label>Nama paket
                <input value={planName} maxLength={60} onChange={e => setPlanName(e.target.value)}
                  placeholder="Contoh: Pro" className="mt-1 h-11 w-full rounded-control border border-pastel-lilac px-3 font-normal"/>
              </label>
              <label>Nomor WhatsApp
                <input type="tel" value={contactPhone} pattern="[+]?[0-9]{7,15}" onChange={e => setContactPhone(e.target.value)}
                  placeholder="081234567890" className="mt-1 h-11 w-full rounded-control border border-pastel-lilac px-3 font-normal"/>
              </label>
            </div>
            <div>
              <label htmlFor="create-username" className="mb-1 block text-xs font-semibold text-ink-secondary">
                Username Login Owner
              </label>
              <input
                required
                id="create-username" value={username}
                onChange={(e) =>
                  setUsername(e.target.value.replace(/\s+/g, "").toLowerCase())
                }
                placeholder="Contoh: kopisenja"
                className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 font-mono text-xs"
              />
            </div>

            <div>
              <label htmlFor="create-tempPassword" className="mb-1 block text-xs font-semibold text-ink-secondary">
                Password Sementara (Min. 8 karakter)
              </label>
              <div className="flex gap-2">
                <input
                  required
                  minLength={8}
                  maxLength={72}
                  id="create-tempPassword" value={tempPassword}
                  onChange={(e) => setTempPassword(e.target.value)}
                  className="h-10 min-w-0 flex-1 rounded-control border border-pastel-lavender bg-white px-3 font-mono text-xs font-bold"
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
              <label htmlFor="create-customDays" className="mb-1.5 block text-xs font-semibold text-ink-secondary">
                Jangka Waktu Aktif Akun
              </label>
              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                {[
                  { id: "7" as const, label: "Trial 7 hari" },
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
                    id="create-customDays" value={customDays}
                    onChange={(e) => setCustomDays(Number(e.target.value))}
                    className="h-10 w-28 rounded-control border border-pastel-lavender bg-white px-3 text-xs font-bold tabular-nums"
                  />
                  <span className="text-xs text-ink-secondary">hari aktif sejak dibuat</span>
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="create-maxOutlets" className="mb-1 block text-xs font-semibold text-ink-secondary">
                  Kuota Cabang
                </label>
                <input
                  type="number"
                  min={1}
                  max={100}
                  id="create-maxOutlets" value={maxOutlets}
                  onChange={(e) => setMaxOutlets(Number(e.target.value))}
                  className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs font-bold tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="create-maxStaff" className="mb-1 block text-xs font-semibold text-ink-secondary">
                  Kuota pegawai
                </label>
                <input
                  type="number"
                  min={1}
                  max={500}
                  id="create-maxStaff" value={maxStaff}
                  onChange={(e) => setMaxStaff(Number(e.target.value))}
                  className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs font-bold tabular-nums"
                />
              </div>
            </div>

            <div>
              <label htmlFor="create-notes" className="mb-1 block text-xs font-semibold text-ink-secondary">
                Catatan internal
              </label>
              <input
                maxLength={300} id="create-notes" value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Contoh: Transfer BCA"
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
            ref={list} className="bento-card min-w-0 scroll-mt-3 p-3 sm:p-6 lg:col-span-7"
          >
            <div className="mb-4 flex items-center gap-2">
              <Building2 className="h-5 w-5 text-accent-violet" strokeWidth={1.75} />
              <h2 className="text-sm font-bold text-ink-primary">
                Daftar pelanggan
              </h2>
              <a className="ml-auto rounded-control bg-pastel-lilac px-3 py-3 text-xs font-bold lg:hidden" href="#create-owner">Buat akun</a>
            </div>

            <div className="mb-3 space-y-2 text-xs">
              <input type="search" aria-label="Cari pelanggan" value={search}
                placeholder="Cari pelanggan, toko, kode, paket, WA atau catatan"
                onChange={e => { setSearch(e.target.value); setPage(0); }}
                className="h-11 w-full rounded-control border border-pastel-lavender bg-white px-3"/>
              <div className="flex flex-wrap items-center gap-2">
                <select aria-label="Filter lisensi" value={filter} onChange={e => selectFilter(e.target.value)}
                  className="h-11 min-w-0 flex-1 rounded-control border border-pastel-lavender bg-white px-2">
                  <option value="all">Semua status</option>
                  <option value="valid">Semua aktif</option>
                  <option value="soon">Habis ≤ 7 hari</option>
                  <option value="expired">Kedaluwarsa</option>
                  <option value="lifetime">Lifetime</option>
                  <option value="suspended">Ditangguhkan</option>
                  <option value="new">Belum buat toko</option>
                  <option value="full">Kuota penuh</option>
                </select>
                <select aria-label="Urutan" value={sort} onChange={e => {setSort(e.target.value); setPage(0);}}
                  className="h-11 min-w-0 flex-1 rounded-control border border-pastel-lavender bg-white px-2">
                  <option value="recent">Terbaru</option>
                  <option value="expiry">Jatuh tempo</option>
                  <option value="name">Nama A–Z</option>
                </select>
                <button type="button" aria-label="Muat ulang" onClick={() => void tenantsQuery.refetch()} className="grid h-11 w-11 place-items-center rounded-control bg-pastel-lilac">
                  <RefreshCw size={16} strokeWidth={1.75} className={tenantsQuery.isFetching ? "animate-spin" : ""}/>
                </button>
              </div>
              <div className="flex flex-wrap justify-between gap-2 text-ink-secondary">
                <span role="status">{matches.length} dari {tenants.length} pelanggan · {onboardedCount} toko · {totalStaffCount} pegawai</span>
                {(filter !== "all" || search) && <button onClick={() => {selectFilter("all"); setSearch("");}} className="font-bold text-accent-violet">Hapus filter</button>}
              </div>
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
            ) : !matches.length ? (
              <p className="py-8 text-center text-xs text-ink-secondary">{tenants.length ? "Tidak ada pelanggan yang cocok." : "Belum ada pelanggan."}</p>
            ) : (
              <div className="space-y-3">
                {visible.map((t) => {
                  const state = licenseState(t, now);
                  const isActive = state !== "suspended" && state !== "expired";
                  const label = {soon:"Segera habis", active:"Aktif", expired:"Kedaluwarsa", suspended:"Ditangguhkan", lifetime:"Lifetime"}[state];
                  return (
                    <div
                      key={t.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-pastel-lilac bg-white/90 p-4"
                    >
                      <div className="min-w-0 w-full [overflow-wrap:anywhere]">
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
                              state === "soon" ? "bg-semantic-warnBg text-semantic-warn" : isActive
                                ? "bg-semantic-upBg text-semantic-up"
                                : "bg-semantic-downBg text-semantic-down"
                            }`}
                          >
                            {label}
                          </span>
                          {t.must_change_password && (
                            <span className="rounded-full bg-semantic-warnBg px-2 py-0.5 text-[10px] font-bold text-semantic-warn">
                              Sandi sementara
                            </span>
                          )}
                        </div>

                        <p className="mt-1 text-xs text-ink-secondary">{t.full_name} · <strong>{t.username}</strong>{t.contact_phone && " · " + t.contact_phone}</p>
                        <p className="mt-1 text-xs font-semibold tabular-nums">
                          {t.plan_name || "Tanpa nama paket"} · {t.expires_at ? dateWIB(t.expires_at) : "Tanpa batas waktu"}
                          {state === "soon" && ` · Sisa ${Math.ceil((expiry(t)-now)/DAY)} hari`}
                        </p>
                        <p className="mt-1 text-xs text-ink-secondary tabular-nums">
                          Cabang {t.outlet_count}/{t.max_outlets} · Pegawai {t.staff_count}/{t.max_staff}
                        </p>
                      </div>

                      <fieldset disabled={busy} className="flex min-w-0 flex-wrap items-center gap-1.5">
                        {t.business_id && <button type="button" onClick={() => setBilling(t)}
                          className="min-h-10 rounded-control bg-pastel-lilac px-3 text-xs font-bold text-accent-violet">Tagihan</button>}
                        <button
                          type="button"
                          onClick={() => {
                            setErrorMsg(null);
                            setSelected(t);
                          }}
                          className="inline-flex min-h-10 items-center gap-1 rounded-control border border-pastel-lavender bg-white px-2.5 text-[11px] font-bold text-accent-violet hover:bg-pastel-lilac/40"
                        >
                          <CalendarClock className="h-3.5 w-3.5" strokeWidth={1.75} />
                          <span>Kelola</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => void handleResetOwnerPassword(t)}
                          className="inline-flex min-h-10 items-center gap-1 rounded-control border border-pastel-lilac bg-white px-2.5 text-[11px] font-bold text-ink-secondary hover:text-accent-violet"
                        >
                          <KeyRound className="h-3.5 w-3.5" strokeWidth={1.75} />
                          <span>Reset sandi</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => void handleToggleStatus(t)}
                          className={`inline-flex min-h-10 items-center gap-1 rounded-control px-2.5 text-[11px] font-bold ${
                            t.status === "active"
                              ? "bg-semantic-downBg text-semantic-down"
                              : "bg-semantic-upBg text-semantic-up"
                          }`}
                        >
                          {t.status === "active" ? (
                            <>
                              <Ban className="h-3.5 w-3.5" strokeWidth={1.75} />
                              <span>Tangguhkan</span>
                            </>
                          ) : (
                            <>
                              <ShieldCheck className="h-3.5 w-3.5" strokeWidth={1.75} />
                              <span>Cabut penangguhan</span>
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
                          className="inline-flex min-h-10 items-center gap-1 rounded-control border border-semantic-down/30 bg-white px-2.5 text-[11px] font-bold text-semantic-down hover:bg-semantic-downBg"
                        >
                          <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                          Hapus Akun
                        </button>
                      </fieldset>
                    </div>
                  );
                })}
              </div>
            )}
            {lastPage > 0 && <div className="mt-4 flex items-center justify-between text-xs">
              <button disabled={!current} className="p-3 disabled:opacity-50" onClick={() => {setPage(current-1); list.current?.scrollIntoView();}}>Sebelumnya</button>
              <span>{current+1} / {lastPage+1}</span>
              <button disabled={current === lastPage} className="p-3 disabled:opacity-50" onClick={() => {setPage(current+1); list.current?.scrollIntoView();}}>Berikutnya</button>
            </div>}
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
                  ? `Akun akan diarsipkan. Pemilik dan staf ${deleteTarget.business_name} kehilangan akses. Stok dan transaksi tetap tersimpan. Username tidak bisa dipakai ulang. Untuk menutup akses sementara, pilih Tangguhkan.`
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

        {billing && <BillingDialog row={billing} close={() => setBilling(null)} />}
        {selected && <LicenseDialog row={selected} busy={busy} error={errorMsg}
          onClose={() => {setSelected(null); setErrorMsg(null);}}
          submit={(fields,message) => void save(selected, fields, message)}/>}
      </motion.div>
    </div>
  );
}
