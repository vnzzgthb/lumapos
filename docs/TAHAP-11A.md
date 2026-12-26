# 11A — Uji operasional LumaPOS

Pengujian lokal 27 Desember 2026 dari basis `eff65a1`. Chromium melalui Playwright, build produksi Next.js tanpa demo, PostgreSQL 16 sementara dengan skema 15, tiga peran database terpisah dan RLS aktif. Semua transaksi memakai data simulasi.

## Dua perbaikan

1. **Shift bisa tutup sebelum penjualan masuk ke server.** Sebelumnya tiga nota offline masih tertahan saat kasir berhasil menutup shift. Sekarang saat finalisasi, aplikasi membaca antrean browser untuk usaha, cabang, kasir dan shift aktif. Transaksi menunggu, sedang dikirim atau konflik menahan penutupan. Jika penyimpanan tidak dapat dibaca, shift tetap terbuka.
2. **Layar PIN muncul saat permintaan kunci gagal.** Sebelumnya jalur gagal tetap membuka halaman PIN. Kini aplikasi menunggu konfirmasi server. Jika gagal, kasir melihat peringatan dan perlu mencoba lagi sebelum meninggalkan perangkat.

## Cara menguji ulang di lingkungan uji

- Buka shift dengan modal nol. Setelah katalog siap, putus jaringan browser dan selesaikan tiga penjualan tunai masing-masing Rp5.000. Blokir sementara pengiriman ke `/api/pos/checkout` di browser uji dan sambungkan jaringan kembali. Buka Blind Closing, isi Rp15.000 lalu finalisasi. Pastikan shift tetap terbuka dan ada peringatan.
- Pulihkan koneksi checkout. Buka Kasir POS dan sinkronkan. Kirim ulang masing-masing permintaan tiga kali dengan kunci idempotensi yang sama. Hasil uji setelah sembilan pengiriman ulang tetap tiga nota dan tiga jurnal. Total debit dan kredit masing-masing Rp15.000. Penutupan berhasil dengan selisih nol.
- Ulangi dengan simulasi HTTP 409 sampai tiga nota berstatus gagal sinkron. Pada lebar 390 piksel, finalisasi tertahan. Setelah koneksi dipulihkan, tombol **Coba Sinkron Ulang Semua** mengirim ketiganya dan shift bisa ditutup tanpa selisih.
- Simulasikan gagalnya permintaan kunci ke `/api/pos/pin`. Pastikan peringatan muncul. Setelah koneksi pulih, tekan kunci lagi, pastikan katalog diblokir sampai PIN benar, lalu buka kembali POS.

## Cakupan lain

- Navigasi 24 rute termasuk pengalihan halaman awal, login, ganti sandi, pembukaan usaha, Super Admin, PIN dan struk. Sepuluh halaman pemilik dan tujuh halaman POS diperiksa pada lebar 390, 1024 dan 1440 piksel.
- Uji tindakan mencakup omzet dan laba kotor per cabang, produk dan stok awal dua cabang, penghapusan akun kosong, pengarsipan akun yang sudah memiliki usaha, pencabutan sesi kasir, penolakan mutasi laci, QRIS tanpa rekening, pembayaran tunai, penutupan shift dan ekspor 23 laporan satuan serta ZIP berisi 46 berkas.
- Akses kasir ke API ringkasan pemilik dan akuntansi ditolak dengan HTTP 403. Pencabutan sesi kasir dari Security Hub mengarahkan kasir ke login dalam kurang dari satu detik pada pengujian lokal.
- Lulus `npm run lint`, `npm test` (16), `npm run build`, `tsc --noEmit`, `python3 -B scripts/test-update.py` (6) dan `python3 -B scripts/test-restore.py` (13). Suite `node scripts/test-outlet-scope.mjs` lulus 49 kelompok pemeriksaan pada database uji terpisah sesuai petunjuk di awal skrip.

## Batas pemeriksaan

Antrean hanya terlihat pada profil browser dan alamat situs yang sama. Selalu sinkronkan semua terminal sebelum tutup shift. Tombol Hapus pada konflik lokal masih memakai konfirmasi di perangkat. Jangan hapus data browser atau antrean yang belum direkonsiliasi. Bila kunci gagal, tetap dampingi terminal.

Uji navigasi tidak mencakup setiap kombinasi input. Perangkat fisik, browser lain, penyedia pembayaran dan VPS produksi belum diuji di tahap ini. Perubahan ini tidak memerlukan migrasi SQL baru. Ikuti [panduan pembaruan](UPDATE.md).
