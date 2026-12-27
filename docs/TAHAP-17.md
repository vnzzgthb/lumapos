# Tahap 17 — Kesiapan komersial dan uji beban

Sejak [Tahap 18](TAHAP-18.md), pemeriksaan juga mendeteksi selisih yang saling menutup pada rekening berkode sama. Hasil uji di bawah berasal dari Tahap 17.

## Keputusan rilis

Uji lokal mendukung pilot terbatas setelah verifikasi VPS dan uji operasional toko. Kapasitas pelanggan berbayar perlu diukur pada perangkat dan jaringan sasaran. Tahap ini tidak menambahkan migrasi. Instalasi tahap 15 masih memerlukan SQL 18 dari tahap 16. Skrip update menerapkan migrasi yang tertunda.

## Pemeriksaan di VPS LumaPOS

Ikuti [prosedur update](../README.md#update-vps). Sebelum pembaruan, pastikan sinkronisasi offline selesai, pengajuan dan shift sudah ditutup, transaksi berhenti, pemulihan otomatis web dijeda, serta cadangan tersedia. Jalankan di terminal VPS Docker yang sudah memakai alur main.

```bash
bash /root/lumapos/update.sh && bash /root/lumapos/update.sh ready
```

Perintah kedua juga dapat dijalankan sendiri. Pemeriksaan ini tidak mengambil kode, menulis transaksi, mengubah konfigurasi, menghentikan web atau menjalankan uji beban. Pemeriksaan membaca seluruh backup terbaru dan agregat jurnal. Gunakan jam sepi. Kunci pemeliharaan mencegah update, backup dan restore berjalan bersamaan dengannya.

| Hasil | Tindakan |
| --- | --- |
| BERHENTI atau PERIKSA | Tunda peluncuran, perbaiki penyebabnya dan ulangi pemeriksaan. Kode keluar bernilai bukan nol. |
| TINJAU | Cocokkan temuan historis dengan bukti pembayaran dan catatan pemilik. Catat keputusan sebelum pilot, termasuk untuk QRIS lama. [Panduan rekonsiliasi](TAHAP-11B.md). |
| Pemeriksaan teknis lulus | Lanjutkan dengan uji pemulihan dan daftar penerimaan toko di bawah. |

Yang diperiksa mencakup kecocokan image dengan commit lokal, migrasi terdaftar, volume, HTTP lokal dan domain, status kesehatan container, RLS, hak tiga role, mode demo, izin berkas konfigurasi, nilai contoh kredensial, keseimbangan jurnal dan selisih kelompok saldo. Saldo dikelompokkan menurut usaha, cabang dan kode akun. Selisih antarbank berkode sama tetap perlu dicocokkan dengan mutasi bank.

Ambang operasional awal yang dipakai untuk pilot adalah ruang tersedia minimal 2 GiB di lokasi aplikasi dan backup, AUTH_SECRET minimal 32 karakter, sandi Super Admin minimal 16 karakter, serta umur maksimal 26 jam untuk masing-masing berkas backup harian terbaru. Ukuran build dan pemulihan aktual mungkin memerlukan lebih banyak ruang. Pemeriksaan memakai waktu modifikasi berkas di `~/lumapos-backups` atau `BACKUP_DIR`. SQL, arsip unggahan dan SHA-256 wajib lengkap. Skrip menolak set terbaru yang rusak meski ada set lama yang masih valid.

### Sebelum menerima pelanggan

- Pastikan jadwal backup berjalan dan salinan di luar VPS dapat diakses. Jika perlu, buat cadangan baru saat semua shift tertutup dengan `bash /root/lumapos/scripts/backup-lumapos.sh`. Ulangi pemeriksaan. Jalankan `bash /root/lumapos/restore.sh check` dan pilih waktu yang sesuai untuk menguji pemulihan di volume sementara. Hindari menjalankan restore tanpa subperintah saat pengujian.
- Uji akun latihan terpisah. Buat pemilik, tetapkan paket dan kuota, uji login pemilik dan kasir, batasi cabang, lalu uji penangguhan dan perpanjangan. Pastikan kasir hanya melihat produk serta laci cabangnya.
- Pada lingkungan latihan, lakukan penjualan tunai, QRIS, sinkronisasi offline, cetak struk, persetujuan void dan tutup shift. Cocokkan pembayaran, stok, saldo, omzet, laba, jurnal dan laporan dengan bukti. Periksa perangkat dan printer yang akan digunakan.
- Tetapkan penanggung jawab dukungan dan pemulihan. Konfirmasikan harga, masa aktif, cara perpanjangan, retensi dan prosedur pengembalian data kepada pelanggan. Penagihan masih manual.
- Mulai dari satu toko. Pantau keterlambatan notifikasi, kesalahan checkout, pemakaian memori dan ruang disk selama jam sibuk. Hentikan perluasan jika transaksi ganda, selisih stok atau akses lintas usaha muncul. Simpan bukti dan lakukan rekonsiliasi. [Rollback aplikasi](UPDATE.md) tidak membatalkan transaksi.

## Hasil pengujian lokal

Build produksi Next.js, Node.js 24 dan PostgreSQL 16 lokal dengan SQL 01–18, tiga role terpisah dan RLS. Data sintetis mencakup dua usaha, empat cabang, 200 produk khusus per cabang, 16 akun kasir dan dua pemilik. Setiap kasir aktif membaca katalog lalu menjual satu produk secara tunai sebanyak 12 putaran. Setiap pemilik meminta dasbor 12 kali per tingkat beban sambil menerima notifikasi SSE. Login dan pemanasan berada di luar pengukuran.

Kueri tambahan untuk daftar ID produk memerlukan median 55 ms pada 10 pengukuran terpisah. Fungsi katalog sendiri memerlukan 13 ms. API kini memakai hasil `get_pos_catalog` yang sudah memeriksa hak cabang dan ketersediaan produk melalui SQL 04. Konversi satuan hanya ditambahkan ke produk yang lolos. Pengujian memeriksa isi katalog dan menolak akses kasir ke dasbor pemilik serta checkout di cabang lain.

Hasil uji akhir berikut memakai p95, waktu yang mencakup 95% permintaan pada setiap kelompok. Laju penjualan diukur selama satu kelompok permintaan termasuk pembacaan katalog dan dasbor.

| Kasir aktif | Katalog p95 | Checkout p95 | Dasbor p95 | Nota/detik |
| ---: | ---: | ---: | ---: | ---: |
| 1 | 96 ms | 88 ms | 153 ms | 10,1 |
| 4 | 139 ms | 145 ms | 203 ms | 29,3 |
| 8 | 164 ms | 186 ms | 277 ms | 37,4 |
| 16 | 313 ms | 278 ms | 499 ms | 50,3 |

Pada 16 kasir, p95 katalog awal 530 ms dan dua pengukuran sesudah optimasi 219 serta 313 ms. Puncak waktu dari awal checkout sampai notifikasi pemilik semula 590 ms, kemudian 291 dan 440 ms. Kedua pengujian sesudah perbaikan memenuhi batas lokal di bawah 500 ms. Waktu ini mencakup pemrosesan transaksi hingga penerimaan oleh klien HTTP.

Sebanyak 348 penjualan ditambah satu transaksi yang dikirim dua kali secara bersamaan menghasilkan **349 nota unik senilai Rp1.745.000**. Percobaan ulang mengembalikan nota yang sama. Stok, pembayaran, saldo laci, laba kotor, omzet pemilik, jurnal berimbang dan notifikasi sesuai. Uji singkat ini tidak mengukur ketahanan berjam-jam, rendering browser, latensi internet, Traefik, batas memori container atau kapasitas VPS produksi.

## Mengulangi uji di mesin pengembangan

Gunakan checkout bersih tanpa berkas konfigurasi produksi, akun Linux biasa, Node.js 24, PostgreSQL 16 dengan pgcrypto dan pg_trgm, serta `initdb` dan `pg_ctl` di PATH. Jalankan dari akar repo. Jangan gunakan VPS produksi untuk uji beban.

```bash
npm ci
npm run test:integration
NEXT_OUTPUT_STANDALONE=true NEXT_PUBLIC_ENABLE_DEMO_PREVIEW=false NEXT_PUBLIC_SITE_URL=http://127.0.0.1:3200 npm run build
npm run test:load
```

Kedua tes membuat klaster sementara di loopback dengan port dan kredensial baru. Tes integrasi memakai handler dengan sesi simulasi. Uji beban memakai login HTTP dan server standalone lokal. Tidak ada parameter untuk URL target. Proses membersihkan klaster saat selesai. Kegagalan rekonsiliasi, respons di luar ekspektasi, notifikasi hilang atau waktu notifikasi mencapai 500 ms menghasilkan kode keluar bukan nol.
