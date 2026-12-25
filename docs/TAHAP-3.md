# Tahap 3 — produk, stok dan pegawai

Dasar perubahan adalah Tahap 2 pada branch `work/lumapos-revisi`. Commit GitHub `42137f8` dan commit lokal `e33f1a8` memiliki isi yang sama. Terapkan perubahan Tahap 3 di atas salah satu basis tersebut.

## Cakupan audit Tahap 1

- Temuan 01. Penyimpanan stok menggunakan cabang aktif yang sesuai dengan ketersediaan produk. Bila filter A bertentangan dengan pilihan B, saldo dibuat di B. Formulir menampilkan tujuan stok. Tanpa satu tujuan khusus, jumlah awal berlaku di setiap cabang yang dipilih dan untuk setiap varian aktif.
- Temuan 06 dan 07. Tambah stok cepat memakai satu perintah PostgreSQL untuk memperbarui atau membuat saldo. Perhitungan memakai NUMERIC. Pilih varian bila ada lebih dari satu. Tanpa biaya baru, sistem mempertahankan HPP cabang dan varian tujuan. Hanya pemilik dapat menambah stok cepat, sesuai irisan hak tulis API produk dan kebijakan database untuk saldo. Fitur ini mencatat penyesuaian stok. Untuk pembelian yang menimbulkan pembayaran atau utang, gunakan PO.
- Temuan 08. Saldo awal positif dan penyesuaian cepat baru menghasilkan mutasi dan, untuk metode FIFO, batch terkait. Perubahan nama atau penerapan ulang nilai stok awal pada edit tidak menggandakan kuantitas. Tidak ada rekonstruksi otomatis atas histori yang hilang.
- Revisi 4. Daftar pegawai mengikuti filter. Pemilik dapat memilih cabang tugas aktif lain. Akun, penugasan, dan catatan audit dibuat dalam satu transaksi. Akun langsung tidak menerima undangan Google yang masih aktif.

## Urutan penerapan

1. Cadangkan database dan uji pemulihan di staging. Pastikan SQL 01 sampai 04 sudah diterapkan dan akun aplikasi memenuhi panduan Tahap 2.
2. Jalankan `db/init/05-stock-adjustment.sql` sebagai pemilik skema. Commit perubahan enum sebelum kode baru digunakan. Kemudian jalankan `db/init/06-staff-account.sql` dan pastikan fungsi dibuat oleh pemilik skema. Bila instalasi membatasi EXECUTE, berikan akses fungsi hanya kepada peran aplikasi yang sesuai.
3. Pasang aplikasi setelah kedua migrasi berhasil. Uji pembuatan produk, kartu stok, varian, dan akun pegawai. Jika rilis perlu dibatalkan, kembalikan versi aplikasi sebelumnya. Jangan hapus nilai enum atau saldo yang sudah tercatat. Gunakan cadangan terverifikasi bila pemulihan database diperlukan.

## Pengujian

Gunakan `npm test`, `npm run lint`, `npx tsc --noEmit` dan `npm run build`. Untuk `node scripts/test-outlet-scope.mjs`, ikuti petunjuk database sementara di dokumen Tahap 2 dengan SQL 01 sampai 06. Tes memakai PostgreSQL 16 lokal, sesi dan kuota sintetis. Login, alur browser, data produksi dan audit arus kas menyeluruh tidak termasuk dalam hasil uji ini.
