'use client';
import Image from "next/image";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import Decimal from "decimal.js";
import { motion } from "framer-motion";
import {
  AlertCircle,
  ArrowRight,
  Building2,
  Landmark,
  Layers,
  ShieldCheck,
  Store,
  UtensilsCrossed,
  Wallet,
  Warehouse,
  Wrench,
} from "lucide-react";
import { Term } from "@/components/owner/Beginner";
import { SILKY_EASE } from "@/lib/motion/presets";
import { cn, formatIDR } from "@/lib/utils";

type BusinessType = "retail" | "fnb" | "service" | "wholesale" | "hybrid";
type TaxEntityType = "individual" | "corporate";
type CostingMethod = "moving_average" | "fifo";

interface ActiveUser {
  userId: string;
  email: string;
  fullName: string;
}

const BUSINESS_TYPE_OPTIONS: {
  value: BusinessType;
  label: string;
  Icon: typeof Store;
}[] = [
  { value: "retail", label: "Ritel", Icon: Store },
  { value: "fnb", label: "Kuliner", Icon: UtensilsCrossed },
  { value: "service", label: "Jasa", Icon: Wrench },
  { value: "wholesale", label: "Grosir", Icon: Warehouse },
  { value: "hybrid", label: "Campuran", Icon: Layers },
];

const templates: Record<BusinessType, string> = {
  retail: "Ritel untuk penjualan satuan, seperti toko kelontong. Siapkan harga dan jumlah barang.",
  fnb: "Kuliner untuk pesanan makanan dan minuman. Anda bisa menambahkan resep bahan setelah masuk.",
  service: "Jasa untuk layanan seperti potong rambut. Pilih tipe Jasa saat menambah layanan agar tidak perlu mengisi stok.",
  wholesale: "Grosir untuk penjualan dalam jumlah besar. Atur harga bertingkat pada produk setelah masuk.",
  hybrid: "Campuran mengaktifkan semua jenis penjualan. Pilih ini jika menjual barang sekaligus jasa.",
};
const stages = ["Profil usaha", "Cabang pertama", "Uang awal"];

const inputClassName =
  "h-11 w-full rounded-control border border-pastel-lavender/70 bg-white/90 px-3.5 text-sm text-ink-primary placeholder:text-ink-muted transition focus:border-accent-violet focus:outline-none focus:ring-2 focus:ring-accent-violet/20";

function safeAmount(raw: string): Decimal {
  const trimmed = raw.trim();
  if (!trimmed) return new Decimal(0);
  try {
    const val = new Decimal(trimmed);
    return val.isFinite() && !val.isNegative() ? val : new Decimal(0);
  } catch {
    return new Decimal(0);
  }
}

