'use client';

import { Term } from "@/components/owner/Beginner";
import { useCallback, useEffect, useMemo, useState } from "react";
import { motion } from "framer-motion";
import {
  Clock,
  ShieldCheck,
  Camera,
  MapPin,
  ArrowDownCircle,
  ArrowUpCircle,
  Vault,
  EyeOff,
  Lock,
  CheckCircle2,
  AlertTriangle,
  Printer,
  Upload,
  AlertCircle,
  MessageCircle,
} from "lucide-react";
import {
  useShiftStore,
  type BlindClosingResult,
  type CashLogType,
  type ShiftCashLog,
} from "@/stores/useShiftStore";
import { DenominationCalculator } from "@/components/pos/DenominationCalculator";
import { lumaposApi } from "@/lib/api/client";
import { getOfflineQueueCounts } from "@/lib/offline/syncEngine";
import { usePosLiveData } from "@/hooks/usePosLiveData";
import { formatIDR } from "@/lib/utils";
import { bentoCardVariants, bentoContainerVariants, MOTION_SPRINGS } from "@/lib/motion/presets";

const PETTY_CASH_CATEGORIES = [
  { label: "Utilitas & Perlengkapan Bar/Toko", coa: "6103" },
  { label: "Beli Bahan Baku Mendadak", coa: "1201" },
  { label: "Biaya Kurir / Operasional", coa: "6104" },
];

// Label CoA otomatis untuk tipe non-petty (server menormalisasi: cash_drop -> 1102, cash_in -> 1101)
const SYSTEM_CASH_LOG_LABELS: Record<string, string> = {
  "1101": "Kas Masuk Laci",
  "1102": "Cash Drop ke Brankas",
  "1105": "Cicilan Kasbon Pelanggan",
};

const toWaPhone = (raw: string) => {
  const digits = raw.replace(/\D/g, "");
  return digits.startsWith("0") ? `62${digits.slice(1)}` : digits;
};

