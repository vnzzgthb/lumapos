# Tahap 21.1 • Konverter QRIS nominal

Fitur opsional ini menambahkan nominal dari kasir ke data QRIS statis milik usaha. LumaPOS membaca gambar di browser dengan jsQR dan merender kode dengan qrcode.react. Tidak ada layanan konversi pihak ketiga. Pembuatan QR tidak memindahkan uang, mengirim permintaan ke penyedia, atau membuktikan pelunasan.

## Sebelum mengaktifkan

- Terapkan [SQL 24](../db/init/24-native-qris.sql) setelah SQL 23 sesuai [prosedur pembaruan](UPDATE.md). Tidak ada aktivasi otomatis dan gambar statis lama tetap tersimpan.
- Pastikan penyedia QRIS mengizinkan penambahan nominal seperti ini. Dukungan pemindai dan penerimaan transaksi bergantung pada penyedia. Jika integrasi resmi diwajibkan, gunakan QRIS asli dari penyedia.
- Gunakan hanya gambar milik merchant yang benar dan pilih rekening pembukuan settlement QRIS 1104 milik cabang itu. Memilih rekening pembukuan tidak mengubah tujuan pembayaran di QRIS.
- Ikuti [ketentuan nominal Bank Indonesia](https://www.bi.go.id/id/fungsi-utama/sistem-pembayaran/ritel/kanal-layanan/QRIS/default.aspx) dan [kebijakan MDR](https://www.bi.go.id/id/publikasi/ruang-media/cerita-bi/Pages/mdr-qris.aspx). Batas penerbit bisa lebih rendah.

## Pengaturan pemilik

1. Buka **Saran & pesanan** pada mode Pemula atau **Bisnis & Kanal** pada mode Lanjutan. Pilih satu cabang lalu cari **QRIS toko**.
2. Pilih PNG, JPEG atau WebP sampai 5 MB berisi satu QRIS statis, atau baca gambar yang sudah tersimpan di pengaturan cabang.
3. Cocokkan nama, kota dan NMID dengan data resmi merchant. Coba nominal dalam rupiah bulat, misalnya `38000`. Pindai pratinjau untuk memeriksa penerima dan nominal tanpa menyelesaikan pembayaran.
4. Pilih rekening cabang dan tekan **Aktifkan di kasir**. Hanya pemilik yang dapat menyimpan, mengganti atau menonaktifkan konfigurasi. Tombol Pilih gambar QRIS untuk konversi memproses berkas di perangkat. Tombol Unggah gambar statis menyimpan gambar di server. Saat diaktifkan, data teks QRIS dan referensi rekening tersimpan di PostgreSQL. Log audit mencatat tindakan dan rekening, tanpa menyalin data QRIS.
5. Muat ulang POS yang telah terbuka setelah perubahan. Uji dahulu dengan aplikasi pembayaran yang digunakan pelanggan. Jangan mengaktifkan untuk pelanggan jika penerima atau nominal berbeda.

## Di kasir

Pilih **QRIS**. Jika tersedia beberapa rekening, pilih rekening yang terhubung. Pada pembayaran campuran, QR menampilkan porsi QRIS saja. Bila layar pelanggan terbuka, kode dan nominal di kedua layar mengikuti perubahan tagihan. MDR pada mode ini dipotong dari penerimaan toko dan tidak ditambahkan ke nominal QRIS pelanggan.

Periksa transaksi sukses di aplikasi merchant, termasuk nominal, waktu dan referensi yang belum dipakai untuk nota lain. Tekan **Konfirmasi pembayaran QRIS** hanya setelah cocok. Jika koneksi hilang ketika layar sudah dimuat, konversi tetap berjalan secara lokal. Penyelesaian transaksi QRIS membutuhkan koneksi. Periksa mutasi dan riwayat lebih dahulu jika respons terputus agar pelanggan tidak ditagih ulang.

Gunakan **Nonaktifkan QRIS nominal** untuk kembali ke alur QRIS sebelumnya. Gambar yang pernah disalin tidak bisa dicabut oleh LumaPOS. Untuk mengganti tujuan QRIS, hubungi penyedia. Gambar statis dan pengaturan dinamis berada di panel QRIS toko yang sama. Midtrans hanya untuk langganan.

## Batas teknis

- Mendukung profil QRIS MPM statis berkarakter ASCII cetak, metode `11`, IDR, negara ID, informasi penyedia, identitas QRIS nasional, nama dan kota. Struktur, panjang, duplikasi tag dan CRC diperiksa. QR dengan nominal, tip, biaya tambahan, format lain atau data rusak ditolak. CRC tidak menjamin identitas pemilik.
- Konverter mempertahankan data merchant, mengubah metode ke `12`, memasukkan nominal dan menghitung ulang CRC. Nominal Rp1 sampai Rp10.000.000 dengan panjang hasil maksimal 512 karakter. Kode tidak memiliki jaminan sekali pakai, referensi transaksi unik atau kedaluwarsa dari penyedia. Dua nota bernominal sama dapat menghasilkan QR identik.
- Fitur ini tidak memberikan notifikasi settlement atau verifikasi otomatis. Gunakan integrasi API resmi bila membutuhkan konfirmasi otomatis.

## Uji lokal

Gunakan build standalone bersih, PostgreSQL 16, Python dengan Playwright, Chromium, Pillow, qrcode dan zxing-cpp. Jalankan `npm run test:qris`. Pengujian memakai merchant fiktif, membaca balik kode tampilan dengan ZXing, serta memeriksa batas nominal, isolasi, pembayaran campuran, mode offline, pembatalan, stok, MDR dan audit. Tidak ada transaksi dengan penyedia nyata.
