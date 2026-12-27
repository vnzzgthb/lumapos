# 11B — Rekonsiliasi transaksi dan arus kas

## Perubahan

- Kasir memilih rekening tujuan jika ada beberapa rekening QRIS atau bank/EDC. Penjualan, pembayaran terbagi dan cicilan memakai pilihan sesuai metode. Periksa biaya penyedia sebelum konfirmasi.
- Jurnal manual kode 1101–1104 memerlukan rekening aktif di cabang yang sama. Posting jurnal, mutasi saldo dan pencatatan laci pada shift aktif berada dalam satu transaksi. Pembelian aset memerlukan rekening pembayaran.
- Omzet dasbor mengecualikan biaya tambahan pelanggan dan pembulatan. HPP dan beban pada ringkasan mengikuti jurnal. Pembatalan baru membalik pembulatan pada akun asal. Dana settlement 1104 baru menjadi kas/bank ketika dicairkan.

## Pembaruan dan pemeriksaan

Ikuti [panduan pembaruan](UPDATE.md). Sinkronkan seluruh perangkat dan selesaikan shift serta pengajuan dahulu. Setelah pembaruan, muat ulang setiap perangkat. Sebelum membuka kasir, cocokkan saldo per cabang, laporan dan pilihan rekening. Rollback web mempertahankan perubahan SQL. Jangan menimpa database produksi dengan cadangan lama jika sudah ada transaksi baru.

SQL 16 tidak mengubah transaksi lama. Operator database dapat menjalankan pemeriksaan baca-saja dari direktori repo pada VPS setelah pembaruan. Hasil berupa jumlah temuan seluruh usaha tanpa rincian pelanggan.

```bash
docker exec -i lumapos-db sh -c 'exec psql -X -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"' < db/admin/ledger-review.sql
```

Tinjau nilai selain nol. Selisih saldo dihitung per usaha, cabang dan kode akun, termasuk rekening yang dinonaktifkan. Periksa saldo awal, jurnal manual tanpa rekening, jurnal tidak seimbang, aset lama tanpa jurnal pembelian dan QRIS tanpa tujuan yang sesuai. Pencatatan lama tanpa referensi belum membuktikan ada dana hilang. Cocokkan dengan mutasi bank dan laporan penyedia QRIS. Salah tujuan antar rekening berkode sama tidak terlihat dari total per kode. Jangan memposting ulang pembayaran berdasarkan hitungan ini.

## Bukti uji lokal

Data simulasi PostgreSQL 16 dengan RLS. Instalasi baru 01–16 dan migrasi 15 ke 16 diuji, termasuk pembatalan transaksi migrasi dan penerapan ulang.

- Chromium, penjualan QRIS Rp5.050 ke rekening kedua menghasilkan Rp4.999,50 setelah MDR Rp50,50. Rekening QRIS pertama tetap nol. Transfer Rp5.000 masuk ke bank kedua. Jurnal modal pada lebar 390 piksel menambah bank tujuan Rp500.000.
- `node scripts/test-outlet-scope.mjs` pada database sementara sesuai petunjuk di awal skrip. Uji 100 transaksi mencakup tunai, transfer, prive dan jurnal beban. Selisih laci Rp0, jurnal seimbang, neraca dan arus kas cocok. Cek terpisah mencakup cicilan, pembatalan, pembulatan, biaya tambahan, penolakan rekening lintas cabang dan kegagalan transaksi.
- Pemeriksaan baca-saja menghasilkan lima hitungan nol pada data browser dan mendeteksi satu kelompok selisih setelah simulasi perubahan Rp1.
