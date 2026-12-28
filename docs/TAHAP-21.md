# Tahap 21 • Bisnis, pembayaran dan kanal penjualan

## Persiapan

Terapkan [SQL 23](../db/init/23-commerce.sql) setelah SQL 22 melalui [prosedur pembaruan](UPDATE.md). Migrasi menambahkan tabel dengan pembatasan akses per usaha, fungsi kanal, pemeriksaan shift dan kunci jurnal. Tidak ada pemutaran ulang transaksi lama. Uji dahulu pada salinan terisolasi. Matikan tautan dan selesaikan semua pembayaran tertunda sebelum mengganti konfigurasi atau memulihkan versi web.

## Pemilik

Buka **Saran & pesanan** di mode Pemula atau **Bisnis & Kanal** di mode Lanjutan. Keduanya memakai data yang sama.

- Bagian kinerja memakai 30 hari berjalan, terlepas dari bulan buku. Tagihan merupakan jumlah nilai akhir nota selesai. Laba kotor mengikuti perhitungan HPP di POS. Nota void tidak dihitung.
- Rekomendasi pembelian memakai rata-rata jumlah terjual dalam satuan dasar. Target stok adalah nilai terbesar antara kebutuhan 14 hari dan batas pemesanan ulang. Kekurangan dibulatkan ke atas. Stok yang tidak terjual bisa ditinjau untuk promo. Perhitungan ini tidak mencakup waktu kirim, pesanan masuk atau pola musiman.
- Daftar pelanggan menampilkan hingga 15 member yang terakhir membeli lebih dari 30 hari lalu, diurutkan menurut jumlah nota. Gunakan CRM untuk memeriksa poin dan membuat voucher. Tidak ada pengiriman pesan otomatis.
- Pilih semua cabang dan atur tanggal awal filter ke bulan yang ingin ditutup. Hanya pemilik yang dapat menutup bulan lampau dengan jurnal seimbang dan tanpa shift lama terbuka. Kunci melindungi jurnal dan barisnya. Ini penguncian periode, tanpa jurnal pemindahan saldo ke laba ditahan. Pembukaan kembali perlu alasan dan direkam dalam audit.

## Pesanan pelanggan

1. Pilih satu cabang. Buat **Menu QR** untuk nomor meja atau kosongkan untuk ambil di toko. Unduh SVG sebelum menutup tampilan. Gunakan alamat HTTPS toko yang dapat dibuka pelanggan.
2. Pelanggan memindai kode, memilih barang dan menunjukkan nomor pesanan. Subtotal awal bisa berubah karena harga grosir, pajak, layanan atau pembulatan.
3. Buka **Pesanan Kanal** di POS. Terima setelah memeriksa stok, atau batalkan. Pesanan yang masuk belum mencadangkan stok. Selesaikan dalam shift aktif setelah menerima pembayaran tunai. Harga dan ketersediaan diperiksa lagi di checkout. Jika ditolak karena perubahan harga, periksa kembali sebelum membuat pesanan pengganti.
4. Nota, jurnal, stok dan tiket dapur mengikuti checkout POS saat selesai. Nomor meja menunjukkan asal pesanan. Menu QR tidak membuka sesi denah meja atau memungut pembayaran online. Antrean menampilkan maksimal 100 pesanan, mendahulukan pesanan terbuka lalu riwayat 24 jam.

Setiap QR berisi tautan dengan token pada fragmen URL. Siapa pun yang memegangnya bisa membuka menu dan mengirim pesanan ke cabang tersebut. Cabut tautan yang bocor lalu cetak ulang. Akses lama berhenti, pesanan tersimpan tetap ada. Jangan membagikan kunci mitra ke pelanggan.

## Penghubung mitra

Kanal `shopee`, `tokopedia`, `gofood`, `grabfood` dan `shopeefood` memakai kontrak LumaPOS yang sama. Setiap kombinasi kanal dan cabang memiliki satu kunci tersendiri. Hanya hash kunci tersimpan. Belum ada konektor langsung ke API vendor. Aktivasi nyata memerlukan akun mitra, pemetaan produk, autentikasi vendor dan proses penghubung yang mengambil stok, memasukkan pesanan dan meneruskan status. Kunci yang dibuat di sini tidak memberikan akses ke akun vendor.

