# Memperbarui LumaPOS dari GitHub

Untuk VPS yang sesuai dengan konstanta `SITE` di `scripts/lumapos_10b.py`, dengan Docker Compose, PostgreSQL 16, skema 14, dan koneksi terbatas dari rilis 10B. Semua kode berasal dari [main](https://github.com/vnzzgthb/lumapos/tree/main). Gunakan akun VPS yang menjalankan rilis sebelumnya.

## Tahap 35C

Cadangkan database dan selesaikan antrean lama sebelum pembaruan. Terapkan [SQL 34](../db/init/34-subscriber-email.sql) setelah SQL 33 sebelum menjalankan web baru. `bash update.sh` memasangnya pada VPS yang didukung. Migrasi menambahkan tabel preferensi, kampanye dan antrean serta izin khusus peran platform. Tidak ada persetujuan otomatis atau pengiriman retroaktif. Tidak ada kunci baru. Periksa konfigurasi di [panduan email](../README.md#tahap-35c--email-pelanggan-lumapos), lalu jalankan `bash update.sh verify` dan `bash update.sh ready`.

Bila perlu kembali ke versi web sebelumnya, hentikan antrean promo lebih dahulu, catat pengiriman yang sudah diterima penyedia dan pertahankan tabel baru. Versi lama tidak memproses antrean atau permintaan berhenti promo. Pulihkan versi dengan dukungan tautan berhenti sebelum membuka pengiriman lagi. Jangan memulihkan preferensi dari cadangan lama tanpa memeriksa permintaan berhenti terbaru.

## Tahap 34

Setelah pembaruan jalankan `bash update.sh verify` dan `bash update.sh ready`. Untuk penjualan langganan mandiri, ikuti [daftar pemeriksaan peluncuran](TAHAP-34.md) dan jalankan `bash update.sh launch` di luar jam ramai. Tidak ada migrasi tambahan setelah SQL 33. Konfigurasi email bantuan publik yang berubah memerlukan build, meskipun commit aplikasi sama. Nomor bantuan pemilik tetap di server. Lakukan perubahan kontak dalam jendela pemeliharaan.

## Tahap 33

[Dasbor, tiket dan referral](TAHAP-33.md) memerlukan [SQL 33](../db/init/33-member-care.sql). Jalankan pembaruan saat transaksi berhenti agar pembuatan indeks tidak mengganggu penjualan. Tidak ada variabel wajib baru. Setelah build, uji tiket dengan akun pemilik dan Superadmin. Referral tetap nonaktif sampai voucher dikaitkan dengan pemilik.

## Tahap 26A

[Keandalan checkout dan pemulihan nota](TAHAP-26A.md) memakai SQL 32 setelah SQL 31. Nomor nota baru memiliki akhiran 12 karakter. Nomor lama tetap berlaku. Pertahankan `.env.local` dan selesaikan antrean sebelum pembaruan.

## Tahap 25B + 25C

[Isolasi data, konfirmasi Super Admin dan pemantauan](TAHAP-25BC.md) memerlukan SQL 31 setelah SQL 30. Tidak ada variabel wajib baru. Selesaikan sinkronisasi offline dan tutup shift sebelum memperbarui. Semua pengguna perlu masuk ulang sekali.

## Tahap 25A

Pembaruan menerapkan [SQL 30](../db/init/30-account-security.sql). Baca [pengaturan kunci Authenticator, email dan pemulihan](TAHAP-25A.md). Jika sudah ada akun memakai 2FA, pertahankan `AUTH_MFA_KEY` dan jangan mengekspos versi lama yang tidak memeriksa 2FA ketika rollback.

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

Perintah ini mengambil `main` secara fast-forward. Jika versi dan pengaturan pembayaran sudah aktif, web tetap berjalan. Perubahan berikutnya dibangun saat web lama masih berjalan. Web berhenti sementara untuk backup database dan unggahan, uji pemulihan database di PostgreSQL sementara tanpa jaringan, pemeriksaan agregat dan pergantian web. Database utama beserta volumenya tetap digunakan. Setelah uji pemulihan, skrip menerapkan migrasi yang belum tercatat dan menyimpan hasil di `lumapos_deployments`. [SQL 15](../db/init/15-tenant-retirement.sql) menangani pengarsipan akun, [SQL 16](../db/init/16-ledger-reconciliation.sql) menangani [rekonsiliasi](TAHAP-11B.md), dan [SQL 17](../db/init/17-shift-lookup.sql) menambah [indeks shift](TAHAP-12.md). SQL 18 menambahkan pengelolaan lisensi. [SQL 19](../db/init/19-account-postings.sql) mencatat tujuan rekening untuk [rekonsiliasi per rekening](TAHAP-18.md). [SQL 20](../db/init/20-kds-status.sql) membatasi perubahan tiket KDS pada status dapur untuk pesanan F&B yang selesai dibayar di cabang yang diizinkan. [SQL 21](../db/init/21-shift-waiver.sql) mencatat perubahan potongan selisih kas dalam log audit. [SQL 22](../db/init/22-stock-postings.sql) menambahkan jurnal stok masuk dan [pemeriksaan persediaan per cabang](TAHAP-19.1.md). Koreksi historis memerlukan konfirmasi pemilik. [SQL 23](../db/init/23-commerce.sql) menambah pesanan kanal, permintaan pembayaran dan kunci jurnal bulanan untuk [Tahap 21](TAHAP-21.md). [SQL 24](../db/init/24-native-qris.sql) menyimpan [QRIS nominal per cabang](TAHAP-21.1.md) tanpa mengubah QRIS statis lama. [SQL 25](../db/init/25-qris-mdr.sql) menambah [MDR QRIS per transaksi](TAHAP-21.2.md). Izin perubahan oleh kasir awalnya nonaktif. Muat ulang kasir setelah pembaruan. [SQL 26](../db/init/26-register-controls.sql) menambah [kontrol stok dan penyelesaian selisih shift](TAHAP-21.2.md#revisi-kasir). [SQL 27](../db/init/27-saas-billing.sql) menambahkan [penagihan langganan](TAHAP-22.md). SQL 28 menambahkan tarif harian dan SQL 29 menambahkan pendaftaran mandiri. Tahap 23.2.1 tidak memerlukan SQL baru. Biarkan `LUMAPOS_BILLING_WORKER=false` saat uji pemulihan. Penanda dasar tetap 14. Skrip menolak migrasi baru yang belum terdaftar dan belum diperiksa hash-nya.

Setelah selesai, uji login pemilik dan kasir, batas cabang, stok, saldo dan laporan. Aktifkan kembali pemulihan otomatis ketika layanan stabil. Jika SSH terputus, masuk dengan `tmux attach -t lumamain` sebelum mencoba lagi.

Setelah SQL 21, buka **SDM & Cabang → Absensi Shift, Komisi & Estimasi Gaji**. Untuk shift tertutup dengan selisih minus, Owner atau Finance dapat memilih **Bebaskan** atau **Potong Lagi**. Tindakan ini hanya mengubah potongan pada estimasi gaji. Saldo laci, beban usaha dan riwayat selisih tetap sama. Jika nominal fisik salah input, periksa bukti penutupan sebelum melakukan koreksi terpisah.

## Konfigurasi sejak Tahap 23.2.1

Untuk instalasi lama pertahankan `.env.local` di checkout aktif. [Template lengkap](../.env.example) memisahkan database, akun, situs, Traefik, volume hasil restore, AI, tagihan, email dan kasir. Gunakan `cp -n` hanya untuk instalasi baru.

1. Jalankan `bash update.sh`. Periksa commit dan konfirmasi dengan `UPDATE`. Skrip membuat salinan privat di direktori cadangan yang ditampilkan. Variabel lama dan pengaturan tambahan milik Anda tetap dipertahankan. Peralihan pertama dari 10B tetap mengimpor kredensial aktif seperti dijelaskan di atas.
2. Opsi yang belum ada ditambahkan di akhir sebagai komentar kosong, misalnya `# BILLING_MIDTRANS_SIGNATURE_SECRET_KEY=`. Skrip mengenali juga baris yang sudah dikomentari. Tidak ada kunci, mode pembayaran, atau nilai restore yang disalin dari contoh. Jika hanya komentar yang kurang, skrip menambahkannya tanpa menghentikan layanan.
3. Untuk pendaftaran mandiri ikuti [konfigurasi Midtrans dan Resend](TAHAP-23.2.md). Cari nama variabel di `.env.local` dengan Ctrl+W di nano. Hapus tanda `#` pada opsi yang dipakai, isi nilainya dan simpan. Jangan menduplikasi nama. Pertahankan nilai aktif `LUMAPOS_RESTORE_SUFFIX` dan `LUMAPOS_RESTORE_EXTERNAL` dari hasil pemulihan.
4. Jalankan `bash update.sh check` untuk meninjau variabel yang belum aktif serta peringatan konfigurasi tanpa mengubah berkas atau layanan. Pemeriksaan memakai konfigurasi Compose dan tidak mencetak isi kunci. Mode lama hanya sesuai jika kunci verifikasi sama dengan Server Key. Periksa nilai di dashboard merchant.
5. Setelah pengaturan pembayaran siap, jalankan `bash update.sh` lagi saat kasir berhenti. Perubahan `BILLING_*` dan `LUMAPOS_BILLING_WORKER` diterapkan walaupun commit sama. Skrip memakai image yang sudah terverifikasi, mencadangkan data dan membuat ulang web. Perubahan `NEXT_PUBLIC_*` tetap memerlukan build baru. Salinan konfigurasi berisi isi berkas tepat sebelum skrip berjalan. Simpan cadangan privat juga sebelum mengedit sendiri.
6. Jalankan `bash update.sh ready` untuk menilai pengaturan aktif bersama pemeriksaan kesiapan lainnya. Ini tidak menghubungi Midtrans atau Resend. Verifikasi layanan secara terpisah di lingkungan uji sebelum menerima transaksi riil.

## Pemeriksaan dan pemulihan

Jalankan dari `/root/lumapos`.

- `bash update.sh check` memeriksa prasyarat tanpa pergantian web.
- `bash update.sh verify` memeriksa image terhadap commit lokal, volume, RLS, web lokal dan domain. Kedua pemeriksaan memakai checkout lokal tanpa mengambil pembaruan.
- Setelah peralihan berhasil, skrip membandingkan salinan lama rilis 9 dan 10B dengan Git dan memeriksa rujukan Docker. Hanya salinan kode identik beserta tar sumbernya yang dihapus. Cadangan, konfigurasi privat, catatan dan skrip instalasi lama yang dikenali disimpan di `/root/lumapos-backups/riwayat-rilis`. Folder yang berubah atau masih dipakai dipertahankan. Untuk mengulang pemeriksaan jalankan `bash update.sh cleanup`.
- Backup setiap update berada di `/root/lumapos-backups/main-*`. Simpan salinan aman di luar VPS. Cadangan ini tidak ikut rotasi backup harian.
- Jika backup gagal sebelum migrasi, skrip mencoba menyalakan kembali web lama. Jika pergantian web gagal, skrip mencoba mengembalikan image sebelumnya. Jika migrasi gagal, pertahankan penghentian transaksi dan periksa database. Jangan jalankan `docker compose down -v`.
- Jika web baru masih berjalan dan perlu dibatalkan, tutup transaksi lalu jalankan `bash update.sh rollback` dan ketik `KEMBALI`. Ini hanya mengembalikan image sebelumnya dengan konfigurasi saat ini. Riwayat Git dan data transaksi tetap utuh. Untuk kembali ke main jalankan perintah update.
