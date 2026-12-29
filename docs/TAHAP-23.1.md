# Tahap 23.1 — Perpanjangan harian dan Midtrans Snap

Fitur ini menagih pemilik usaha untuk lisensi LumaPOS. Pembayaran tidak masuk ke laci, omzet, stok atau jurnal toko. Pelanggan memilih sendiri durasi dan melakukan pembayaran setiap kali memperpanjang. Sistem tidak menyimpan kartu dan tidak mendebit saldo berkala.

## Harga dan perpanjangan

1. Terapkan [SQL 28](../db/init/28-flexible-billing.sql) setelah SQL 27 lewat prosedur pembaruan biasa. Instalasi baru memerlukan role runtime sesuai README. Akun lama tetap memakai [tagihan berkala](TAHAP-22.md). Tarif harian awal Rp0 dan semua diskon awal 0%.
2. Di **Super Admin → Langganan LumaPOS → Harga harian & voucher**, isi harga rupiah bulat hingga Rp2.000.000 per hari, rentang 1–365 hari dan diskon 0–99% pada 30, 90, dan 365 hari. Persentase harus tetap atau naik. Di **Tagihan → Harga harian khusus**, nilai kosong mengikuti tarif umum dan 0 menonaktifkan tarif harian untuk akun tersebut. Harga khusus positif dapat digunakan meski harga umum 0.
3. Voucher diatur satu per baris, misalnya `HEMAT 20`. Kode sepanjang 3–24 karakter dapat memakai huruf, angka, garis bawah atau tanda hubung. Maksimum 50 kode unik. Voucher dapat digunakan berulang sampai dihapus. Sistem memakai diskon terbesar antara durasi dan voucher. Total dibulatkan ke rupiah terdekat, setengah ke atas, minimal Rp1.
4. Pemilik memilih **Perpanjang langganan** di dasbor atau membuka `/renew`. Pilih jumlah hari, terapkan voucher, lalu pilih **Buat tagihan**. Contoh Rp2.000 × 30 hari dengan diskon 10% menghasilkan Rp54.000. Voucher 20% menghasilkan Rp48.000. Server memeriksa ulang harga, durasi, versi dan identitas usaha.
5. Jika ada tagihan terbuka, bayar nominalnya atau pilih **Ubah durasi** lalu **Ganti tagihan** sebelum transfer. Nomor lama ditandai batal. Perubahan tarif tidak mengubah tagihan yang sudah terbit. Hanya satu tagihan terbuka per lisensi. Pengaturan penerbitan berkala tetap terpisah dari tarif harian.
6. Pilih **Bayar via Midtrans** jika tersedia. Untuk transfer manual, ikuti prosedur konfirmasi admin Tahap 22. Selama Snap diproses, penggantian tagihan dan konfirmasi manual dikunci. Setelah dana terverifikasi, durasi ditambahkan dari akhir lisensi atau waktu konfirmasi, mana yang lebih akhir. Satu hari dihitung 24 jam. Konfirmasi berulang tidak menambah masa aktif lagi.

Pemilik dengan sandi aktif yang masa lisensinya sudah habis dapat masuk ke halaman perpanjangan terbatas dan harus masuk ulang setelah membayar. Akses kasir dan dasbor tetap dibatasi selama sesi khusus itu. Akun ditangguhkan, akun yang wajib mengganti sandi pertama dan pemilik tanpa usaha harus menghubungi admin. Lisensi Lifetime tidak perlu diperpanjang.

## Konfigurasi server

Gunakan variabel runtime terpisah dari konfigurasi kasir. Simpan kredensial hanya pada pengelola rahasia server. Jangan masukkan nilai rahasia ke Git, chat, log atau variabel publik.

| Variabel | Penggunaan |
| --- | --- |
| `BILLING_MIDTRANS_MODE` | `sandbox` pada server dan database uji terisolasi, `production` pada layanan riil |
| `BILLING_MIDTRANS_MERCHANT_ID` | Merchant penerima pembayaran lisensi |
| `BILLING_MIDTRANS_SERVER_KEY` | Server Key untuk lingkungan yang sama |
| `BILLING_PUBLIC_URL` | Origin HTTPS publik aplikasi tanpa path |
| `LUMAPOS_BILLING_WORKER` | `true` untuk proses penagihan berkala Tahap 22 dan pemeriksaan ulang maksimal 30 pembayaran per putaran |

- Tanpa konfigurasi lengkap, gunakan pembayaran manual. Mulai ulang layanan setelah mengatur variabel. Halaman pembayaran memakai redirect Snap dan tidak memerlukan kunci di browser.
- Atur Payment Notification URL di dashboard merchant ke origin HTTPS aplikasi dengan path `/api/notifications/midtrans`. URL selesai mengarah ke `/renew`. Pastikan notifikasi merchant lain tetap diarahkan ke layanan yang tepat jika akun dipakai bersama. Aktifkan pilihan QRIS dan metode lain yang dikehendaki di akun Snap. Ketersediaan mengikuti pengaturan merchant.
- Gunakan database uji terpisah. Pembayaran Sandbox yang berhasil juga memperpanjang lisensi di database yang terhubung. Jangan hubungkan kredensial Sandbox ke database pelanggan. Selesaikan pembayaran tertunda sebelum mengganti mode atau merchant.
- Periksa [panduan integrasi Snap](https://docs.midtrans.com/docs/snap-snap-integration-guide), [notifikasi](https://docs.midtrans.com/reference/handling-notifications) dan [status transaksi](https://docs.midtrans.com/reference/get-transaction-status).

## Rekonsiliasi dan gangguan

Notifikasi pesanan langganan berawalan `LP-` diperiksa dengan kunci khusus langganan. Sistem meminta status ke Midtrans dan memeriksa merchant, ID, mata uang, nominal dan status. URL kembali tidak melunasi tagihan. Ketika halaman perpanjangan terbuka, transaksi aktif diperiksa ulang. Tombol **Periksa status pembayaran** juga tersedia. Jangan membayar lagi jika sudah ada debit.

Halaman Snap diminta berlaku 30 menit. Jika status belum tersedia, periksa ulang sebelum membuka sesi baru. Jika konfigurasi berubah atau layanan terputus, pulihkan akses merchant sebelumnya dan periksa status. Jika pembayaran sukses tiba setelah tagihan dibatalkan, admin meninjau transaksi di luar siklus. Cocokkan dengan dashboard merchant dan catat penyelesaian manual. Pencatatan tidak otomatis mengembalikan dana atau mengubah lisensi. Ringkasan bulanan menampilkan nilai bruto menurut waktu konfirmasi WIB termasuk rincian manual, Midtrans dan simulasi.

## Verifikasi

`npm run test:renewal` menggunakan PostgreSQL sementara, build standalone non-demo dan simulasi Snap lokal tanpa trafik ke Midtrans. `npm run test:release` menyertakan skenario ini beserta pemeriksaan browser sesuai [Tahap 23](TAHAP-23.md).

Sebelum produksi, gunakan Sandbox Midtrans di staging. Periksa pilihan QRIS, notifikasi HTTPS, penutupan halaman sebelum kembali, satu pembayaran berhasil, pembayaran kedaluwarsa, status di dashboard merchant dan hasil perpanjangan di dua akun uji. Simpan bukti tanpa kredensial.
