# Tahap 5 — laporan shift dan mutasi periode

Basis lokal `8827c27`. Cakupan temuan audit 09 dan 10.

- Rekap shift memakai tanggal tutup WIB. Shift aktif sementara mengikuti tanggal buka, dengan ekspektasi, kas fisik dan selisih kosong sampai penutupan. Shift lintas hari masuk satu kali. Filter cabang dan tanggal mendahului paginasi. Daftar singkat di menu pegawai tetap terpisah.
- Jumlah nota mencakup pembatalan. Pembayaran bruto mencakup nota yang kemudian dibatalkan. Retur tunai dan mutasi laci ditampilkan terpisah. Ekspektasi, fisik dan selisih mengikuti angka tersimpan saat tutup. Pembatalan setelah tutup dapat mengubah rincian tanpa menulis ulang hasil penutupan.
- Debit, kredit dan jumlah baris buku besar hanya mencakup periode terpilih. Saldo akhir akun neraca tetap membawa saldo awal dan laba ditahan. Laporan membaca akun usaha dari database.
- API membagi hasil per 50 shift dan 200 jurnal. Pratinjau menampilkan 50 baris per halaman. Total dan ekspor memakai semua halaman. Permintaan ringkasan tidak mengunduh detail jurnal. Klien menolak halaman yang tidak lengkap atau ID berulang. Ekspor besar tetap memerlukan memori untuk seluruh periode. Permintaan terpisah tidak menjamin satu snapshot saat transaksi berjalan.

## Pengujian dan rilis

1. Setelah SQL 01–07, jalankan `db/init/08-report-periods.sql` sebagai pemilik skema, lalu pasang aplikasi. Migrasi mengganti fungsi laporan dan menambah dua indeks tanpa mengubah transaksi. Uji cadangan dan waktu pembuatan indeks di staging karena indeks dapat menahan penulisan. Batas tunggu kunci 5 detik. Bila perlu pemulihan setelah commit, pasang kode tahap 4 dan pulihkan definisi fungsi laporan dari versi 07.
2. Gunakan dua koneksi lokal sementara sesuai petunjuk Tahap 2. Jalankan `node scripts/test-outlet-scope.mjs`, `npm test`, `npm run lint`, `npx tsc --noEmit` dan `npm run build`. Migrasi 08 diuji dua kali. Pengujian API memakai sesi simulasi dengan peran database terbatas.
3. Data sintetis 10 Januari 2026 di cabang Report menghasilkan 51 shift tertutup, ekspektasi Rp51.600, fisik Rp51.500 dan selisih −Rp100. Sebanyak 201 jurnal menghasilkan 402 baris, masing-masing sisi Rp201.000. Saldo kas awal Rp1.000 menghasilkan saldo akhir Rp202.000.
4. Login browser dengan peran database uji terbatas gagal mengenali akun sintetis. Verifikasi konfigurasi login dan peran aplikasi di staging sebelum rilis. Jangan memperluas hak peran aplikasi untuk mengatasi kegagalan ini. Pengujian Chromium terpisah memakai database sementara dengan konfigurasi peran bawaan Compose.
5. Chromium lokal berhasil membuka Laporan dan Akuntansi, memilih cabang dan tanggal, serta berpindah halaman. Unduhan CSV dan Excel dari halaman kedua memuat 51 shift dan 402 baris jurnal ditambah total. HTML cetak dirender ke PDF dengan Chromium. Total terlihat pada hasil 3 halaman shift dan 15 halaman jurnal. CSV buku besar dan neraca saldo cocok dengan jurnal dan saldo kas akhir.
