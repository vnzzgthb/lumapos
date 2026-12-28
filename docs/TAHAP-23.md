# Tahap 23 — Audit defensif, uji beban dan kesiapan produksi

Keputusan rilis dilakukan dua kali. Pemeriksaan lokal memvalidasi kode dan data sintetis. Pembukaan pilot satu toko memerlukan bukti dari lingkungan tujuan dan persetujuan operator. Tahap ini memakai skema SQL 01–27 tanpa migrasi baru.

## Cakupan dan perubahan

| Prioritas | Temuan | Perbaikan dan bukti |
| --- | --- | --- |
| Tinggi | Pencabutan sesi dapat terlambat terlihat oleh proses web lain. Koneksi notifikasi mengandalkan penutupan dari klien. | `routeHelpers.ts` memeriksa sesi dan pengguna ke database serta hanya menyimpan keputusan penolakan. `api/events` menutup aliran yang sesuai, memeriksa ulang setiap 25 detik, dan membatasi umur koneksi. `test:security` memeriksa penolakan akses berikutnya dan penutupan aliran. |
| Tinggi | Cadangan tanpa izin perlu menerapkan kembali seluruh pembatasan setelah pemulihan. | `restore.py` dan simulasi lokal memakai `db/admin/restore-access.sql` sebelum memberikan izin runtime. `test-restore.py` memeriksa kesesuaian dengan pembatasan eksplisit SQL 01–27. Berkas ini hanya untuk salinan yang dipulihkan karena mencabut semua sesi. |
| Sedang | Pemeriksaan asal permintaan dan aturan penyimpanan respons API belum konsisten. | `middleware.ts` memeriksa asal permintaan perubahan. `next.config.ts` menambahkan kebijakan konten dan `no-store`. Uji HTTP memeriksa perubahan dari halaman sendiri, penolakan lintas asal dan header. |
| Sedang | Beberapa jalur autentikasi dan POS meneruskan error internal. | Pesan kegagalan teknis disederhanakan pada jalur terkait. Pesan bisnis seperti perbedaan total checkout tetap tersedia. |
| Operasional | Pengecekan rilis belum mencakup tagihan dan penjadwal. | `db/admin/release-review.sql` memeriksa RLS 18 tabel, pemisahan izin, tagihan terbuka dan waktu eksekusi worker. `scripts/readiness.py` memblokir hasil yang tidak lengkap atau tidak sesuai. |

## Mengulang uji lokal

Gunakan salinan bersih tanpa konfigurasi produksi, pengguna Linux biasa, Node.js 24, PostgreSQL 16 dengan pgcrypto dan pg_trgm, serta `initdb`, `pg_ctl`, `pg_dump` dan `pg_restore` versi 16 di PATH. Siapkan Python dengan Playwright, Pillow, qrcode dan zxing-cpp serta Chromium lokal. Jalankan dari akar repo di mesin uji.

```bash
npm ci
npm run lint
NEXT_OUTPUT_STANDALONE=true NEXT_PUBLIC_ENABLE_DEMO_PREVIEW=false npm run build
export LUMAPOS_CHROMIUM=/usr/bin/chromium
npm run test:release
```

Sesuaikan lokasi Chromium. Rangkaian berhenti pada kegagalan pertama. Pengujian mencakup unit, pembaruan, backup, pemulihan, kesiapan, integrasi, akses HTTP, beban, kasir, QRIS, perdagangan dan penagihan. Untuk mengulang terpisah gunakan `npm run test:security` atau `npm run test:stress`. Keduanya membuat database sementara dan server di loopback. Tidak ada parameter URL tujuan.

## Hasil lokal

Pengukuran dengan Node.js 24 dan PostgreSQL 16 di loopback menggunakan dua usaha, empat cabang dan 200 produk per cabang. Beban naik dari 4 ke 20 kasir lalu kembali ke 4, bersama dua pemilik yang membaca dasbor. Di puncak beban, setiap kasir menjalankan 60 putaran dan mengirim ulang transaksi bersamaan setiap empat putaran.

