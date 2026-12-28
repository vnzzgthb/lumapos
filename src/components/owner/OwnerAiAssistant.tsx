'use client';

import { useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import {
  Sparkles,
  X,
  Send,
  ShieldCheck,
  AlertTriangle,
  MessageCircle,
  Loader2,
} from "lucide-react";
import { modalVariants } from "@/lib/motion/presets";
import { useOwnerFilterStore } from "@/hooks/useOwnerLiveData";

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
}

interface DiagnosticsSummary {
  issuesCount: number;
  unbalancedJournals: number;
  negativeStockCount: number;
  lowStockCount: number;
  overdueShiftsCount: number;
  shortageShiftsCount: number;
  pendingApprovals: number;
  netSales30d: number;
  totalCashBalance: number;
}

const QUICK_PROMPTS = [
  "Audit kesehatan data usaha saya",
  "Cek hitungan omzet, kas & jurnal",
  "Cek stok minus & kritis",
  "Cek shift & selisih kasir",
];

export function OwnerAiAssistant({ demoMode, open, setOpen }: {
  demoMode: boolean;
  open: boolean;
  setOpen: (value: boolean) => void;
}) {
  const pathname = usePathname();
  const { selectedOutletId } = useOwnerFilterStore();
  const scrollRef = useRef<HTMLDivElement>(null);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [aiMode, setAiMode] = useState<"idle" | "gemini" | "local">("idle");
  const [fallbackReason, setFallbackReason] = useState<string | null>(null);
  const [diagnostics, setDiagnostics] = useState<DiagnosticsSummary | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: "welcome",
      role: "assistant",
      content:
        "Halo! Saya Asisten Audit LumaPOS. Saya dapat memeriksa keseimbangan jurnal, stok minus, selisih shift kasir, verifikasi hitungan omzet/kas, serta menjawab panduan penggunaan.",
    },
  ]);

  const adminWa = (process.env.NEXT_PUBLIC_ADMIN_WHATSAPP ?? "").replace(/\D/g, "");

  const sendMessage = async (text: string) => {
    const clean = text.trim();
    if (!clean || busy) return;

    const userMsg: ChatMessage = { id: `u-${Date.now()}`, role: "user", content: clean };
    // Hanya kirim riwayat percakapan nyata (tanpa pesan welcome statis & tanpa menduplikasi userMsg yang dikirim di `message`)
    const priorTurns = messages
      .filter((m) => m.id !== "welcome")
      .slice(-6)
      .map((m) => ({ role: m.role, content: m.content }));
    setMessages((prev) => [...prev, userMsg]);
    setInput("");

    if (demoMode) {
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: "assistant",
          content:
            "Asisten Audit live terhubung langsung ke PostgreSQL pada mode produksi. Di mode simulasi lokal, silakan nonaktifkan DEMO_PREVIEW untuk menjalankan audit database.",
        },
      ]);
      return;
    }

    setBusy(true);
    try {
      const res = await fetch("/api/owner/assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: clean,
          outletId: selectedOutletId || undefined,
          history: priorTurns,
        }),
      });
      const json = (await res.json()) as {
        data?: {
          mode: "gemini" | "local";
          fallbackReason?: string | null;
          reply: string;
          diagnostics: DiagnosticsSummary;
        };
        error?: string;
      };
      if (!res.ok || !json.data) {
        throw new Error(json.error || "Gagal menghubungi asisten audit.");
      }
      setAiMode(json.data.mode);
      setFallbackReason(json.data.fallbackReason ?? null);
      setDiagnostics(json.data.diagnostics);
      setMessages((prev) => [
        ...prev,
        { id: `a-${Date.now()}`, role: "assistant", content: json.data!.reply },
      ]);
      setTimeout(() => {
        scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
      }, 60);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: "assistant",
          content: `Gagal menjalankan inspeksi: ${(err as Error).message}`,
        },
      ]);
    } finally {
      setBusy(false);
    }
  };

  const bugReportHref = adminWa
    ? `https://wa.me/${adminWa}?text=${encodeURIComponent(
        `Halo Admin LumaPOS, saya ingin melaporkan kendala di halaman ${pathname}.${
          diagnostics
            ? ` [Audit: ${diagnostics.issuesCount} temuan, Jurnal tak seimbang: ${diagnostics.unbalancedJournals}, Stok minus: ${diagnostics.negativeStockCount}, Shift tekor: ${diagnostics.shortageShiftsCount}]`
            : ""
        }`
      )}`
    : null;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-label={open ? "Tutup Asisten Audit AI" : "Buka Asisten Audit AI"}
        className="cta-pastel-gradient fixed bottom-5 right-5 z-30 hidden md:inline-flex h-12 items-center justify-center gap-2 rounded-full w-12 sm:w-auto sm:px-4 text-xs font-bold shadow-shell transition hover:brightness-105"
      >
        <Sparkles className="h-4 w-4" strokeWidth={2} />
        <span className="hidden sm:inline">Asisten AI</span>
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            variants={modalVariants}
            initial="hidden"
            animate="visible"
            exit="exit"
            className="glass-app-shell fixed bottom-20 right-4 z-50 flex h-[520px] max-h-[calc(100dvh-6rem)] w-[calc(100vw-2rem)] max-w-sm flex-col overflow-hidden border border-pastel-lavender/80 shadow-shell sm:right-5"
          >
            {/* Header */}
            <div className="flex items-center justify-between border-b border-white/70 bg-white/75 px-4 py-3">
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-pastel-lilac text-accent-violet">
                  <Sparkles className="h-4 w-4" strokeWidth={1.75} />
                </span>
                <div>
                  <p className="text-xs font-bold text-ink-primary">Asisten Audit LumaPOS</p>
                  <p className="text-[10px] font-semibold text-ink-secondary">
                    {demoMode
                      ? "Mode Simulasi (Demo Preview)"
                      : aiMode === "gemini"
                      ? "Gemini AI Live + Audit PostgreSQL"
                      : aiMode === "local" && fallbackReason
                      ? `Mode Lokal (${fallbackReason})`
                      : aiMode === "local"
                      ? "Mode Audit Lokal PostgreSQL (Read-Only)"
                      : "Siap Audit PostgreSQL + Asisten AI"}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="flex h-7 w-7 items-center justify-center rounded-full bg-white text-ink-secondary hover:text-ink-primary"
              >
                <X className="h-4 w-4" strokeWidth={1.75} />
              </button>
            </div>

            {/* Live Health Strip */}
            {diagnostics && (
              <div
                className={`flex items-center justify-between border-b border-white/60 px-4 py-2 text-[10px] font-bold tabular-nums ${
                  diagnostics.issuesCount === 0
                    ? "bg-semantic-upBg text-semantic-up"
                    : "bg-semantic-warnBg text-semantic-warn"
                }`}
              >
                <span className="inline-flex items-center gap-1.5">
                  {diagnostics.issuesCount === 0 ? (
                    <ShieldCheck className="h-3.5 w-3.5" strokeWidth={2} />
                  ) : (
                    <AlertTriangle className="h-3.5 w-3.5" strokeWidth={2} />
                  )}
                  {diagnostics.issuesCount === 0
                    ? "Jurnal, Stok & Shift Sehat"
                    : `${diagnostics.issuesCount} Temuan Perlu Dicek`}
                </span>
                <span>
                  Jurnal: {diagnostics.unbalancedJournals === 0 ? "OK" : diagnostics.unbalancedJournals} •
                  Stok (-): {diagnostics.negativeStockCount}
                </span>
              </div>
            )}

            {/* Quick Prompt Chips */}
            <div className="flex gap-1.5 overflow-x-auto border-b border-white/60 bg-white/45 px-3 py-2">
              {QUICK_PROMPTS.map((q) => (
                <button
                  key={q}
                  type="button"
                  disabled={busy}
                  onClick={() => void sendMessage(q)}
                  className="shrink-0 rounded-full border border-pastel-lilac bg-white px-2.5 py-1 text-[10px] font-semibold text-accent-violet transition hover:bg-pastel-lilac/45 disabled:opacity-50"
                >
                  {q}
                </button>
              ))}
            </div>

            {/* Messages */}
            <div ref={scrollRef} className="scroll-panel flex-1 space-y-2.5 overflow-y-auto overscroll-contain p-3.5">
              {messages.map((m) => (
                <div
                  key={m.id}
                  className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}
                >
                  <div
                    className={`max-w-[88%] whitespace-pre-line rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed tabular-nums ${
                      m.role === "user"
                        ? "bg-accent-violet text-white"
                        : "border border-pastel-lilac bg-white/90 text-ink-primary"
                    }`}
                  >
                    {m.content}
                  </div>
                </div>
              ))}
              {busy && (
                <div className="flex items-center gap-2 text-xs text-ink-secondary">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-accent-violet" strokeWidth={2} />
                  <span>Mengaudit database usaha Anda...</span>
                </div>
              )}
            </div>

            {/* Input + Bug Report Footer */}
            <div className="border-t border-white/70 bg-white/80 p-3">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void sendMessage(input);
                }}
                className="flex items-center gap-2"
              >
                <input
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder="Tanya hitungan, stok, shift, atau bug..."
                  className="h-9 flex-1 rounded-full border border-pastel-lilac bg-white px-3.5 text-xs text-ink-primary focus:border-accent-violet focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={busy || !input.trim()}
                  aria-label="Kirim pertanyaan"
                  className="cta-pastel-gradient flex h-9 w-9 shrink-0 items-center justify-center rounded-full disabled:opacity-50"
                >
                  <Send className="h-3.5 w-3.5" strokeWidth={2} />
                </button>
              </form>
              {bugReportHref && (
                <a
                  href={bugReportHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-2 inline-flex w-full items-center justify-center gap-1.5 text-[10px] font-bold text-semantic-up hover:underline"
                >
                  <MessageCircle className="h-3 w-3" strokeWidth={2} />
                  <span>Temukan bug? Kirim laporan + hasil audit ke WA Admin</span>
                </a>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
