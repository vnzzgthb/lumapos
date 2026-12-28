# Tahap 19 — Panduan awal dan mode Pemula

Pemilik dapat beralih antara **Pemula** dan **Lanjutan** di menu pengelola. Pemula menjadi tampilan awal. Pilihan tersimpan per usaha dan pengguna di peramban tersebut. Pergantian mode hanya mengubah tampilan. Peran, izin, riwayat dan data transaksi tetap sama.

## Dari akun baru sampai penjualan pertama

1. Isi nama dan pilih jenis usaha. Buka **Pengaturan usaha** untuk memeriksa bentuk usaha dan cara menghitung biaya persediaan. Pilihan Campuran mengaktifkan semua mode penjualan.
2. Periksa nama, kode cabang dan pajak yang dipungut. Gunakan **Kembali** untuk mengoreksi isian. Data baru dikirim saat memilih **Buat usaha** di langkah terakhir.
3. Isi uang laci dan rekening yang sudah ada. Boleh nol. Saldo awal positif otomatis masuk sebagai modal. Hindari mencatatnya lagi di menu keuangan.
4. Di Beranda, pilih satu cabang bila ada beberapa cabang aktif. Buka **Lihat semua langkah** untuk memilih tugas, atau **Lanjutkan** untuk membuka langkah berikutnya. **Sembunyikan** menutup panduan tanpa mengubah data. **Buka panduan awal** menampilkannya kembali.
5. Periksa rekening di **Uang masuk & keluar → Rekening & pencairan QRIS**. Status pembayaran pada panduan menunjukkan adanya kas laci aktif. Untuk QRIS, periksa juga gambar QR, rekening dan tarif secara terpisah sebelum berjualan.
6. Tambahkan produk yang dijual dan stok awal sesuai cabang. Untuk cabang khusus jasa, formulir Pemula memilih tipe Jasa secara otomatis. Jasa tidak memerlukan stok. Panduan mengecek apakah setidaknya satu produk aktif yang dijual memiliki stok atau tidak memerlukan pelacakan stok.
7. Buat akun kasir bila ada pegawai. Jika melayani pembeli sendiri, buka shift Anda di cabang yang sama. Pilih produk dan terima pembayaran ketika ada pembeli. Cek nota sebelum melanjutkan.

Panduan membaca data cabang di server. Shift yang dicek adalah shift pengguna saat ini. Penjualan berstatus selesai tetap terdeteksi walaupun di luar periode laporan. Panduan otomatis diringkas setelah penjualan pertama. Preferensi tampilan disimpan di perangkat bila penyimpanan peramban tersedia.

## Mencatat uang

| Kegiatan | Pilihan |
| --- | --- |
| Penjualan | Gunakan kasir. Penjualan otomatis masuk pembukuan. |
| Listrik atau gaji yang sudah dibayar | Pilih **Bayar biaya**, pilih keperluan dan rekening asal. |
| Setoran pemilik | Pilih **Tambah modal**. Saldo bertambah tanpa menambah laba. |
| Uang untuk kebutuhan pribadi | Pilih **Ambil uang pribadi**. Modal berkurang tanpa mengurangi laba. |
| Pendapatan di luar penjualan | Pilih **Pemasukan lain**, misalnya untuk bunga bank. |
| Dana QRIS yang sudah cair | Catat transfer dari akun QRIS ke rekening bank sesuai mutasi. |
| Selisih laci | Hitung ulang sebelum menutup shift. Sistem mencatat selisih otomatis saat penutupan. |

**Laporan** menampilkan keuntungan untuk cabang dan periode terpilih. Buka mode Lanjutan untuk 23 laporan, ekspor, pembelian, aset dan akuntansi. **Pusat bantuan** memuat video pengaturan awal, istilah dan petunjuk penyelesaian masalah.

## Verifikasi

- Jalankan `npm test`, `npm run test:integration` dengan PostgreSQL 16 lokal, `npm run lint` dan `npm run build`.
- Pada usaha latihan, cek validasi kode cabang, tombol kembali, simpan satu kali, sembunyikan dan buka kembali panduan, pencarian bantuan, pemutaran video serta penggantian mode setelah muat ulang.
- Bandingkan saldo dan laba sebelum dan setelah biaya, tambahan modal, pengambilan pribadi dan pendapatan lain. Periksa pemisahan cabang serta shift pribadi dan nota pertama di luar periode laporan.
- Rilis mengikuti [prosedur pembaruan](UPDATE.md). Tahap ini tidak menambah migrasi database, dependensi atau variabel lingkungan.
