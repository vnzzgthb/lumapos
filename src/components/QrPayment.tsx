"use client";
import { useState, useEffect } from "react";
export default function QrPayment({ image, until }: { image: string; until: string | null }) {
  const [now, tick] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => tick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const seconds = until ? Math.max(0, Math.ceil((Date.parse(until) - now) / 1000)) : null;
  if (seconds === 0) return <p>Waktu QRIS habis. Periksa status pembayaran sebelum membuat kode baru.</p>;
  return (
    <div className="space-y-3 text-center tabular-nums">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={image}
        alt="Kode QRIS pembayaran langganan LumaPOS"
        referrerPolicy="no-referrer"
        width={256}
        height={256}
        className="mx-auto w-full max-w-64 rounded-control bg-white p-4"
      />
      <p>Pindai dengan aplikasi bank atau dompet digital.</p>
      <a
        href={image}
        rel="noopener noreferrer"
        target="_blank"
        className="inline-block font-bold text-accent-violet underline"
      >
        Buka gambar QRIS
      </a>
      {seconds !== null && (
        <p className="font-bold">
          Sisa waktu {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
        </p>
      )}
    </div>
  );
}
