# Tahap 26A · Keandalan checkout

## Panduan kasir

- Jika respons terputus setelah pelanggan membayar, periksa **Riwayat** serta **Perangkat dan antrean** di kasir asal. Cocokkan cabang, nominal, waktu dan mutasi penerimaan. Gunakan **Cek nota** jika tersedia. Jangan menagih ulang selama status belum jelas.
- Pemeriksaan nota menunggu transaksi dengan kunci yang sama apabila transaksi itu sedang diproses. Jika nota belum ditemukan, pemeriksaan berhenti tanpa membuat penjualan.
- Jika stok tidak cukup, periksa satuan, baris produk yang sama dan bahan resep. Transaksi yang dibatalkan tidak memotong saldo atau stok.
- Pengiriman ulang dengan kunci dan isi transaksi yang sama memulihkan nota yang sudah tercatat. Penjualan baru dengan kunci lain adalah transaksi terpisah. Konfirmasi pembayaran QRIS toko tetap dilakukan secara manual.

## Pembaruan

Tuntaskan antrean, tutup shift dan cadangkan data sesuai [panduan update](UPDATE.md). Pada VPS yang didukung, `bash update.sh` memasang [SQL 32](../db/init/32-checkout-reliability.sql) sesudah SQL 31. Untuk instalasi manual gunakan pemilik skema dan terapkan SQL 32 sebelum mengganti web. Tidak ada perubahan konfigurasi, nominal lama, pengaturan MDR atau metode pembayaran.

SQL 32 memperpanjang akhiran nomor nota baru dari 6 menjadi 12 karakter heksadesimal. Bila nomor sudah ada di usaha yang sama, database mencoba paling banyak tiga nomor sebelum membatalkan transaksi. Kunci transaksi tetap sama. Pelanggaran batasan unik lain tetap ditolak. Jika ada integrasi yang mengharuskan enam karakter, sesuaikan sebelum pembaruan.

API mencoba ulang transaksi yang dibatalkan PostgreSQL karena deadlock atau konflik serialisasi, paling banyak tiga percobaan termasuk permintaan awal. Koneksi yang putus saat hasil belum diketahui harus direkonsiliasi dengan kunci asal. Nota yang telah dibatalkan atau direfund tidak ditampilkan sebagai pembayaran sukses.

## Uji lokal

Setelah menyiapkan lingkungan uji [Tahap 23](TAHAP-23.md), jalankan `npm run test:release` pada build standalone. Uji khusus `npm run test:checkout` memakai PostgreSQL 16 sementara di loopback. Pengujian mencakup tabrakan nomor, batas percobaan, kiriman serentak, rollback, pemeriksaan nota saat transaksi berjalan, stok serta jurnal. `npm run test:qris` juga memeriksa pemulihan nota sesudah konfigurasi QRIS berubah.
