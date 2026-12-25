# Tahap 7 — Riwayat bulanan

## Penggunaan

- Di mode live, kalender owner mengikuti tanggal 1 hingga hari ini di Asia/Jakarta. Tanggal disinkronkan saat tengah malam dan ketika tab aktif kembali. Cabang yang dipilih tetap sama.
- Buka kalender dan pilih **Riwayat bulanan** untuk melihat satu bulan sebelumnya secara lengkap. Rentang manual, termasuk pilihan 7 dan 30 hari, tetap sampai diubah atau halaman dimuat ulang. Pilih **Bulan Ini** untuk mengikuti tanggal berjalan lagi.
- Arsip menggunakan filter waktu. Tidak ada penghapusan, pemindahan data atau pengurangan ukuran database. Produk, stok, rekening, saldo, piutang, utang, jurnal dan bukti audit tetap tersimpan. Laporan posisi terkini tidak merekonstruksi saldo stok historis.
- Dasbor menyajikan transaksi terbaru dalam periode yang dipilih. Pengeluaran memakai tanggal pengeluaran. Daftar operasional tetap memuat PO, transfer, opname dan shift yang belum selesai. Payroll memiliki pemilih bulan sendiri.
- Security Hub menampilkan 100 catatan per halaman untuk riwayat keputusan, audit dan pembatalan keranjang. Pengajuan aktif tetap tampil. Riwayat keputusan memakai waktu keputusan, sedangkan laporan 14 memakai waktu pengajuan dan pembatalan. Bukti audit tanpa cabang yang dapat ditentukan hanya tampil pada Semua Cabang.
- Laporan 11 dan 12 mengikuti tanggal pembuatan opname dan PO. Ekspor 11, 12 dan 14 mengambil semua baris dalam rentang yang dipilih. Untuk volume besar, pilih satu bulan dan satu cabang agar hasil muat di memori.

## Penerapan dan pemulihan

Verifikasi cadangan di staging. Pada PostgreSQL 16 dengan migrasi 01–11, simpan definisi fungsi dasbor sebelumnya melalui `pg_get_functiondef('public.get_owner_dashboard_overview(uuid,uuid,date,date)'::regprocedure)`. Jalankan `db/init/12-monthly-history.sql` sebelum memakai aplikasi baru. Migrasi berhenti jika pola fungsi dasbor yang diperlukan berubah. Tidak perlu penjadwal. Untuk kembali, pulihkan definisi fungsi yang disimpan beserta versi aplikasi sebelumnya.

## Verifikasi lokal

- Jalankan `npm test`, `npm run lint`, `npx tsc --noEmit` dan `npm run build`.
- Ikuti konfigurasi database sementara Tahap 2 dengan SQL sampai 12. Jalankan `node scripts/test-outlet-scope.mjs`. SQL 12 diuji dua kali pada database yang sama. Skenario mencakup batas tahun WIB, Februari kabisat, cabang berbeda, lebih dari 150 catatan, pengajuan dan dokumen aktif lintas bulan, serta dasbor bulan kosong.
- Chromium lokal dengan konfigurasi peran bawaan Compose dan data sintetis menguji halaman kedua audit, pergantian bulan, CSV laporan 14, kalender lebar 390 piksel dan pemulihan saat tab aktif lagi. Uji integrasi memakai peran database terbatas dan sesi sintetis. Login browser dengan peran terbatas dari Tahap 5 masih perlu diverifikasi di staging.
