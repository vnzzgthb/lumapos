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

## Revisi kasir

Jalankan SQL 26 setelah SQL 25. Muat ulang kasir sesudah pembaruan. Ketentuan [MDR QRIS](https://www.bi.go.id/id/publikasi/ruang-media/cerita-bi/Pages/mdr-qris.aspx) berlaku untuk QRIS statis dan dinamis. Pengaturan manual hanya menghitung biaya toko.

### Stok

Keranjang membatasi jumlah berdasarkan stok cabang dan varian. Satuan pak dan eceran memakai saldo dasar yang sama. Pesanan tunai yang masih dalam antrean lokal ikut mengurangi ketersediaan pada perangkat dan akun tersebut. Jasa tanpa pelacakan stok tetap bisa dijual.

Saat menyimpan, server memeriksa ulang stok barang dan bahan resep sambil mengunci baris stok. Jika tidak cukup, seluruh penjualan dibatalkan di database. Periksa antrean konflik untuk nota offline. Jika pelanggan sudah membayar, cocokkan bukti penerimaan sebelum mencoba lagi. Beberapa perangkat yang offline tidak dapat saling memesan stok. Periksa stok minus lama melalui opname.

### Pemindai

- Kamera HP membutuhkan HTTPS dan izin kamera. Tekan ikon kamera atau F4. Hadapkan kode ke kamera, lalu jauhkan sebelum memindai kode yang sama lagi. Gunakan tombol ganti kamera bila perlu. Pembacaan dilakukan di perangkat. Buka pemindai sekali saat online agar pembaca cadangan dapat diunduh.
- Untuk USB atau Bluetooth, gunakan mode keyboard HID dengan akhiran Enter atau Tab. Scanner dapat digunakan saat katalog terbuka. Gunakan F2 bila perangkat mengetik lambat atau kodenya kurang dari tiga karakter. Pemindaian otomatis tidak memotong input dari kolom catatan atau dialog pembayaran.
- Uji perangkat fisik dengan SKU, EAN dan Code 128, lalu periksa kuantitas. Pengujian otomatis memakai video sintetis dan simulasi keyboard.

### Selisih kas

Buka **Pegawai & cabang** (mode pemula) atau **SDM & Cabang** (mode lanjutan), lalu pilih **Absensi Shift, Komisi & Estimasi Gaji**. Pilih periode dan cabang, lalu **Atasi selisih** pada shift tertutup. Pemilik dan pengelola keuangan dapat menyimpan alasan dan referensi bukti. Pilih **Dalam pemeriksaan** untuk menunda keputusan dan potongan gaji.

| Tindakan | Dampak |
|---|---|
| Tetapkan sebagai surplus | Mempertahankan pendapatan surplus tanpa jurnal kedua |
| Kembalikan ke pelanggan | Mengurangi laci dan membalik surplus setelah uang dikembalikan |
| Kasir sudah mengganti | Menambah laci, membalik beban dan menonaktifkan potongan estimasi gaji |
| Bebankan ke toko | Mempertahankan beban tanpa potongan gaji |
| Potong gaji | Mengaktifkan potongan dalam estimasi bulan shift, tanpa mutasi laci |
| Koreksi salah hitung | Membalik seluruh selisih jika hitung ulang persis sama dengan ekspektasi |

Keputusan akhir berlaku sekali untuk seluruh selisih. Periksa dulu jurnal manual dan pembayaran gaji sebelumnya. Jangan gunakan untuk koreksi sebagian. Nominal tutup shift tetap tersedia. Jurnal koreksi memakai tanggal keputusan WIB. Jika beberapa shift aktif di cabang yang sama, selesaikan shift lain sebelum mencatat mutasi laci.
