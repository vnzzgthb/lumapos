'use client';

import { useBankAccount, useQrisAccount } from "@/hooks/useQrisAccount";
import { useMemo, useState } from "react";
import Decimal from "decimal.js";
import { AnimatePresence, motion } from "framer-motion";
import {
  CreditCard,
  AlertTriangle,
  CheckCircle2,
  MessageCircle,
  Banknote,
  X,
  AlertCircle,
} from "lucide-react";
import { useOperationsStore, type CustomerReceivable } from "@/stores/useOperationsStore";
import { lumaposApi } from "@/lib/api/client";
import { usePosLiveData } from "@/hooks/usePosLiveData";
import { formatIDR } from "@/lib/utils";
import { bentoCardVariants, bentoContainerVariants, modalVariants } from "@/lib/motion/presets";

const wibTodayStr = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date());

const toWaPhone = (raw: string) => {
  const digits = raw.replace(/\D/g, "");
  return digits.startsWith("0") ? `62${digits.slice(1)}` : digits;
};

const remainingOf = (ar: CustomerReceivable) =>
  Decimal.max(0, new Decimal(ar.originalAmount).minus(ar.paidAmount)).toNumber();

export default function PosReceivablesPage() {
  const { demoMode, ops, invalidatePos } = usePosLiveData();
  const { account: qrisAccount, field: qrisField, message: qrisMessage } = useQrisAccount(ops?.financialAccounts);
  const { account: bankAccount, field: bankField, message: bankMessage } = useBankAccount(ops?.financialAccounts);
  const demoStore = useOperationsStore();

  const [payTarget, setPayTarget] = useState<CustomerReceivable | null>(null);
  const [payAmount, setPayAmount] = useState<number>(0);
  const [payMethod, setPayMethod] = useState<"cash" | "qris" | "bank_transfer">("cash");
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const receivables: CustomerReceivable[] = useMemo(() => {
    if (demoMode) return demoStore.receivables;
    const todayStr = wibTodayStr();
    return (ops?.receivables ?? []).map((r) => {
      const orig = Number(r.original_amount);
      const paid = Number(r.paid_amount);
      const rem = Decimal.max(0, new Decimal(r.original_amount).minus(r.paid_amount)).toNumber();
      const dueStr = String(r.due_date).slice(0, 10);
      return {
        id: r.id,
        customerName: r.customer_name,
        phoneWa: r.phone_wa,
        invoiceNumber: r.invoice_number,
        creditLimit: Number(r.credit_limit),
        originalAmount: orig,
        paidAmount: paid,
        dueDate: dueStr,
        isOverdue: rem > 0 && (r.status === "overdue" || dueStr < todayStr),
        paymentHistory: [],
      };
    });
  }, [demoMode, demoStore.receivables, ops?.receivables]);

  const totalOutstanding = receivables
    .reduce((sum, r) => sum.plus(remainingOf(r)), new Decimal(0))
    .toNumber();
  const overdueCount = receivables.filter(
    (r) => r.isOverdue && r.originalAmount > r.paidAmount
  ).length;

  const handlePaySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payTarget || payAmount <= 0) return;
    setErrorMsg(null);
    if (new Decimal(payAmount).gt(remainingOf(payTarget))) {
      setErrorMsg(`Nominal melebihi sisa kasbon (${formatIDR(remainingOf(payTarget))}).`);
      return;
    }

    if (demoMode) {
      demoStore.recordReceivablePayment(payTarget.id, payAmount, payMethod);
      setPayTarget(null);
      setPayAmount(0);
      return;
    }

    const accounts = ops?.financialAccounts ?? [];
    const targetAccount = accounts.find((a) =>
      payMethod === "cash"
        ? a.account_type === "cash_drawer" && a.coa_code === "1101"
        : payMethod === "qris"
        ? a.id === qrisAccount?.id
        : a.id === bankAccount?.id
    );

    if (!targetAccount) {
      if (payMethod === "qris") return setErrorMsg(qrisMessage);
      if (payMethod === "bank_transfer") return setErrorMsg(bankMessage);
      setErrorMsg("Cabang ini belum punya Kas Laci aktif. Minta pemilik menambahkannya di menu Keuangan.");
      return;
    }

    setBusy(true);
    try {
      await lumaposApi.mutatePosOperations({
        action: "settle_ar",
        paymentMethod: payMethod,
        ledgerId: payTarget.id,
        financialAccountId: targetAccount.id,
        amount: payAmount,
        shiftId: ops?.activeShift?.id ?? null,
      });
      invalidatePos();
      setPayTarget(null);
      setPayAmount(0);
    } catch (err) {
      setErrorMsg((err as Error).message || "Gagal mencatat pembayaran cicilan.");
    } finally {
      setBusy(false);
    }
  };

  const openWaReminder = (ar: CustomerReceivable, remaining: number) => {
    const waPhone = toWaPhone(ar.phoneWa);
    if (waPhone.length < 9) return;
    const text = encodeURIComponent(
      `Halo ${ar.customerName}, kami mengingatkan tagihan faktur ${ar.invoiceNumber} dengan sisa kasbon sebesar ${formatIDR(
        remaining
      )} (Jatuh tempo: ${ar.dueDate}). Terima kasih.`
    );
    window.open(`https://wa.me/${waPhone}?text=${text}`, "_blank", "noopener,noreferrer");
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
            Kasbon &amp; Cicilan Piutang Pelanggan
          </h1>
          <p className="text-xs text-ink-secondary">
            Terima pembayaran cicilan kasbon di kasir (otomatis menjurnal Dr Kas/Bank, Cr 1105 Piutang Usaha)
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <div className="rounded-2xl border border-pastel-lilac bg-white/90 px-4 py-2 text-right">
            <p className="text-[10px] font-semibold text-ink-muted">Total Piutang Berjalan</p>
            <p className="text-sm font-bold text-ink-primary tabular-nums">
              {formatIDR(totalOutstanding)}
            </p>
          </div>
          {overdueCount > 0 && (
            <div className="rounded-2xl border border-semantic-down/25 bg-semantic-downBg px-4 py-2 text-right">
              <p className="text-[10px] font-semibold text-semantic-down">Lewat Jatuh Tempo</p>
              <p className="text-sm font-bold text-semantic-down tabular-nums">
                {overdueCount} Pelanggan
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Receivables List */}
      {receivables.length === 0 ? (
        <div className="bento-card p-10 text-center text-xs text-ink-muted">
          Belum ada catatan piutang kasbon pelanggan pada cabang ini.
        </div>
      ) : (
        <div className="grid max-h-[calc(100vh-230px)] grid-cols-1 gap-4 overflow-y-auto pr-1 lg:grid-cols-2">
          {receivables.map((ar) => {
            const remaining = remainingOf(ar);
            const isPaid = remaining === 0;
            const canWa = toWaPhone(ar.phoneWa).length >= 9;
            const pctPaid =
              ar.originalAmount > 0
                ? Math.min(100, Math.round((ar.paidAmount / ar.originalAmount) * 100))
                : 100;

            return (
              <motion.div
                key={ar.id}
                variants={bentoCardVariants}
                className="bento-card flex flex-col justify-between gap-4 p-5"
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h2 className="text-sm font-bold text-ink-primary">{ar.customerName}</h2>
                      <p className="mt-0.5 font-mono text-[11px] text-ink-muted">
                        {ar.invoiceNumber} • Jatuh Tempo: {ar.dueDate}
                      </p>
                    </div>
                    {isPaid ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-semantic-upBg px-2.5 py-1 text-[10px] font-bold text-semantic-up">
                        <CheckCircle2 className="h-3 w-3" strokeWidth={2} />
                        Lunas
                      </span>
                    ) : ar.isOverdue ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-semantic-downBg px-2.5 py-1 text-[10px] font-bold text-semantic-down">
                        <AlertTriangle className="h-3 w-3" strokeWidth={2} />
                        Jatuh Tempo
                      </span>
                    ) : (
                      <span className="rounded-full bg-pastel-lilac px-2.5 py-1 text-[10px] font-bold text-accent-violet">
                        Aktif
                      </span>
                    )}
                  </div>

                  {/* Progress Bar Pembayaran */}
                  <div className="mt-4">
                    <div className="mb-1.5 flex justify-between text-xs tabular-nums">
                      <span className="text-ink-secondary">
                        Terbayar: <strong className="text-ink-primary">{formatIDR(ar.paidAmount)}</strong>
                      </span>
                      <span className="font-bold text-accent-violet">
                        Sisa: {formatIDR(remaining)}
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-pastel-lilac">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-[#7C5CBF] to-[#C8A8E9] transition-all duration-300"
                        style={{ width: `${pctPaid}%` }}
                      />
                    </div>
                    <p className="mt-1.5 text-[11px] text-ink-muted tabular-nums">
                      Total Awal: {formatIDR(ar.originalAmount)} • Limit Kredit: {formatIDR(ar.creditLimit)}
                    </p>
                  </div>

                  {ar.paymentHistory.length > 0 && (
                    <div className="mt-3 rounded-xl bg-pastel-lilac/35 p-2.5 text-[11px] text-ink-secondary">
                      Cicilan terakhir: <strong>{formatIDR(ar.paymentHistory[0].amount)}</strong> ({ar.paymentHistory[0].method.toUpperCase()}) • {ar.paymentHistory[0].date}
                    </div>
                  )}
                </div>

                {!isPaid && (
                  <div className="flex items-center gap-2.5 border-t border-pastel-lilac pt-3.5">
                    <button
                      onClick={() => openWaReminder(ar, remaining)}
                      disabled={!canWa}
                      title={canWa ? "Kirim pengingat via WhatsApp" : "Nomor WhatsApp pelanggan belum diisi"}
                      className="flex h-10 items-center justify-center gap-1.5 rounded-control border border-pastel-lilac bg-white px-3.5 text-xs font-semibold text-semantic-up hover:bg-semantic-upBg disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      <MessageCircle className="h-4 w-4" strokeWidth={1.75} />
                      <span>Tagih WA</span>
                    </button>
                    <button
                      onClick={() => {
                        setErrorMsg(null);
                        setPayTarget(ar);
                        setPayAmount(remaining);
                      }}
                      className="cta-pastel-gradient flex h-10 flex-1 items-center justify-center gap-1.5 rounded-control text-xs font-bold"
                    >
                      <Banknote className="h-4 w-4" strokeWidth={1.75} />
                      <span>Terima Pembayaran Cicilan</span>
                    </button>
                  </div>
                )}
              </motion.div>
            );
          })}
        </div>
      )}

      {/* Modal Terima Cicilan */}
      <AnimatePresence>
        {payTarget && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-ink-primary/25 p-4 backdrop-blur-sm"
          >
            <motion.form
              onSubmit={(e) => void handlePaySubmit(e)}
              variants={modalVariants}
              initial="hidden"
              animate="visible"
              exit="exit"
              className="glass-app-shell w-full max-w-md space-y-4 p-6"
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <CreditCard className="h-5 w-5 text-accent-violet" strokeWidth={1.75} />
                  <div>
                    <h2 className="text-base font-bold text-ink-primary">Terima Cicilan Kasbon</h2>
                    <p className="text-xs text-ink-secondary">{payTarget.customerName}</p>
                  </div>
                </div>
                <button aria-label="Tutup pembayaran kasbon"
                  type="button"
                  onClick={() => {
                    setPayTarget(null);
                    setErrorMsg(null);
                  }}
                  className="flex h-10 w-10 items-center justify-center rounded-full bg-white text-ink-secondary"
                >
                  <X className="h-4 w-4" strokeWidth={1.75} />
                </button>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-ink-secondary">
                  Nominal Pembayaran (Maks: {formatIDR(remainingOf(payTarget))})
                </label>
                <input
                  type="number"
                  min={0.01}
                  step="any"
                  max={remainingOf(payTarget)}
                  required
                  value={payAmount || ""}
                  onChange={(e) => setPayAmount(Number(e.target.value))}
                  className="h-12 w-full rounded-control border border-pastel-lavender bg-white px-4 text-base font-bold text-ink-primary tabular-nums focus:border-accent-violet focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-ink-secondary">
                  Metode Penerimaan
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { id: "cash" as const, label: "Tunai Laci" },
                    { id: "qris" as const, label: "QRIS" },
                    { id: "bank_transfer" as const, label: "Transfer Bank" },
                  ].map((m) => (
                    <button
                      type="button"
                      key={m.id}
                      onClick={() => setPayMethod(m.id)}
                      className={`h-10 rounded-control border text-xs font-semibold transition ${
                        payMethod === m.id
                          ? "border-accent-violet bg-pastel-lilac text-accent-violet"
                          : "border-pastel-lilac bg-white text-ink-secondary"
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>

              {!demoMode && payMethod === "qris" && qrisField}
              {!demoMode && payMethod === "bank_transfer" && bankField}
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
                {busy ? "Menyimpan..." : "Simpan Pembayaran & Perbarui Piutang"}
              </button>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
