# LumaPOS Tahap 4 — rekonsiliasi transaksi

Basis lokal `89b398b`, sesudah Tahap 3. Cakupan temuan audit 02–05 dan 11. Migrasi tidak menulis ulang transaksi lama. Angka laporan periode lalu dapat berubah karena rumus sekarang membaca jurnal yang sudah ada.

| Kasus | Perilaku dan hasil uji sintetis |
| --- | --- |
| 02 · Kasbon | Tagihan Rp100.000 tanpa pembayaran memberi arus kas Rp0. Cicilan Rp40.000 menyisakan piutang Rp60.000. Pengajuan dan persetujuan pembatalan diblokir setelah ada pembayaran, termasuk pelunasan. Pengembalian cicilan memerlukan keputusan terpisah. |
| 03 · FIFO | Penjualan 2 unit dengan biaya Rp10.000 dan Rp20.000 memakai HPP Rp30.000. Retur layak jual memulihkan batch asal. Perubahan resep sesudah penjualan tidak mengubah jumlah komponen yang dikembalikan. Barang rusak tidak dikembalikan. |
| 04 · Kas dan bank | Dasbor, grafik harian, akuntansi dan laporan memakai tanggal jurnal dan mutasi bersih per entri akun 1101–1103. Transfer antar akun ini bernilai nol. Akun 1104 diperlakukan sebagai piutang settlement sesuai neraca aplikasi. QRIS Rp100.000 dengan MDR 1% menghasilkan kas Rp99.000 saat pencairan ke bank. Pembayaran bernilai positif selain kasbon memerlukan rekening. Voucher diskon tetap melalui kode voucher. |
| 05 · Pembelian | PO Rp20.000 dengan ongkir Rp1.000 mengurangi kas Rp21.000 saat dibayar. Untuk PO kredit, kas baru berkurang ketika utang dilunasi. |
| 11 · Kirim ulang | Dua checkout tumpang tindih dengan kunci dan pesanan sama menghasilkan satu pesanan, pembayaran, jurnal dan mutasi. Waktu lokal dan penanda sinkronisasi tidak membedakan pesanan. Perubahan isi pada kunci baru yang sudah dipakai ditolak. |

## Batas dan penerapan

- Saldo kas dan bank di kartu adalah saldo akun aktif saat ini. Arus kas mengikuti tanggal jurnal pada periode terpilih. Jurnal manual yang tidak mengubah rekening tetap memerlukan rekonsiliasi. Klasifikasi per jurnal memprioritaskan aset tetap, lalu pendanaan, lalu operasi. Pisahkan jurnal manual yang mencampur aktivitas agar tidak salah klasifikasi.
- Transaksi lama belum mempunyai sidik data checkout atau alokasi batch. Dalam mode FIFO, pengembalian stok transaksi lama dengan mutasi keluar ditahan untuk pemeriksaan manual. Pertahankan riwayat mutasi dan batch untuk retur. Jangan menebak batch atau menghapus riwayat secara otomatis.
- Verifikasi cadangan dan uji pemulihan di staging. Terapkan kode dan SQL Tahap 3 terlebih dahulu. Jalankan `db/init/07-transaction-reconciliation.sql` sebagai pemilik skema setelah 01–06, kemudian pasang aplikasi Tahap 4. Sediakan jendela pemeliharaan karena perubahan tabel pesanan dan pembuatan indeks dapat menahan penulisan. Batas tunggu kunci 5 detik. Durasi produksi belum diukur.
- Bila migrasi gagal, batalkan transaksi. Jika sudah commit, pertahankan alokasi FIFO baru, hentikan penulisan, dan utamakan migrasi koreksi. Pemulihan penuh memerlukan kode dan cadangan database yang cocok serta rekonsiliasi transaksi sejak cadangan terakhir.
- Pengujian memakai PostgreSQL 16 lokal dengan data sintetis dan sesi pengujian. Ikuti panduan Tahap 2 untuk dua URL database sementara dengan skema sampai 07. Jalankan `node scripts/test-outlet-scope.mjs`, `npm test`, `npm run lint`, `npx tsc --noEmit` dan `npm run build`. Uji browser, beban produksi, dan verifikasi data toko tetap terpisah.
