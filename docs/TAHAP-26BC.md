# Tahap 26B dan 26C

## Kasir saat koneksi terputus

1. Buka kasir dan shift saat terhubung. Jika koneksi terputus, gunakan tunai atau kasbon sesuai hak akun. Catat nomor lokal `OFF-…` sampai nomor server muncul.
2. Buka **Perangkat dan antrean** untuk melihat nota tertunda dan sepuluh konfirmasi terakhir. Biarkan kasir terbuka agar pengiriman berjalan. Setelah tab tertutup, buka kembali kasir pada perangkat, profil browser, domain, akun dan cabang yang sama. Jangan hapus penyimpanan situs.
3. Ketika koneksi pulih, antrean diproses dari nota terlama. Untuk mempercepat pemeriksaan, pilih **Sinkronkan**. Jika satu tab terputus saat mengirim, tab lain menunggu hak kirim berakhir, lalu mencoba dengan kunci transaksi yang sama. Hak kirim berlaku 45 detik. Percobaan otomatis berjarak 5 hingga 60 detik selama halaman berjalan.
4. Untuk **Perlu ditinjau**, cocokkan riwayat server, shift, stok dan bukti pembayaran bersama pemilik. Perbaiki penyebabnya lalu coba kembali dari antrean. Hindari membuat nota baru atau menagih ulang sebelum status pasti. Nota lama tanpa identitas kasir ditahan untuk pemeriksaan. Jangan menebak pemiliknya.
5. Pastikan antrean shift selesai sebelum menutup shift. Jika perangkat hilang atau penyimpanan browser terhapus, cadangan server hanya mencakup transaksi yang telah sampai di server.

QRIS toko, transfer dan pembayaran terpisah memerlukan koneksi. Saat pemulihan, sistem hanya mencari nota asal untuk pembayaran tersebut. Konfirmasi QRIS toko tetap manual. Pembayaran langganan terpisah dari kasir.

## Rekonsiliasi di Akuntansi

Pilih cabang dan periode di **Akuntansi** sebagai pemilik atau pengguna keuangan. Pemeriksaan berjalan saat laporan dimuat. Pilih **Periksa lagi** setelah sinkronisasi atau koreksi. Catatan diperiksa tanpa mengubah saldo atau membuat jurnal.

| Pemeriksaan | Yang perlu dicocokkan |
| --- | --- |
| Nota selesai dalam periode WIB | Total pembayaran yang diterapkan, kembalian, MDR, penerimaan, HPP, laba kotor dan jurnal per nota. Periksa contoh nomor nota jika ditampilkan. |
| Mutasi penjualan | Penjualan dengan HPP positif harus memiliki mutasi keluar, termasuk bahan resep. |
| Jurnal dan laporan | Setiap jurnal minimal dua baris dengan debit dan kredit sama. Laba bersih dibandingkan dengan mutasi kategori laba rugi. Neraca membandingkan aset dengan kewajiban dan ekuitas. |
| Stok terkini | Stok negatif atau perbedaan terhadap saldo mutasi terakhir untuk produk dan varian di cabang tersebut. Saldo awal tanpa mutasi belum dapat dibandingkan. |
| Kas dan bank terkini | Saldo termasuk rekening nonaktif dibandingkan dengan seluruh jurnal akun 1101 sampai 1104 per cabang dan kode akun. Bila referensi lengkap, periksa juga per rekening. Jika beberapa rekening berbagi kode dan pemetaan jurnal tidak lengkap, cocokkan manual dengan bukti. |

Stok dan saldo terkini tetap diperiksa ketika memilih periode lama. Nota batal dan refund dikecualikan dari hitungan penjualan selesai. Jurnal pembalik tetap mengikuti tanggal pencatatan. Satu kejadian bisa muncul di beberapa pemeriksaan. Tetap lakukan stok opname, hitung kas fisik dan cocokkan mutasi bank.

## Pembaruan dan pengujian

Mulai dari [26A](TAHAP-26A.md) dengan SQL 32. Tidak perlu migrasi tambahan atau perubahan `.env.local`. Selesaikan antrean, tutup shift, buat cadangan dan ikuti [panduan update](UPDATE.md). Muat ulang tab kasir setelah pembaruan.

Gunakan [lingkungan uji lokal](TAHAP-23.md) dan build standalone bersih. Jalankan `npm run test:release`. Pengujian mencakup dua tab tanpa Web Locks, pemulihan antrean di Chromium, checkout serentak, selisih buatan dalam database sementara, isolasi cabang, QRIS toko, beban transaksi dan pemulihan salinan PostgreSQL. Uji pemulihan ini memakai data sintetis. Verifikasi cadangan operasional secara terpisah sesuai [panduan instalasi](../README.md#backup-dan-pemulihan).
