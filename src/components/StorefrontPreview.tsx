"use client";

import Decimal from "decimal.js";
import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { Boxes, ChartNoAxesCombined, Check, Pause, Play, QrCode, ShoppingCart, Store } from "lucide-react";
import { formatIDR } from "@/lib/utils";
import styles from "./StorefrontPreview.module.css";

const views = [
  { name: "Kasir", icon: ShoppingCart },
  { name: "QRIS", icon: QrCode },
  { name: "Stok", icon: Boxes },
  { name: "Laporan", icon: ChartNoAxesCombined },
] as const;
type View = (typeof views)[number]["name"];

const products = ["Kopi susu", "Cappuccino", "Croissant", "Matcha", "Cheesecake", "Cookies"];
const stock = [
  ["Croissant", "12 → 11", "Terjual 1"],
  ["Susu segar", "8 L", "Tersedia"],
  ["Gula aren", "2 L", "Stok menipis"],
];
const order = [
  ["Kopi susu", 18000],
  ["Croissant", 12000],
] as const;

const total = order.reduce((sum, [, price]) => sum.plus(price), new Decimal(0)).toNumber();
const revenue = new Decimal(1218000).plus(total).toNumber();
const captions: Record<View, string> = {
  Kasir: "2 produk masuk pesanan",
  QRIS: "Pembayaran dikonfirmasi",
  Stok: "Stok croissant berkurang 1",
  Laporan: "Omzet naik " + formatIDR(total),
};

// This preview and its example receipt never connect to the store or payment APIs.
function Receipt({ paid }: { paid: boolean }) {
  return (
    <div className={styles.receipt}>
      <strong>
        <ShoppingCart strokeWidth={1.75} />
        Pesanan
      </strong>
      {order.map(([name, price]) => (
        <div key={name}>
          {name}
          <span>{formatIDR(price)}</span>
        </div>
      ))}
      <div className={styles.total}>
        Total <b>{formatIDR(total)}</b>
      </div>
      {paid ? (
        <span className={styles.confirmed}>
          <Check strokeWidth={1.75} /> Lunas
        </span>
      ) : (
        <a href="#demo" aria-label="Coba pembayaran di demo kasir">
          Bayar
        </a>
      )}
    </div>
  );
}

function Screen({ view }: { view: View }) {
  switch (view) {
    case "Kasir":
      return (
        <>
          <div className={styles.products}>
            {products.map((name, index) => (
              <div key={name}>
                {(index === 0 || index === 2) && <Check className={styles.picked} strokeWidth={1.75} />}
                <span
                  style={{ backgroundPosition: (index % 3) * 50 + "% " + Math.floor(index / 3) * 100 + "%" }}
                />
                {name}
              </div>
            ))}
          </div>
          <Receipt paid={false} />
        </>
      );
    case "QRIS":
      return (
        <>
          <div className={styles.payment}>
            <QrCode strokeWidth={1.75} />
            <b>Simulasi QRIS</b>
            <strong>{formatIDR(total)}</strong>
            <p>Kasir mengonfirmasi pembayaran di aplikasi merchant.</p>
          </div>
          <Receipt paid />
        </>
      );
    case "Stok":
      return (
        <div className={styles.inventory}>
          <strong>Stok setelah penjualan</strong>
          {stock.map(([name, qty, status]) => (
            <div key={name}>
              <Boxes strokeWidth={1.75} />
              <b>{name}</b>
              <span>{qty}</span>
              <span>{status}</span>
            </div>
          ))}
        </div>
      );
    case "Laporan":
      return (
        <div className={styles.report}>
          <div>
            Penjualan hari ini<strong>{formatIDR(revenue)}</strong>
          </div>
          <div>
            Transaksi<strong>52 nota</strong>
          </div>
          <svg viewBox="0 0 440 100" preserveAspectRatio="none" aria-hidden="true">
            <defs>
              <linearGradient id="revenue" x2="0" y2="1">
                <stop stopColor="#7C5CBF" stopOpacity=".4" />
                <stop offset="1" stopColor="#C8A8E9" stopOpacity="0" />
              </linearGradient>
            </defs>
            <path
              d="M0 84Q24 82 56 66T114 58T168 50T218 39T288 35T344 30T392 22L440 4V100H0Z"
              fill="url(#revenue)"
            />
            <path
              className={styles.line}
              d="M0 84Q24 82 56 66T114 58T168 50T218 39T288 35T344 30T392 22L440 4"
              stroke="#7C5CBF"
              strokeWidth="4"
              strokeLinecap="round"
              pathLength="1"
              fill="none"
            />
          </svg>
        </div>
      );
  }
}

