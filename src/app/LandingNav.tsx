"use client";

import { ArrowRight, Menu, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import styles from "./landing.module.css";

export default function LandingNav({ children, signup }: { children: ReactNode; signup: boolean }) {
  const [open, setOpen] = useState(false);
  const header = useRef<HTMLElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const marker = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => {
      header.current?.toggleAttribute("data-compact", !entry.isIntersecting);
    });
    observer.observe(marker.current!);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!open) return;
    function dismiss(event: PointerEvent) {
      if (!header.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [open]);

  return (
    <>
      <div ref={marker} className={styles.marker} aria-hidden="true" />
      <header
        ref={header}
        className={styles.nav}
        onClick={(e) => { if ((e.target as Element).closest("a")) setOpen(false); }}
        onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}
        onKeyDown={(e) => {
          if (open && e.key === "Escape") {
            setOpen(false);
            toggle.current?.focus();
          }
        }}
      >
        {children}
        <div>
          <a href="/login" className={styles.login}>Masuk</a>
          {signup && (
            <a href="#paket" className={styles.signup}>
              Daftar <ArrowRight size={16} strokeWidth={1.75} />
            </a>
          )}
          <button
            type="button"
            ref={toggle}
            aria-label={open ? "Tutup menu" : "Buka menu"}
            aria-controls="landing-links"
            aria-expanded={open}
            className={styles.menu}
            onClick={() => setOpen(!open)}
          >
            {open ? <X size={20} strokeWidth={1.75} /> : <Menu size={20} strokeWidth={1.75} />}
          </button>
        </div>
        <nav id="landing-links" aria-label="Navigasi utama" data-open={open}>
          <a href="#fitur">Fitur</a>
          <a href="#demo">Demo kasir</a>
          <a href="#galeri">Galeri</a>
          <a href="#paket">Harga</a>
          <a href="#faq">FAQ</a>
        </nav>
      </header>
    </>
  );
}
