# Tahap 24 · Pendaftaran, paket dan QRIS toko

## Pembaruan VPS lama

Simpan cadangan privat. Selesaikan shift, pengajuan dan transaksi gateway kasir lama sebelum menjalankan `bash update.sh check` lalu `bash update.sh`. Skrip menghentikan pembaruan jika ada permintaan gateway kasir yang belum selesai. Cocokkan status di versi lama sebelum melanjutkan. Pertahankan berkas `.env.local`, volume dan tiga role database. Tidak ada SQL tambahan untuk instalasi yang sudah memakai SQL 29. Ikuti [panduan update](UPDATE.md) untuk verifikasi dan rollback.

Midtrans hanya melayani pendaftaran dan perpanjangan. Berkas contoh bagian 07 dan 08 menjelaskan kunci dan pengirim email. Variabel lama `MIDTRANS_*` tanpa awalan `BILLING_` diabaikan. Callback menerima pesanan langganan berawalan `LP-`. Tidak ada tombol, API pembayaran atau pemeriksaan status Midtrans di kasir. Riwayat lama tetap disimpan.

## Perubahan 24.1

Pelanggan hanya dapat memilih paket yang tersedia saat daftar atau memperpanjang akun. Layar pelanggan menampilkan durasi, total paket, penghematan voucher jika ada dan **Bayar dengan QRIS**. API pelanggan mengirim harga paket tanpa tarif dasar. Pilihan durasi bebas versi lama diabaikan. Untuk periode atau nominal khusus, Superadmin bisa mengatur tagihan pelanggan secara manual. Tagihan yang sudah terbit tetap berlaku.

Tidak ada perubahan SQL atau variabel lingkungan. Jika rentang hari lama tidak mencakup satu pun paket aktif, sesuaikan batas hari sebelum membuka pendaftaran.

## Harga dan pendaftaran

1. Buka **Super Admin → Langganan LumaPOS → Harga harian & voucher**. Tarif aktif lama tetap dipakai sampai Anda menyimpan perubahan.
2. Tekan **Isi contoh paket dan tarif Rp2.000/hari** jika ingin mengisi contoh berikut. Periksa harga, rentang hari dan voucher sebelum menekan **Simpan tarif harian dan paket**.

| Masa aktif | Contoh harga tetap |
| --- | ---: |
| 7 hari | Rp14.000 |
| 15 hari | Rp28.000 |
| 30 hari | Rp50.000 |
| 60 hari | Rp95.000 |
| 90 hari | Rp135.000 |
| 365 hari | Rp480.000 |

3. Tetapkan tarif harian positif dan batas 1–365 agar semua paket dapat dipilih. Harga paket kosong mengikuti tarif harian beserta diskon durasi. Harga paket 0 menyembunyikan paket sekaligus menolak pemilihannya di server. Tarif harian 0 menonaktifkan harga umum dan menutup pendaftaran.
4. Harga tetap sudah mencakup diskon durasi. Voucher dapat mengurangi harga tetap. Untuk tarif harian, sistem mengambil persentase terbesar dari diskon durasi dan voucher. Tarif harian khusus pelanggan tetap diprioritaskan pada perpanjangan. Harga yang telah ditagihkan tidak berubah.
5. Uji [OTP, QRIS dan callback](TAHAP-23.2.md) di instalasi Sandbox terpisah. Di `/signup` pilih paket, verifikasi email dan periksa data serta total. Di `/renew` pemilik memilih paket setiap kali membayar. Masa aktif bertambah sesudah pembayaran terverifikasi. Sisa masa aktif tetap dihitung.
6. Bila sudah membayar, periksa status tanpa membayar ulang. Gunakan browser dan domain yang sama selama sesi masih aktif. Bukti transaksi bisa diunduh atau dicetak ke PDF dari konfirmasi pendaftaran dan riwayat perpanjangan. Simulasi diberi label Sandbox. Pengingat H-7, H-3 dan H-1 memerlukan penjadwal dan email terverifikasi melalui pendaftaran mandiri.

## Kasir dan dashboard

- Pemilik membuka **Bisnis & Kanal** atau **Saran & pesanan** di mode pemula. Pilih satu cabang, lalu **QRIS, menu & pesanan → QRIS toko**. Unggah gambar statis atau gunakan gambar yang sudah tersimpan.
- Untuk nominal otomatis, tekan **Baca gambar cabang** atau **Pilih gambar QRIS**. Periksa merchant, NMID, rekening dan contoh nominal sebelum aktivasi. Lihat [konverter](TAHAP-21.1.md). Mengubah gambar statis tidak mengubah tujuan dinamis. Nonaktifkan QRIS nominal untuk kembali menggunakan gambar statis.
- Muat ulang kasir setelah perubahan. Kedua mode memerlukan pemeriksaan pembayaran di aplikasi merchant. [MDR](TAHAP-21.2.md) mengikuti rekening toko. Pembayaran lisensi tidak menambah omzet toko.
- Setelah Security Hub atau Keamanan, pilih **Pemula / Lanjutan**. **Pusat bantuan** berada tepat di bawah pilihan mode, di atas akses kasir. Pergantian tampilan tetap memakai data toko yang sama.

## Instalasi baru dan ikon C

Lihat [perintah instalasi](../README.md#tahap-24). Gunakan folder privat di akun Windows atau Linux yang sesuai. Di Windows sediakan psql.exe dalam PATH untuk mode native. Gunakan PostgreSQL 16 baru di 127.0.0.1 port 5432. Installer meminta sandi administrator postgres secara lokal. Docker memakai volume baru dan nama layanan bawaan. Jangan gunakan installer untuk memperbarui VPS lama.

Jika terhenti setelah membuat konfigurasi, jangan hapus database atau berkas. Periksa langkah terakhir dan lanjutkan melalui [panduan manual](../README.md#4-siapkan-database-kosong). Gunakan kredensial yang sudah dihasilkan. Jangan menjalankan ulang SQL pada database yang sudah terisi.

Di layar login pilih **Pasang LumaPOS di perangkat**. Pemasangan melalui browser menggunakan server yang sama. Ikon memakai etalase ungu dengan huruf L. Browser dapat menyimpan ikon lama sementara. Jangan menghapus data situs saat ada transaksi offline yang belum tersinkron.
