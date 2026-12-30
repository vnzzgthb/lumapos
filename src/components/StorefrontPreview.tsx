"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, Check, Pause, Play, Sparkle, Store } from "lucide-react";
import { glassSurface } from "./glassSurface";
import styles from "./StorefrontPreview.module.css";

function Mascot({ paused }: { paused: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const shell = useRef<HTMLDivElement>(null);
  const clock = useRef(0);
  useEffect(() => {
    const element = shell.current!;
    const target = canvas.current!;
    let surface = glassSurface(target);
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0,
      last = 0,
      x = 0,
      y = 0,
      aimX = 0,
      aimY = 0;
    let visible = false;
    const draw = () => {
      surface?.draw(clock.current, x, y);
      element.toggleAttribute("data-glass", Boolean(surface));
      element.style.setProperty("--gaze-x", String(x));
      element.style.setProperty("--gaze-y", String(y));
    };
    function animate(now: number) {
      if (!last || now - last >= 1000 / 32) {
        clock.current += last ? Math.min(now - last, 80) / 1000 : 0;
        last = now;
        x += (aimX - x) * 0.13;
        y += (aimY - y) * 0.13;
        draw();
      }
      frame = requestAnimationFrame(animate);
    }
    function sync() {
      cancelAnimationFrame(frame);
      last = 0;
      if (motion.matches) x = y = 0;
      draw();
      if (!paused && !motion.matches && visible && !document.hidden) frame = requestAnimationFrame(animate);
    }
    function point(event: PointerEvent) {
      if (!visible || event.pointerType !== "mouse" || motion.matches || paused) return;
      const rect = element.getBoundingClientRect();
      aimX = Math.tanh((event.clientX - rect.left - rect.width / 2) / rect.width);
      aimY = Math.tanh((event.clientY - rect.top - rect.height / 2) / rect.height);
    }
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      sync();
    });
    observer.observe(element);
    function lost(event: Event) {
      event.preventDefault();
      surface = undefined;
      sync();
    }
    function restore() {
      surface = glassSurface(target);
      sync();
    }
    target.addEventListener("webglcontextlost", lost);
    target.addEventListener("webglcontextrestored", restore);
    motion.addEventListener("change", sync);
    document.addEventListener("visibilitychange", sync);
    window.addEventListener("pointermove", point);
    sync();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      target.removeEventListener("webglcontextlost", lost);
      target.removeEventListener("webglcontextrestored", restore);
      motion.removeEventListener("change", sync);
      document.removeEventListener("visibilitychange", sync);
      window.removeEventListener("pointermove", point);
      surface?.dispose();
    };
  }, [paused]);

  return (
    <div className={styles.mascot} ref={shell}>
      <canvas ref={canvas} width={560} height={560} />
      <div className={styles.face}>
        <i />
        <i />
        <svg viewBox="0 0 42 25" fill="none">
          <path d="M5 6C12 20 29 20 37 6" stroke="currentColor" strokeLinecap="round" strokeWidth="6" />
        </svg>
      </div>
    </div>
  );
}

export function StorefrontPreview() {
  const [paused, setPaused] = useState(false);
  return (
    <div className={styles.scene} data-paused={paused}>
      <div
        className={styles.stage + " tabular-nums"}
        role="img"
        aria-label="Maskot LumaPOS bersama contoh dasbor penjualan Kedai Pagi dan konfirmasi pembayaran QRIS."
      >
        <div className={styles.shadow} />
        <Mascot paused={paused} />
        <Sparkle className={styles.star} strokeWidth={1.75} />
        <Sparkle className={styles.starSmall} strokeWidth={1.75} />
        <div className={styles.report}>
          <div className={styles.shop}>
            <Store strokeWidth={1.75} /> Kedai Pagi <ArrowUpRight strokeWidth={1.75} />
          </div>
          <p>Penjualan hari ini</p>
          <strong>Rp1.248.000</strong>
          <svg viewBox="0 0 220 55" fill="none" aria-hidden>
            <defs>
              <linearGradient id="revenue" x2="0" y2="1">
                <stop stopColor="#7C5CBF" stopOpacity=".38" />
                <stop offset="1" stopColor="#C8A8E9" stopOpacity="0" />
              </linearGradient>
            </defs>
            <path
              d="M0 44Q16 45 30 36T58 32T87 24T116 22T145 17T174 16T202 10L218 3V55H0Z"
              fill="url(#revenue)"
            />
            <path
              className={styles.line}
              d="M0 44Q16 45 30 36T58 32T87 24T116 22T145 17T174 16T202 10L218 3"
              stroke="#7C5CBF"
              strokeWidth="3"
              strokeLinecap="round"
              pathLength="1"
            />
            <circle cx="218" cy="3" r="4" fill="#7C5CBF" />
          </svg>
        </div>
        <div className={styles.payment}>
          <span>
            <Check strokeWidth={1.75} />
          </span>
          <div>
            QRIS diterima<strong>Rp30.000</strong>
          </div>
        </div>
      </div>
      <button
        type="button"
        className={styles.pause}
        onClick={() => setPaused(!paused)}
        aria-label={paused ? "Putar animasi" : "Jeda animasi"}
      >
        {paused ? <Play size={15} strokeWidth={1.75} /> : <Pause size={15} strokeWidth={1.75} />}
      </button>
    </div>
  );
}
