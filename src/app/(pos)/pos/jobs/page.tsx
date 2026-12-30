'use client';

import { useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Plus,
  Wrench,
  UserCheck,
  Clock,
  MessageCircle,
  ArrowRight,
  CheckCircle2,
  X,
  AlertCircle,
} from "lucide-react";
import {
  useOperationsStore,
  type JobStatus,
  type ServiceJobOrder,
} from "@/stores/useOperationsStore";
import { lumaposApi } from "@/lib/api/client";
import { usePosLiveData } from "@/hooks/usePosLiveData";
import { formatIDR } from "@/lib/utils";
import { bentoCardVariants, bentoContainerVariants, modalVariants } from "@/lib/motion/presets";

const COLUMNS: {
  id: JobStatus;
  title: string;
  headerBg: string;
  nextStatus?: JobStatus;
  nextLabel?: string;
}[] = [
  { id: "queued", title: "Antre", headerBg: "rgba(195, 199, 244, 0.42)", nextStatus: "in_progress", nextLabel: "Mulai Kerjakan" },
  { id: "in_progress", title: "Dikerjakan", headerBg: "rgba(200, 168, 233, 0.42)", nextStatus: "completed", nextLabel: "Tandai Selesai" },
  { id: "completed", title: "Selesai", headerBg: "#E9FBF4", nextStatus: "picked_up", nextLabel: "Sudah Diambil" },
  { id: "picked_up", title: "Diambil", headerBg: "#F4E7F8" },
];

const toWaPhone = (raw: string) => {
  const digits = raw.replace(/\D/g, "");
  return digits.startsWith("0") ? `62${digits.slice(1)}` : digits;
};

