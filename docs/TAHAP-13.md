# Tahap 13 — Navigasi dan keranjang responsif

Di ponsel, tombol akun dan menu kasir menempati dua baris. Menu aktif bergeser masuk ke area yang terlihat. Setelah menggulir halaman panjang, gunakan tombol panah untuk kembali ke atas. Di desktop, menu pemilik tetap terjangkau saat halaman digulir.

Pada POS, pilihan kategori dan pencarian mengembalikan daftar produk ke awal. Jika tidak ada hasil, pilih **Tampilkan semua produk** untuk mereset kedua filter. Pencarian menu pemilik mengikuti daftar menu sesuai peran.

Panel keranjang memisahkan daftar yang bisa digulir dari total dan tombol bayar. Escape menutup satu lapisan setiap kali ditekan. Saat pembayaran sedang diproses, tunggu hasilnya. Setelah berhasil, **Transaksi Baru** mengembalikan kasir ke katalog.

## Pemeriksaan setelah pembaruan

1. Di ponsel, buka menu terakhir pemilik dan cek bahwa namanya terlihat. Pastikan pencarian, filter cabang dan tanggal bisa digunakan.
2. Gulir katalog panjang dalam Mode Ringan dan Glass. Periksa tombol kembali ke atas dan buka keranjang setelah memilih beberapa produk.
3. Buka pembayaran, lalu tekan Escape. Pastikan keranjang masih terbuka dan isinya sama. Tutup keranjang dan periksa posisi katalog.
4. Di tablet, putar layar dan periksa apakah total serta tombol bayar tetap dapat dijangkau. Pada layar pendek, gulir isi dialog jika perlu.
5. Aktifkan opsi kurangi gerakan di perangkat lalu muat ulang. Periksa bahwa pengguliran otomatis dan panel keranjang tidak memakai animasi gerak.

Ikuti [panduan pembaruan VPS](UPDATE.md). Tahap ini tidak menambah migrasi SQL, dependensi, atau variabel lingkungan.
