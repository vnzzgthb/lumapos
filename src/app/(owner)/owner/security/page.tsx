'use client';
import AccountSecurity from "@/components/AccountSecurity";

import { RecordArchive } from "@/components/owner/RecordAction";
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { motion } from "framer-motion";
import {
  ShieldCheck,
  CheckCircle2,
  XCircle,
  Smartphone,
  Power,
  FileClock,
  AlertTriangle,
  Lock,
  Database,
  Download,
  Upload,
} from "lucide-react";
import {
  useAdminStore,
  type ActiveDeviceSession,
  type ApprovalRequestItem,
  type AuditLogEntry,
  type CartCancellationEntry,
} from "@/stores/useAdminStore";
import { useFinanceStore } from "@/stores/useFinanceStore";
import { useOperationsStore } from "@/stores/useOperationsStore";
import { getActiveStorageScope } from "@/lib/storage/tenantStorage";
import { approvalRefreshDelay, lumaposApi } from "@/lib/api/client";
import { useOwnerFilterStore, useOwnerSession } from "@/hooks/useOwnerLiveData";
import { formatIDR } from "@/lib/utils";
import { bentoCardVariants, bentoContainerVariants, MOTION_SPRINGS } from "@/lib/motion/presets";

interface LiveSecurityResponse {
  more?: Record<"approvals" | "audit" | "fraud", boolean>;
  approvals?: {
    expires_at: string;
    id: string;
    outlet_name?: string | null;
    request_type: ApprovalRequestItem["requestType"];
    reference_id?: string | null;
    payload?: Record<string, unknown> | null;
    reason?: string | null;
    status: ApprovalRequestItem["status"];
    requested_by_name?: string | null;
    decided_at?: string | null;
    created_at?: string | null;
  }[];
  activeSessions?: {
    id: string;
    full_name?: string | null;
    email?: string | null;
    outlet_name?: string | null;
    user_role?: string | null;
    device_name?: string | null;
    ip_address?: string | null;
    is_trusted_terminal: boolean;
    is_revoked: boolean;
    last_active_at?: string | null;
  }[];
  auditLogs?: {
    id: string | number;
    actor_name?: string | null;
    actor_role?: string | null;
    action: string;
    entity_name: string;
    entity_id?: string | null;
    old_data?: Record<string, unknown> | null;
    new_data?: Record<string, unknown> | null;
    ip_address?: string | null;
    created_at?: string | null;
  }[];
  cartCancellations?: {
    id: string | number;
    cancel_type: CartCancellationEntry["cancelType"];
    product_name_snapshot: string;
    cashier_name?: string | null;
    outlet_name?: string | null;
    cancelled_qty: string | number;
    cancelled_value: string | number;
    created_at?: string | null;
  }[];
}

