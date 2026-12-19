'use client';

import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import {
  UserPlus,
  Mail,
  Store,
  MapPin,
  Camera,
  CheckCircle2,
  AlertTriangle,
  Ban,
  BadgeDollarSign,
  Plus,
  X,
} from "lucide-react";
import {
  useAdminStore,
  type OutletConfig,
  type StaffInvitation,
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
    return (staffQuery.data?.staffMemberships ?? []).map((m) => ({
      id: m.id,
      fullName: m.full_name || m.email || "Staf Terdaftar",
      email: m.email || "-",
      role: m.role,
      outletName: m.outlet_name || "Semua Cabang",
      maxDiscountPct: Number(m.max_discount_pct ?? 0),
      isActive: Boolean(m.is_active),
      baseSalary: Number(m.base_salary ?? 0),
      accruedCommission: 0,
      deductions: 0,
      shiftsThisMonth: 0,
      lastSelfieCheckin: "Tercatat via Shift POS",
    }));
  }, [demoMode, demoStore.staffMembers, staffQuery.data?.staffMemberships]);

  const invitations: StaffInvitation[] = useMemo(() => {
    if (demoMode) return demoStore.invitations;
    return (staffQuery.data?.invitations ?? []).map((inv) => ({
      id: inv.id,
      email: inv.email,
      role: inv.role,
      outletName: inv.outlet_name || "Semua Cabang",
      maxDiscountPct: Number(inv.max_discount_pct ?? 0),
      status: inv.status === "expired" ? "revoked" : inv.status,
      invitedAt: inv.created_at
        ? new Date(inv.created_at).toLocaleDateString("id-ID")
        : "-",
    }));
  }, [demoMode, demoStore.invitations, staffQuery.data?.invitations]);

  const [tab, setTab] = useState<"whitelist" | "payroll" | "outlets">("whitelist");
  const [invEmail, setInvEmail] = useState("");
  const [invRole, setInvRole] = useState<StaffRole>("cashier");
  const [invOutletId, setInvOutletId] = useState("");
  const [invMaxDisc, setInvMaxDisc] = useState(5);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Modal Tambah Cabang
  const [outletModalOpen, setOutletModalOpen] = useState(false);
  const [newOutletName, setNewOutletName] = useState("");
  const [newOutletCode, setNewOutletCode] = useState("");
  const [newOutletAddr, setNewOutletAddr] = useState("");
  const [newOutletTax, setNewOutletTax] = useState(10);

  const activeOutletId = outlets.some((o) => o.id === invOutletId)
    ? invOutletId
    : outlets[0]?.id ?? "";

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!invEmail.trim() || !invEmail.includes("@")) return;
    setErrorMsg(null);
    const emailClean = invEmail.trim().toLowerCase();

    if (demoMode) {
      const outletName =
        outlets.find((o) => o.id === activeOutletId)?.name ?? "Cabang Pusat";
      demoStore.inviteStaff({
        email: emailClean,
        role: invRole,
        outletName,
        maxDiscountPct: invMaxDisc,
      });
      setFeedback(`Email Google ${emailClean} ditambahkan ke Pre-Approved Whitelist (berlaku 7 hari).`);
      setInvEmail("");
      return;
    }

    try {
      setBusy(true);
      await lumaposApi.mutateOwnerStaff({
        action: "invite_staff",
        email: emailClean,
        role: invRole,
        outletId: activeOutletId || null,
        maxDiscountPct: invMaxDisc,
      });
      await queryClient.invalidateQueries({ queryKey: ["owner-staff"] });
      setFeedback(`Email Google ${emailClean} ditambahkan ke Pre-Approved Whitelist PostgreSQL (7 hari).`);
      setInvEmail("");
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleRevokeInvitation = async (invitationId: string) => {
    setErrorMsg(null);
    if (demoMode) {
      demoStore.revokeInvitation(invitationId);
      return;
    }
    try {
      await lumaposApi.patchOwnerStaff({ action: "revoke_invitation", invitationId });
      await queryClient.invalidateQueries({ queryKey: ["owner-staff"] });
    } catch (err) {
      setErrorMsg((err as Error).message);
    }
  };

  const handleToggleStaffActive = async (st: StaffMember) => {
    setErrorMsg(null);
    if (demoMode) {
      demoStore.toggleStaffActive(st.id);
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

  const handleCreateOutlet = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newOutletName.trim() || !newOutletCode.trim() || demoMode) return;
    setErrorMsg(null);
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
      {feedback && (
        <div className="flex items-center justify-between rounded-2xl border border-semantic-up/30 bg-semantic-upBg px-4 py-3 text-xs font-semibold text-semantic-up">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4" strokeWidth={2} />
            {feedback}
          </span>
          <button onClick={() => setFeedback(null)} className="underline">Tutup</button>
        </div>
      )}

      {errorMsg && (
        <div className="flex items-center justify-between rounded-2xl border border-semantic-down/30 bg-semantic-downBg px-4 py-3 text-xs font-semibold text-semantic-down">
          <span className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4" strokeWidth={2} />
            {errorMsg}
          </span>
          <button onClick={() => setErrorMsg(null)} className="underline">Tutup</button>
        </div>
      )}

      {/* Tab Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex w-fit flex-wrap rounded-full border border-pastel-lilac bg-white/80 p-1">
          {[
            { id: "whitelist" as const, label: "Staf & Google Email Whitelist" },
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

        {!demoMode && tab === "outlets" && (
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

      {/* TAB 1: WHITELIST & STAFF LIST */}
      {tab === "whitelist" && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <motion.form
            onSubmit={handleInvite}
            variants={bentoCardVariants}
            className="bento-card space-y-3.5 p-6 lg:col-span-4"
          >
            <div className="flex items-center gap-2">
              <UserPlus className="h-5 w-5 text-accent-violet" strokeWidth={1.75} />
              <div>
                <h2 className="text-sm font-bold text-ink-primary">Undang Staf (Google Whitelist)</h2>
                <p className="text-[11px] text-ink-secondary">
                  Hanya email Google terdaftar yang lolos gerbang Layer-2 Auth
                </p>
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-ink-secondary">Email Akun Google Staf</label>
              <div className="relative">
                <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" strokeWidth={1.75} />
                <input
                  type="email"
                  required
                  value={invEmail}
                  onChange={(e) => setInvEmail(e.target.value)}
                  placeholder="nama.staf@gmail.com"
                  className="h-10 w-full rounded-control border border-pastel-lilac bg-white pl-9 pr-3 text-xs"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-ink-secondary">Peran RBAC</label>
              <select value={invRole} onChange={(e) => setInvRole(e.target.value as StaffRole)} className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs">
                <option value="cashier">Kasir (POS Only — HPP Diblokir)</option>
                <option value="outlet_manager">Outlet Manager (Cabang Sendiri)</option>
                <option value="warehouse_staff">Staf Gudang (PO &amp; Stok)</option>
                <option value="co_owner_finance">Co-Owner / Finance (Akuntansi)</option>
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink-secondary">Penugasan Cabang</label>
                <select value={activeOutletId} onChange={(e) => setInvOutletId(e.target.value)} className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-2.5 text-xs">
                  {outlets.map((o) => (
                    <option key={o.id} value={o.id}>{o.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink-secondary">Batas Diskon (%)</label>
                <input type="number" min={0} max={50} value={invMaxDisc} onChange={(e) => setInvMaxDisc(Number(e.target.value))} className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs font-bold tabular-nums" />
              </div>
            </div>

            <button
              type="submit"
              disabled={busy}
              className="cta-pastel-gradient h-11 w-full rounded-control text-xs font-bold disabled:opacity-60"
            >
              Daftarkan ke Email Whitelist
            </button>

            {invitations.length > 0 && (
              <div className="border-t border-pastel-lilac pt-3 space-y-2">
                <p className="text-[11px] font-bold text-ink-secondary">Undangan Whitelist Terbaru</p>
                {invitations.map((inv) => (
                  <div key={inv.id} className="flex items-center justify-between rounded-xl bg-pastel-lilac/35 px-3 py-2 text-[11px]">
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-ink-primary">{inv.email}</p>
                      <p className="text-[10px] text-ink-muted">
                        {inv.role} • {inv.status}
                      </p>
                    </div>
                    {inv.status === "pending" && (
                      <button
                        type="button"
                        onClick={() => handleRevokeInvitation(inv.id)}
                        className="text-[10px] font-bold text-semantic-down hover:underline"
                      >
                        Cabut
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </motion.form>

          <motion.section variants={bentoCardVariants} className="bento-card p-6 lg:col-span-8">
            <h2 className="mb-4 text-sm font-bold text-ink-primary">Daftar Staf Terdaftar (RBAC)</h2>
            <div className="space-y-3">
              {staffMembers.map((st) => (
                <div
                  key={st.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-pastel-lilac bg-white/90 p-4"
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-bold text-ink-primary">{st.fullName}</span>
                      <span className="rounded-full bg-pastel-lilac px-2.5 py-0.5 font-mono text-[10px] font-bold text-accent-violet">
                        {st.role}
                      </span>
                      <span className="rounded-full bg-pastel-periwinkle/35 px-2.5 py-0.5 text-[10px] font-semibold text-accent-periwinkle">
                        {st.outletName}
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] text-ink-secondary">
                      {st.email} • Limit Diskon Kasir: <strong>{st.maxDiscountPct}%</strong>
                    </p>
                  </div>

                  <button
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
                </div>
              ))}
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

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-pastel-lilac bg-pastel-lilac/35 text-[11px] font-bold uppercase text-ink-secondary">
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
                      <td className="px-4 py-4 text-right font-semibold tabular-nums">{st.shiftsThisMonth} shift</td>
                      <td className="px-4 py-4 text-right tabular-nums">{formatIDR(st.baseSalary)}</td>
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
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {outlets.map((o) => (
            <motion.div key={o.id} variants={bentoCardVariants} className="bento-card p-6 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-pastel-lilac text-accent-violet">
                    <Store className="h-5 w-5" strokeWidth={1.75} />
                  </span>
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="text-sm font-bold text-ink-primary">{o.name}</h3>
                      <span className="rounded bg-pastel-periwinkle/35 px-2 py-0.5 font-mono text-[10px] font-bold text-accent-periwinkle">
                        {o.code}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-ink-secondary">{o.address}</p>
                  </div>
                </div>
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
          ))}
        </div>
      )}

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
