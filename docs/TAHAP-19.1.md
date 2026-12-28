# Tahap 19.1 — Konsistensi stok dan pembukuan

## Langkah pemilik

1. Di **Produk**, isi jumlah dan biaya per unit untuk stok awal. Periksa cabang dan varian yang dituju. Jumlah berlaku untuk setiap tujuan yang dipilih.
2. Untuk **Tambah stok**, pilih sumber sesuai bukti. Barang dari pemasok dicatat lewat **Pembelian** agar pembayaran atau utang ikut terbukukan.
3. Di **Stok** atau **Stok & Opname**, pilih satu cabang lalu buka **Cocokkan nilai stok dengan pembukuan**. Pemeriksaan memakai saldo saat ini sepanjang riwayat cabang. Filter tanggal berlaku untuk laporan periode.
4. Jika ada mutasi lama yang memenuhi syarat, cocokkan produk, tanggal, jumlah, biaya dan bukti asalnya. Centang konfirmasi lalu catat satu koreksi. Periksa saldo baru sebelum melanjutkan.

| Sumber barang | Debit | Kredit |
| --- | --- | --- |
| Stok awal atau setoran barang pemilik | 1201 Persediaan | 3101 Modal disetor |
| Kelebihan stok fisik | 1201 Persediaan | 4201 Pendapatan lain |

Nilai jurnal adalah jumlah dikalikan biaya per unit, dibulatkan ke dua desimal per mutasi. Jika nilainya nol, kartu stok tetap mencatat jumlah dan tidak ada jurnal nominal. Penerimaan ini tidak mengubah kas. Penjualan, pembelian, pembatalan dan opname tetap menggunakan alur masing-masing.

## Perlindungan data

- [Migrasi 22](../db/init/22-stock-postings.sql) berlaku untuk mutasi baru. Migrasi dan pemeriksaan saldo tidak membuat jurnal atas riwayat lama.
- Koreksi hanya dapat dilakukan pemilik jika seluruh selisih positif tepat sama dengan total mutasi yang belum tertaut. Stok negatif, batch FIFO yang tidak cocok, produk nonaktif bersaldo, jurnal manual persediaan atau jurnal tanpa cabang memerlukan pemeriksaan terpisah. Jangan mengulang penerimaan untuk menutup selisih.
- Sebelum menyimpan, server memeriksa kembali saldo, cabang, ID mutasi dan nominal. Koreksi mencatat pengguna, nomor mutasi dan tanggal hari ini dalam WIB. Jumlah stok dan jurnal periode lalu tetap utuh. Satu mutasi hanya dapat ditautkan ke satu jurnal.
- Formulir tambah stok memakai satu ID per pembukaan. Klien API lama yang tidak mengirim `requestId` harus memeriksa kartu stok sebelum mengulang permintaan. Jika `stockSource` tidak dikirim, sumbernya dianggap setoran pemilik.
- Valuasi FIFO memakai biaya sisa batch yang jumlahnya sesuai. Jika lapisannya tidak lengkap, aplikasi memakai HPP tersimpan sebagai estimasi dan memblokir koreksi. Pembulatan HPP rata-rata sampai empat desimal dapat menyisakan selisih kecil. Aplikasi tidak menghapus selisih tersebut.
- Filter periode dan cabang tersimpan di peramban per usaha, pengguna, peran dan penugasan cabang. Cabang dipulihkan setelah validasi direktori aktif. Bulan berjalan mengikuti kalender WIB. Perangkat lain memiliki preferensi sendiri.

## Verifikasi

Jalankan `npm test`, `npm run test:integration`, `python3 scripts/test-update.py`, `npm run lint`, `npm run build` dan `npm run test:load` sesuai [petunjuk proyek](../README.md). Gunakan database uji terpisah. Uji integrasi mencakup pengiriman ulang, dua usaha, dua cabang, varian, impor berulang, jurnal manual, FIFO dan koreksi historis serentak.

Untuk uji antarmuka, pilih cabang dan rentang tujuh hari. Catat stok awal 10 unit dengan biaya Rp8.000, jual 2 unit lalu tambah 3 unit dengan biaya sama. Bandingkan nilai stok dan akun 1201 setelah setiap langkah. Nilainya harus Rp80.000, Rp64.000 dan Rp88.000. Ganti mode Pemula dan Lanjutan, muat ulang halaman dan periksa kembali filter serta nilai.
