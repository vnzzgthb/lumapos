"use client";

import { useEffect, useRef, useState } from "react";
import { CheckCircle2, Download, MonitorSmartphone, X } from "lucide-react";

export interface BeforeInstallPromptEvent extends Event {
  readonly platforms?: string[];
  readonly userChoice?: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
  prompt(): Promise<void>;
}

export interface InstallGuide {
  title: string;
  detail: string;
}

export function getInstallGuide(userAgent: string, isSecureContext: boolean): InstallGuide {
  if (!isSecureContext) {
    return {
      title: "Perlu koneksi HTTPS atau localhost",
      detail:
        "Browser mensyaratkan alamat HTTPS (atau localhost di perangkat yang sama) untuk memasang shortcut aplikasi mandiri.",
    };
  }
  const ua = userAgent || "";
  if (/iPhone|iPad|iPod/i.test(ua)) {
    return {
      title: "Pasang di iPhone atau iPad",
      detail:
        "Ketuk tombol Bagikan di Safari, lalu pilih Tambah ke Layar Utama (Add to Home Screen) agar LumaPOS terbuka penuh tanpa tab browser.",
    };
  }
  if (/Firefox|FxiOS/i.test(ua)) {
    return {
      title: "Pasang melalui menu browser",
      detail:
        "Di Firefox Android, buka menu titik tiga lalu pilih Instal atau Tambahkan ke layar utama. Di komputer (PC/Laptop), buka LumaPOS menggunakan Google Chrome atau Microsoft Edge untuk memasang shortcut aplikasi di Desktop.",
    };
  }
  if (/Android/i.test(ua)) {
    return {
      title: "Pasang di Android",
      detail:
        "Buka menu titik tiga di pojok kanan atas Chrome atau Edge, lalu pilih Instal aplikasi atau Tambahkan ke layar utama agar ikon LumaPOS muncul langsung di menu HP.",
    };
  }
  return {
    title: "Pasang di Komputer (PC / Laptop)",
    detail:
      "Klik ikon Instal LumaPOS di sisi kanan bilah alamat (address bar) Chrome atau Edge, atau buka menu titik tiga browser lalu pilih Instal LumaPOS. Jika sudah terpasang, buka langsung dari shortcut LumaPOS di Desktop atau Start Menu.",
  };
}

type PwaSnapshot = {
  canPrompt: boolean;
  isStandalone: boolean;
};

let deferredPrompt: BeforeInstallPromptEvent | null = null;
let standaloneDetected = false;
let initialized = false;
const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) listener();
}

function checkStandaloneMode(): boolean {
  if (typeof window === "undefined") return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  const isTouchMac =
    /Macintosh/i.test(window.navigator.userAgent) && window.navigator.maxTouchPoints > 1;
  void isTouchMac;
  return (
    Boolean(nav.standalone) ||
    window.matchMedia("(display-mode: standalone)").matches ||
    window.matchMedia("(display-mode: window-controls-overlay)").matches
  );
}

export function initPwaInstallCapture() {
  if (typeof window === "undefined" || initialized) return;
  initialized = true;
  standaloneDetected = checkStandaloneMode();

  window.addEventListener("beforeinstallprompt", (event: Event) => {
    event.preventDefault();
    deferredPrompt = event as BeforeInstallPromptEvent;
    notify();
  });

  window.addEventListener("appinstalled", () => {
    deferredPrompt = null;
    standaloneDetected = true;
    notify();
  });

  const media = window.matchMedia("(display-mode: standalone)");
  const onMediaChange = () => {
    standaloneDetected = checkStandaloneMode();
    if (standaloneDetected) deferredPrompt = null;
    notify();
  };
  if (typeof media.addEventListener === "function") {
    media.addEventListener("change", onMediaChange);
  }
}

if (typeof window !== "undefined") {
  initPwaInstallCapture();
}

