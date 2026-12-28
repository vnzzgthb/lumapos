# Tahap 21.2 — MDR QRIS dan pencairan

Jalankan [SQL 25](../db/init/25-qris-mdr.sql) sesudah SQL 24 melalui [prosedur pembaruan](UPDATE.md). Nota lama tetap menggunakan nilai yang tercatat. Muat ulang layar kasir setelah memperbarui aplikasi atau mengubah izin.

## Mengatur tarif

1. Di **Keuangan**, pilih cabang. Buka **Rekening & pencairan QRIS** dalam mode pemula atau **Multi-Kas & Transfer** dalam mode lanjutan.
2. Di kartu rekening QRIS pilih **Atur MDR** atau tombol persentase MDR. Masukkan tarif dan batas bebas sesuai perjanjian penyedia. Isi batas nol jika semua nominal dikenakan MDR.
3. Pemilik dapat mencentang **Izinkan kasir mengatur MDR per transaksi** untuk rekening itu. Secara bawaan kasir dan manajer cabang hanya melihat perhitungan. Perubahan izin dan tarif manual per nota masuk log audit.
4. Pada [pratinjau QRIS nominal](TAHAP-21.1.md), periksa potongan sesuai rekening. Pratinjau tidak membuat nota.
5. Di kasir pilih **QRIS**. Jika diizinkan, sesuaikan tarif atau batas untuk nota ini. **Ikuti rekening** memulihkan aturan awal. Nota berikutnya kembali mengikuti rekening.

Kasir menghitung ulang MDR dari bagian QRIS setelah diskon dan pembagian pembayaran. Sampai dengan batas bebas, biaya nol. Di atasnya, tarif berlaku atas seluruh bagian QRIS. Biaya dibulatkan dua desimal. QRIS statis, nominal dan gateway menggunakan aturan yang sama. Pengaturan ini hanya memengaruhi pembukuan LumaPOS. Tarif penyedia dan nominal yang dibayar pelanggan tidak berubah. QRIS nominal tetap perlu konfirmasi manual setelah memeriksa mutasi.

## Mencocokkan arus kas

Misalnya, dari nota Rp100.000, pelanggan membayar tunai Rp60.000 dan QRIS Rp40.000. Dengan MDR 0,7% dan batas nol, beban MDR (6105) Rp280. Piutang QRIS (1104) bertambah Rp39.720. Saat penjualan, hanya Rp60.000 masuk arus kas. Pembatalan membalik jurnal sesuai potongan saat transaksi.

Sesudah dana masuk, buka **Transfer Antar Kas / Cairkan QRIS**. Pilih rekening QRIS asal dan bank cabang yang sama. Isi nominal sesuai mutasi atau tekan **Pakai saldo bersih** bila seluruh saldo cair. Pada contoh tadi, Rp39.720 masuk arus kas saat ditransfer. Jangan memasukkan MDR sebagai biaya kedua. LumaPOS menolak pencairan melebihi saldo bersih. Periksa riwayat sebelum mencatat pencairan sebagian. Aplikasi tidak menarik mutasi bank otomatis.

## Verifikasi lokal

Gunakan PostgreSQL 16 dan build standalone. Jalankan `npm run test:integration` untuk jurnal, batas bebas, pembatalan, saldo dan arus kas. Jalankan `npm run test:qris` untuk pembacaan QR dari layar, izin pemilik, pembayaran gabungan dan audit. Jalankan `npm run test:commerce` untuk simulasi gateway dan perubahan izin ketika permintaan menunggu pembayaran. Semua menggunakan data uji.
