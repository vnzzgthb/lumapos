# Tahap 34 · Audit akhir dan peluncuran komersial

**Keputusan awal — tahan peluncuran umum sampai tersedia bukti pilot dan pemulihan.** Pemeriksaan di bawah tidak mengaktifkan pendaftaran, menagih pelanggan, mengirim OTP atau mengubah data toko.

## Pemeriksaan teknis

Pada mesin uji bersih, ikuti [persiapan pengujian](TAHAP-23.md). Jalankan lint, build standalone, `npm audit --omit=dev --audit-level=high` dan `npm run test:release`. Simpan hasil beserta commit. Gunakan database sementara, email simulasi dan pembayaran uji. Jangan jalankan pengujian beban pada VPS toko.

Pada VPS yang telah diperbarui sampai SQL 33, gunakan akun operator menurut [prosedur pembaruan](UPDATE.md). Jalankan satu per satu di luar jam ramai. Tinjau kegagalan sebelum melanjutkan.

| Perintah | Yang diperiksa |
| --- | --- |
| `bash update.sh verify` | Kesesuaian web dengan checkout lokal di main, migrasi dan kesehatan layanan. Cocokkan juga SHA dengan GitHub karena verify tidak mengambil commit baru. |
| `bash update.sh ready` | Hak akses dan RLS 29 tabel, termasuk tiket member, sesi, tagihan, status penjadwal bila aktif, saldo, jurnal, ruang disk, cadangan dan manifest lokal. Cocok juga untuk penagihan manual. |
| `bash update.sh launch` | Mengulangi ready, lalu menilai syarat penjualan langganan mandiri, riwayat yang belum terpetakan, stok, nota, selisih kas, pembayaran dan paket. Menampilkan memori tersedia serta beban host Linux jika tersedia. |

`launch` menggunakan transaksi hanya baca dengan batas 60 detik untuk pemeriksaan tambahan. Hasil berupa jumlah gabungan. Jika tidak selesai, hasilnya belum diketahui. Periksa beban server dan ulangi di luar jam ramai. Pengukuran satu kali tidak membuktikan kapasitas puncak.

### Jika peluncuran tertahan

- **Pendaftaran ditutup** berarti layanan masih dibatasi. Pertahankan kondisi ini selama uji awal. Setelah penanggung jawab menyetujui pembukaan terbatas, verifikasi ulang sebelum promosi lebih luas. Minimal satu paket 30, 90 atau 365 hari harus tersedia.
- **Pembayaran dan OTP** memerlukan mode produksi, konfigurasi Midtrans, asal HTTPS, email pengirim dan penjadwal terkini. Pemeriksaan konfigurasi tidak memverifikasi pengiriman atau validitas kredensial secara langsung. Jika email bantuan publik kosong, tautan tetap tersembunyi. WhatsApp hanya untuk pemilik aktif.
- **Pembayaran sandbox** yang masih diproses atau sudah lunas memerlukan pemisahan data uji dari produksi. Pertahankan riwayat. Periksa transaksi yang lebih dari 15 menit dalam pembuatan atau lebih dari 15 menit melewati waktu QR. Untuk tagihan lama tanpa waktu QR, gunakan batas pemeriksaan 24 jam ditambah 15 menit. Cocokkan status penyedia, referensi, lingkungan dan tagihan sebelum tindakan lanjutan.
- **Selisih nota atau stok** mencakup nota selesai, pembayaran setelah kembalian, MDR, jurnal penjualan, mutasi persediaan untuk nota dengan HPP positif, saldo negatif, serta saldo berbeda dari mutasi terakhir. Buka Akuntansi dan periksa per usaha, cabang serta periode. Stok awal tanpa mutasi memerlukan hitung fisik. Periksa retur dan pembatalan secara terpisah.
- **Selisih kas** dihitung per shift tertutup. Status dalam pemeriksaan tetap muncul. Periksa riwayat dan bukti fisik sebelum menyelesaikan selisih di Pegawai. Jangan menyesuaikan saldo hanya untuk memperoleh status lulus.

