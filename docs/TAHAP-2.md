# LumaPOS Tahap 2 — isolasi cabang

Basis kode `3ae4694857bc5e1532e4d78712ab4d08e8f81ded`. Perubahan diuji lokal di PostgreSQL 16. Tidak ada perubahan pada VPS, GitHub, atau data pelanggan.

## Keputusan operasional

- Pemilik dan keuangan dapat meninjau beberapa cabang dalam satu usaha sesuai izin masing-masing. Manajer, gudang, dan kasir mengikuti cabang tugas aktif. Perubahan peran atau penugasan memerlukan sesi yang sesuai. Untuk persetujuan void dan refund, Admin Utama dipetakan ke `owner`.
- Daftar pegawai mengikuti filter. Pemilik dapat memilih cabang lain untuk undangan. Jika ada beberapa cabang aktif, formulir undangan, rekening, aset dan PO memerlukan tujuan yang jelas.
- Pilihan cabang pada formulir produk mengalahkan filter dasbor yang berbeda. Produk bersama dikelola pemilik. Pada pilihan beberapa cabang tanpa satu tujuan khusus, stok awal berlaku per cabang sesuai perilaku sebelumnya.
- PO mengikuti cabang penerima karena penerimaan menambah stok dan membebani rekening cabang itu. Rekening pusat tanpa cabang tetap tersimpan dan tidak menjadi cadangan transaksi lokal. Setoran ke brankas dan tambahan kas dari brankas memerlukan brankas aktif di cabang tersebut.
- Untuk transfer, daftar tujuan hanya memuat ID dan nama cabang aktif dalam usaha yang sama. Produk harus tersedia di kedua cabang. Staf pengirim membuat dan mengirim transfer. Konfirmasi yang mengubah kedua saldo tetap dilakukan pemilik atau keuangan.
- Antrean offline baru dipisah per usaha, cabang, dan kasir. Catatan lama tanpa ID kasir disaring berdasarkan usaha dan cabang. Server memeriksa pemilik shift saat sinkronisasi. Sebelum pergantian versi, selesaikan antrean lama dengan kasir dan shift asal.

## Sebelum rilis

1. Cocokkan kode dan riwayat migrasi di staging. Untuk paket ZIP, terapkan patch sekali pada basis bersih dengan `git apply --check LumaPOS-Tahap-2.patch`, lalu `git apply LumaPOS-Tahap-2.patch`. Patch mencakup SQL, tes dan dokumen ini.
2. Cadangkan database dan uji pemulihannya. Periksa staf tanpa cabang, cabang nonaktif, saldo serta rekening lokal, PO terbuka, shift dan brankas. Migrasi tidak mengisi atau menghapus data historis. Relasi baru bertanda `NOT VALID` memeriksa penulisan baru. Tinjau riwayat sebelum validasi penuh.
3. Jalankan `db/init/04-outlet-scope.sql` setelah 01–03 sebagai pemilik skema, sebelum menjalankan kode baru. Jangan menimpa fungsi dengan migrasi lama. Gunakan akun aplikasi terpisah yang bukan pemilik tabel, bukan superuser, dan tidak memiliki BYPASSRLS. Periksa waktu penguncian indeks di staging.
4. Uji login tiap peran, filter pegawai, pesanan, shift, penerimaan PO, transfer dan sinkronisasi perangkat. Jika migrasi gagal, batalkan transaksinya. Untuk pemulihan setelah commit, hentikan penulisan lalu pulihkan kode dan database yang cocok dari cadangan terverifikasi. Rekonsiliasi transaksi setelah waktu cadangan sebelum membuka akses.

## Verifikasi lokal

- `npm test` lulus 15 tes termasuk dua simulasi antrean offline. `npm run lint`, `npx tsc --noEmit` dan `npm run build` berhasil.
- `node scripts/test-outlet-scope.mjs` lulus sembilan kelompok uji. Gunakan hanya database lokal sementara kosong bernama `branch_test_<angka>` di 127.0.0.1 yang sudah diinisialisasi dengan 01–04. Siapkan `DATABASE_URL` untuk data sintetis dan `TEST_APP_DATABASE_URL` untuk akun aplikasi biasa pada database yang sama, dengan izin skema, tabel dan sekuens yang diperlukan. Skrip membuat data uji. Migrasi 04 juga diuji dua kali berturut-turut.
- Cakupan meliputi lima peran, dua usaha, tiga cabang, rekening bernama sama, arah stok produk, PO, shift, checkout berulang, transfer dan perpindahan tugas. Uji handler transfer memakai sesi sintetis dan database nyata. Penyimpanan dan jaringan offline disimulasikan.
- Belum diuji melalui browser, perangkat nyata atau produksi. Perbaikan error SQL produk dan tambah stok cepat dari audit Tahap 1 masuk Tahap 3. Audit arus kas menyeluruh, alur persetujuan lain dan pengarsipan tetap mengikuti tahapan terpisah.