Gunakan `POST /api/channel` melalui HTTPS dengan `Content-Type: application/json` dan `Authorization: Bearer <kunci>`. Berikut contoh isi permintaan untuk penghubung yang berjalan di server.

| Operasi | JSON |
| --- | --- |
| Ambil produk dan stok | `{"channel":"gofood"}` |
| Kirim pesanan | `{"channel":"gofood","reference":"A-123","items":[{"id":"<id dari katalog>","qty":2}]}` |
| Baca status | `{"channel":"gofood","reference":"A-123"}` |

Respons sukses berada di `data`. Katalog berisi `products` dengan ID jual, SKU, ID produk, varian, nama, harga dan stok satuan dasar. Stok `null` berarti tidak dilacak. Menu pelanggan hanya memperlihatkan ketersediaan. Produk tunggal, varian aktif dan jasa tanpa resep didukung. Harga ojol berlaku untuk tiga layanan makanan. Penghubung perlu memeriksa kesesuaian harga dan biaya dengan vendor sebelum operator menerima pembayaran. Gunakan laci tunai untuk COD atau rekening settlement ojol/dompet elektronik 1104 yang sesuai. Komisi, retur, diskon vendor dan pencairan bank perlu direkonsiliasi terpisah.

Gunakan referensi stabil sepanjang 1–90 karakter huruf ASCII, angka, titik, garis bawah, titik dua atau tanda hubung. Kirim ulang referensi dan daftar barang yang sama saat koneksi terputus. Perubahan isi dengan referensi sama ditolak. Maksimal 40 item unik per pesanan dan 1–999 unit per item. Status pesanan adalah `new`, `accepted`, `cancelled` atau `completed`. Status ini mewakili proses pesanan kanal. Periksa riwayat POS untuk void setelah transaksi selesai.

## QRIS dinamis opsional

QRIS manual tetap tersedia. Seluruh variabel `MIDTRANS_*` kosong secara bawaan. Adaptor uji untuk [Midtrans Core API](https://docs.midtrans.com/reference/qris) dibatasi ke satu usaha dan satu cabang per instalasi. Untuk evaluasi terisolasi, atur `MIDTRANS_MODE` ke `sandbox` dan tambahkan `MIDTRANS_BUSINESS_ID`, `MIDTRANS_OUTLET_ID`, `MIDTRANS_MERCHANT_ID` serta `MIDTRANS_SERVER_KEY` secara privat di lingkungan server uji. Jangan masukkan kunci ke chat, log, repositori atau variabel publik. Gunakan database uji karena settlement sandbox juga menghasilkan nota. Jangan mengganti mode atau merchant di tengah permintaan.

- Siapkan rekening settlement QRIS 1104 dan URL notifikasi HTTPS `/api/notifications/midtrans`. Pilih QRIS tunggal, tanpa split, nomor meja atau biaya tambahan. Gunakan **Buat QRIS dinamis** saat online.
- Pratinjau checkout dibatalkan sebelum membuat tagihan. Tidak ada pengurangan stok permanen saat QR dibuat. Hanya status settlement yang terverifikasi terhadap ID, merchant, mata uang, jenis pembayaran dan jumlah yang memicu checkout. Webhook bertanda tangan dan pemeriksaan berkala memakai jalur yang sama.
- Saat koneksi terputus, buka kembali POS pada cabang dan akun kasir yang sama. Jangan menagih ulang. Status tertunda atau perlu pemeriksaan menghalangi penutupan shift. Cocokkan referensi dengan penyedia dan periksa rekening, stok, voucher serta harga. Setelah masalah diperbaiki, periksa status lagi. Jika status tetap tidak diketahui, eskalasikan ke penyedia dan admin database untuk rekonsiliasi manual. Jangan menghapus permintaan atau memaksakan status lunas.
- Sebelum penggunaan nyata, uji respons penyedia, notifikasi, pembatalan, kedaluwarsa dan pencairan di sandbox resmi. Uji otomatis hanya memakai respons simulasi lokal.

## Verifikasi lokal

Gunakan build standalone bersih, PostgreSQL 16 dan Chromium Playwright seperti uji kasir. Jalankan `npm run test:commerce`. Skrip memakai database sementara dan penyedia lokal tiruan, termasuk notifikasi bersamaan, nominal salah dan pemulihan status. Jangan mengarahkan tes ke server produksi.