export function StorefrontPreview() {
  const [view, setView] = useState<View>("Kasir");
  const [paused, setPaused] = useState(false);
  const [reduced, setReduced] = useState(false);
  const [visible, setVisible] = useState(false);
  const scene = useRef<HTMLDivElement>(null);
  const eyes = useRef<SVGSVGElement>(null);
  const animate = visible && !paused && !reduced;

  useEffect(() => {
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setReduced(motion.matches);
    sync();
    motion.addEventListener("change", sync);
    let inView = false;
    const visibility = () => setVisible(inView && !document.hidden);
    const observer = new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting;
      visibility();
    });
    observer.observe(scene.current!);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      motion.removeEventListener("change", sync);
      observer.disconnect();
      document.removeEventListener("visibilitychange", visibility);
    };
  }, []);

  useEffect(() => {
    if (!animate) return;
    const next = window.setTimeout(
      () => {
        const index = views.findIndex((item) => item.name === view);
        setView(views[(index + 1) % views.length].name);
      },
      view === "Kasir" ? 6500 : 4200,
    );
    return () => window.clearTimeout(next);
  }, [animate, view]);

  useEffect(() => {
    if (!animate || !window.matchMedia("(pointer: fine)").matches) return;
    const face = eyes.current!;
    function follow(e: PointerEvent) {
      if (e.pointerType !== "mouse") return;
      const x = (e.clientX / window.innerWidth - 0.5) * 16;
      const y = (e.clientY / window.innerHeight - 0.5) * 22;
      face.style.transform = "translate(" + x + "%," + y + "%)";
    }
    window.addEventListener("pointermove", follow);
    return () => {
      window.removeEventListener("pointermove", follow);
      face.style.transform = "";
    };
  }, [animate]);

  return (
    <div ref={scene} className={styles.scene} data-animate={animate}>
      <div className={styles.stand} aria-hidden="true" />
      <div className={styles.monitor}>
        <div className={styles.app}>
          <div className={styles.bar}>
            <span>
              <Store strokeWidth={1.75} />
              Kedai Pagi
            </span>
            <div role="group" aria-label="Pratinjau fitur">
              {views.map(({ name, icon: Icon }) => (
                <button
                  key={name}
                  type="button"
                  aria-pressed={view === name}
                  onClick={() => {
                    setView(name);
                    setPaused(true);
                  }}
                >
                  <Icon strokeWidth={1.75} />
                  {name}
                </button>
              ))}
            </div>
          </div>
          <div className={styles.content + " tabular-nums"} key={view} onFocus={() => setPaused(true)}>
            <Screen view={view} />
          </div>
        </div>
      </div>
      <div className={styles.robot} aria-hidden="true">
        <Image
          src="/landing/luma.webp"
          alt=""
          width={604}
          height={661}
          unoptimized
          priority
          draggable={false}
        />
        <svg ref={eyes} className={styles.eyes} viewBox="0 0 160 46" fill="none">
          <path
            d="M9 35C15 4 51 4 57 35M103 35C109 4 145 4 151 35"
            stroke="currentColor"
            strokeLinecap="round"
            strokeWidth="11"
          />
        </svg>
      </div>
      <div className={styles.caption}>
        <span className={styles.stepIcon} key={view}>
          {view === "Kasir" ? <ShoppingCart /> : view === "QRIS" ? <Check /> : view === "Stok" ? <Boxes /> : <ChartNoAxesCombined />}
        </span>
        <div>
          <small>Simulasi transaksi · {views.findIndex(item => item.name === view) + 1}/4</small>
          <strong className="tabular-nums">{captions[view]}</strong>
        </div>
        <button
          type="button"
          className={styles.pause}
          onClick={() => setPaused(value => !value)}
          aria-label={paused ? "Putar animasi" : "Jeda animasi"}
        >
          {paused ? <Play size={15} strokeWidth={1.75} /> : <Pause size={15} strokeWidth={1.75} />}
        </button>
      </div>
    </div>
  );
}