export function usePwaInstall() {
  const [snapshot, setSnapshot] = useState<PwaSnapshot>({
    canPrompt: false,
    isStandalone: false,
  });
  const [guide, setGuide] = useState<InstallGuide>({
    title: "Pasang aplikasi LumaPOS",
    detail:
      "Gunakan menu Chrome atau Edge lalu pilih Instal LumaPOS atau Tambahkan ke layar utama.",
  });

  useEffect(() => {
    initPwaInstallCapture();
    const isTouchPadMac =
      /Macintosh/i.test(window.navigator.userAgent) && window.navigator.maxTouchPoints > 1;
    const effectiveUa = isTouchPadMac ? "iPad" : window.navigator.userAgent;
    setGuide(getInstallGuide(effectiveUa, window.isSecureContext));

    const sync = () => {
      if (checkStandaloneMode()) standaloneDetected = true;
      setSnapshot({
        canPrompt: Boolean(deferredPrompt) && !standaloneDetected,
        isStandalone: standaloneDetected,
      });
    };
    sync();
    listeners.add(sync);
    return () => {
      listeners.delete(sync);
    };
  }, []);

  async function promptInstall(): Promise<"accepted" | "dismissed" | "unavailable"> {
    if (!deferredPrompt) return "unavailable";
    const current = deferredPrompt;
    deferredPrompt = null;
    notify();
    try {
      await current.prompt();
      const choice = current.userChoice ? await current.userChoice : undefined;
      if (choice?.outcome === "accepted") {
        standaloneDetected = true;
        notify();
        return "accepted";
      }
      return "dismissed";
    } catch {
      return "unavailable";
    }
  }

  return {
    canPrompt: snapshot.canPrompt,
    isStandalone: snapshot.isStandalone,
    guide,
    promptInstall,
  };
}

export function LoginInstallCard() {
  const { canPrompt, isStandalone, guide, promptInstall } = usePwaInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isStandalone) {
    return (
      <div
        role="status"
        className="mt-4 flex min-h-10 items-center justify-center gap-2 rounded-control bg-pastel-lilac/60 px-3 py-2 text-xs font-semibold text-accent-violet"
      >
        <CheckCircle2 size={15} strokeWidth={1.75} />
        <span>Aplikasi LumaPOS Terpasang</span>
      </div>
    );
  }

  async function handleClick() {
    if (canPrompt) {
      const outcome = await promptInstall();
      if (outcome === "unavailable") setShowGuide(true);
      else setShowGuide(false);
      return;
    }
    setShowGuide((prev) => !prev);
  }

  return (
    <div className="mt-4 space-y-2 text-center">
      <button
        type="button"
        onClick={() => void handleClick()}
        className="flex min-h-11 w-full items-center justify-center gap-2 rounded-control border border-pastel-lavender bg-white/85 px-3.5 py-2.5 text-xs font-bold text-accent-violet transition hover:border-accent-violet hover:bg-pastel-lilac/50"
      >
        {canPrompt ? (
          <Download size={16} strokeWidth={1.75} className="shrink-0" />
        ) : (
          <MonitorSmartphone size={16} strokeWidth={1.75} className="shrink-0" />
        )}
        <span>Pasang LumaPOS di perangkat</span>
      </button>
      {showGuide && (
        <div
          role="status"
          className="rounded-2xl border border-pastel-lavender/70 bg-pastel-lilac/50 p-3 text-left text-xs leading-relaxed text-ink-primary"
        >
          <p className="font-bold text-accent-violet">{guide.title}</p>
          <p className="mt-1 text-ink-secondary">{guide.detail}</p>
        </div>
      )}
    </div>
  );
}

