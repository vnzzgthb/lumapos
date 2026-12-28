# Memperbarui LumaPOS dari GitHub

Untuk VPS `lumapos.digitune.my.id` dengan Docker Compose, PostgreSQL 16, skema 14, dan koneksi terbatas dari rilis 10B. Semua kode berasal dari [main](https://github.com/vnzzgthb/lumapos/tree/main). Gunakan akun VPS yang menjalankan rilis sebelumnya.

## Aktivasi sekali

Sebelum konfirmasi, tuntaskan sinkronisasi offline, tutup shift dan pengajuan, hentikan transaksi serta proses lain yang menulis ke database. Jeda pemulihan otomatis web. Siapkan ruang untuk image, backup dan uji pemulihan. Jika memakai HP, buka sesi dengan `tmux new -As lumamain`.

Di dalam sesi jalankan satu baris ini.

```bash
cd /root/lumapos && git switch main && git -c core.fileMode=false pull --ff-only origin main && bash update.sh
```

Periksa commit dan ketik `UPDATE` saat siap. Membatalkan sebelum konfirmasi hanya memperbarui checkout Git. Jika ada konflik, periksa `git status --short`. Pertahankan perubahan lokal dan hindari reset paksa.

Skrip mencadangkan konfigurasi awal dan menyalin pengaturan privat web aktif ke `/root/lumapos/.env.local` dengan izin 600. Sandi Super Admin yang baru dan tiga role database tetap dipakai. Jangan unggah berkas ini atau isi cadangan ke GitHub. Peralihan dengan kode aplikasi yang sama menggunakan kembali image 10B yang terverifikasi.

## Update berikutnya

```bash
bash /root/lumapos/update.sh
```

Perintah ini mengambil `main` secara fast-forward dan berhenti tanpa restart jika versi sudah aktif. Perubahan berikutnya dibangun saat web lama masih berjalan. Web berhenti sementara untuk backup database dan unggahan, uji pemulihan database di PostgreSQL sementara tanpa jaringan, pemeriksaan agregat dan pergantian web. Database utama beserta volumenya tetap digunakan. Setelah uji pemulihan, skrip menerapkan migrasi yang belum tercatat dan menyimpan hasil di `lumapos_deployments`. [SQL 15](../db/init/15-tenant-retirement.sql) menangani pengarsipan akun, [SQL 16](../db/init/16-ledger-reconciliation.sql) menangani [rekonsiliasi](TAHAP-11B.md), dan [SQL 17](../db/init/17-shift-lookup.sql) menambah [indeks shift](TAHAP-12.md). SQL 18 menambahkan pengelolaan lisensi. [SQL 19](../db/init/19-account-postings.sql) mencatat tujuan rekening untuk [rekonsiliasi per rekening](TAHAP-18.md). [SQL 20](../db/init/20-kds-status.sql) membatasi perubahan tiket KDS pada status dapur untuk pesanan F&B yang selesai dibayar di cabang yang diizinkan. [SQL 21](../db/init/21-shift-waiver.sql) mencatat perubahan potongan selisih kas dalam log audit. [SQL 22](../db/init/22-stock-postings.sql) menambahkan jurnal stok masuk dan [pemeriksaan persediaan per cabang](TAHAP-19.1.md). Koreksi historis memerlukan konfirmasi pemilik. [SQL 23](../db/init/23-commerce.sql) menambah pesanan kanal, permintaan pembayaran dan kunci jurnal bulanan untuk [Tahap 21](TAHAP-21.md). [SQL 24](../db/init/24-native-qris.sql) menyimpan [QRIS nominal per cabang](TAHAP-21.1.md) tanpa mengubah QRIS statis lama. [SQL 25](../db/init/25-qris-mdr.sql) menambah [MDR QRIS per transaksi](TAHAP-21.2.md). Izin perubahan oleh kasir awalnya nonaktif. Muat ulang kasir setelah pembaruan. [SQL 26](../db/init/26-register-controls.sql) menambah [kontrol stok dan penyelesaian selisih shift](TAHAP-21.2.md#revisi-kasir). [SQL 27](../db/init/27-saas-billing.sql) menambahkan [penagihan langganan](TAHAP-22.md). Biarkan `LUMAPOS_BILLING_WORKER=false` saat uji pemulihan. Penanda dasar tetap 14. Skrip menolak migrasi baru yang belum terdaftar dan belum diperiksa hash-nya.

Setelah selesai, uji login pemilik dan kasir, batas cabang, stok, saldo dan laporan. Aktifkan kembali pemulihan otomatis ketika layanan stabil. Jika SSH terputus, masuk dengan `tmux attach -t lumamain` sebelum mencoba lagi.

Setelah SQL 21, buka **SDM & Cabang → Absensi Shift, Komisi & Estimasi Gaji**. Untuk shift tertutup dengan selisih minus, Owner atau Finance dapat memilih **Bebaskan** atau **Potong Lagi**. Tindakan ini hanya mengubah potongan pada estimasi gaji. Saldo laci, beban usaha dan riwayat selisih tetap sama. Jika nominal fisik salah input, periksa bukti penutupan sebelum melakukan koreksi terpisah.

## Pemeriksaan dan pemulihan

Jalankan dari `/root/lumapos`.

- `bash update.sh check` memeriksa prasyarat tanpa pergantian web.
- `bash update.sh verify` memeriksa image terhadap commit lokal, volume, RLS, web lokal dan domain. Kedua pemeriksaan memakai checkout lokal tanpa mengambil pembaruan.
- Setelah peralihan berhasil, skrip membandingkan salinan lama rilis 9 dan 10B dengan Git dan memeriksa rujukan Docker. Hanya salinan kode identik beserta tar sumbernya yang dihapus. Cadangan, konfigurasi privat, catatan dan skrip instalasi lama yang dikenali disimpan di `/root/lumapos-backups/riwayat-rilis`. Folder yang berubah atau masih dipakai dipertahankan. Untuk mengulang pemeriksaan jalankan `bash update.sh cleanup`.
- Backup setiap update berada di `/root/lumapos-backups/main-*`. Simpan salinan aman di luar VPS. Cadangan ini tidak ikut rotasi backup harian.
- Jika backup gagal sebelum migrasi, skrip mencoba menyalakan kembali web lama. Jika pergantian web gagal, skrip mencoba mengembalikan image sebelumnya. Jika migrasi gagal, pertahankan penghentian transaksi dan periksa database. Jangan jalankan `docker compose down -v`.
- Jika web baru masih berjalan dan perlu dibatalkan, tutup transaksi lalu jalankan `bash update.sh rollback` dan ketik `KEMBALI`. Ini hanya mengembalikan image sebelumnya dengan konfigurasi saat ini. Riwayat Git dan data transaksi tetap utuh. Untuk kembali ke main jalankan perintah update.
