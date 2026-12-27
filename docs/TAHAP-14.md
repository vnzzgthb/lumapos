# Tahap 14 — Kasir saat koneksi terputus

Lihat [Tahap 18](TAHAP-18.md) untuk pemulihan otomatis saat tab muat ulang dan verifikasi pembayaran yang terputus.

## Sebelum berjualan

Buka LumaPOS melalui HTTPS, masuk ke akun kasir, buka shift dan tunggu sampai katalog serta rekening cabang dimuat. Gunakan perangkat dan profil browser yang sama hingga shift ditutup. Jika tersedia, pilih pemasangan aplikasi di menu browser. Pemasangan tidak wajib.

## Saat koneksi terputus

- Biarkan halaman kasir tetap terbuka. Tunai dan kasbon bisa masuk antrean lokal. Kasbon tetap memerlukan pelanggan. QRIS, transfer dan pembayaran campuran memerlukan koneksi.
- **Menunggu konfirmasi** berarti transaksi tersimpan di perangkat. Catat nomor sementara `OFF-…`. Stok, saldo dan jurnal server belum tentu berubah. Jangan masukkan ulang transaksi.
- Jika respons pembayaran elektronik terputus, LumaPOS hanya mencari nota yang sudah terbuat. Pastikan mutasi di penyedia pembayaran dan cocokkan dengan riwayat kasir sebelum memproses ulang.
- Jika penyimpanan gagal, jangan tutup halaman. Pertahankan keranjang dan periksa riwayat, koneksi serta ruang perangkat. Jangan hapus data situs.
- Jika halaman dimuat ulang saat offline, PWA menampilkan petunjuk pemulihan. Login baru dan pemuatan katalog memerlukan jaringan. Cache layanan hanya berisi halaman bantuan publik. Antrean menggunakan IndexedDB yang terpisah.

## Setelah tersambung

1. Buka POS dengan usaha, akun dan cabang asal. Sinkronisasi berjalan saat POS dibuka, kembali aktif atau mendapat koneksi. Saat gangguan sementara, jeda percobaan meningkat dari 5 hingga 60 detik. Antrean juga bisa dikirim manual.
2. Cocokkan nota dan nominal di Riwayat. Jika total server berbeda, transaksi baru dibatalkan bersama perubahan stok dan jurnalnya. Buka **Gagal Sync**, periksa alasan bersama pemilik, lalu coba lagi setelah penyebabnya teratasi. Jangan hapus satu-satunya catatan penjualan.
3. Pastikan antrean dan konflik kosong di setiap perangkat sebelum menutup shift, memperbarui aplikasi, atau berpindah perangkat. Cadangan VPS tidak memuat transaksi yang hanya ada di browser.

## Pemeriksaan rilis

Gunakan lingkungan uji dengan PostgreSQL dan dua tab dari profil yang sama. Putus jaringan setelah shift dan katalog siap. Antrekan tiga transaksi tunai masing-masing satu unit. Sambungkan jaringan lalu kirim ulang setiap permintaan dengan kunci yang sama. Harus ada tiga nota, tiga pembayaran, tiga jurnal seimbang dan pengurangan stok tiga unit. Uji juga respons QRIS yang terputus setelah server mencatat nota. Pengiriman ulang harus mengembalikan nota semula.

Tahap ini tidak menambah migrasi SQL. Gunakan [panduan pembaruan](UPDATE.md). Muat ulang halaman saat semua transaksi sudah selesai. Layanan tidak memaksa halaman kasir memuat ulang saat pembaruan tersedia.