export default function PosJobsPage() {
  const { demoMode, me, ops, effectiveOutletId, invalidatePos } = usePosLiveData();
  const demoStore = useOperationsStore();

  const [modalOpen, setModalOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [busyJobId, setBusyJobId] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [customerName, setCustomerName] = useState("");
  const [phoneWa, setPhoneWa] = useState("");
  const [serviceName, setServiceName] = useState("");
  const [objectLabel, setObjectLabel] = useState("");
  const [assignedStaff, setAssignedStaff] = useState("");
  const [commissionPct, setCommissionPct] = useState(10);
  const [amount, setAmount] = useState(50000);
  const [estimatedDone, setEstimatedDone] = useState("Besok 14:00");

  const effectiveAssignedStaff =
    assignedStaff.trim() || (demoMode ? "Mekanik Hendra" : me?.fullName || "Staf Jasa");

  const jobs: ServiceJobOrder[] = useMemo(() => {
    if (demoMode) return demoStore.jobs;
    return (ops?.jobs ?? [])
      .filter((j) => j.status !== "cancelled")
      .map((j) => {
        const d = j.object_details ?? {};
        return {
          id: j.id,
          jobNumber: j.job_number,
          customerName: d.customerName || "Pelanggan",
          phoneWa: d.phoneWa || "",
          serviceName: d.serviceName || j.object_label,
          objectLabel: j.object_label,
          assignedStaff: d.assignedStaff || "Staf Jasa",
          commissionPct: Number(d.commissionPct ?? 10),
          amount: Number(d.amount ?? 0),
          status: j.status as JobStatus,
          estimatedDone:
            d.estimatedDone ||
            (j.estimated_done_at
              ? new Date(j.estimated_done_at).toLocaleString("id-ID", {
                  day: "2-digit",
                  month: "short",
                  hour: "2-digit",
                  minute: "2-digit",
                })
              : "-"),
          waNotified: Boolean(j.wa_notified_at),
          createdAt: new Date(j.created_at).toLocaleTimeString("id-ID", {
            hour: "2-digit",
            minute: "2-digit",
          }),
        };
      });
  }, [demoMode, demoStore.jobs, ops?.jobs]);

  const resetForm = () => {
    setCustomerName("");
    setPhoneWa("");
    setServiceName("");
    setObjectLabel("");
    setAssignedStaff("");
    setCommissionPct(10);
    setAmount(50000);
    setEstimatedDone("Besok 14:00");
  };

  const closeModal = () => {
    setModalOpen(false);
    setErrorMsg(null);
    resetForm();
  };

  const handleCreateJob = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customerName.trim() || !serviceName.trim()) return;
    setErrorMsg(null);
    const normalizedPhone = toWaPhone(phoneWa);
    if (normalizedPhone.length < 9) {
      setErrorMsg("Nomor WhatsApp minimal 9 digit (contoh: 0812xxxx atau 62812xxxx).");
      return;
    }
    const safeAmount = Math.max(0, amount || 0);
    const safeCommission = Math.min(50, Math.max(0, commissionPct || 0));

    if (demoMode) {
      demoStore.addServiceJob({
        customerName: customerName.trim(),
        phoneWa: normalizedPhone,
        serviceName: serviceName.trim(),
        objectLabel: objectLabel.trim() || "-",
        assignedStaff: effectiveAssignedStaff,
        commissionPct: safeCommission,
        amount: safeAmount,
        estimatedDone,
      });
      closeModal();
      return;
    }

    if (!effectiveOutletId) {
      setErrorMsg("Cabang aktif tidak ditemukan.");
      return;
    }

    setBusy(true);
    try {
      await lumaposApi.mutatePosOperations({
        action: "create_job",
        outletId: effectiveOutletId,
        objectLabel: objectLabel.trim() || "-",
        objectDetails: {
          customerName: customerName.trim(),
          phoneWa: normalizedPhone,
          serviceName: serviceName.trim(),
          assignedStaff: effectiveAssignedStaff,
          commissionPct: safeCommission,
          amount: safeAmount,
          estimatedDone,
        },
      });
      invalidatePos();
      closeModal();
    } catch (err) {
      setErrorMsg((err as Error).message || "Gagal membuat job order.");
    } finally {
      setBusy(false);
    }
  };

  const cancelJob = async (jobId: string) => {
    const reason = window.prompt("Alasan pembatalan jasa untuk Admin Utama")?.trim();
    if (!reason || busyJobId) return;
    if (demoMode) {
      useOperationsStore.setState((s) => ({ jobs: s.jobs.filter((job) => job.id !== jobId) }));
      return;
    }
    setBusyJobId(jobId);
    setNotice("");
    setErrorMsg(null);
    try {
      const result = await lumaposApi.patchPosOperations({ action: "update_job", jobId, status: "cancelled", reason }) as { status: string };
      setNotice(result.status === "pending" ? "Menunggu Admin Utama. Pekerjaan masih aktif." : "Pekerjaan dibatalkan.");
      invalidatePos();
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusyJobId(null);
    }
  };

  const handleAdvanceStatus = async (jobId: string, nextStatus: JobStatus) => {
    setErrorMsg(null);
    if (demoMode) {
      demoStore.advanceJobStatus(jobId, nextStatus);
      return;
    }
    if (busyJobId) return;
    setBusyJobId(jobId);
    try {
      await lumaposApi.patchPosOperations({
        action: "update_job",
        jobId,
        status: nextStatus,
      });
      invalidatePos();
    } catch (err) {
      setErrorMsg((err as Error).message || "Gagal memperbarui status job.");
    } finally {
      setBusyJobId(null);
    }
  };

  const handleNotifyWa = (job: ServiceJobOrder) => {
    const phone = toWaPhone(job.phoneWa);
    if (phone.length < 9) {
      setErrorMsg(`Nomor WhatsApp ${job.customerName} belum valid.`);
      return;
    }
    if (demoMode) {
      demoStore.markJobWaNotified(job.id);
    } else {
      // Pertahankan status job saat ini; hanya tandai WA terkirim
      void lumaposApi
        .patchPosOperations({
          action: "update_job",
          jobId: job.id,
          status: job.status,
          markWaNotified: true,
        })
        .then(() => invalidatePos())
        .catch((err: Error) => setErrorMsg(err.message || "Gagal menandai notifikasi WA."));
    }
    const msg = encodeURIComponent(
      `Halo Kak ${job.customerName}, pesanan jasa *${job.serviceName}* (${job.jobNumber}) sudah SELESAI dan siap diambil. Terima kasih telah menggunakan layanan kami.`
    );
    window.open(`https://wa.me/${phone}?text=${msg}`, "_blank", "noopener,noreferrer");
  };

  return (
    <motion.div
      variants={bentoContainerVariants}
      initial="hidden"
      animate="visible"
      className="flex flex-1 flex-col gap-5 p-4 sm:p-6 overflow-y-auto"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-ink-primary">
            Papan Pengerjaan Jasa (Job Order Board)
          </h1>
          <p className="text-xs text-ink-secondary">
            Bengkel, Salon, Laundry &amp; Klinik — lengkap dengan penugasan staf, estimasi komisi, dan notifikasi WhatsApp
          </p>
        </div>

        <button
          onClick={() => {
            resetForm();
            setErrorMsg(null);
            setModalOpen(true);
          }}
          className="cta-pastel-gradient flex h-10 items-center gap-1.5 rounded-full px-4 text-xs font-bold shadow-bento"
        >
          <Plus className="h-4 w-4" strokeWidth={2} />
          <span>Buat Job Order Jasa</span>
        </button>
      </div>

      {notice && <p role="status" className="rounded-control bg-pastel-lilac p-3 text-sm text-ink-primary">{notice}</p>}
      {errorMsg && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-control border border-semantic-down/30 bg-semantic-downBg px-3.5 py-2.5 text-xs font-medium text-semantic-down"
        >
          <AlertCircle className="h-4 w-4 shrink-0" strokeWidth={1.75} />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* 4-Column Pastel Kanban Board */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4 flex-1">
        {COLUMNS.map((col) => {
          const colJobs = jobs.filter((j) => j.status === col.id);
          return (
            <div
              key={col.id}
              className="flex flex-col rounded-card border border-white/80 bg-white/55 p-3.5"
            >
              <div
                className="mb-3 flex items-center justify-between rounded-xl px-3.5 py-2.5"
                style={{ backgroundColor: col.headerBg }}
              >
                <span className="text-xs font-bold text-ink-primary">{col.title}</span>
                <span className="flex h-5 min-w-[20px] items-center justify-center rounded-full bg-white/90 px-1.5 text-[11px] font-bold text-ink-primary tabular-nums">
                  {colJobs.length}
                </span>
              </div>

              <div className="flex flex-1 flex-col gap-3">
                {colJobs.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-pastel-lavender/50 py-8 text-center text-[11px] text-ink-muted">
                    Belum ada antrean
                  </p>
                ) : (
                  colJobs.map((job) => {
                    const estCommission = Math.round(job.amount * (job.commissionPct / 100));
                    return (
                      <motion.div
                        key={job.id}
                        layout
                        variants={bentoCardVariants}
                        className="bento-card flex flex-col gap-2.5 rounded-tile p-3.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-[11px] font-bold text-accent-violet">
                            {job.jobNumber}
                          </span>
                          <span className="text-[11px] font-bold text-ink-primary tabular-nums">
                            {formatIDR(job.amount)}
                          </span>
                        </div>

                        <div>
                          <p className="text-xs font-bold text-ink-primary">{job.serviceName}</p>
                          <p className="mt-0.5 text-[11px] text-ink-secondary">
                            {job.customerName} • {job.objectLabel}
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-1.5 border-t border-pastel-lilac pt-2 text-[10px]">
                          <span className="inline-flex items-center gap-1 rounded-full bg-pastel-lilac/70 px-2 py-0.5 font-semibold text-accent-violet">
                            <UserCheck className="h-3 w-3" strokeWidth={1.75} />
                            {job.assignedStaff} ({formatIDR(estCommission)})
                          </span>
                          <span className="inline-flex items-center gap-1 text-ink-muted">
                            <Clock className="h-3 w-3" strokeWidth={1.75} />
                            {job.estimatedDone}
                          </span>
                        </div>

                        <div className="flex items-center gap-2 pt-1">
                          {col.id === "completed" && (
                            <button
                              onClick={() => handleNotifyWa(job)}
                              className={`flex h-8 flex-1 items-center justify-center gap-1 rounded-lg text-[11px] font-semibold transition ${
                                job.waNotified
                                  ? "bg-semantic-upBg text-semantic-up"
                                  : "border border-semantic-up/30 bg-white text-semantic-up hover:bg-semantic-upBg"
                              }`}
                            >
                              {job.waNotified ? (
                                <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={2} />
                              ) : (
                                <MessageCircle className="h-3.5 w-3.5" strokeWidth={1.75} />
                              )}
                              <span>{job.waNotified ? "WA Terkirim" : "Info WA"}</span>
                            </button>
                          )}

                          {(job.status === "queued" || job.status === "in_progress") && (
                            <button type="button" disabled={!!busyJobId} onClick={() => void cancelJob(job.id)}
                              className="rounded-lg bg-pastel-rose/50 px-2 text-xs font-semibold text-ink-primary">
                              Batalkan
                            </button>
                          )}
                          {col.nextStatus && (
                            <button
                              onClick={() => void handleAdvanceStatus(job.id, col.nextStatus!)}
                              disabled={busyJobId === job.id}
                              className="flex h-8 flex-1 items-center justify-center gap-1 rounded-lg bg-pastel-lilac text-[11px] font-bold text-accent-violet transition hover:bg-pastel-lavender/45 disabled:opacity-55"
                            >
                              <span>{col.nextLabel}</span>
                              <ArrowRight className="h-3 w-3" strokeWidth={2} />
                            </button>
                          )}
                        </div>
                      </motion.div>
                    );
                  })
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Modal Tambah Job Order */}
      <AnimatePresence>
        {modalOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-ink-primary/25 p-4 backdrop-blur-sm"
          >
            <motion.form
              onSubmit={(e) => void handleCreateJob(e)}
              variants={modalVariants}
              initial="hidden"
              animate="visible"
              exit="exit"
              className="glass-app-shell w-full max-w-md space-y-3.5 p-6"
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Wrench className="h-5 w-5 text-accent-violet" strokeWidth={1.75} />
                  <h2 className="text-base font-bold text-ink-primary">Job Order Jasa Baru</h2>
                </div>
                <button aria-label="Tutup formulir pekerjaan"
                  type="button"
                  onClick={closeModal}
                  className="flex h-10 w-10 items-center justify-center rounded-full bg-white text-ink-secondary"
                >
                  <X className="h-4 w-4" strokeWidth={1.75} />
                </button>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-ink-secondary">Nama Pelanggan</label>
                  <input required value={customerName} onChange={(e) => setCustomerName(e.target.value)} className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs" />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-ink-secondary">No. WhatsApp</label>
                  <input required inputMode="tel" placeholder="0812xxxxxxx" value={phoneWa} onChange={(e) => setPhoneWa(e.target.value)} className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 font-mono text-xs" />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-semibold text-ink-secondary">Nama Layanan / Jasa</label>
                <input required value={serviceName} onChange={(e) => setServiceName(e.target.value)} placeholder="Contoh: Laundry 5kg / Servis Tune-Up" className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs" />
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-semibold text-ink-secondary">Objek Layanan (Plat / Berat / Seri)</label>
                <input required value={objectLabel} onChange={(e) => setObjectLabel(e.target.value)} placeholder="Contoh: BH 1234 AB / 5 Kg Parfum Lavender" className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs" />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-ink-secondary">Staf Pelaksana (Komisi)</label>
                  <input
                    value={assignedStaff}
                    onChange={(e) => setAssignedStaff(e.target.value)}
                    placeholder={demoMode ? "Mekanik Hendra" : me?.fullName || "Nama staf pelaksana"}
                    className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs font-medium"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-ink-secondary">Komisi Staf (%)</label>
                  <input type="number" min={0} max={50} value={commissionPct} onChange={(e) => setCommissionPct(Number(e.target.value))} className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs font-bold tabular-nums" />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-ink-secondary">Tarif Jasa (Rp)</label>
                  <input type="number" min={0} value={amount} onChange={(e) => setAmount(Number(e.target.value))} className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs font-bold tabular-nums" />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-ink-secondary">Estimasi Selesai</label>
                  <input value={estimatedDone} onChange={(e) => setEstimatedDone(e.target.value)} className="h-10 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs" />
                </div>
              </div>

              {errorMsg && (
                <div
                  role="alert"
                  className="flex items-center gap-2 rounded-control border border-semantic-down/30 bg-semantic-downBg px-3 py-2 text-xs font-medium text-semantic-down"
                >
                  <AlertCircle className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                  <span>{errorMsg}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={busy}
                className="cta-pastel-gradient flex h-11 w-full items-center justify-center rounded-control text-xs font-bold disabled:opacity-55"
              >
                {busy ? "Menyimpan..." : "Masukkan ke Antrean Job Board"}
              </button>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
