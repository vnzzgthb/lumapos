import {
  BatteryFull,
  Boxes,
  ChartNoAxesCombined,
  Check,
  Coffee,
  Croissant,
  QrCode,
  Signal,
  Store,
  Wifi,
} from "lucide-react";
import styles from "./StorefrontPreview.module.css";

function Phone({
  className,
  title,
  children,
}: {
  className: string;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className={className}>
      <div className={styles.screen}>
        <div className={styles.status}>
          09.41 <span />
          <Signal />
          <Wifi />
          <BatteryFull />
        </div>
        <div className={styles.heading}>
          {title}
          <span>KP</span>
        </div>
        {children}
      </div>
    </div>
  );
}

export function StorefrontPreview() {
  return (
    <div
      className={styles.scene}
      role="img"
      aria-label="Contoh tampilan Kedai Pagi dengan pesanan kopi dan roti, grafik penjualan dan stok bahan."
    >
      <div aria-hidden="true" className={styles.stage + " tabular-nums"}>
        <Phone className={styles.left} title="Kasir">
          <div className={styles.label}>Pesanan baru</div>
          <div className={styles.item}>
            <Coffee />
            Kopi susu<b>18.000</b>
          </div>
          <div className={styles.item}>
            <Croissant />
            Roti mentega<b>12.000</b>
          </div>
          <div className={styles.item}>
            Total<b>Rp30.000</b>
          </div>
        </Phone>
        <Phone className={styles.right} title="Persediaan">
          <div className={styles.label}>Stok bahan</div>
          <div className={styles.item}>
            <Boxes />
            Biji kopi<b>4 kg</b>
          </div>
          <div className={styles.item}>
            <Boxes />
            Susu segar<b>8 L</b>
          </div>
          <div className={styles.item}>
            <Boxes />
            Gula aren<b>2 L</b>
          </div>
        </Phone>
        <Phone className={styles.center} title="Kedai Pagi">
          <div className={styles.sales}>
            <div>
              <ChartNoAxesCombined /> Penjualan hari ini
            </div>
            <strong>Rp1.248.000</strong>
            <svg viewBox="0 0 240 76" fill="none">
              <defs>
                <linearGradient id="revenue" x2="0" y2="1">
                  <stop stopColor="white" stopOpacity=".6" />
                  <stop offset="1" stopColor="white" stopOpacity="0" />
                </linearGradient>
              </defs>
              <path
                d="M0 61 Q13 39 32 49 T66 37 T97 29 T134 32 T171 23 T205 20 T240 5 V76 H0Z"
                fill="url(#revenue)"
              />
              <path
                d="M0 61 Q13 39 32 49 T66 37 T97 29 T134 32 T171 23 T205 20 T240 5"
                stroke="white"
                strokeWidth="3"
                strokeLinecap="round"
              />
              <circle cx="171" cy="23" r="4" fill="white" />
            </svg>
          </div>
          <div className={styles.item}>
            <Store />
            Transaksi<b>52 nota</b>
          </div>
          <div className={styles.item}>
            <Coffee />
            Produk terlaris<b>Kopi susu</b>
          </div>
        </Phone>
        <div className={styles.paid}>
          <span>
            <Check />
          </span>
          <div>
            QRIS diterima<strong>Rp30.000</strong>
          </div>
        </div>
        <div className={styles.stock}>
          <span>
            <Boxes />
          </span>
          <div>
            Stok menipis<strong>Gula aren</strong>
          </div>
        </div>
        <div className={styles.qr}>
          <QrCode /> QRIS dinamis
        </div>
        <div className={styles.outlet}>
          <Store /> Multi-cabang
        </div>
      </div>
    </div>
  );
}
