# Tahap 23.2 — Pendaftaran mandiri dan QRIS Midtrans

Pemilik usaha mendaftar di **/signup** melalui **Daftar usaha baru** di halaman masuk. Super Admin tetap bisa membuat, memperpanjang, menangguhkan dan mengelola akun secara manual. Tidak ada persetujuan admin untuk pembayaran yang berhasil diverifikasi.

## Persiapan

1. Siapkan cadangan dan ikuti [prosedur pembaruan](UPDATE.md). Terapkan [SQL 29](../db/init/29-self-service.sql) sesudah SQL 28 sebelum menjalankan versi web baru. Gunakan tiga role runtime sesuai README. Pada instalasi baru terapkan juga [hak runtime](../db/admin/runtime-roles.sql) setelah membuat role.
2. Gunakan aplikasi HTTPS publik dan database **terpisah** untuk Sandbox. Simulasi sukses membuat toko serta lisensi aktif di database yang terhubung. Matikan demo. Gunakan AUTH_SECRET acak minimal 32 karakter.
3. Gunakan merchant dengan [QRIS Core API](https://docs.midtrans.com/reference/qris) aktif. Masukkan Payment Notification URL pada dashboard merchant sesuai lingkungan, misalnya `https://uji.example.com/api/notifications/midtrans`. Pastikan endpoint POST dapat dijangkau Midtrans. Jangan menimpa notifikasi layanan lain. Konfigurasi langganan terpisah dari QRIS kasir.
4. Verifikasi domain pengirim [Resend](https://resend.com/docs/api-reference/emails/send-email) dan buat API key dengan izin pengiriman email. Gunakan alamat uji yang Anda kuasai. Sandbox Midtrans tidak menyimulasikan layanan email.
5. Atur variabel berikut hanya pada runtime server. Lihat [contoh konfigurasi](../.env.example). Jangan memasukkan rahasia ke Git, log, chat atau variabel NEXT_PUBLIC. Buat ulang container web sesuai konfigurasi Compose yang digunakan agar variabel terbaca.

| Variabel | Isi |
|---|---|
| BILLING_PUBLIC_URL | Origin HTTPS publik tanpa path |
| BILLING_MIDTRANS_MODE | sandbox untuk uji, production untuk produksi |
| BILLING_MIDTRANS_MERCHANT_ID | Merchant ID untuk lingkungan terkait |
| BILLING_MIDTRANS_SERVER_KEY | Server Key untuk lingkungan terkait |
| BILLING_MIDTRANS_SIGNATURE_SECRET_KEY | Signature Secret Key untuk verifikasi callback langganan |
| BILLING_RESEND_KEY | Kunci pengiriman Resend |
| BILLING_EMAIL_FROM | Alamat pengirim terverifikasi |
| LUMAPOS_BILLING_WORKER | true |

## Kunci Midtrans sejak Tahap 23.2.1

Di **Settings → Access Keys → General Credentials → Payment**, salin Merchant ID, Server Key dengan izin Core API Write dan Signature Secret Key dari lingkungan yang sama. Lihat [panduan Access Keys](https://docs.midtrans.com/docs/access-keys). Simpan semuanya di server. Aplikasi memakai Server Key saat membuat QRIS dan memeriksa status. Callback diverifikasi dengan Signature Secret Key. Jika nilai itu sudah diatur, tanda tangan dengan kunci lain akan ditolak. Untuk merchant lama yang kedua nilainya masih sama, variabel tanda tangan yang belum diisi tetap memakai Server Key. Gunakan kunci tanda tangan tersendiri saat membuat Server Key baru.

Untuk langganan saja, lengkapi bagian 07 dan 08 di [template](../.env.example). Bagian 09 menjelaskan QRIS lokal toko. Midtrans hanya dipakai untuk langganan. Jangan kirim kunci atau tangkapan layar berisi kunci ke pihak lain.

Gunakan [prosedur pembaruan VPS](UPDATE.md#konfigurasi-sejak-tahap-2321) untuk menerapkan perubahan. Jika callback mengembalikan HTTP 403, periksa lingkungan, pasangan merchant dan Signature Secret Key. Jangan membayar ulang. Periksa hasil notifikasi di Midtrans dan status transaksi di Super Admin.

## Membuka pendaftaran

1. Masuk ke **Super Admin → Langganan LumaPOS → Harga harian & voucher**. Atur [enam paket](TAHAP-24.md), tarif harian positif, batas hari dalam rentang 1–365, diskon durasi dan voucher. Harga nol menutup pendaftaran. Pastikan nominal setelah diskon sesuai batas merchant.
2. Periksa status penjadwal, lalu pilih **Buka pendaftaran**. Sakelar awal tertutup. Pemeriksaan konfigurasi hanya memeriksa kelengkapan. Pastikan email dan QRIS benar-benar bekerja sebelum membuka akses publik.
3. Buka **/signup** di jendela pribadi. Verifikasi OTP email yang berlaku 10 menit dengan batas lima percobaan. Gunakan browser yang sama. Kode baru bisa diminta setelah 60 detik, maksimal lima kali per alamat per jam. Batasi trafik berlebihan di proxy dan pastikan header IP diteruskan dari proxy tepercaya.
4. Isi nama, usaha, WhatsApp dan kata sandi. Periksa paket dan total, lalu pilih **Bayar dengan QRIS**. Contoh paket 15 hari seharga Rp28.000 dengan voucher 20% menghasilkan Rp22.400. Server memvalidasi ulang harga dan menyimpan rinciannya. QRIS diminta untuk 15 menit. Selama masih menunggu, muat ulang halaman untuk melanjutkan tagihan yang sama.
5. Dalam Sandbox salin URL dari **Buka gambar QRIS** ke [simulator QRIS](https://simulator.sandbox.midtrans.com/v2/qris/index). Hindari pembayaran riil. Periksa callback dan status lunas di Super Admin. Uji juga QRIS yang kedaluwarsa. Hanya buat QRIS pengganti setelah status lama ditutup oleh server.
6. Setelah pembayaran terverifikasi, pastikan satu pemilik, satu toko, satu cabang dan satu tagihan lunas muncul. Periksa email aktivasi yang memuat masa aktif dan tautan masuk sesuai `BILLING_PUBLIC_URL`. Email OTP dan aktivasi tersedia dalam HTML dan teks biasa. Login melalui **Admin Utama** memakai email serta kata sandi yang dibuat saat pendaftaran. Toko awal memakai mode hybrid, usaha perorangan, HPP rata-rata bergerak, pajak dan saldo awal nol. Kuota awal satu cabang dan tiga staf dapat diubah Super Admin.
7. Di **Perpanjang langganan** atau **/renew**, pilih paket dan buat tagihan. Uji QRIS ulang. Masa aktif bertambah dari akhir masa aktif atau saat pembayaran diverifikasi jika sudah kedaluwarsa. Akun kedaluwarsa perlu login ulang setelah pembayaran. Setiap tagihan baru dibayar dengan QRIS, tanpa autodebet. Transaksi Snap lama masih bisa diselesaikan.

### 23.2.2 — Pemulihan verifikasi email

Setelah menekan **Kirim kode verifikasi**, kolom enam digit muncul sebelum layanan email selesai merespons. Jika email sudah masuk meski pengiriman belum terkonfirmasi, gunakan kode itu. Saat kembali dari aplikasi email, buka **/signup** di browser, profil dan domain yang sama. Memuat ulang halaman memulihkan langkah verifikasi dan sisa waktu kirim ulang selama sesi masih berlaku.

Jika berganti domain atau menghapus cookie, minta kode baru di domain yang akan dipakai. Gunakan **Ganti email** untuk memperbaiki alamat. Perubahan ini tidak memerlukan variabel lingkungan atau migrasi tambahan dari 23.2.1.

## Operasional

- [Notifikasi Midtrans](https://docs.midtrans.com/docs/handle-after-payment) diperiksa tanda tangannya dan dikonfirmasi kembali ke API status. Server mencocokkan merchant, order, jenis pembayaran, mata uang, nominal, status dan ID transaksi. Akun dan data toko dibuat bersama tagihan lunas dalam satu transaksi. Dana lisensi tidak menambah omzet atau kas toko.
- Penjadwal memeriksa hingga 30 transaksi tertunda per putaran setiap menit dan mencoba ulang setelah kegagalan. Penutupan pendaftaran tidak membatalkan pembayaran yang sudah dibuat. Apabila sudah membayar, gunakan **Periksa pembayaran** dan hindari membayar ulang.
- Super Admin menampilkan hingga 50 pendaftaran tertunda serta ringkasan 20 pembayaran terakhir, termasuk jumlah dan waktu callback terakhir. Jika ada konflik email atau pembayaran masuk setelah tagihan ditutup, cocokkan referensi di dashboard merchant dan selesaikan secara manual sebelum mencatat hasil. Catatan penyelesaian tidak mengembalikan dana atau menerbitkan akun.
- Email aktivasi masuk antrean saat akun dibuat. Pengingat untuk pemilik yang mendaftar mandiri diperiksa per jam saat sisa masa aktif memasuki jendela H-7, H-3 dan H-1. Sistem melewati jendela yang terlewat dan akun yang baru dibuat dalam satu jam terakhir. Pengiriman gagal dicoba kembali setelah lima menit. Akun manual tetap mengikuti pengaturan sebelumnya.
- Kata sandi pendaftar disimpan sebagai hash. Data sementara pendaftaran yang ditutup atau selesai dibersihkan setelah tujuh hari. Data akun dan riwayat tagihan tetap tersedia. Status OTP dibersihkan setelah dua jam.
- Sebelum berpindah lingkungan atau mengembalikan versi aplikasi, tutup pendaftaran dan selesaikan seluruh transaksi tertunda. Gunakan kredensial, database dan URL notifikasi produksi yang sesuai. Hindari menjalankan aplikasi lama saat masih ada QRIS baru yang perlu ditangani.
