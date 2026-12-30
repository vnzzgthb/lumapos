# Tahap 22 — Langganan, tagihan dan penjadwal

Tagihan ini untuk pemilik usaha yang menggunakan LumaPOS. Penerimaan langganan terpisah dari omzet, QRIS, jurnal dan laci kasir setiap toko. Seluruh akun lama mulai dengan penagihan nonaktif.

## Admin Utama

1. Buka `/superadmin` lalu **Tagihan** pada akun yang sudah membuat usaha. Gunakan lisensi berjangka yang tidak ditangguhkan. Masukkan harga rupiah bulat dan periode 7–3650 hari. Centang **Aktifkan tagihan berulang** dan simpan.
2. Pilih **Terbitkan sekarang** untuk menerbitkan satu tagihan lebih awal. Untuk seluruh akun yang memenuhi syarat, **Proses tagihan mendatang** menjalankan pemeriksaan yang sama dengan penjadwal. Tagihan terbit mulai 7 hari sebelum lisensi habis, atau 6 hari untuk periode 7 hari. Akun yang lewat tempo juga diperiksa. Hanya satu tagihan dapat terbuka per akun.
3. Periksa **Lihat tagihan terbuka**. Urutannya berdasarkan jatuh tempo. Tombol **Salin pengingat** menyalin pesan agar admin bisa memeriksa dan mengirimnya sendiri. Pemilik yang masih memiliki akses melihat tagihan di dasbor dan 12 tagihan terbaru yang terbuka atau lunas. Sejak tahap 31, tautan WhatsApp khusus pemilik dengan lisensi aktif menggunakan `ADMIN_WHATSAPP` di server. Akun kedaluwarsa tetap mengikuti pembatasan akses. Hubungi pelanggan lewat saluran yang disepakati.
4. Setelah memeriksa mutasi rekening, masukkan nominal penuh dan referensi unik transaksi bank (3–80 karakter, huruf, angka atau `._:/-`). Centang verifikasi dan pilih **Konfirmasi lunas** satu kali. Belum ada penarikan dana, verifikasi melalui gateway, pembayaran sebagian atau pengiriman pesan otomatis.
5. Periksa waktu akhir yang baru. Sistem menambahkan periode ke waktu yang lebih akhir antara jatuh tempo dan saat pembayaran dikonfirmasi, tanpa mengubah kuota. Misalnya, bila masih tersisa dua hari dan pelanggan membayar 30 hari, sisa masa aktif menjadi 32 hari. Jika lisensi sudah habis, pelanggan memperoleh 30 hari penuh. Waktu ditampilkan dalam WIB. Ringkasan lunas bulan ini mengikuti tanggal konfirmasi WIB.

## Koreksi dan pemulihan

- Untuk memperbaiki harga atau periode saat ada tagihan terbuka, pilih **Batalkan tagihan**, isi alasan dan pilih **Batalkan dan jeda penagihan**. Simpan pengaturan baru dan aktifkan kembali bila sudah sesuai.
- Perpanjangan manual, penangguhan, pergantian paket, perubahan pemilik, Lifetime dan pengarsipan membatalkan tagihan terbuka. Pergantian paket atau pemilik, Lifetime dan pengarsipan juga menonaktifkan penagihan. Jangan melakukan perpanjangan manual sesudah konfirmasi lunas untuk periode yang sama.
- Jika koneksi putus saat konfirmasi, buka ulang riwayat. Pengulangan dengan tagihan, nominal dan referensi yang sama tidak menambah masa aktif dua kali. Referensi yang sudah dipakai di tagihan lain ditolak. Pembatalan hanya berlaku untuk tagihan terbuka.
- Setelah memulihkan backup, cocokkan pembayaran dengan mutasi rekening sejak waktu backup dan periksa lisensi sebelum mengaktifkan penjadwal kembali.

## Infrastruktur

1. Ikuti [panduan pembaruan](UPDATE.md) sampai [SQL 27](../db/init/27-saas-billing.sql). Untuk instalasi baru, pasang role runtime sesuai README. Akun aplikasi hanya menerima ringkasan milik pemilik yang sedang masuk. Referensi transaksi dan identitas admin tidak dikirim ke dasbor pemilik.
2. Gunakan proses Node.js yang tetap hidup, `PLATFORM_DATABASE_URL` dengan role `lumapos_platform`, dan build non-demo. Setelah konfigurasi akun diperiksa, isi `LUMAPOS_BILLING_WORKER=true` pada lingkungan web dan buat ulang proses atau container web. Tidak diperlukan layanan cron atau endpoint publik. Biarkan nonaktif di salinan uji dan selama pemulihan.
3. Penjadwal memeriksa saat proses menyala lalu setiap jam. Kunci transaksi PostgreSQL dan indeks unik mencegah tagihan ganda antarreplika. Periksa waktu terakhir pada panel langganan. Bila belum ada hasil atau lebih dari 90 menit, periksa log web, akses database platform dan migrasi. Setelah masalah teratasi, jalankan pemeriksaan manual. Jadwal berikutnya tetap berjalan.
4. Untuk menghentikan penjadwal, kembalikan variabel ke `false` dan buat ulang proses web. Tagihan serta riwayat tetap tersimpan. Proses manual masih dapat menerbitkan tagihan. Untuk menghentikan satu akun, nonaktifkan pengaturan akun atau batalkan tagihan terbuka dengan alasan.

## Verifikasi lokal

Gunakan pengguna biasa, PostgreSQL 16 dan build standalone non-demo yang bersih sesuai petunjuk uji beban. Jalankan `npm run test:billing`. Pengujian membuat database sementara di loopback, memeriksa worker, pemulihan izin, isolasi dua pemilik, pencegahan duplikasi, konfirmasi, pembatalan dan perubahan lisensi. Untuk menyertakan uji layar, siapkan Playwright Python, isi `LUMAPOS_CHROMIUM` dengan path Chromium lokal dan salin `public` serta `.next/static` ke lokasi yang sama di dalam `.next/standalone` sebelum pengujian.
