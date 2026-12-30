# Tahap 25A · Keamanan akun

## Memperbarui VPS

1. Tuntaskan antrean offline, tutup shift dan simpan cadangan privat. Ikuti [panduan update](UPDATE.md). `bash update.sh check` memeriksa rencana. `bash update.sh` menerapkan [SQL 30](../db/init/30-account-security.sql) sesudah SQL 29. Untuk instalasi manual, jalankan SQL 30 sebagai pemilik skema dan periksa tiga role runtime sebelum menjalankan web baru.
2. Pertahankan `.env.local`. Installer baru membuat `AUTH_MFA_KEY` secara otomatis. Pada server lama, pastikan variabel itu belum terisi. Jika belum, buat kunci sekali dengan `openssl rand -hex 32` di terminal privat. Salin hasil ke satu baris aktif `AUTH_MFA_KEY=...`. Gunakan nilai berbeda dari `AUTH_SECRET` dan sandi. Simpan salinan terenkripsi di luar VPS. Jangan mengirim hasilnya di chat, tangkapan layar atau Git.
3. Untuk notifikasi Superadmin, isi `PLATFORM_SECURITY_EMAIL` dengan alamat pengelola. Email keamanan menggunakan `BILLING_RESEND_KEY`, `BILLING_EMAIL_FROM` dan origin HTTPS `BILLING_PUBLIC_URL` atau `NEXT_PUBLIC_SITE_URL`. Periksa alamat pengirim dan domain. Tidak perlu mengubah konfigurasi QRIS. Lihat [contoh](../.env.example).
4. Jalankan `bash update.sh` setelah mengubah konfigurasi agar container membaca perubahan. Periksa `bash update.sh verify` dan `bash update.sh ready`. Masuk kembali sebagai Superadmin karena sesi lama belum memiliki identitas perangkat. Pastikan jam server dan HP otomatis.
5. Bila kunci belum disiapkan, pemasangan Authenticator belum tersedia. Jangan menghapus atau mengganti kunci yang sudah dipakai. Server memerlukannya untuk memeriksa kode dan kode cadangan. Saat memulihkan backup gunakan kunci yang sesuai dengan database, cabut sesi dan periksa ulang konfigurasi 2FA. Backup lama dapat memuat status kode pemulihan yang sudah berubah. Batasi akses sampai verifikasi selesai. Versi sebelum 25A tidak memeriksa 2FA, sehingga jangan membukanya ke publik setelah rollback.

## Mengaktifkan Google Authenticator

- Superadmin membuka **Keamanan akun** di dashboard. Pemilik membuka **Security Hub / Keamanan → Keamanan akun**. Verifikasi dua langkah bersifat pilihan untuk masing-masing akun. Sebaiknya aktifkan pada Superadmin terlebih dahulu.
- Masukkan kata sandi saat ini. Tekan **Pasang Authenticator**, pindai QR di aplikasi atau masukkan kunci manual di HP yang sama. Rahasiakan keduanya. Masukkan kode 6 digit dalam waktu 10 menit di sesi yang sama. Sesi lain akan diputus saat aktivasi.
- Simpan delapan kode pemulihan sebelum menutup panel. Masing-masing dapat dipakai satu kali sebagai pengganti kode aplikasi setelah kata sandi benar. Tunggu kode baru bila kode sebelumnya sudah dipakai.
- Ganti HP dengan masuk memakai kode Authenticator atau kode cadangan. Nonaktifkan 2FA dengan kata sandi dan satu kode lain, lalu pasang ulang. Simpan daftar baru dan buang daftar lama. Jika semua kode dan perangkat hilang, hubungi operator untuk verifikasi kepemilikan. Reset sandi tidak menghapus 2FA.

## Perangkat dan pemulihan akun

- Riwayat menampilkan hingga 12 sesi terakhir. Nama browser dan sistem operasi adalah perkiraan. Status sesi menunjukkan masa berlaku dan pencabutan, bukan bukti perangkat sedang online. Superadmin dapat memutus satu atau seluruh sesi lain. Login baru pemilik tetap menggantikan sesi sebelumnya. Pemutusan perangkat pegawai tetap tersedia di Security Hub. Pemutusan berlaku saat pemeriksaan server berikutnya. Perangkat offline tidak dapat langsung menerima perintah.
- Setiap login berhasil pada akun Superadmin dengan alamat penerima dan pemilik daftar mandiri terverifikasi memicu pengiriman notifikasi jika email aktif. Kegagalan pengiriman dicatat tanpa isi email dan tidak membatalkan login.
- Pemilik yang mendaftar mandiri memilih **Login Dashboard Admin Utama → Lupa kata sandi?**. Buka tautan terbaru dalam 15 menit. Gunakan minimal 12 karakter dan maksimal 72 byte. Saat penggantian berhasil, sesi lama dicabut dan tautan tidak bisa digunakan lagi. Akun buatan admin meminta bantuan pengelola. PIN pegawai dan sandi Superadmin dari konfigurasi server tidak dapat diubah lewat email ini.
- Percobaan login dibatasi di PostgreSQL lintas proses dan juga di memori aplikasi. Pastikan proxy tepercaya menimpa header IP klien. Jika terkena batas sementara, ikuti pesan waktu tunggu. Login pemilik dan PIN pegawai tetap memiliki penguncian 15 menit setelah lima kesalahan berturut-turut.

## Verifikasi lokal

Gunakan mesin uji dengan PostgreSQL 16, Chromium dan konfigurasi pengujian pada [Tahap 23](TAHAP-23.md). Jalankan `npm run lint`, `npm run build` lalu `bash scripts/test-release.sh`. Uji keamanan menggunakan database sementara, email simulasi, serta pembangkit kode uji independen. Periksa pengiriman email nyata dan pindai QR dengan HP sendiri sebelum membuka akses pengguna.
