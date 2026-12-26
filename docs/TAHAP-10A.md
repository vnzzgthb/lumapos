# LumaPOS 10A

Arsip transisi dari skema 13. Untuk skema 14 yang sudah aktif, gunakan [pembaruan melalui main](UPDATE.md). Jangan ulangi migrasi 10B.

## Akses dan data

- Jalur kasir dan pemilik menggunakan lumapos_app. Jalur login dan sesi menggunakan lumapos_auth. Pengelolaan tenant setelah pemeriksaan Super Admin menggunakan lumapos_platform. Ketiganya harus berupa login baru tanpa hak admin atau keanggotaan role lain.
- Setelah SQL 14, jalankan db/admin/auth-role.sql lalu db/admin/runtime-roles.sql sebagai pemilik skema. Skrip 10B menggabungkan ketiganya dan pembuatan role dalam satu transaksi. Jangan menjalankannya manual sebelum skrip. Mode ketat memeriksa nama koneksi, ketersediaan tiga login dan RLS pada sepuluh tabel. Konfigurasi lama tanpa mode ketat masih mendukung satu koneksi. Jangan gunakan kredensial pemilik skema di web.
- Untuk instalasi terpisah isi DATABASE_URL (APP_DATABASE_URL pada Docker Compose), AUTH_DATABASE_URL serta PLATFORM_DATABASE_URL dengan URL PostgreSQL masing-masing tanpa parameter tambahan. Aktifkan LUMAPOS_REQUIRE_RLS=true. Pastikan peran operasional tidak mewarisi akses tambahan dari PUBLIC. Superuser hanya untuk pemeliharaan database.
- QRIS hanya melalui rekening aktif jenis qris_settlement, CoA 1104, di cabang transaksi. Pemilik menyiapkan rekening di Keuangan setelah memilih cabang. Jika ada beberapa rekening, kasir wajib memilih. Pastikan QR yang dipajang sesuai dengan rekening pilihan. Saldo awal hanya berdasarkan bukti, hindari memasukkan kembali pendapatan historis.
- db/admin/qris-review.sql bersifat baca saja. Bandingkan nota, cabang, waktu WIB, bruto, MDR, neto dan debit 1104 dengan mutasi penyedia dan bank. Sembilan nota dari 9C belum memiliki referensi rekening. Debit cocok belum membuktikan dana cair. Simpan bukti dan identitas pencairan sebelum menyetujui koreksi. Tidak ada penjurnalan ulang atau pengubahan histori otomatis.
- Laba bersih dasbor menghitung jurnal periode aktif dan pembanding termasuk 4201. Halaman Laporan menyiapkan ZIP 23 CSV dan 23 Excel XML untuk filter aktif. Posisi terkini dan data kumulatif mengikuti keterangan tiap laporan. Jika sumber gagal atau total berkas lebih dari 32 MiB, gunakan rentang lebih pendek atau ekspor satuan. Simpan ZIP secara privat.

## Prosedur 10B

1. Hanya untuk skema 13. Gunakan terminal tmux di direktori repo, dengan akun Docker pemilik rilis. Skrip historis mengunci rilis 10B pada commit `496d96b5`.
2. Jalankan `python3 scripts/lumapos_10b.py check`. Pastikan skema 13, ruang Docker dan cadangan memadai, sinkronisasi offline selesai, tidak ada shift atau pengajuan aktif. Hentikan penulis lain. Jeda pemulihan otomatis web selama jendela pemeliharaan.
3. Jalankan `python3 scripts/lumapos_10b.py deploy 13`. Build berlangsung saat web lama aktif. Setujui penghentian hanya dalam jendela yang disepakati. Skrip menyimpan cadangan database dan uploads, menguji pemulihan dalam PostgreSQL tanpa jaringan serta memeriksa agregat. Jika web hidup lagi atau database berganti, selidiki sebelum mencoba lagi.
4. Pertahankan folder rilis privat, source-path, .env.local awal, image lama, database.dump, uploads.tar, qris-private.csv dan release.image.json. Berkas terakhir memuat kata sandi baru. Jangan kirim isinya atau keluaran compose config ke chat. Simpan salinan terenkripsi di tempat terpisah. Setiap pembuatan ulang web wajib menyertakan override release.image.json setelah berkas Compose dan Traefik, dengan nama proyek dan direktori aplikasi yang sama. Menjalankan Compose lama tanpa override dapat mengembalikan hak database pemilik.
5. Jalankan `python3 scripts/lumapos_10b.py verify`. Uji login pemilik, kasir, admin, isolasi cabang, saldo, stok, laporan 4201 dan ekspor. Tahan QRIS di cabang yang rekeningnya belum terkonfirmasi. Aktifkan kembali pemantauan dan pemulihan otomatis setelah layanan stabil.

## Pemulihan

Sebelum migrasi, skrip mencoba menyalakan web asal jika identitas container cocok. Jika migrasi telah dimulai, tahan transaksi dan periksa progress.txt serta skema aktual. Jangan ulangi deploy atau timpa database secara otomatis.

Jika image baru aktif dan skema 14 lengkap, jalankan `python3 scripts/lumapos_10b.py rollback FOLDER_RILIS` setelah menghentikan penulis. Mode ini hanya mengembalikan image web, tetap memakai role terbatas dan mempertahankan data. Tahan operasi staf, Super Admin dan QRIS karena image lama tidak mendukung semua pembatasan baru. Jika web gagal dibuat atau perlu kembali ke skema 13, pulihkan cadangan dahulu ke database terpisah, bandingkan transaksi setelah backup dan dapatkan persetujuan sebelum pengalihan. Jangan gunakan docker compose down -v.

## Uji regresi

Jalankan npm test, npm run lint, tsc --noEmit dan npm run build. Untuk scripts/test-outlet-scope.mjs gunakan database sintetis branch_test_ di 127.0.0.1 dengan SQL 01–15 pada main saat ini serta dua skrip role di atas. DATABASE_URL hanya untuk fixture pemilik skema, TEST_APP_DATABASE_URL untuk lumapos_app pada database uji yang sama. Jangan gunakan produksi.