## Pilot satu toko

Mulai dengan satu pemilik dan satu kasir yang ditunjuk. Uji lintas usaha memakai dua usaha sintetis di staging. Di toko, gunakan hanya pesanan yang benar-benar terjadi. Lakukan skenario kegagalan, pengulangan dan pembatalan yang disengaja di staging.

| Skenario | Bukti lulus |
| --- | --- |
| Isolasi | Kasir hanya melihat cabang yang ditugaskan. Pemilik lain tidak dapat membaca tiket, transaksi atau saldo usaha uji. Sesi yang dicabut tidak bisa menulis. |
| Kasir dan stok | Catat stok serta kas awal. Uji tunai, kembalian, pembayaran campuran dan penjualan produk terakhir. Cocokkan jumlah nota, stok akhir, HPP, laba dan jurnal. |
| QRIS toko | Cocokkan nominal QR dengan nota dan bukti masuk pada aplikasi merchant. Pisahkan dana QRIS, biaya, transfer ke bank dan kas fisik. |
| Jaringan putus | Simpan nota sementara, buka kembali di perangkat dan akun asal, sambungkan jaringan. Cocokkan setiap kode OFF dengan satu nota server. Ulangi sinkronisasi dan pastikan stok, kas serta jurnal hanya berubah sekali. |
| Perangkat | Verifikasi pemindai, kamera dan printer yang dipakai toko. Pastikan cetak ulang tidak menambah penjualan. |
| Tutup shift | Cocokkan laci fisik dengan kas awal, penerimaan tunai, pemasukan, pengeluaran dan setoran. Periksa rekening per cabang. Selisih harus ditelusuri. |
| Langganan | Dengan persetujuan operator, verifikasi OTP, harga paket, diskon, aktivasi dan perpanjangan setelah pembayaran terkonfirmasi. Di staging, uji callback berulang, terlambat dan kedaluwarsa. Durasi bertambah satu kali. |
| Bantuan | Periksa email publik sesuai konfigurasi. Buat tiket sebagai pemilik, balas sebagai Superadmin dan selesaikan. Pastikan WhatsApp tidak muncul pada halaman publik. |
| Kapasitas | Catat jumlah kasir bersamaan, p95 checkout, jeda notifikasi, CPU, memori, disk dan restart saat sepi dan ramai. Target lokal notifikasi penjualan di bawah 500 ms dihitung dari awal checkout. |
| Pemulihan | Uji salinan terpisah dengan `bash restore.sh check` sesuai README. Periksa arsip unggahan, hak akses, pencabutan sesi dan rekonsiliasi data. Catat waktu pemulihan dan rentang transaksi sejak cadangan. Pastikan salinan luar VPS tersedia. |

## Catatan keputusan

Simpan bukti secara privat. Hindari nomor telepon, data pelanggan, token, kunci, gambar QR, OTP dan kata sandi di Git atau laporan umum.

| Versi, tanggal WIB dan jenis lingkungan | Skenario | Hasil dan angka pembanding | Bukti privat | Penanggung jawab dan tindak lanjut |
| --- | --- | --- | --- | --- |
| Belum diisi | Pilot toko | Belum diuji | — | — |

Tunda perluasan jika ada akses lintas usaha, transaksi hilang atau ganda, selisih yang belum dijelaskan, pembayaran tanpa aktivasi, kegagalan pemulihan, atau server tidak stabil. Hentikan perluasan pendaftaran, amankan antrean offline dan pertahankan bukti. Ikuti [pemulihan versi](UPDATE.md) bila diperlukan. Jangan menimpa database aktif dari cadangan tanpa rekonsiliasi transaksi sesudah waktu backup.

Sebelum promosi, cocokkan paket dan total pembayaran aktual dengan halaman publik. Uji cara meminta bantuan dan pastikan pemilik memahami cara memperpanjang. Catat keputusan buka terbatas, lanjut atau tunda beserta penanggung jawabnya. Pemeriksaan teknis tidak mengambil keputusan tersebut.
