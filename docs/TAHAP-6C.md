# Tahap 6C — arsip, pemulihan dan pembatalan

Admin Utama mengisi alasan sebelum menyimpan. Audit mencatat pelaku, tindakan, ID objek, alasan dan cabang jika berlaku. Arsip mempertahankan data untuk relasi dan riwayat. Hapus di sini tidak menghapus data pribadi secara permanen.

| Data | Tindakan dan batas |
| --- | --- |
| Produk | Hapus dari katalog bersama semua cabang. Stok dan penjualan tetap ada. Pulihkan dari Produk & BOM dengan Tampilkan Arsip. |
| Kategori | Pindahkan produk terkait sebelum mengarsipkan kategori. |
| Pelanggan | Selesaikan kasbon dan saldo poin dahulu. Pelanggan yang diarsipkan tidak tersedia untuk penjualan baru. |
| Kupon | Arsip menonaktifkan kupon. Setelah dipulihkan, aktifkan secara terpisah jika masih berlaku. |
| Supplier | Selesaikan PO aktif dan utang terlebih dahulu. |
| Rekening | Perlu saldo nol, tanpa riwayat pembayaran pesanan, dan tanpa shift terbuka di cabang terkait. Arsip dan pemulihan memerlukan sesi Admin Utama yang dibuat dalam 15 menit terakhir. Angka ini adalah pilihan implementasi untuk konfirmasi ulang. |
| PO | Hanya draf atau pesanan yang belum pernah diterima, tanpa jurnal atau utang. |
| Transfer stok | Hanya draf yang belum dikirim atau diterima. |

Selain produk, pulihkan data utama dari **Security Hub → Arsip**. Filter cabang berlaku untuk rekening. Pembatalan PO dan transfer bersifat final. Dokumen yang sudah diposting, jurnal, stok dan jejak audit tidak dihapus. Transaksi selesai tetap menggunakan alur void. Tombol simulasi hanya mengubah data demo.

## Penerapan

Verifikasi cadangan dan pemulihan di staging. Pasang SQL 10 lalu 11 setelah 01–09 dan gunakan aplikasi yang sesuai dalam jendela pemeliharaan. SQL 11 menambah penanda arsip pelanggan dan kupon, validasi pelanggan pada pesanan dan fungsi perubahan data. Batas tunggu kunci 5 detik. Durasi pada data produksi belum diukur. Klien lama perlu dimuat ulang. Bila terjadi kegagalan, batalkan transaksi migrasi yang belum commit. Setelah commit, utamakan perbaikan maju karena kode lama tidak menyaring semua arsip. Hindari menimpa transaksi baru saat memulihkan cadangan.

## Uji lokal

- Jalankan `node scripts/test-outlet-scope.mjs` sesuai konfigurasi database sementara Tahap 2 dengan SQL sampai 11. Pengujian mencakup role database terbatas dengan sesi aplikasi sintetis. SQL 10 dan 11 dijalankan dua kali.
- Jalankan `npm test`, `npm run lint`, `npx tsc --noEmit` dan `npm run build`.
- Chromium dengan konfigurasi lokal bawaan Compose dan data sintetis menguji persetujuan hapus meja, hapus dan pulihkan produk di desktop serta pemulihan pelanggan lewat Arsip pada lebar 390 piksel. Status pengajuan kas di halaman shift menggunakan data dari API POS yang diuji dengan sesi kasir. Uji login role database terbatas dari Tahap 5 tetap diperlukan sebelum rilis.