export default function PosShiftPage() {
  const { demoMode, me, ops, effectiveOutletId, invalidatePos } = usePosLiveData();
  const demoStore = useShiftStore();

  const [activeTab, setActiveTab] = useState<"status" | "petty" | "closing">("status");
  const [busy, setBusy] = useState(false);
  const cashRequests = demoMode ? [] : ops?.cashApprovals ?? [];
  const waiting = cashRequests.some((a) => a.status === "pending");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // State Buka Shift
  const [openAmount, setOpenAmount] = useState<number | "">(demoMode ? 500000 : "");
  const [openDenoms, setOpenDenoms] = useState<Record<string, number>>({});
  const [openSelfie, setOpenSelfie] = useState<string | null>(null);
  const [openSelfieFile, setOpenSelfieFile] = useState<File | null>(null);
  const [gpsStatus, setGpsStatus] = useState<"idle" | "locating" | "verified">(
    demoMode ? "verified" : "idle"
  );
  const [gpsCoords, setGpsCoords] = useState<{ lat: number; lng: number } | null>(null);

  // State Petty Cash
  const [logType, setLogType] = useState<CashLogType>("petty_cash_out");
  const [logCoa, setLogCoa] = useState("6103");
  const [logAmount, setLogAmount] = useState<number>(0);
  const [logNotes, setLogNotes] = useState("");
  const [logReceipt, setLogReceipt] = useState<string>("");
  const [logReceiptFile, setLogReceiptFile] = useState<File | null>(null);

  // State Blind Closing
  const [closingDenoms, setClosingDenoms] = useState<Record<string, number>>({});
  const [closingCashInput, setClosingCashInput] = useState<string>("");
  const closingCash = closingCashInput === "" ? 0 : Math.max(0, Number(closingCashInput) || 0);
  const [closingNotes, setClosingNotes] = useState("");
  const [liveClosingResult, setLiveClosingResult] = useState<BlindClosingResult | null>(null);

  const requestBrowserGps = useCallback(() => {
    if (demoMode) {
      setGpsStatus("verified");
      return;
    }
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setErrorMsg("Browser tidak mendukung Geolocation GPS.");
      return;
    }
    setGpsStatus("locating");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGpsCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setGpsStatus("verified");
        setErrorMsg(null);
      },
      () => {
        setGpsStatus("idle");
        setErrorMsg("Izin GPS ditolak atau lokasi gagal diambil.");
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  }, [demoMode]);

  useEffect(() => {
    if (!demoMode && typeof navigator !== "undefined" && navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          setGpsCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude });
          setGpsStatus("verified");
        },
        () => {}
      );
    }
  }, [demoMode]);

  const liveShift = ops?.activeShift ?? null;

  // Rekap tutup shift milik cabang lain tidak boleh tampil saat Owner berpindah cabang
  useEffect(() => {
    setLiveClosingResult(null);
  }, [effectiveOutletId]);
  const status: "open" | "closed" = demoMode
    ? demoStore.status
    : liveShift
    ? "open"
    : "closed";
  const shiftId = demoMode
    ? demoStore.shiftId
    : liveShift
    ? `SHIFT-${liveShift.id.slice(0, 6).toUpperCase()}`
    : null;
  const outletName = demoMode ? demoStore.outletName : ops?.outlet?.name ?? "Cabang Aktif";
  const cashierName = demoMode ? demoStore.cashierName : me?.fullName ?? "Kasir";
  const openingCash = demoMode ? demoStore.openingCash : Number(liveShift?.opening_cash ?? 0);
  const openedAt = demoMode
    ? demoStore.openedAt
    : liveShift
    ? new Date(liveShift.opened_at).toLocaleString("id-ID", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : null;
  const selfieFileName = demoMode
    ? demoStore.selfieFileName
    : liveShift?.checkin_selfie_path
    ? liveShift.checkin_selfie_path.split("/").pop() ?? "Tersimpan"
    : null;
  const geofenceVerified = demoMode
    ? demoStore.geofenceVerified
    : Boolean(liveShift?.checkin_lat !== null && liveShift?.checkin_lat !== undefined);

  const cashLogs: ShiftCashLog[] = useMemo(() => {
    if (demoMode) return demoStore.cashLogs;
    return (ops?.shiftCashLogs ?? []).map((l) => {
      const coa = l.category_coa_code ?? "6103";
      const cat = PETTY_CASH_CATEGORIES.find((c) => c.coa === coa);
      return {
        id: l.id,
        logType: l.log_type,
        coaCode: coa,
        categoryLabel: cat?.label ?? SYSTEM_CASH_LOG_LABELS[coa] ?? "Operasional",
        amount: Number(l.amount),
        notes: l.notes,
        receiptFileName: l.receipt_photo_path ? l.receipt_photo_path.split("/").pop() : undefined,
        createdAt: new Date(l.created_at).toLocaleTimeString("id-ID", {
          hour: "2-digit",
          minute: "2-digit",
        }),
      };
    });
  }, [demoMode, demoStore.cashLogs, ops?.shiftCashLogs]);

  const ordersCount = demoMode
    ? demoStore.orders.length
    : liveShift
    ? (ops?.orders ?? []).filter((o) => o.shift_id === liveShift.id && o.status !== "voided").length
    : 0;
  const effectiveLogCoa =
    logType === "cash_drop" ? "1102" : logType === "cash_in" ? "1101" : logCoa;
  const lastClosingResult = demoMode ? demoStore.lastClosingResult : liveClosingResult;

  const handleOpenShift = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (openAmount === "") {
      setErrorMsg("Isi modal awal laci. Ketik 0 jika laci kosong.");
      return;
    }
    if (demoMode) {
      demoStore.openShift({
        openingCash: Math.max(0, openAmount),
        selfieFileName: openSelfie ?? "selfie-checkin.jpg",
        geofenceVerified: gpsStatus === "verified",
      });
      setActiveTab("status");
      return;
    }

    if (!me?.businessId || !effectiveOutletId) {
      setErrorMsg("Sesi cabang belum ditemukan.");
      return;
    }

    setBusy(true);
    try {
      let selfiePath: string | null = null;
      if (openSelfieFile) {
        const uploaded = await lumaposApi.uploadFile(openSelfieFile, "selfies");
        selfiePath = uploaded.path;
      }

      await lumaposApi.openShift({
        businessId: me.businessId,
        outletId: effectiveOutletId,
        openingCash: Math.max(0, openAmount),
        denominations: Object.keys(openDenoms).length > 0 ? openDenoms : null,
        selfiePath,
        lat: gpsCoords?.lat ?? null,
        lng: gpsCoords?.lng ?? null,
      });

      setLiveClosingResult(null);
      setOpenAmount("");
      setOpenDenoms({});
      setOpenSelfieFile(null);
      invalidatePos();
      setActiveTab("status");
    } catch (err) {
      setErrorMsg((err as Error).message || "Gagal membuka shift kasir.");
    } finally {
      setBusy(false);
    }
  };

  const handleAddCashLog = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (logAmount <= 0 || !logNotes.trim()) return;

    if (demoMode) {
      const cat = PETTY_CASH_CATEGORIES.find((c) => c.coa === effectiveLogCoa);
      demoStore.addCashLog({
        logType,
        coaCode: effectiveLogCoa,
        categoryLabel: cat?.label ?? SYSTEM_CASH_LOG_LABELS[effectiveLogCoa] ?? "Operasional",
        amount: logAmount,
        notes: logNotes.trim(),
        receiptFileName: logReceipt || undefined,
      });
      setLogAmount(0);
      setLogNotes("");
      setLogReceipt("");
      return;
    }

    if (!effectiveOutletId || !liveShift?.id) {
      setErrorMsg("Buka shift kasir terlebih dahulu sebelum mencatat mutasi kas.");
      return;
    }

    setBusy(true);
    try {
      let receiptPhotoPath: string | null = null;
      if (logReceiptFile) {
        const uploaded = await lumaposApi.uploadFile(logReceiptFile, "receipts");
        receiptPhotoPath = uploaded.path;
      }

      await lumaposApi.mutatePosOperations({
        action: "log_shift_cash",
        outletId: effectiveOutletId,
        shiftId: liveShift.id,
        logType,
        categoryCoaCode: effectiveLogCoa,
        amount: logAmount,
        notes: logNotes.trim(),
        receiptPhotoPath,
      });
      setLogAmount(0);
      setLogNotes("");
      setLogReceipt("");
      setLogReceiptFile(null);
      invalidatePos();
    } catch (err) {
      setErrorMsg((err as Error).message || "Gagal menyimpan mutasi kas.");
    } finally {
      setBusy(false);
    }
  };

  const handleFinalizeBlindClosing = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (closingCashInput.trim() === "") {
      setErrorMsg("Isi total uang fisik di laci (ketik 0 bila laci kosong).");
      return;
    }

    if (demoMode) {
      demoStore.finalizeBlindClosing(closingCash, closingNotes.trim() || undefined);
      setClosingDenoms({});
      setClosingCashInput("");
      setClosingNotes("");
      return;
    }

    if (!liveShift?.id || !me?.businessId) {
      setErrorMsg("Tidak ada shift aktif untuk ditutup.");
      return;
    }

    setBusy(true);
    try {
      // Periksa saat submit, termasuk bila kasir membuka halaman shift langsung.
      const queue = await getOfflineQueueCounts({
        businessId: me.businessId, outletId: liveShift.outlet_id, userId: me.userId,
      }, liveShift.id).catch(() => null);
      if (!queue) {
        setErrorMsg("Antrean transaksi offline tidak dapat dibaca. Shift tetap terbuka. Periksa penyimpanan browser tanpa menghapus data.");
        return;
      }
      if (queue.pending || queue.conflicts) {
        setErrorMsg("Masih ada transaksi offline di shift ini. Kembali ke Kasir POS, selesaikan sinkronisasi dan periksa transaksi yang gagal sebelum menutup shift.");
        return;
      }
      const res = (await lumaposApi.closeShiftBlind({
        shiftId: liveShift.id,
        actualCash: closingCash,
        denominations: Object.keys(closingDenoms).length > 0 ? closingDenoms : null,
        notes: closingNotes.trim() || null,
      })) as {
        opening_cash?: number | string;
        cash_sales?: number | string;
        cash_in?: number | string;
        cash_out?: number | string;
        expected_cash: number | string;
        actual_cash: number | string;
        cash_variance: number | string;
        closed_at: string;
      };

      setLiveClosingResult({
        closedAt: new Date(res.closed_at).toLocaleString("id-ID", {
          day: "2-digit",
          month: "short",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit",
        }),
        openingCash: Number(res.opening_cash ?? openingCash),
        cashSales: Number(res.cash_sales ?? 0),
        cashIn: Number(res.cash_in ?? 0),
        cashOut: Number(res.cash_out ?? 0),
        expectedCash: Number(res.expected_cash),
        actualCash: Number(res.actual_cash),
        variance: Number(res.cash_variance),
        notes: closingNotes.trim() || undefined,
      });

      setClosingDenoms({});
      setClosingCashInput("");
      setClosingNotes("");
      invalidatePos();
    } catch (err) {
      setErrorMsg((err as Error).message || "Gagal menutup shift.");
    } finally {
      setBusy(false);
    }
  };

  const errorNotice = errorMsg && (
    <div
      role="alert"
      className="flex items-center gap-2 rounded-control border border-semantic-down/30 bg-semantic-downBg px-3.5 py-2.5 text-xs font-medium text-semantic-down"
    >
      <AlertCircle className="h-4 w-4 shrink-0" strokeWidth={1.75} />
      <span>{errorMsg}</span>
    </div>
  );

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
            Manajemen Shift &amp; Kontrol Laci Kas
          </h1>
          <p className="text-xs text-ink-secondary">
            {outletName} • {cashierName} • Mekanisme Blind Closing Anti-Fraud Aktif
          </p>
        </div>

        <span
          className={`inline-flex items-center gap-2 rounded-full px-4 py-2 text-xs font-bold ${
            status === "open"
              ? "bg-semantic-upBg text-semantic-up"
              : "bg-semantic-warnBg text-semantic-warn"
          }`}
        >
          <Clock className="h-3.5 w-3.5" strokeWidth={2} />
          <span>{status === "open" ? `${shiftId} • Shift Terbuka` : "Shift Ditutup"}</span>
        </span>
      </div>

      {waiting && <p role="status" className="rounded-control bg-pastel-lilac p-3 text-sm text-ink-primary">
        Kas belum berubah. Tunggu persetujuan Admin Utama sebelum memindahkan uang atau menutup shift.
      </p>}
      {activeTab !== "closing" && errorNotice}

      {/* Tab Switcher */}
      <div className="flex w-fit rounded-full border border-pastel-lilac bg-white/80 p-1">
        {[
          { id: "status" as const, label: status === "open" ? "Ringkasan Shift" : "Buka Shift Baru" },
          { id: "petty" as const, label: "Mutasi Kas & Cash Drop" },
          { id: "closing" as const, label: "Blind Closing Shift" },
        ].map((t) => {
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              onClick={() => setActiveTab(t.id)}
              className={`relative rounded-full px-4 py-2 text-xs font-semibold transition ${
                active ? "text-accent-violet" : "text-ink-secondary hover:text-ink-primary"
              }`}
            >
              {active && (
                <motion.span
                  layoutId="shiftTabPill"
                  transition={MOTION_SPRINGS.navPill}
                  className="absolute inset-0 rounded-full bg-pastel-lilac"
                />
              )}
              <span className="relative z-10">{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: RINGKASAN ATAU BUKA SHIFT */}
      {activeTab === "status" && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {status === "open" ? (
            <>
              <motion.section variants={bentoCardVariants} className="bento-card p-6 lg:col-span-7">
                <h2 className="text-sm font-bold text-ink-primary">Status Register Aktif</h2>
                <p className="mt-1 text-xs text-ink-secondary">
                  Demi kebijakan <strong>Blind Closing</strong>, total ekspektasi kas tunai disembunyikan dari layar kasir sampai proses tutup shift difinalisasi.
                </p>

                <div className="mt-5 grid grid-cols-1 gap-3.5 sm:grid-cols-3">
                  <div className="rounded-2xl border border-pastel-lilac bg-pastel-lilac/35 p-4">
                    <p className="text-[11px] font-medium text-ink-secondary">Modal Awal Laci</p>
                    <p className="mt-1 text-lg font-bold text-ink-primary tabular-nums">
                      {formatIDR(openingCash)}
                    </p>
                  </div>
                  <div className="rounded-2xl border border-pastel-lilac bg-pastel-periwinkle/25 p-4">
                    <p className="text-[11px] font-medium text-ink-secondary">Jumlah Struk Shift</p>
                    <p className="mt-1 text-lg font-bold text-ink-primary tabular-nums">
                      {ordersCount} Transaksi
                    </p>
                  </div>
                  <div className="rounded-2xl border border-pastel-lilac bg-pastel-rose/45 p-4">
                    <p className="text-[11px] font-medium text-ink-secondary">Ekspektasi Sistem</p>
                    <p className="mt-1 flex items-center gap-1.5 text-sm font-bold text-semantic-warn">
                      <EyeOff className="h-4 w-4" strokeWidth={1.75} />
                      <span>Tersembunyi</span>
                    </p>
                  </div>
                </div>

                <div className="mt-5 flex flex-wrap gap-3 text-xs">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-semantic-upBg px-3 py-1.5 font-semibold text-semantic-up">
                    <MapPin className="h-3.5 w-3.5" strokeWidth={1.75} />
                    <span>
                      {geofenceVerified
                        ? demoMode
                          ? "Geofence Cabang Terverifikasi (24m)"
                          : "Geofence Cabang Terverifikasi"
                        : "GPS Tidak Aktif"}
                    </span>
                  </span>
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-pastel-lilac px-3 py-1.5 font-semibold text-accent-violet">
                    <Camera className="h-3.5 w-3.5" strokeWidth={1.75} />
                    <span>
                      Selfie Check-In:{" "}
                      {demoMode
                        ? selfieFileName ?? "Tersimpan"
                        : liveShift?.checkin_selfie_path
                        ? "Tersimpan"
                        : "Belum diunggah"}
                    </span>
                  </span>
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-white border border-pastel-lilac px-3 py-1.5 font-medium text-ink-secondary">
                    <Clock className="h-3.5 w-3.5" strokeWidth={1.75} />
                    <span>Dibuka: {openedAt}</span>
                  </span>
                </div>
              </motion.section>

              <motion.section variants={bentoCardVariants} className="bento-card p-6 lg:col-span-5">
                <h2 className="text-sm font-bold text-ink-primary">Aksi Cepat Shift</h2>
                <div className="mt-4 flex flex-col gap-3">
                  <button
                    onClick={() => setActiveTab("petty")}
                    className="flex items-center justify-between rounded-2xl border border-pastel-lilac bg-white/90 p-4 text-left transition hover:border-pastel-lavender"
                  >
                    <div className="flex items-center gap-3">
                      <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-pastel-rose/60 text-semantic-warn">
                        <Vault className="h-5 w-5" strokeWidth={1.75} />
                      </span>
                      <div>
                        <p className="text-xs font-bold text-ink-primary">Catat Petty Cash / Cash Drop</p>
                        <p className="text-[11px] text-ink-secondary">
                          Pengeluaran darurat laci atau setor tunai ke brankas
                        </p>
                      </div>
                    </div>
                  </button>

                  <button
                    onClick={() => setActiveTab("closing")}
                    className="cta-pastel-gradient flex items-center justify-between rounded-2xl p-4 text-left shadow-bento"
                  >
                    <div className="flex items-center gap-3">
                      <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/20 text-white">
                        <Lock className="h-5 w-5" strokeWidth={1.75} />
                      </span>
                      <div>
                        <p className="text-xs font-bold text-white">Hitung uang &amp; tutup shift</p>
                        <p className="text-[11px] text-white/85">
                          Hitung fisik laci &amp; kirim laporan selisih ke Pemilik
                        </p>
                      </div>
                    </div>
                  </button>
                </div>
              </motion.section>
            </>
          ) : (
            <motion.form
              onSubmit={(e) => void handleOpenShift(e)}
              variants={bentoCardVariants}
              className="bento-card grid grid-cols-1 gap-6 p-6 lg:col-span-12 lg:grid-cols-12"
            >
              <div className="space-y-4 lg:col-span-5">
                <div>
                  <h2 className="text-base font-bold text-ink-primary">Buka Shift Kasir Baru</h2>
                  <p className="mt-1 text-xs text-ink-secondary">
                    Input modal awal laci kas, verifikasi lokasi cabang, dan unggah swafoto absensi.
                  </p>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-ink-secondary">
                    Modal Awal Laci (Rp)
                  </label>
                  <input
                    type="number"
                    min={0}
                    aria-label="Modal Awal Laci (Rp)"
                    required
                    placeholder="Isi 0 jika laci kosong"
                    value={openAmount}
                    onChange={(e) => {
                      setOpenDenoms({});
                      setOpenAmount(e.target.value === "" ? "" : Math.max(0, Number(e.target.value)));
                    }}
                    className="h-12 w-full rounded-control border border-pastel-lavender bg-white px-4 text-base font-bold text-ink-primary tabular-nums focus:border-accent-violet focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={requestBrowserGps}
                    className={`flex h-11 items-center justify-center gap-2 rounded-control border text-xs font-semibold ${
                      gpsStatus === "verified"
                        ? "border-semantic-up/30 bg-semantic-upBg text-semantic-up"
                        : "border-pastel-lilac bg-white text-ink-secondary"
                    }`}
                  >
                    <MapPin className="h-4 w-4" strokeWidth={1.75} />
                    <span>
                      {gpsStatus === "locating"
                        ? "Mengambil GPS..."
                        : gpsStatus === "verified"
                        ? "GPS Terverifikasi"
                        : "Ambil Lokasi GPS"}
                    </span>
                  </button>

                  <label className="flex h-11 cursor-pointer items-center justify-center gap-2 rounded-control border border-pastel-lilac bg-white text-xs font-semibold text-ink-primary hover:border-pastel-lavender">
                    <Camera className="h-4 w-4 text-accent-violet" strokeWidth={1.75} />
                    <span className="truncate px-1">{openSelfie ?? "Selfie Check-In"}</span>
                    <input
                      type="file"
                      accept="image/*"
                      capture="user"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0] ?? null;
                        setOpenSelfieFile(f);
                        setOpenSelfie(f?.name ?? null);
                      }}
                    />
                  </label>
                </div>

                <button
                  type="submit"
                  disabled={busy}
                  className="cta-pastel-gradient flex h-12 w-full items-center justify-center gap-2 rounded-control text-sm font-bold shadow-bento disabled:opacity-55"
                >
                  <ShieldCheck className="h-4 w-4" strokeWidth={2} />
                  <span>
                    {busy ? "Membuka Register Shift..." : "Konfirmasi & Buka Register Shift"}
                  </span>
                </button>
              </div>

              <div className="lg:col-span-7">
                <DenominationCalculator
                  counts={openDenoms}
                  onChange={(nextCounts, total) => {
                    setOpenDenoms(nextCounts);
                    setOpenAmount(total);
                  }}
                />
              </div>
            </motion.form>
          )}
        </div>
      )}

      {/* TAB 2: PETTY CASH & CASH DROP */}
      {activeTab === "petty" && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <motion.form
            onSubmit={(e) => void handleAddCashLog(e)}
            variants={bentoCardVariants}
            className="bento-card space-y-4 p-6 lg:col-span-5"
          >
            <h2 className="text-sm font-bold text-ink-primary">Catat Mutasi Kas Laci</h2>

            <div className="grid grid-cols-3 gap-2">
              {[
                { id: "petty_cash_out" as const, label: "Kas Keluar", icon: ArrowDownCircle },
                { id: "cash_drop" as const, label: "Cash Drop", icon: Vault },
                { id: "cash_in" as const, label: "Kas Masuk", icon: ArrowUpCircle },
              ].map((t) => {
                const Icon = t.icon;
                const active = logType === t.id;
                return (
                  <button
                    type="button"
                    key={t.id}
                    onClick={() => setLogType(t.id)}
                    className={`flex flex-col items-center gap-1.5 rounded-tile border p-3 text-xs font-semibold transition ${
                      active
                        ? "border-accent-violet bg-pastel-lilac/60 text-accent-violet"
                        : "border-pastel-lilac bg-white/80 text-ink-secondary"
                    }`}
                  >
                    <Icon className="h-4 w-4" strokeWidth={1.75} />
                    <span>{t.label}</span>
                  </button>
                );
              })}
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-ink-secondary">
                Kategori Akuntansi (CoA)
              </label>
              {logType === "petty_cash_out" ? (
                <select
                  value={logCoa}
                  onChange={(e) => setLogCoa(e.target.value)}
                  className="h-11 w-full rounded-control border border-pastel-lilac bg-white px-3 text-xs font-medium text-ink-primary focus:border-accent-violet focus:outline-none"
                >
                  {PETTY_CASH_CATEGORIES.map((c) => (
                    <option key={c.coa} value={c.coa}>
                      [{c.coa}] {c.label}
                    </option>
                  ))}
                </select>
              ) : (
                <p className="flex h-11 items-center rounded-control border border-pastel-lilac bg-pastel-lilac/30 px-3 text-xs font-medium text-ink-secondary">
                  [{effectiveLogCoa}] {SYSTEM_CASH_LOG_LABELS[effectiveLogCoa]} (otomatis)
                </p>
              )}
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-ink-secondary">
                Nominal (Rp)
              </label>
              <input
                type="number"
                min={100}
                required
                value={logAmount || ""}
                onChange={(e) => setLogAmount(Number(e.target.value))}
                placeholder="Contoh: 35000"
                className="h-11 w-full rounded-control border border-pastel-lilac bg-white px-3.5 text-sm font-bold text-ink-primary tabular-nums focus:border-accent-violet focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-ink-secondary">
                Keterangan Wajib
              </label>
              <input
                type="text"
                required
                value={logNotes}
                onChange={(e) => setLogNotes(e.target.value)}
                placeholder="Contoh: Beli es batu / setor uang ke brankas"
                className="h-11 w-full rounded-control border border-pastel-lilac bg-white px-3.5 text-xs text-ink-primary focus:border-accent-violet focus:outline-none"
              />
            </div>

            <label className="flex h-11 cursor-pointer items-center justify-center gap-2 rounded-control border border-dashed border-pastel-lavender bg-pastel-lilac/30 text-xs font-semibold text-accent-violet">
              <Upload className="h-4 w-4" strokeWidth={1.75} />
              <span className="truncate px-2">
                {logReceipt ? `Bukti: ${logReceipt}` : "Unggah Foto Nota / Bukti"}
              </span>
              <input
                type="file"
                accept="image/*,application/pdf"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0] ?? null;
                  setLogReceiptFile(f);
                  setLogReceipt(f?.name ?? "");
                }}
              />
            </label>

            <button
              type="submit"
              disabled={status !== "open" || busy || waiting}
              className="cta-pastel-gradient flex h-11 w-full items-center justify-center rounded-control text-xs font-bold disabled:opacity-45"
            >
              {busy ? "Menyimpan..." : !demoMode && me?.role !== "owner" ? "Ajukan Mutasi ke Admin Utama" : "Simpan Mutasi Kas Laci"}
            </button>
          </motion.form>

          <motion.section variants={bentoCardVariants} className="bento-card p-6 lg:col-span-7">
            <h2 className="mb-4 text-sm font-bold text-ink-primary">
              Riwayat Mutasi Kas Shift Berjalan
            </h2>
            {cashRequests.length > 0 && (
              <div className="mb-4 rounded-control bg-pastel-lilac/50 p-3 text-xs text-ink-primary" aria-live="polite">
                <h3 className="mb-2 font-bold">Pengajuan kas terakhir</h3>
                {cashRequests.map((a) => (
                  <div key={a.id} className="flex flex-wrap justify-between gap-2 py-1">
                    <span className="tabular-nums">{a.label} · {formatIDR(Number(a.amount))}</span>
                    <strong>{{pending:"Menunggu", approved:"Disetujui", rejected:"Ditolak", expired:"Kedaluwarsa"}[a.status]}</strong>
                  </div>
                ))}
              </div>
            )}
            {cashLogs.length === 0 ? (
              <p className="rounded-2xl border border-dashed border-pastel-lavender/60 p-8 text-center text-xs text-ink-muted">
                Belum ada mutasi kas masuk/keluar pada shift ini.
              </p>
            ) : (
              <div className="max-h-[420px] space-y-3 overflow-y-auto pr-1">
                {cashLogs.map((l) => (
                  <div
                    key={l.id}
                    className="flex items-center justify-between gap-3 rounded-2xl border border-pastel-lilac bg-white/90 p-3.5"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="rounded-full bg-pastel-lilac px-2 py-0.5 font-mono text-[10px] font-semibold text-accent-violet">
                          {l.coaCode}
                        </span>
                        <span className="text-xs font-bold text-ink-primary">{l.notes}</span>
                      </div>
                      <p className="mt-1 text-[11px] text-ink-muted">
                        {l.categoryLabel} • {l.createdAt}
                        {l.receiptFileName ? ` • Lampiran: ${l.receiptFileName}` : ""}
                      </p>
                    </div>
                    <span
                      className={`shrink-0 text-sm font-bold tabular-nums ${
                        l.logType === "cash_in" ? "text-semantic-up" : "text-semantic-down"
                      }`}
                    >
                      {l.logType === "cash_in" ? "+" : "-"} {formatIDR(l.amount)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </motion.section>
        </div>
      )}

      {/* TAB 3: BLIND CLOSING SHIFT */}
      {activeTab === "closing" && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          {status === "closed" && lastClosingResult ? (
            <motion.section variants={bentoCardVariants} className="bento-card p-6 lg:col-span-12">
              <div className="flex flex-wrap items-center justify-between gap-4 border-b border-pastel-lilac pb-4">
                <div className="flex items-center gap-3">
                  <span
                    className={`flex h-12 w-12 items-center justify-center rounded-2xl ${
                      lastClosingResult.variance < 0
                        ? "bg-semantic-downBg text-semantic-down"
                        : "bg-semantic-upBg text-semantic-up"
                    }`}
                  >
                    {lastClosingResult.variance < 0 ? (
                      <AlertTriangle className="h-6 w-6" strokeWidth={1.75} />
                    ) : (
                      <CheckCircle2 className="h-6 w-6" strokeWidth={1.75} />
                    )}
                  </span>
                  <div>
                    <h2 className="text-lg font-bold text-ink-primary">
                      Rekap Blind Closing Shift Tersimpan
                    </h2>
                    <p className="text-xs text-ink-secondary">
                      Ditutup pada {lastClosingResult.closedAt} • Jurnal selisih otomatis terkirim ke Panel Pemilik
                    </p>
                  </div>
                </div>
                <div className="flex gap-2.5">
                  <button
                    onClick={() => window.print()}
                    className="flex h-10 items-center gap-2 rounded-control border border-pastel-lavender bg-white px-4 text-xs font-semibold text-ink-primary"
                  >
                    <Printer className="h-4 w-4 text-accent-violet" strokeWidth={1.75} />
                    <span>Cetak Rekap Shift</span>
                  </button>
                  <button
                    onClick={() => setActiveTab("status")}
                    className="cta-pastel-gradient flex h-10 items-center rounded-control px-4 text-xs font-semibold"
                  >
                    Buka Shift Baru
                  </button>
                </div>
              </div>

              <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-2xl border border-pastel-lilac bg-white/90 p-4">
                  <p className="text-[11px] text-ink-secondary">Ekspektasi Sistem</p>
                  <p className="mt-1 text-lg font-bold text-ink-primary tabular-nums">
                    {formatIDR(lastClosingResult.expectedCash)}
                  </p>
                </div>
                <div className="rounded-2xl border border-pastel-lilac bg-white/90 p-4">
                  <p className="text-[11px] text-ink-secondary">Uang Fisik Dihitung Kasir</p>
                  <p className="mt-1 text-lg font-bold text-ink-primary tabular-nums">
                    {formatIDR(lastClosingResult.actualCash)}
                  </p>
                </div>
                <div
                  className={`rounded-2xl border p-4 ${
                    lastClosingResult.variance < 0
                      ? "border-semantic-down/30 bg-semantic-downBg"
                      : "border-semantic-up/30 bg-semantic-upBg"
                  }`}
                >
                  <p className="text-[11px] font-semibold text-ink-secondary">
                    Selisih Kas (Cash Variance)
                  </p>
                  <p
                    className={`mt-1 text-lg font-bold tabular-nums ${
                      lastClosingResult.variance < 0 ? "text-semantic-down" : "text-semantic-up"
                    }`}
                  >
                    {lastClosingResult.variance >= 0 ? "+" : ""}
                    {formatIDR(lastClosingResult.variance)}
                  </p>
                </div>
                <div className="rounded-2xl border border-pastel-lilac bg-pastel-lilac/35 p-4">
                  <p className="text-[11px] text-ink-secondary">Rincian Penjualan Tunai</p>
                  <p className="mt-1 text-lg font-bold text-accent-violet tabular-nums">
                    {formatIDR(lastClosingResult.cashSales)}
                  </p>
                </div>
              </div>

              {/* Versi cetak thermal 58mm (hanya tampil saat window.print) */}
              <div id="thermal-receipt-print" className="hidden font-mono text-[11px] leading-snug print:block">
                <p className="text-center font-bold">REKAP TUTUP SHIFT</p>
                <p className="text-center">{outletName}</p>
                <p>Kasir: {cashierName}</p>
                <p>Tutup: {lastClosingResult.closedAt}</p>
                <p>--------------------------------</p>
                <p className="tabular-nums">Modal Awal : {formatIDR(lastClosingResult.openingCash)}</p>
                <p className="tabular-nums">Jual Tunai : {formatIDR(lastClosingResult.cashSales)}</p>
                <p className="tabular-nums">Kas Masuk  : {formatIDR(lastClosingResult.cashIn)}</p>
                <p className="tabular-nums">Kas Keluar : {formatIDR(lastClosingResult.cashOut)}</p>
                <p>--------------------------------</p>
                <p className="tabular-nums">Ekspektasi : {formatIDR(lastClosingResult.expectedCash)}</p>
                <p className="tabular-nums">Fisik      : {formatIDR(lastClosingResult.actualCash)}</p>
                <p className="tabular-nums font-bold">
                  Selisih    : {lastClosingResult.variance >= 0 ? "+" : ""}
                  {formatIDR(lastClosingResult.variance)}
                </p>
                {lastClosingResult.notes && <p>Catatan: {lastClosingResult.notes}</p>}
              </div>

              <div className="flex flex-wrap justify-end gap-2.5 border-t border-pastel-lilac pt-4">
                <button
                  type="button"
                  onClick={() => {
                    const summary = [
                      `*Rekap Tutup Shift — ${outletName}*`,
                      `Kasir: ${cashierName}`,
                      `Waktu Tutup: ${lastClosingResult.closedAt}`,
                      `Modal Awal: ${formatIDR(lastClosingResult.openingCash)}`,
                      `Penjualan Tunai: ${formatIDR(lastClosingResult.cashSales)}`,
                      `Kas Masuk: ${formatIDR(lastClosingResult.cashIn)}`,
                      `Kas Keluar / Cash Drop: ${formatIDR(lastClosingResult.cashOut)}`,
                      `Ekspektasi Sistem: ${formatIDR(lastClosingResult.expectedCash)}`,
                      `Kas Fisik Dilaporkan: ${formatIDR(lastClosingResult.actualCash)}`,
                      `Selisih Kas: ${lastClosingResult.variance >= 0 ? "+" : ""}${formatIDR(lastClosingResult.variance)}`,
                      ...(lastClosingResult.notes ? [`Catatan: ${lastClosingResult.notes}`] : []),
                    ].join("\n");
                    const ownerPhone = toWaPhone(ops?.outlet?.phone ?? "");
                    window.open(
                      ownerPhone
                        ? `https://wa.me/${ownerPhone}?text=${encodeURIComponent(summary)}`
                        : `https://wa.me/?text=${encodeURIComponent(summary)}`,
                      "_blank",
                      "noopener,noreferrer"
                    );
                  }}
                  className="inline-flex h-10 items-center gap-2 rounded-control border border-semantic-up/30 bg-semantic-upBg px-4 text-xs font-bold text-semantic-up transition hover:brightness-95"
                >
                  <MessageCircle className="h-4 w-4" strokeWidth={1.75} />
                  <span>Kirim Rekap ke WA Owner</span>
                </button>
              </div>
            </motion.section>
          ) : (
            <motion.form
              onSubmit={(e) => void handleFinalizeBlindClosing(e)}
              variants={bentoCardVariants}
              className="bento-card grid grid-cols-1 gap-6 p-6 lg:col-span-12 lg:grid-cols-12"
            >
              <div className="space-y-4 lg:col-span-5">
                <div className="rounded-2xl border border-pastel-peach bg-semantic-warnBg p-4">
                  <div className="flex items-start gap-2.5">
                    <EyeOff className="mt-0.5 h-4 w-4 shrink-0 text-semantic-warn" strokeWidth={2} />
                    <p className="text-xs leading-relaxed text-semantic-warn">
                      <strong>Sebelum menutup shift</strong>, hitung semua uang tunai di laci dan periksa kembali jumlahnya. Selisih akan muncul setelah shift ditutup.
                    </p>
                  </div>
                </div>

                <Term name="Selisih kas" />
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-ink-secondary">
                    Total Uang Tunai Fisik di Laci (Rp)
                  </label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={closingCashInput}
                    onChange={(e) => {
                      setClosingDenoms({});
                      setClosingCashInput(e.target.value);
                    }}
                    placeholder="Gunakan kalkulator pecahan atau ketik total"
                    className="h-12 w-full rounded-control border border-pastel-lavender bg-white px-4 text-base font-bold text-ink-primary tabular-nums focus:border-accent-violet focus:outline-none"
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-ink-secondary">
                    Catatan Penutupan Shift (Opsional)
                  </label>
                  <textarea
                    rows={3}
                    value={closingNotes}
                    onChange={(e) => setClosingNotes(e.target.value)}
                    placeholder="Misal: Uang receh Rp1.000 disisakan untuk shift pagi..."
                    className="w-full rounded-control border border-pastel-lilac bg-white p-3 text-xs text-ink-primary focus:border-accent-violet focus:outline-none"
                  />
                </div>

                {errorNotice}
                <button
                  type="submit"
                  disabled={status !== "open" || busy || waiting}
                  className="cta-pastel-gradient flex h-12 w-full items-center justify-center gap-2 rounded-control text-sm font-bold shadow-bento disabled:opacity-45"
                >
                  <Lock className="h-4 w-4" strokeWidth={2} />
                  <span>
                    {busy ? "Memfinalisasi Shift..." : "Finalisasi & Kunci Shift Sekarang"}
                  </span>
                </button>
              </div>

              <div className="lg:col-span-7">
                <DenominationCalculator
                  counts={closingDenoms}
                  onChange={(nextCounts, total) => {
                    setClosingDenoms(nextCounts);
                    setClosingCashInput(Object.keys(nextCounts).length > 0 ? String(total) : "");
                  }}
                />
              </div>
            </motion.form>
          )}
        </div>
      )}
    </motion.div>
  );
}
