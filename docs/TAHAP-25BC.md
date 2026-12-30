# Tahap 25B + 25C · Akses dan aktivitas keamanan

## Sebelum memperbarui

1. Tuntaskan antrean offline pada perangkat asal, tutup shift dan selesaikan pengajuan. Cadangkan database, unggahan dan konfigurasi secara privat.
2. Ikuti [panduan update](UPDATE.md) untuk VPS yang didukung. Installer baru menjalankan SQL 01–31. Jika memperbarui manual dari SQL 30, terapkan [SQL 31](../db/init/31-security-events.sql) dengan pemilik skema sebelum menjalankan web baru. Gunakan ketiga role terbatas. Pertahankan `.env.local` dan kunci Authenticator lama.
3. Masuk kembali di setiap perangkat. Penanda aktivitas lama tidak berlaku. Sesi baru memiliki batas 2 jam dan penanda aktivitas bertanda tangan selama 15 menit. Penanda ini terikat ke ID sesi perangkat.
4. Pada VPS yang didukung, jalankan `bash update.sh verify` dan `bash update.sh ready`. Periksa izin berkas konfigurasi, pemisahan kredensial, RLS 28 tabel dan hak akses runtime. Tinjau kegagalan sebelum membuka layanan kembali.

## Super Admin

Buka **Aktivitas keamanan · 24 jam**. Panel memuat ulang setiap menit saat tab aktif. Pilih **Hanya yang perlu ditinjau** untuk melihat hingga 20 peristiwa terbaru yang perlu ditinjau. Angka di ringkasan menghitung seluruh periode, waktu ditampilkan dalam WIB.

- Periksa pembatasan percobaan masuk, pemulihan dan pengelolaan akun, konfirmasi yang gagal, pemakaian kode pemulihan serta penonaktifan Authenticator. Batas tercatat sekali saat percobaan pertama yang melebihi kuota database dalam suatu periode.
- Riwayat juga mencakup masuk dan pencabutan perangkat akun platform utama, aktivasi Authenticator, penggantian sandi database pengguna, perubahan status atau durasi lisensi dan pengarsipan atau penghapusan akun.
- Saat menyunting pelanggan, mengubah lisensi atau status, mereset sandi, mengarsipkan atau menghapus akun, masukkan sandi Super Admin sendiri. Jika 2FA aktif, gunakan kode baru atau satu kode pemulihan. Kode yang sudah terverifikasi tetap terpakai bila data pelanggan berubah sebelum penyimpanan selesai.
- Ringkasan global hanya mengirim jenis dan waktu. Cocokkan waktu dengan riwayat lisensi, notifikasi masuk dan daftar perangkat. Cabut sesi yang tidak dikenali. Bila kredensial terekspos, ganti di sumbernya dan sinkronkan konfigurasi privat. Ikuti [panduan 2FA](TAHAP-25A.md) sebelum mengganti kunci Authenticator.

## Data usaha dan berkas

- Sesi toko harus sesuai dengan pengguna, usaha dan cabang di database. Akses tetap mengikuti penugasan aktif. Security Hub menampilkan jaringan IP yang disamarkan serta bidang audit terpilih. Catatan historis di database tetap utuh.
- Pemilik dan bagian keuangan melihat berkas usahanya. Staf cabang membaca aset produk sesuai cakupan serta logo dan QRIS cabangnya. Manajer juga bisa membaca bukti kas dan foto yang terhubung dengan shift di cabang tersebut. Berkas lama yang belum ditautkan perlu diperiksa pemilik.
- Unggah satu berkas maksimal 5 MB. JPEG, PNG dan WebP satu bingkai hingga 16 megapiksel diproses ulang tanpa metadata asli. PDF dibatasi untuk bukti dan disajikan sebagai unduhan. Pemeriksaan format PDF tidak mencakup pemindaian malware.
- Gunakan `Content-Type: application/json` untuk API JSON. Batas umum 1 MiB, autentikasi 16 KiB, PIN 4 KiB, produk 5 MiB dan ekspor 16 MiB. Metode pembayaran toko tetap sama. Midtrans hanya untuk langganan.

## Pemeriksaan dan operasi

`security_events` menyimpan ID acak, jenis dan waktu. Role aplikasi toko tidak punya akses. Role autentikasi hanya bisa menambahkan jenis peringatan tertentu, dan role platform hanya dapat membaca. Trigger mencatat perubahan bersama transaksi. Pemilik skema tetap memiliki kewenangan administrasi. Jendela panel 24 jam tidak menghapus catatan. Pantau ukuran tabel dan batasi akses cadangan.

Untuk pengujian gunakan mesin terpisah sesuai [Tahap 23](TAHAP-23.md). Jalankan `npm ci`, `npm run audit:deps`, `npm run lint`, `npm run build` dan `npm run test:release`. Audit dependensi memerlukan akses registry npm dan gagal untuk tingkat tinggi atau kritis. Tinjau kembali override PostCSS saat memperbarui Next.js. Jangan menjalankan uji beban pada layanan aktif.