| Permintaan pada 20 kasir | Jumlah | p95 | p99 |
| --- | ---: | ---: | ---: |
| Katalog | 1.200 | 91 ms | 138 ms |
| Checkout tunggal | 900 | 91 ms | 111 ms |
| Checkout berpasangan | 600 | 153 ms | 181 ms |
| Dasbor | 120 | 373 ms | 442 ms |

Dari 1.598 permintaan checkout valid, 301 merupakan pengulangan, termasuk satu saat pemanasan. Hasilnya 1.297 nota senilai Rp6.485.000. Notifikasi penjualan sejak awal checkout mencapai p95 100 ms dan maksimum 189 ms dengan target lokal di bawah 500 ms. Uji memeriksa stok, saldo, laba kotor, omzet, pembayaran, jurnal berimbang dan notifikasi per pemilik.

`pg_dump` dan `pg_restore` memulihkan transaksi ke database sementara kedua. Seluruh ID nota cocok, sesi lama dicabut, pemeriksaan izin lulus dan rekonsiliasi keuangan diulang. Pengujian mencakup database sintetis. Arsip unggahan dan peralihan volume Docker memerlukan pemeriksaan tersendiri.

`npm ls --omit=dev --depth=0 --offline` lulus. Seluruh 128 entri produksi yang memiliki `resolved` di lockfile menggunakan registri npm melalui HTTPS dan memiliki nilai `integrity`. Pemeriksaan metadata ini tidak mencakup advisori keamanan terbaru.

## Sebelum membuka pilot

1. Pastikan perubahan sudah ditinjau. Ikuti [panduan pembaruan](UPDATE.md) dan uji pada staging lebih dulu. Proxy harus mempertahankan Host publik termasuk port, mengatur X-Forwarded-Proto sesuai HTTPS dan membatasi akses langsung ke web. Periksa login, unggah dan transaksi melalui domain aslinya. Aplikasi yang menulis dengan cookie harus menyertakan Origin atau Referer dari asal yang sama. Kanal mitra dan notifikasi Midtrans tetap menggunakan autentikasi masing-masing.
2. Jalankan `bash update.sh verify` dan `bash update.sh ready` pada instalasi yang sudah diperbarui. Tinjau hasil rekonsiliasi serta peringatan data historis. Jika `LUMAPOS_BILLING_WORKER=true`, periksa bahwa penjadwal berhasil dalam 90 menit terakhir. Eksekusi manual tidak menggantikan bukti tersebut.
3. Periksa cadangan harian lengkap dan salinan luar VPS. Uji `bash restore.sh check` sesuai README, termasuk berkas unggahan. Catat waktu pemulihan dan transaksi yang harus direkonsiliasi sejak backup. Selesaikan masalah izin pada salinan uji sebelum peralihan.
4. Uji dengan satu pemilik dan kasir yang ditunjuk. Catat hasil buka shift, pembayaran, stok, putus jaringan, sinkronisasi, printer, tutup shift dan pencocokan saldo. Verifikasi perangkat dan pembayaran nyata secara terpisah dengan persetujuan operator. Simpan waktu, versi, hasil dan penanggung jawab tanpa token atau data pribadi.
5. Tahan perluasan bila ada akses lintas usaha, duplikasi, selisih jurnal atau kehilangan transaksi. Amankan antrean offline, hentikan penulisan, periksa rekonsiliasi dan ikuti [prosedur rollback](UPDATE.md). Rollback web mempertahankan transaksi database.

Uji ini tidak mengukur ketahanan berjam-jam, kapasitas riil VPS, latensi internet atau performa perangkat fisik. Audit terbatas pada kontrol yang dicantumkan. Peninjauan dependensi, konfigurasi proxy aktual dan uji pelanggan tetap diperlukan sebelum peluncuran umum.
