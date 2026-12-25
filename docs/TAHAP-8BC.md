# Tahap 8B dan 8C — Uji browser dan rekonsiliasi kas

## Perilaku kas

- Kasir mengisi modal awal secara eksplisit, termasuk nol. Selama pengajuan mutasi kas masih aktif, UI dan database menahan penutupan shift.
- Mutasi Keuangan yang memakai laci dan pembayaran PO tunai menautkan baris jurnal ke satu log pergerakan laci. Log ini hanya memengaruhi perhitungan kas fisik. Penjualan, cicilan POS, kas manual, void dan jurnal selisih tetap memakai jalur masing-masing.
- Jika tidak ada shift terbuka di cabang, transaksi Keuangan berjalan di luar shift. Jika ada satu shift aktif, nominal memengaruhi ekspektasi shift itu. Beberapa shift aktif, tanggal jurnal di luar hari ini WIB atau shift yang sedang dikunci membuat transaksi laci ditolak. Gunakan rekening lain yang benar-benar dipakai atau selesaikan proses shift dahulu.
- Void dengan komponen tunai harus disetujui sebelum shift asal tutup. Jika terlambat, tolak pengajuan yang masih menunggu dan rekonsiliasi melalui pemilik. Riwayat lama dan selisih yang sudah terjurnal perlu ditinjau terpisah. Migrasi tidak menghitung ulang transaksi lama.
- Impor cadangan memuat jurnal sebelum log shift dan tidak mencatat ulang pengeluaran lama ke shift yang aktif.

## Pemasangan

1. Uji pemulihan cadangan di staging. Selesaikan pengajuan dan tutup shift aktif sebelum beralih versi. Verifikasi zona waktu PostgreSQL Asia/Jakarta. Hindari penulisan selama perpindahan versi.
2. Terapkan SQL 01–12 kemudian `db/init/13-drawer-reconciliation.sql` sebagai pemilik skema. Migrasi 13 menambah kolom opsional, indeks unik parsial, trigger dan tautan pembayaran dalam fungsi penerimaan PO. Perubahan tabel dan pembuatan indeks perlu waktu sesuai ukuran data. Batas tunggu kunci 5 detik. Jika versi fungsi PO berbeda, periksa sebelum meneruskan.
3. Untuk aplikasi dengan role database terbatas, siapkan login PostgreSQL khusus bernama `lumapos_auth` yang tidak memiliki tabel, hak admin, BYPASSRLS atau keanggotaan lain. Jalankan `db/admin/auth-role.sql` sebagai pemilik skema setelah migrasi. Atur `AUTH_DATABASE_URL` di server untuk login tersebut pada database yang sama. Jangan berikan role ini ke role aplikasi. Hanya kueri identitas, sesi dan lisensi yang memakai koneksi ini. Akses operasional tetap memakai `DATABASE_URL` dan konteks pengguna. Jika konfigurasi tambahan kosong, perilaku koneksi tunggal sebelumnya tetap berlaku. Jangan memakai superuser untuk mengatasi kegagalan login.
4. Pasang aplikasi yang sesuai. Uji login pemilik dan kasir, pemilihan cabang, input modal, mutasi, approval, pembayaran, penutupan dan laporan. Periksa bahwa jurnal, kas fisik, saldo laci dan arus kas cocok sebelum membuka layanan.
5. Jika harus kembali, hentikan transaksi dan kembalikan aplikasi beserta skema dari titik pemulihan yang sudah diverifikasi sebelum layanan dibuka. Jika sudah ada transaksi baru, rekonsiliasi dulu dan gunakan migrasi korektif agar transaksi tidak hilang.

## Pengujian lokal

- Jalankan `npm test`, `npm run lint`, `npx tsc --noEmit` dan `npm run build`. Jalankan `node scripts/test-outlet-scope.mjs` dengan database sementara Tahap 2 setelah SQL sampai 13.
- Uji regresi mencakup biaya Rp20.000 dari penjualan Rp100.000, cicilan Rp40.000, pembayaran PO, pelunasan utang, transfer, aset, pendapatan, dua shift aktif, penutupan ketika pengajuan tertunda dan void tunai sesudah tutup.
- Chromium lokal memakai data sintetis, role aplikasi terbatas dan login database terpisah. Periksa 10 rute pemilik dan 7 rute POS pada lebar 1440 dan 390 piksel. Alur transaksi mencakup modal 0, pengajuan kas, penolakan oleh pemilik, checkout tunai Rp5.000 dan penutupan dengan selisih 0. Verifikasi 23 CSV mencakup keberhasilan unduh, nama dan isi berukuran positif. Angka tiap laporan tetap perlu dicocokkan dengan data usaha saat uji penerimaan.