export default function OwnerSecurityPage() {
  const demoStore = useAdminStore();
  const { demoMode, me } = useOwnerSession();
  const [tab, setTab] = useState<"approvals" | "devices" | "audit" | "fraud" | "backup" | "archive">("approvals");
  const { selectedOutletId, startDate, endDate } = useOwnerFilterStore();
  const section = tab === "audit" || tab === "approvals" || tab === "fraud" ? tab : undefined;
  const scope = [me?.businessId, selectedOutletId, startDate, endDate, section].join("/");
  const [position, setPosition] = useState({ scope, page: 1 });
  const page = scope === position.scope ? position.page : 1;
  const queryClient = useQueryClient();

  const securityQuery = useQuery({
    queryKey: ["owner-security", me?.businessId, selectedOutletId, startDate, endDate, page, page > 1 ? section : "all"],
    queryFn: () =>
      lumaposApi.getOwnerSecurity(selectedOutletId || undefined, { startDate, endDate, section, page: String(page) }) as Promise<LiveSecurityResponse>,
    refetchInterval: (q) => approvalRefreshDelay(
      q.state.data?.approvals?.filter((a) => a.status === "pending").map((a) => a.expires_at) ?? []
    ),
    enabled: !demoMode && Boolean(me?.businessId),
  });

  const approvals: ApprovalRequestItem[] = useMemo(() => {
    if (demoMode) return demoStore.approvals;
    return (securityQuery.data?.approvals ?? []).map((r) => {
      const p = r.payload ?? {};
      const disp = p.stock_disposition;
      return {
        id: r.id,
        outletName: r.outlet_name || "Cabang",
        requestType: r.request_type,
        referenceCode: p.label ? String(p.label) : p.invoice_number
          ? String(p.invoice_number)
          : r.reference_id
          ? `#${String(r.reference_id).slice(0, 8).toUpperCase()}`
          : `REQ-${String(r.id).slice(0, 6).toUpperCase()}`,
        amount: Number(p.amount ?? p.net_amount ?? p.refund_amount ?? 0),
        reason: r.reason || "-",
        requestedBy: r.requested_by_name || "Kasir",
        createdAt: r.decided_at
          ? "Diputuskan " + new Date(r.decided_at).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" })
          : r.created_at ? "Diajukan " + new Date(r.created_at).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" }) : "-",
        status: r.status,
        disposition:
          disp === "restock" || disp === "write_off"
            ? disp
            : disp === "waste"
            ? "write_off"
            : undefined,
      };
    });
  }, [demoMode, demoStore.approvals, securityQuery.data?.approvals]);

  const activeSessions: ActiveDeviceSession[] = useMemo(() => {
    if (demoMode) return demoStore.activeSessions;
    return (securityQuery.data?.activeSessions ?? []).map((s) => ({
      id: s.id,
      userName: s.full_name || s.email || "Perangkat Staf",
      role: (s.user_role as ActiveDeviceSession["role"]) || "cashier",
      outletName: s.outlet_name || "Semua Cabang",
      deviceName: s.device_name || "Terminal Browser POS",
      ipAddress: s.ip_address || "-",
      lastActive: s.last_active_at ? new Date(s.last_active_at).toLocaleString("id-ID") : "-",
      isTrusted: Boolean(s.is_trusted_terminal),
      isRevoked: Boolean(s.is_revoked),
    }));
  }, [demoMode, demoStore.activeSessions, securityQuery.data?.activeSessions]);
  const isOwnerRole = demoMode || me?.role === "owner";

  const auditLogs: AuditLogEntry[] = useMemo(() => {
    if (demoMode) return demoStore.auditLogs;
    return (securityQuery.data?.auditLogs ?? []).map((a) => ({
      id: String(a.id),
      actorName: a.actor_name || "Sistem",
      actorRole: a.actor_role || "-",
      action: a.action,
      entityName: a.entity_name,
      entityId: a.entity_id ? String(a.entity_id).slice(0, 8) : "-",
      ipAddress: a.ip_address || "-",
      createdAt: a.created_at ? new Date(a.created_at).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" }) : "-",
      oldData: a.old_data ?? null,
      newData: a.new_data ?? null,
    }));
  }, [demoMode, demoStore.auditLogs, securityQuery.data?.auditLogs]);

  const cartCancellations: CartCancellationEntry[] = useMemo(() => {
    if (demoMode) return demoStore.cartCancellations;
    return (securityQuery.data?.cartCancellations ?? []).map((c) => ({
      id: String(c.id),
      outletName: c.outlet_name || "Cabang",
      cashierName: c.cashier_name || "Kasir",
      cancelType: c.cancel_type,
      productName: c.product_name_snapshot,
      cancelledQty: Number(c.cancelled_qty ?? 0),
      cancelledValue: Number(c.cancelled_value ?? 0),
      createdAt: c.created_at ? new Date(c.created_at).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" }) : "-",
    }));
  }, [demoMode, demoStore.cartCancellations, securityQuery.data?.cartCancellations]);

  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [backupBusy, setBackupBusy] = useState(false);

  const handleExportBackup = async () => {
    setErrorMsg(null);
    setFeedback(null);
    setBackupBusy(true);
    try {
      if (demoMode) {
        const scope = getActiveStorageScope();
        const snapshot = {
          format: "lumapos-tenant-backup",
          version: 1,
          mode: "demo-scoped",
          businessId: scope.businessId,
          exportedAt: new Date().toISOString(),
          stores: {
            admin: useAdminStore.getState(),
            finance: useFinanceStore.getState(),
            operations: useOperationsStore.getState(),
          },
        };
        const blob = new Blob([JSON.stringify(snapshot, null, 2)], {
          type: "application/json",
        });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `lumapos-backup-${scope.businessId}-${new Date().toISOString().slice(0, 10)}.json`;
        a.click();
        URL.revokeObjectURL(url);
        setFeedback("Backup database usaha (isolasi tenant) berhasil diunduh.");
        return;
      }

      const res = await fetch("/api/owner/backup");
      if (!res.ok) {
        const errJson = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(errJson?.error || "Gagal mengekspor database usaha.");
      }
      const blob = await res.blob();
      const cd = res.headers.get("Content-Disposition") ?? "";
      const match = cd.match(/filename="([^"]+)"/);
      const fileName = match?.[1] || `lumapos-backup-${new Date().toISOString().slice(0, 10)}.json`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = fileName;
      a.click();
      URL.revokeObjectURL(url);
      setFeedback(`Backup PostgreSQL usaha Anda (${fileName}) berhasil diunduh.`);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBackupBusy(false);
    }
  };

  const handleImportBackup = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    setErrorMsg(null);
    setFeedback(null);
    setBackupBusy(true);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Record<string, unknown>;

      if (demoMode && parsed.mode === "demo-scoped" && parsed.stores && typeof parsed.stores === "object") {
        const st = parsed.stores as {
          admin?: Record<string, unknown>;
          finance?: Record<string, unknown>;
          operations?: Record<string, unknown>;
        };
        if (st.admin) useAdminStore.setState(st.admin);
        if (st.finance) useFinanceStore.setState(st.finance);
        if (st.operations) useOperationsStore.setState(st.operations);
        setFeedback("Backup usaha lokal berhasil dipulihkan ke ruang isolasi tenant aktif.");
        return;
      }

      const res = await fetch("/api/owner/backup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: text,
      });
      const json = (await res.json()) as { data?: { totalInserted?: number }; error?: string };
      if (!res.ok) {
        throw new Error(json?.error || "Gagal mengimpor file backup.");
      }
      await queryClient.invalidateQueries();
      setFeedback(
        `Restore selesai: ${json.data?.totalInserted ?? 0} baris data baru berhasil diimpor ke database usaha Anda.`
      );
    } catch (err) {
      setErrorMsg((err as Error).message || "File backup JSON tidak valid.");
    } finally {
      setBackupBusy(false);
    }
  };

  const pendingCount = approvals.filter((a) => a.status === "pending").length;
  const activeDeviceCount = activeSessions.filter((s) => !s.isRevoked).length;

  const handleDecideApproval = async (id: string, decision: "approved" | "rejected") => {
    setErrorMsg(null);
    setFeedback(null);
    if (demoMode) {
      demoStore.decideApproval(id, decision);
      return;
    }
    try {
      setBusyId(id);
      await lumaposApi.mutateOwnerSecurity({
        action: "decide_approval",
        requestId: id,
        decision,
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["owner-security"] }),
        queryClient.invalidateQueries({ queryKey: ["owner-overview"] }),
        queryClient.invalidateQueries({ queryKey: ["owner-accounting"] }),
        queryClient.invalidateQueries({ queryKey: ["owner-inventory"] }),
        queryClient.invalidateQueries({ queryKey: ["owner-staff"] }),
        queryClient.invalidateQueries({ queryKey: ["pos-operations"] }),
        queryClient.invalidateQueries({ queryKey: ["owner-finance"] }),
      ]);
      setFeedback(
        decision === "approved"
          ? "Permintaan disetujui dan tindakan berhasil dijalankan."
          : "Permintaan persetujuan telah ditolak."
      );
    } catch (err) {
      setErrorMsg((err as Error).message);
      await queryClient.invalidateQueries({ queryKey: ["owner-security"] });
    } finally {
      setBusyId(null);
    }
  };

  const handleRevokeSession = async (sessionId: string) => {
    setErrorMsg(null);
    if (demoMode) {
      demoStore.revokeDeviceSession(sessionId);
      return;
    }
    try {
      setBusyId(sessionId);
      await lumaposApi.mutateOwnerSecurity({
        action: "revoke_session",
        sessionId,
      });
      await queryClient.invalidateQueries({ queryKey: ["owner-security"] });
      setFeedback("Sesi perangkat berhasil dicabut di PostgreSQL dan sinyal SSE Kill Switch telah dikirim.");
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <motion.div
      variants={bentoContainerVariants}
      initial="hidden"
      animate="visible"
      className="flex flex-col gap-5"
    >
      {!demoMode && me?.role==="owner" && <AccountSecurity />}
      {/* Top Security Posture Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <motion.div variants={bentoCardVariants} className="bento-card p-5">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-semantic-warnBg text-semantic-warn">
              <ShieldCheck className="h-5 w-5" strokeWidth={1.75} />
            </span>
            <div>
              <p className="text-xs text-ink-secondary">Antrean Remote Approval</p>
              <p className="mt-0.5 text-lg font-bold text-ink-primary tabular-nums">
                {pendingCount} Menunggu Keputusan
              </p>
            </div>
          </div>
        </motion.div>

        <motion.div variants={bentoCardVariants} className="bento-card p-5">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-pastel-lilac text-accent-violet">
              <Smartphone className="h-5 w-5" strokeWidth={1.75} />
            </span>
            <div>
              <p className="text-xs text-ink-secondary">Perangkat Kasir Aktif</p>
              <p className="mt-0.5 text-lg font-bold text-ink-primary tabular-nums">
                {activeDeviceCount} Terminal Online
              </p>
            </div>
          </div>
        </motion.div>

        <motion.div variants={bentoCardVariants} className="bento-card p-5">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-semantic-downBg text-semantic-down">
              <AlertTriangle className="h-5 w-5" strokeWidth={1.75} />
            </span>
            <div>
              <p className="text-xs text-ink-secondary">Pre-Payment Cart Cancellations</p>
              <p className="mt-0.5 text-lg font-bold text-semantic-down tabular-nums">
                {cartCancellations.length} Kejadian Tercatat
              </p>
            </div>
          </div>
        </motion.div>
      </div>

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

      {/* Tab Navigation */}
      <div className="flex w-fit max-w-full flex-wrap items-center gap-1 rounded-2xl border border-pastel-lilac bg-white/80 p-1">
        {[
          { id: "approvals" as const, label: `Remote Approval (${pendingCount})` },
          { id: "devices" as const, label: "Active Devices & Kill Switch" },
          { id: "audit" as const, label: "Immutable Audit Trail" },
          { id: "fraud" as const, label: "Anti-Fraud Cart Cancel" },
          ...(!demoMode && isOwnerRole ? [{ id: "archive" as const, label: "Arsip" }] : []),
          { id: "backup" as const, label: "Backup & Restore DB" },
        ].map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={`relative shrink-0 whitespace-nowrap rounded-full px-3.5 py-2 text-xs font-semibold transition ${
              tab === t.id ? "text-accent-violet" : "text-ink-secondary"
            }`}
          >
            {tab === t.id && (
              <motion.span
                layoutId="securityTabPill"
                transition={MOTION_SPRINGS.navPill}
                className="absolute inset-0 rounded-full bg-pastel-lilac"
              />
            )}
            <span className="relative z-10">{t.label}</span>
          </button>
        ))}
      </div>

      {!demoMode && section && (
        <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-ink-secondary">
          <span className="tabular-nums">
            {tab === "approvals" ? "Riwayat keputusan" : "Riwayat"} {startDate} – {endDate} WIB
            {tab === "approvals" && " · Pengajuan aktif tetap ditampilkan."}
            {tab === "audit" && selectedOutletId && " · Log tanpa cabang tersedia di Semua Cabang."}
          </span>
          {securityQuery.isPending ? <span role="status">Memuat riwayat…</span> :
            securityQuery.isError ? <span role="alert">{securityQuery.error.message}</span> :
            (page > 1 || securityQuery.data.more?.[section]) && (
              <nav aria-label="Halaman riwayat" className="flex items-center gap-3 font-semibold">
                <button disabled={page === 1} className="text-accent-violet disabled:opacity-40"
                  onClick={() => setPosition({ scope, page: page - 1 })}>Sebelumnya</button>
                <span className="tabular-nums">Halaman {page}</span>
                <button disabled={!securityQuery.data.more?.[section]} className="text-accent-violet disabled:opacity-40"
                  onClick={() => setPosition({ scope, page: page + 1 })}>Berikutnya</button>
              </nav>
            )}
        </div>
      )}

      {/* TAB 1: REMOTE APPROVAL QUEUE */}
      {tab === "approvals" && (
        <div className="max-h-[calc(100vh-340px)] space-y-3 overflow-y-auto pr-1">
          {approvals.length === 0 && (demoMode || securityQuery.isSuccess) && (
            <div className="bento-card p-6 text-center text-xs text-ink-muted">
              Tidak ada pengajuan aktif atau keputusan pada periode ini.
            </div>
          )}
          {approvals.map((apr) => (
            <motion.div
              key={apr.id}
              variants={bentoCardVariants}
              className="bento-card flex flex-wrap items-center justify-between gap-4 p-5"
            >
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full bg-pastel-lilac px-2.5 py-0.5 font-mono text-[10px] font-bold uppercase text-accent-violet">
                    {({ delete_table: "Hapus meja", clear_table: "Kosongkan meja", cancel_job: "Batalkan jasa",
                      delete_held_order: "Hapus pesanan tersimpan", shift_cash: "Mutasi kas", void_order: "Void",
                      refund_order: "Refund", high_discount: "Diskon", price_override: "Ubah harga",
                      stock_opname: "Opname" })[apr.requestType]}
                  </span>
                  <span className="font-mono text-xs font-bold text-ink-primary">
                    {apr.referenceCode}
                  </span>
                  <span className="text-[11px] text-ink-muted">
                    {apr.outletName} • {apr.createdAt}
                  </span>
                </div>
                <p className="mt-1.5 text-xs font-semibold text-ink-primary">{apr.reason}</p>
                <p className="mt-0.5 text-[11px] text-ink-secondary">
                  Diajukan oleh: <strong>{apr.requestedBy}</strong>
                  {apr.disposition ? ` • Disposisi Stok: ${apr.disposition.toUpperCase()}` : ""}
                </p>
              </div>

              <div className="flex items-center gap-2.5">
                <span className="mr-2 text-sm font-bold text-ink-primary tabular-nums">
                  {formatIDR(apr.amount)}
                </span>
                {apr.status === "pending" ? (
                  isOwnerRole ? (
                    <>
                      <button
                        disabled={busyId === apr.id}
                        onClick={() => handleDecideApproval(apr.id, "rejected")}
                        className="inline-flex h-9 items-center gap-1.5 rounded-control border border-semantic-down/25 bg-semantic-downBg px-3.5 text-xs font-bold text-semantic-down disabled:opacity-60"
                      >
                        <XCircle className="h-4 w-4" strokeWidth={1.75} />
                        <span>Tolak</span>
                      </button>
                      <button
                        disabled={busyId !== null || (!demoMode && ["price_override", "stock_opname", "high_discount"].includes(apr.requestType))}
                        onClick={() => {
                          if (window.confirm(`Setujui ${apr.referenceCode} di ${apr.outletName} dan jalankan sekarang?`)) {
                            void handleDecideApproval(apr.id, "approved");
                          }
                        }}
                        className="cta-pastel-gradient inline-flex h-9 items-center gap-1.5 rounded-control px-4 text-xs font-bold disabled:opacity-60"
                      >
                        <CheckCircle2 className="h-4 w-4" strokeWidth={2} />
                        <span>Setujui</span>
                      </button>
                    </>
                  ) : (
                    <span className="rounded-full bg-pastel-lilac/60 px-3 py-1 text-[11px] font-semibold text-ink-secondary">
                      Menunggu Persetujuan Owner
                    </span>
                  )
                ) : (
                  <span
                    className={`rounded-full px-3 py-1 text-xs font-bold ${
                      apr.status === "approved"
                        ? "bg-semantic-upBg text-semantic-up"
                        : "bg-semantic-downBg text-semantic-down"
                    }`}
                  >
                    {apr.status === "approved" ? "Disetujui" : apr.status === "expired" ? "Kedaluwarsa" : "Ditolak"}
                  </span>
                )}
              </div>
            </motion.div>
          ))}
        </div>
      )}

      {/* TAB 2: ACTIVE DEVICES & REMOTE KILL SWITCH */}
      {tab === "devices" && (
        <div className="max-h-[calc(100vh-340px)] space-y-3 overflow-y-auto pr-1">
          {activeSessions.length === 0 && (
            <div className="bento-card p-6 text-center text-xs text-ink-muted">
              Belum ada sesi perangkat aktif tercatat.
            </div>
          )}
          {activeSessions.map((ses) => (
            <motion.div
              key={ses.id}
              variants={bentoCardVariants}
              className="bento-card flex flex-wrap items-center justify-between gap-4 p-5"
            >
              <div className="flex items-center gap-3.5">
                <span
                  className={`flex h-11 w-11 items-center justify-center rounded-2xl ${
                    ses.isRevoked
                      ? "bg-semantic-downBg text-semantic-down"
                      : "bg-pastel-lilac text-accent-violet"
                  }`}
                >
                  <Smartphone className="h-5 w-5" strokeWidth={1.75} />
                </span>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-bold text-ink-primary">{ses.userName}</span>{" "}
                    <span className="rounded-full bg-pastel-periwinkle/35 px-2 py-0.5 font-mono text-[10px] font-bold uppercase text-accent-periwinkle">
                      {ses.role}
                    </span>
                    {ses.isTrusted && (
                      <span className="rounded-full bg-semantic-upBg px-2 py-0.5 text-[10px] font-semibold text-semantic-up">
                        Trusted Terminal
                      </span>
                    )}
                    {me?.sessionId && ses.id === me.sessionId && (
                      <span className="rounded-full bg-pastel-lilac px-2 py-0.5 text-[10px] font-bold text-accent-violet">
                        Sesi Anda
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-xs text-ink-secondary">
                    {ses.deviceName} • {ses.outletName}
                  </p>
                  <p className="font-mono text-[10px] text-ink-muted">
                    IP: {ses.ipAddress} • {ses.lastActive}
                  </p>
                </div>
              </div>

              {ses.isRevoked ? (
                <span className="rounded-full bg-semantic-downBg px-3.5 py-1.5 text-xs font-bold text-semantic-down">
                  Sesi Dicabut
                </span>
              ) : me?.sessionId && ses.id === me.sessionId ? (
                <span className="rounded-full bg-semantic-upBg px-3.5 py-1.5 text-xs font-bold text-semantic-up">
                  Perangkat Aktif Ini
                </span>
              ) : isOwnerRole ? (
                <button
                  disabled={busyId === ses.id}
                  onClick={() => handleRevokeSession(ses.id)}
                  className="inline-flex h-10 items-center gap-2 rounded-control border border-semantic-down/30 bg-semantic-downBg px-4 text-xs font-bold text-semantic-down transition hover:bg-pastel-peach/45 disabled:opacity-60"
                >
                  <Power className="h-4 w-4" strokeWidth={2} />
                  <span>Putus Sesi Paksa (Kill Switch)</span>
                </button>
              ) : (
                <span className="rounded-full bg-pastel-lilac/50 px-3 py-1.5 text-[11px] font-semibold text-ink-secondary">
                  Khusus Owner
                </span>
              )}
            </motion.div>
          ))}
        </div>
      )}

      {/* TAB 3: IMMUTABLE AUDIT TRAIL VIEWER (JSON DIFF) */}
      {tab === "audit" && (
        <div className="space-y-3.5">
          <div className="flex items-center gap-2 rounded-2xl border border-pastel-lilac bg-pastel-lilac/40 px-4 py-3 text-xs text-ink-secondary">
            <Lock className="h-4 w-4 shrink-0 text-accent-violet" strokeWidth={1.75} />
            <span>
              Tabel <strong>audit_logs</strong> bersifat <em>append-only</em> (dilindungi trigger PostgreSQL yang menolak UPDATE dan DELETE permanen).
            </span>
          </div>

          <div key={scope + page} className="max-h-[480px] space-y-3 overflow-y-auto pr-1">
            {!auditLogs.length && securityQuery.isSuccess && (
              <p className="bento-card p-5 text-xs text-ink-secondary">Belum ada catatan audit untuk periode dan cabang ini.</p>
            )}
            {auditLogs.map((log) => (
            <motion.div key={log.id} variants={bentoCardVariants} className="bento-card p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <FileClock className="h-4 w-4 text-accent-violet" strokeWidth={1.75} />
                  <span className="rounded-full bg-pastel-lilac px-2.5 py-0.5 font-mono text-[10px] font-bold text-accent-violet">
                    {log.action}
                  </span>
                  <span className="text-xs font-bold text-ink-primary">
                    {log.actorName} ({log.actorRole})
                  </span>
                  <span className="font-mono text-[11px] text-ink-muted">
                    {log.entityName} #{log.entityId}
                  </span>
                </div>
                <span className="font-mono text-[11px] text-ink-muted">
                  {log.createdAt} • IP {log.ipAddress}
                </span>
              </div>

              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <div className="rounded-xl border border-pastel-lilac bg-white/80 p-3">
                  <p className="mb-1 text-[10px] font-bold uppercase text-ink-muted">Data Lama (Old)</p>
                  <pre className="overflow-x-auto font-mono text-[11px] text-ink-secondary">
                    {log.oldData ? JSON.stringify(log.oldData, null, 2) : "null (Entri Baru)"}
                  </pre>
                </div>
                <div className="rounded-xl border border-pastel-lavender/60 bg-pastel-lilac/25 p-3">
                  <p className="mb-1 text-[10px] font-bold uppercase text-accent-violet">Data Baru (New)</p>
                  <pre className="overflow-x-auto font-mono text-[11px] text-ink-primary">
                    {log.newData ? JSON.stringify(log.newData, null, 2) : "null"}
                  </pre>
                </div>
              </div>
            </motion.div>
          ))}
          </div>
        </div>
      )}

      {/* TAB 4: PRE-PAYMENT CART CANCELLATIONS */}
      {tab === "fraud" && (
        <motion.div variants={bentoCardVariants} className="bento-card overflow-hidden">
          <div className="border-b border-pastel-lilac px-6 py-4">
            <h2 className="text-sm font-bold text-ink-primary">
              Audit Penghapusan Keranjang Pra-Bayar (Pre-Payment Cart Audit)
            </h2>
            <p className="text-xs text-ink-secondary">
              Mendeteksi anomali item yang sudah di-scan kasir namun dihapus / dibersihkan sebelum pembayaran
            </p>
          </div>
          <div className="max-h-[460px] divide-y divide-pastel-lilac/70 overflow-y-auto">
            {cartCancellations.length === 0 && (
              <p className="px-6 py-6 text-center text-xs text-ink-muted">
                Belum ada kejadian penghapusan keranjang pra-bayar.
              </p>
            )}
            {cartCancellations.map((cc) => (
              <div key={cc.id} className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 text-xs">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="rounded-full bg-semantic-downBg px-2.5 py-0.5 font-mono text-[10px] font-bold text-semantic-down">
                      {cc.cancelType}
                    </span>
                    <span className="font-bold text-ink-primary">{cc.productName}</span>
                  </div>
                  <p className="mt-1 text-[11px] text-ink-secondary">
                    Kasir: <strong>{cc.cashierName}</strong> • {cc.outletName} • {cc.createdAt}
                  </p>
                </div>
                <span className="text-sm font-bold text-semantic-down tabular-nums">
                  {formatIDR(cc.cancelledValue)} ({cc.cancelledQty}x)
                </span>
              </div>
            ))}
          </div>
        </motion.div>
      )}

      {/* TAB 5: ISOLATED TENANT DATABASE EXPORT & IMPORT */}
      {tab === "archive" && !demoMode && isOwnerRole && me?.businessId && (
        <RecordArchive businessId={me.businessId} />
      )}

      {tab === "backup" && (
        <motion.div variants={bentoCardVariants} className="bento-card space-y-5 p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-pastel-lilac text-accent-violet">
                <Database className="h-5 w-5" strokeWidth={1.75} />
              </span>
              <div>
                <h2 className="text-sm font-bold text-ink-primary">
                  Isolasi Memori &amp; Backup Database Usaha Mandiri
                </h2>
                <p className="mt-0.5 text-xs text-ink-secondary">
                  Setiap akun UMKM memiliki ruang database terisolasi (
                  <code className="rounded bg-pastel-lilac/60 px-1 py-0.5 font-mono text-[11px] text-accent-violet">
                    business_id
                  </code>{" "}
                  + RLS PostgreSQL) serta memori browser terpisah per akun agar tidak pernah bentrok antar pemilik atau kasir.
                </p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="rounded-2xl border border-pastel-lilac bg-pastel-lilac/30 p-4 text-xs">
              <p className="text-[11px] text-ink-muted">ID Tenant Database (Isolasi RLS)</p>
              <p className="mt-1 font-mono font-bold text-accent-violet break-all">
                {me?.businessId || getActiveStorageScope().businessId}
              </p>
            </div>
            <div className="rounded-2xl border border-pastel-lilac bg-pastel-periwinkle/25 p-4 text-xs">
              <p className="text-[11px] text-ink-muted">ID Memori User Aktif (Per-Akun)</p>
              <p className="mt-1 font-mono font-bold text-accent-periwinkle break-all">
                {me?.userId || getActiveStorageScope().userId}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="rounded-2xl border border-pastel-lilac bg-white/90 p-5">
              <h3 className="text-xs font-bold text-ink-primary">Export Database Usaha (.json)</h3>
              <p className="mt-1 text-[11px] leading-relaxed text-ink-secondary">
                Mengunduh seluruh produk, resep BOM, cabang, supplier, pelanggan, akun kas,
                transaksi, dan jurnal milik usaha ini saja (tanpa kredensial PIN/password).
                Dilengkapi tanda tangan integritas SHA-256.
              </p>
              <button
                type="button"
                disabled={backupBusy || !isOwnerRole}
                onClick={() => void handleExportBackup()}
                className="cta-pastel-gradient mt-4 inline-flex h-10 items-center gap-2 rounded-control px-4 text-xs font-bold disabled:opacity-60"
              >
                <Download className="h-4 w-4" strokeWidth={1.75} />
                <span>{!isOwnerRole ? "Khusus Owner" : backupBusy ? "Memproses..." : "Export Database JSON"}</span>
              </button>
            </div>

            <div className="rounded-2xl border border-pastel-lilac bg-white/90 p-5">
              <h3 className="text-xs font-bold text-ink-primary">Import / Restore Database (.json)</h3>
              <p className="mt-1 text-[11px] leading-relaxed text-ink-secondary">
                Memulihkan file backup milik usaha ini. Server memverifikasi checksum SHA-256
                dan mengunci seluruh data ke{" "}
                <code className="rounded bg-pastel-lilac/60 px-1 py-0.5 font-mono text-[10px] text-accent-violet">
                  business_id
                </code>{" "}
                Anda secara atomik sehingga tidak mungkin menimpa data UMKM lain.
              </p>
              <label
                className={`mt-4 inline-flex h-10 items-center gap-2 rounded-control border border-pastel-lavender bg-pastel-lilac/40 px-4 text-xs font-bold text-accent-violet transition ${
                  isOwnerRole ? "cursor-pointer hover:bg-pastel-lilac/70" : "cursor-not-allowed opacity-60"
                }`}
              >
                <Upload className="h-4 w-4" strokeWidth={1.75} />
                <span>
                  {!isOwnerRole ? "Khusus Owner" : backupBusy ? "Memulihkan..." : "Pilih File Backup (.json)"}
                </span>
                <input
                  type="file"
                  accept="application/json,.json"
                  disabled={backupBusy || !isOwnerRole}
                  onChange={(e) => void handleImportBackup(e)}
                  className="hidden"
                />
              </label>
            </div>
          </div>
        </motion.div>
      )}
    </motion.div>
  );
}
