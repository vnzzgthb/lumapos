# Tahap 18 — Pemulihan kasir dan rekonsiliasi rekening

## Update VPS

Selesaikan sinkronisasi di setiap perangkat, periksa konflik, tutup shift dan pengajuan, hentikan transaksi dan jeda auto-heal. Gunakan [prosedur update](UPDATE.md) dalam sesi terminal yang stabil.

```bash
cd /root/lumapos
bash update.sh && bash update.sh ready
```

Skrip menerapkan [SQL 19](../db/init/19-account-postings.sql) setelah SQL 18. Penanda dasar tetap 14. Jangan jalankan reset. Tutup semua tab lama setelah antrean kosong lalu buka kembali saat terhubung agar browser menggunakan versi terbaru.

## Jika kasir kehilangan koneksi

- Sebelum mengirim pembayaran, kasir menyimpan permintaan beserta kunci transaksi di IndexedDB. Jika penyimpanan gagal, aplikasi menahan pengiriman. Periksa izin dan ruang perangkat. Jangan menghapus data situs selama ada antrean.
- Di halaman kasir yang masih terbuka, tunai dan kasbon dapat masuk antrean. QRIS, transfer dan pembayaran campuran memerlukan jaringan. Respons elektronik yang hilang hanya memicu pencarian nota dengan kunci semula. Cocokkan mutasi di penyedia pembayaran sebelum menagih kembali.
- Bila tab tertutup di tengah pengiriman, buka POS memakai akun, cabang dan browser yang sama. Setelah batas tunggu 45 detik dari awal pengiriman, proses sinkronisasi berikutnya hanya mencari nota yang sudah ada. Nomor yang belum ditemukan masuk ke **Gagal Sync**. Periksa riwayat sebelum melanjutkan.
- Saat memuat ulang `/pos` tanpa jaringan, halaman bantuan menampilkan jumlah antrean terakhir jika tersedia di tab itu. Angka ini bisa tertinggal dari tab lain. Halaman memeriksa koneksi server dan membuka kembali kasir setelah tersambung. Login baru dan muat katalog tetap memerlukan jaringan. Cache service worker hanya memuat halaman bantuan publik.
- Di **Gagal Sync**, pilih **Cek nota** untuk verifikasi atau **Coba lagi** untuk satu transaksi. Sinkronisasi tetap memproses antrean tertunda biasa secara berurutan. Konflik lain menunggu keputusan kasir. Nota batal atau sudah direfund tidak ditampilkan sebagai penjualan berhasil. Jangan menghapus satu-satunya bukti penjualan.

## Cara membaca hasil keuangan

Pemeriksaan `ready` tetap menghitung saldo per usaha, cabang dan kode akun. [Pemeriksaan tambahan](../db/admin/account-review.sql) membandingkan rekening yang berbagi kode 1101–1104, termasuk yang sudah tidak aktif. Misalnya, kelebihan Rp100.000 di Bank A dan kekurangan Rp100.000 di Bank B menghasilkan dua selisih meskipun jumlah total cocok. Selisih terkonfirmasi menahan pemeriksaan kesiapan.

SQL 19 menambahkan referensi rekening pada jurnal non-laci untuk pembayaran, pembatalan dan cicilan baru. Saldo awal bank dari onboarding baru juga memiliki referensi. Mutasi laci mengikuti alur shift yang sudah ada agar tidak tercatat dua kali. Jurnal historis tidak diubah. Untuk nota lama, sumber pembayaran hanya dipakai bila rekening, cabang, kode, pesanan dan nominal bersih dapat dicocokkan secara unik.

Jika muncul **TINJAU**, seluruh kelompok yang tidak dapat dipetakan dikeluarkan dari hitungan selisih per rekening. Cocokkan jurnal dan bukti mutasi per rekening secara manual sebelum menyimpulkan saldo benar. Pemeriksaan ini tidak mengakses rekening bank eksternal.