export function OwnerSidebarInstall() {
  const { canPrompt, isStandalone, guide, promptInstall } = usePwaInstall();
  const dialogRef = useRef<HTMLDialogElement>(null);

  if (isStandalone) {
    return (
      <div
        role="status"
        className="flex min-h-10 items-center gap-2 rounded-control bg-pastel-lilac/55 px-3 font-semibold text-accent-violet"
      >
        <CheckCircle2 size={16} strokeWidth={1.75} className="shrink-0" />
        <span className="truncate">Aplikasi terpasang</span>
      </div>
    );
  }

  async function handleClick() {
    if (canPrompt) {
      const outcome = await promptInstall();
      if (outcome === "unavailable") dialogRef.current?.showModal();
      return;
    }
    dialogRef.current?.showModal();
  }

  return (
    <>
      <button
        type="button"
        onClick={() => void handleClick()}
        className="flex min-h-10 items-center gap-2 rounded-control px-3 font-semibold text-accent-violet hover:bg-pastel-lilac"
      >
        {canPrompt ? (
          <Download size={16} strokeWidth={1.75} className="shrink-0" />
        ) : (
          <MonitorSmartphone size={16} strokeWidth={1.75} className="shrink-0" />
        )}
        <span className="truncate">Pasang aplikasi</span>
      </button>
      <dialog
        ref={dialogRef}
        aria-labelledby="owner-install-title"
        className="m-auto max-h-[85dvh] w-[min(92vw,24rem)] overflow-y-auto rounded-3xl bg-white p-5 text-sm leading-relaxed text-ink-primary shadow-xl backdrop:bg-ink-primary/30"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 id="owner-install-title" className="text-base font-bold">
            {guide.title}
          </h2>
          <button
            type="button"
            aria-label="Tutup panduan instalasi"
            onClick={() => dialogRef.current?.close()}
            className="grid size-10 shrink-0 place-items-center rounded-full bg-pastel-lilac"
          >
            <X size={18} strokeWidth={1.75} />
          </button>
        </div>
        <p className="mt-3 text-xs leading-relaxed text-ink-secondary">{guide.detail}</p>
        <p className="mt-3 rounded-xl bg-pastel-lilac/60 p-3 text-xs text-ink-primary">
          Setelah terpasang, LumaPOS dapat dibuka langsung dari shortcut Desktop, Start Menu, atau layar utama HP tanpa membuka browser terlebih dahulu.
        </p>
      </dialog>
    </>
  );
}

export function PosRegisterInstall() {
  const { canPrompt, isStandalone, guide, promptInstall } = usePwaInstall();
  const [showGuide, setShowGuide] = useState(false);

  async function handleClick() {
    if (canPrompt) {
      const outcome = await promptInstall();
      if (outcome === "unavailable") setShowGuide(true);
      else setShowGuide(false);
      return;
    }
    setShowGuide((prev) => !prev);
  }

  return (
    <section className="space-y-2 rounded-2xl border border-pastel-lilac bg-pastel-lilac/30 p-3">
      <h3 className="flex items-center gap-2 font-bold">
        <MonitorSmartphone size={17} strokeWidth={1.75} className="text-accent-violet" />
        <span>Aplikasi perangkat (PC &amp; Android)</span>
      </h3>
      {isStandalone ? (
        <div
          role="status"
          className="flex min-h-11 items-center gap-2 rounded-control border border-pastel-lavender bg-white px-3 text-xs font-bold text-accent-violet"
        >
          <CheckCircle2 size={16} strokeWidth={1.75} className="shrink-0" />
          <span>Aplikasi LumaPOS Terpasang</span>
        </div>
      ) : (
        <>
          <button
            type="button"
            onClick={() => void handleClick()}
            className="flex min-h-11 w-full items-center justify-center gap-2 rounded-control border border-pastel-lavender bg-white px-3 text-xs font-bold text-accent-violet transition hover:bg-pastel-lilac"
          >
            <Download size={16} strokeWidth={1.75} className="shrink-0" />
            <span>Pasang aplikasi LumaPOS</span>
          </button>
          {showGuide && (
            <div
              role="status"
              className="rounded-xl bg-white p-3 text-xs leading-relaxed text-ink-primary"
            >
              <p className="font-bold text-accent-violet">{guide.title}</p>
              <p className="mt-1 text-ink-secondary">{guide.detail}</p>
            </div>
          )}
        </>
      )}
      <p className="text-xs leading-relaxed text-ink-secondary">
        Buka kasir langsung dari shortcut Desktop atau layar utama tanpa membuka tab browser terlebih dahulu.
      </p>
    </section>
  );
}