export default function OnboardingPage() {
  const [stage, setStage] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  function goTo(next: number) {
    setStage(next);
    setErrorText(null);
    requestAnimationFrame(() => heading.current?.focus());
  }
  const [user, setUser] = useState<ActiveUser | null>(null);
  const [businessName, setBusinessName] = useState("");
  const [businessType, setBusinessType] = useState<BusinessType>("hybrid");
  const [taxEntityType, setTaxEntityType] = useState<TaxEntityType>("individual");
  const [costingMethod, setCostingMethod] = useState<CostingMethod>("moving_average");
  const [outletName, setOutletName] = useState("Cabang Pusat");
  const [outletCode, setOutletCode] = useState("CBG1");
  const [taxRate, setTaxRate] = useState("0");
  const [initialCash, setInitialCash] = useState("0");
  const [initialBank, setInitialBank] = useState("0");
  const [submitting, setSubmitting] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetch("/api/auth/me")
      .then((res) => (res.ok ? res.json() : null))
      .then((json: { data?: ActiveUser & { businessId?: string | null; role?: string; isPlatformAdmin?: boolean } } | null) => {
        if (!active || !json?.data) return;
        if (json.data.isPlatformAdmin && !json.data.businessId) {
          window.location.replace("/superadmin");
          return;
        }
        if (json.data.businessId) {
          const dest =
            json.data.role === "warehouse_staff"
              ? "/owner/inventory"
              : json.data.role === "owner" || json.data.role === "co_owner_finance"
              ? "/owner"
              : "/pos";
          window.location.replace(dest);
          return;
        }
        setUser(json.data);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const totalCapital = useMemo(
    () => safeAmount(initialCash).plus(safeAmount(initialBank)),
    [initialCash, initialBank]
  );

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (submitting) return;
    if (stage === 0 && businessName.trim().length < 2) return setErrorText("Isi nama usaha dengan minimal dua karakter.");
    if (stage === 1 && outletName.trim().length < 2) return setErrorText("Isi nama cabang dengan minimal dua karakter.");
    if (stage < 2) return goTo(stage + 1);
    setErrorText(null);
    setSubmitting(true);

    try {
      const res = await fetch("/api/onboarding", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          businessName: businessName.trim(),
          businessType,
          taxEntityType,
          costingMethod,
          outletName: outletName.trim(),
          outletCode: outletCode.trim().toUpperCase(),
          taxRate: taxRate.trim() || "0",
          initialCash: initialCash.trim() || "0",
          initialBank: initialBank.trim() || "0",
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        setErrorText(res.status === 409 ? "Usaha sudah dibuat. Muat ulang halaman untuk masuk."
          : res.status >= 500 ? "Usaha belum bisa disiapkan. Periksa koneksi dan coba lagi."
          : json.error || "Periksa kembali isian usaha Anda.");
        setSubmitting(false);
        return;
      }
      // Full navigation ensures middleware receives the freshly issued HttpOnly session cookie.
      window.location.assign("/owner");
    } catch {
      setErrorText("Koneksi ke server gagal. Periksa jaringan lalu coba lagi.");
      setSubmitting(false);
    }
  };

  return (
    <main className="flex min-h-screen items-center justify-center p-2 sm:p-8">
      <motion.div
        initial={{ opacity: 0, y: 12, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.36, ease: SILKY_EASE }}
        className="glass-app-shell w-full min-w-0 max-w-2xl p-4 sm:p-9"
      >
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-pastel-lilac text-accent-violet">
              <Image src="/icon.svg" width={36} height={36} alt="LumaPOS" />
            </div>
            <div>
              <h1 className="text-xl font-bold tracking-tight text-ink-primary">LumaPOS</h1>
              <p className="text-xs font-medium text-ink-secondary">
                Siapkan usaha Anda
              </p>
            </div>
          </div>
          {user && (
            <span className="max-w-full break-all rounded-full border border-pastel-lilac bg-white/85 px-3 py-1 text-xs font-medium text-ink-secondary">
              {user.email}
            </span>
          )}
        </div>

        <div className="mb-6">
          <p className="mb-2 text-xs font-semibold text-ink-secondary tabular-nums">Langkah {stage + 1} dari 3</p>
          <ol aria-label="Persiapan usaha" className="mb-4 grid grid-cols-3 gap-2 text-xs font-semibold">
            {stages.map((name, i) => (
              <li key={name} aria-current={i === stage ? "step" : undefined}
                className={cn("border-t-4 pt-1.5 transition-colors", i <= stage ? "border-accent-violet text-ink-primary" : "border-pastel-lilac text-ink-secondary")}>
                {i < stage ? (
                  <button type="button" disabled={submitting} className="min-h-10 text-left underline underline-offset-4"
                    aria-label={"Ubah " + name} onClick={() => goTo(i)}>{name}</button>
                ) : <span className="flex min-h-10 items-center">{name}</span>}
              </li>
            ))}
          </ol>
          <h2 ref={heading} tabIndex={-1} aria-live="polite" className="text-2xl font-bold tracking-tight text-ink-primary">
            {stages[stage]}
          </h2>
          <p className="mt-1.5 text-sm leading-relaxed text-ink-secondary">
            {["Pilih jenis usaha untuk menyiapkan cara berjualan di kasir.",
              "Satu toko cukup memakai Cabang Pusat. Kode singkat membantu membedakan cabang.",
              "Masukkan uang usaha yang sudah ada. Jika belum ada, biarkan nol."][stage]}
          </p>
        </div>

        <form onSubmit={handleSubmit} className="setup-form space-y-5">
          {stage === 0 && (
          <section key="profile" className="bento-card space-y-4 p-5">
            <div className="flex items-center gap-2 text-sm font-semibold text-ink-primary">
              <Building2 className="h-4 w-4 text-accent-violet" strokeWidth={1.75} />
              <span>Nama dan jenis usaha</span>
            </div>

            <div>
              <label htmlFor="businessName" className="mb-1.5 block text-xs font-semibold text-ink-secondary">
                Nama Usaha
              </label>
              <input
                id="businessName"
                name="businessName"
                type="text"
                required
                minLength={2}
                maxLength={120}
                value={businessName}
                onChange={(e) => setBusinessName(e.target.value)}
                placeholder="Contoh: Kopi Pastel Nusantara"
                className={inputClassName}
              />
            </div>

            <div>
              <span className="mb-1.5 block text-xs font-semibold text-ink-secondary">
                Pilih template usaha
              </span>
              <div role="group" aria-label="Jenis usaha" className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                {BUSINESS_TYPE_OPTIONS.map(({ value, label, Icon }) => {
                  const active = businessType === value;
                  return (
                    <motion.button
                      key={value}
                      type="button"
                      whileTap={{ scale: 0.97 }}
                      aria-pressed={active}
                      onClick={() => setBusinessType(value)}
                      className={cn(
                        "flex flex-col items-center justify-center gap-1.5 rounded-control border px-2 py-2.5 text-xs font-semibold transition max-sm:last:col-span-2",
                        active
                          ? "border-accent-violet bg-pastel-lilac/80 text-accent-violet shadow-bento"
                          : "border-pastel-lilac bg-white/80 text-ink-secondary hover:border-pastel-lavender hover:text-ink-primary"
                      )}
                    >
                      <Icon className="h-4 w-4" strokeWidth={1.75} />
                      <span>{label}</span>
                    </motion.button>
                  );
                })}
              </div>
            </div>

            <p aria-live="polite" className="rounded-xl bg-pastel-lilac/60 p-3 text-xs leading-relaxed text-ink-primary">{templates[businessType]}</p>
            <details>
              <summary className="cursor-pointer py-2 text-sm font-semibold">Pengaturan usaha · {taxEntityType === "individual" ? "Pribadi" : "Badan"} · {costingMethod === "fifo" ? "FIFO" : "Rata-rata"}</summary>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <span className="mb-1.5 block text-xs font-semibold text-ink-secondary">
                  Bentuk usaha
                </span>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      { value: "individual", label: "Orang Pribadi" },
                      { value: "corporate", label: "Badan (CV/PT)" },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      aria-pressed={taxEntityType === opt.value}
                      onClick={() => setTaxEntityType(opt.value)}
                      className={cn(
                        "h-10 rounded-control border text-xs font-semibold transition",
                        taxEntityType === opt.value
                          ? "border-accent-violet bg-pastel-lilac/80 text-accent-violet"
                          : "border-pastel-lilac bg-white/80 text-ink-secondary hover:border-pastel-lavender"
                      )}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <span className="mb-1.5 block text-xs font-semibold text-ink-secondary">
                  Cara menghitung biaya stok
                </span>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      { value: "moving_average", label: "Rata-rata" },
                      { value: "fifo", label: "FIFO" },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      aria-pressed={costingMethod === opt.value}
                      onClick={() => setCostingMethod(opt.value)}
                      className={cn(
                        "h-10 rounded-control border text-xs font-semibold transition",
                        costingMethod === opt.value
                          ? "border-accent-violet bg-pastel-lilac/80 text-accent-violet"
                          : "border-pastel-lilac bg-white/80 text-ink-secondary hover:border-pastel-lavender"
                      )}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <Term name="FIFO" />
            </details>
          </section>)}

          {stage === 1 && <section key="outlet" className="bento-card space-y-4 p-5">
            <div className="flex items-center gap-2 text-sm font-semibold text-ink-primary">
              <Store className="h-4 w-4 text-accent-periwinkle" strokeWidth={1.75} />
              <span>Nama dan kode cabang</span>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label htmlFor="outletName" className="mb-1.5 block text-xs font-semibold text-ink-secondary">
                  Nama Cabang
                </label>
                <input
                  id="outletName"
                  name="outletName"
                  type="text"
                  required
                  minLength={2}
                  maxLength={100}
                  value={outletName}
                  onChange={(e) => setOutletName(e.target.value)}
                  placeholder="Cabang Pusat"
                  className={inputClassName}
                />
              </div>

              <div>
                <label htmlFor="outletCode" className="mb-1.5 block text-xs font-semibold text-ink-secondary">
                  Kode Cabang
                </label>
                <input
                  id="outletCode"
                  name="outletCode"
                  pattern="[A-Z0-9_\-]{2,20}"
                  title="Gunakan 2–20 huruf, angka, tanda hubung atau garis bawah"
                  type="text"
                  required
                  minLength={2}
                  maxLength={20}
                  value={outletCode}
                  onChange={(e) => setOutletCode(e.target.value.toUpperCase())}
                  placeholder="CBG1"
                  className={cn(inputClassName, "font-mono uppercase")}
                />
              </div>
            </div>

            <div className="max-w-xs">
              <label htmlFor="taxRate" className="mb-1.5 block text-xs font-semibold text-ink-secondary">
                Pajak penjualan (%)
              </label>
              <input
                id="taxRate"
                name="taxRate"
                type="number"
                inputMode="decimal"
                min="0"
                max="100"
                step="0.01"
                value={taxRate}
                onChange={(e) => setTaxRate(e.target.value)}
                placeholder="0"
                className={cn(inputClassName, "tabular-nums")}
              />
            </div>
            <p className="text-xs text-ink-secondary">Biarkan 0 jika toko tidak memungut pajak penjualan.</p>
          </section>}

          {stage === 2 && <>
          <section className="bento-card space-y-4 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-ink-primary">
                <Wallet className="h-4 w-4 text-accent-violet" strokeWidth={1.75} />
                <span>Saldo awal kas &amp; bank</span>
              </div>
              <span className="rounded-full bg-pastel-lilac/80 px-3 py-1 text-xs font-semibold text-accent-violet tabular-nums">
                Modal Awal: {formatIDR(totalCapital.toNumber())}
              </span>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="initialCash" className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-ink-secondary">
                  <Wallet className="h-3.5 w-3.5" strokeWidth={1.75} />
                  <span>Uang di laci (Rp)</span>
                </label>
                <input
                  id="initialCash"
                  name="initialCash"
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="0.01"
                  value={initialCash}
                  onChange={(e) => setInitialCash(e.target.value)}
                  placeholder="0"
                  className={cn(inputClassName, "tabular-nums")}
                />
              </div>

              <div>
                <label htmlFor="initialBank" className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-ink-secondary">
                  <Landmark className="h-3.5 w-3.5" strokeWidth={1.75} />
                  <span>Uang di bank (Rp)</span>
                </label>
                <input
                  id="initialBank"
                  name="initialBank"
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="0.01"
                  value={initialBank}
                  onChange={(e) => setInitialBank(e.target.value)}
                  placeholder="0"
                  className={cn(inputClassName, "tabular-nums")}
                />
              </div>
            </div>

            <p className="text-xs text-ink-secondary">
              {totalCapital.gt(0)
                ? "Uang ini dicatat sebagai modal awal. Jangan masukkan lagi sebagai penjualan."
                : "Anda dapat menambahkan modal nanti di menu Uang masuk & keluar."}
            </p>
          </section>

          <div className="rounded-2xl border border-pastel-lilac bg-white/80 p-4">
            <div className="flex items-start gap-3">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-accent-violet" strokeWidth={1.75} />
              <p className="min-w-0 text-xs leading-relaxed text-ink-secondary">
                <strong className="block break-words text-ink-primary">{businessName} · {outletName} ({outletCode})</strong>
                <span className="my-1 block">Pemilik {taxEntityType === "individual" ? "pribadi" : "badan usaha"} · Persediaan {costingMethod === "fifo" ? "FIFO" : "rata-rata"}</span>
                {BUSINESS_TYPE_OPTIONS.find(t => t.value === businessType)?.label} · Pajak <span className="tabular-nums">{taxRate || "0"}%</span>. Kas laci, rekening bank dan akun QRIS dibuat otomatis. Periksa pengaturan QRIS sebelum menerima pembayaran.
              </p>
            </div>
          </div>

          </>}

          {errorText && (
            <div
              role="alert"
              className="flex items-center gap-2 rounded-control border border-semantic-down/30 bg-semantic-downBg px-3.5 py-2.5 text-xs font-medium text-semantic-down"
            >
              <AlertCircle className="h-4 w-4 shrink-0" strokeWidth={1.75} />
              <span>{errorText}</span>
            </div>
          )}

          <div className="flex gap-2">
          {stage > 0 && <button type="button" disabled={submitting} onClick={() => goTo(stage - 1)}
            className="rounded-control bg-white px-4 text-sm font-semibold text-ink-primary">Kembali</button>}
          <motion.button
            type="submit"
            whileTap={{ scale: 0.985 }}
            disabled={submitting}
            className="cta-pastel-gradient flex min-h-12 min-w-0 flex-1 items-center justify-center gap-2 rounded-control text-sm font-semibold shadow-bento disabled:opacity-60"
          >
            <span>{submitting ? "Menyiapkan usaha…" : stage === 2 ? "Buat usaha" : "Lanjut"}</span>
            <ArrowRight className="h-4 w-4" strokeWidth={1.75} />
          </motion.button>
          </div>
        </form>
      </motion.div>
    </main>
  );
}
