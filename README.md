# LumaPOS

Aplikasi kasir dan akuntansi untuk usaha dengan satu atau beberapa cabang. LumaPOS memakai Next.js 15, PostgreSQL 16 dan Docker Compose. Kode aplikasi, SQL dan alat pembaruan tersedia di [GitHub main](https://github.com/vnzzgthb/lumapos/tree/main).

| Yang ingin Anda lakukan | Mulai di sini |
| --- | --- |
| Memperbarui VPS yang sudah memakai `main` | [Update VPS](#update-vps) |
| Beralih dari folder rilis 10B ke `main` | [Aktivasi satu kali](docs/UPDATE.md#aktivasi-sekali) |
| Menyiapkan VPS atau laptop kosong | [Instalasi baru](#instalasi-baru) |
| Menyiapkan usaha, cabang, kasir dan QRIS | [Pengaturan awal](#pengaturan-awal) |
| Membuka shift, berjualan dan menutup kas | [Operasional kasir](#operasional-kasir) |
| Memeriksa persetujuan, stok, kas dan laporan | [Panduan pemilik](#panduan-pemilik) |
| Mencadangkan atau memulihkan data | [Backup dan pemulihan](#backup-dan-pemulihan) |

## Update VPS

Untuk `lumapos.digitune.my.id` yang sudah menjalankan skema 14 dari `/root/lumapos`, cukup jalankan satu perintah di SSH.

```bash
bash /root/lumapos/update.sh
```

Skrip mengambil `main` dan menampilkan commit tujuan. Untuk membaca perubahan dokumentasi saja, buka GitHub. Commit README juga dapat memicu build bila dijalankan lewat alat update. Tidak perlu mengunggah skrip atau melakukan `git pull` terpisah. Jika versi sudah aktif, web tetap berjalan. Jika ada pembaruan, lakukan langkah berikut.

1. Selesaikan antrean offline di perangkat dan shift asal. Selesaikan pengajuan, tutup semua shift, hentikan transaksi dan jeda pemulihan otomatis web. Pastikan ruang cukup untuk image, cadangan dan uji pemulihan.
2. Ketik `UPDATE` hanya saat siap menghentikan web sementara. Jika memakai HP, Anda bisa membuka `tmux new -As lumamain` sebelum menjalankan perintah. Sambung kembali dengan `tmux attach -t lumamain` bila SSH terputus.
3. Tunggu sampai backup database dan unggahan, uji pemulihan PostgreSQL, pemeriksaan agregat, pergantian web dan verifikasi selesai. Skrip hanya memproses migrasi terdaftar. Jika berhenti, baca pesannya sebelum mencoba lagi.
4. Uji login pemilik dan kasir, akses cabang, stok, saldo dan laporan. Setelah sesuai, aktifkan lagi pemulihan otomatis dan buka kasir.

| Perintah di `/root/lumapos` | Kegunaan |
| --- | --- |
| `bash update.sh check` | Memeriksa prasyarat tanpa mengambil commit baru |
| `bash update.sh verify` | Mencocokkan web aktif dengan commit lokal, volume, koneksi dan domain |
| `bash update.sh cleanup` | Memeriksa ulang salinan rilis lama yang identik dan sudah tidak dipakai |
| `bash update.sh rollback` | Mengembalikan image web sebelumnya jika tersedia dan sesuai, tanpa memundurkan transaksi |

Jika web masih berjalan dari `/root/lumapos-releases/.../app`, ikuti [aktivasi 10B satu kali](docs/UPDATE.md). Pertahankan folder aktif dan `.env.local` sampai pergantian terverifikasi. Jika database masih skema 13, baca [transisi 13 ke 14](docs/TAHAP-10A.md) dahulu. Jangan mengulang SQL inisialisasi pada volume berisi data.

## Instalasi baru

> **Khusus server atau komputer kosong.** Jika LumaPOS sudah berjalan, gunakan [Update VPS](#update-vps). Jangan menyalin `.env.example` ke atas konfigurasi aktif atau menghapus volume lama.

Siapkan Git, Bash, Docker dengan Compose v2 dan curl. Untuk menjalankan web langsung di laptop, siapkan juga Node.js 20 atau lebih baru dan npm. Untuk alat update VPS gunakan Linux, Python 3, `flock` dan `tar`. Perintah berikut memakai Bash, termasuk di WSL.

### 1. Ambil kode dan siapkan konfigurasi

Di VPS, mulai dari `/root` agar lokasi repo menjadi `/root/lumapos`. Di laptop, mulai dari folder proyek Anda.

```bash
git clone --branch main https://github.com/vnzzgthb/lumapos.git
cd lumapos
umask 077
cp -n .env.example .env.local
chmod 600 .env.local
```

Buka `.env.local` dengan editor privat. Pertahankan `POSTGRES_USER=lumapos` dan `POSTGRES_DB=lumapos_db` untuk mengikuti contoh ini. Buat enam nilai acak berbeda untuk `POSTGRES_PASSWORD`, tiga sandi role, `AUTH_SECRET` dan `PLATFORM_ADMIN_PASSWORD`. Gunakan pengelola sandi atau jalankan `openssl rand -hex 32` secara terpisah untuk setiap nilai. Gunakan heksadesimal agar sandi aman disisipkan ke URL. Simpan setiap nilai di pengelola sandi.

Ganti nilai contoh pada baris yang sudah ada. **Jangan gunakan teks `GANTI_...` sebagai sandi.** Gunakan sandi aplikasi yang sama pada dua URL pertama.

```dotenv
POSTGRES_USER=lumapos
POSTGRES_DB=lumapos_db
POSTGRES_PASSWORD=GANTI_ADMIN_DB
DATABASE_URL=postgresql://lumapos_app:GANTI_APP@lumapos-db:5432/lumapos_db
APP_DATABASE_URL=postgresql://lumapos_app:GANTI_APP@lumapos-db:5432/lumapos_db
AUTH_DATABASE_URL=postgresql://lumapos_auth:GANTI_AUTH@lumapos-db:5432/lumapos_db
PLATFORM_DATABASE_URL=postgresql://lumapos_platform:GANTI_PLATFORM@lumapos-db:5432/lumapos_db
LUMAPOS_REQUIRE_RLS=true
AUTH_SECRET=GANTI_RAHASIA_SESI
PLATFORM_ADMIN_USERNAME=superadmin
PLATFORM_ADMIN_PASSWORD=GANTI_ADMIN_WEB
NEXT_PUBLIC_ENABLE_DEMO_PREVIEW=false
NEXT_PUBLIC_SITE_URL=https://lumapos.digitune.my.id
TRAEFIK_DOMAIN=lumapos.digitune.my.id
TRAEFIK_NETWORK=traefik_default
```

- **Web dalam Docker** memakai host `lumapos-db`. Compose mengambil `DATABASE_URL` web dari `APP_DATABASE_URL`. Isi keduanya agar web memakai `lumapos_app`.
- **Web langsung di laptop** memakai `127.0.0.1` sebagai pengganti `lumapos-db` di keempat URL dan `NEXT_PUBLIC_SITE_URL=http://localhost:3200`.
- **Domain lain** memerlukan penyesuaian URL publik, DNS, HTTPS dan nama host Traefik. Pemeriksaan otomatis `update.sh` saat ini khusus `lumapos.digitune.my.id`.
- Sesuaikan `NEXT_PUBLIC_ADMIN_WHATSAPP` bila dipakai. Semua variabel `NEXT_PUBLIC_` dapat terlihat oleh pengguna. Jangan simpan rahasia di sana. Simpan `.env.local` di luar Git dan jangan membagikan isi `docker inspect` atau `docker compose config`.

### 2. Inisialisasi PostgreSQL dan tiga akun terbatas

Dari direktori repo, nyalakan database saja.

```bash
docker compose --env-file .env.local up -d lumapos-db
docker compose --env-file .env.local ps
```

Pada **volume kosong**, PostgreSQL menjalankan [SQL 01 sampai 14](db/init/) secara berurutan. Tunggu sampai inisialisasi selesai dan database sehat. Jika gagal, periksa `docker logs --tail 60 lumapos-db` secara privat. Jangan lanjut dari skema parsial.

Masuk ke konsol PostgreSQL sebagai pemilik skema.

```bash
docker exec -it lumapos-db psql -X -v ON_ERROR_STOP=1 -U lumapos -d lumapos_db
```

Buat ketiga akun **sekali** pada instalasi baru. Jika muncul pesan role sudah ada, hentikan dan periksa instalasi sebelumnya.

```sql
CREATE ROLE lumapos_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE lumapos_auth LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE lumapos_platform LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
```

Di konsol yang sama, ketik perintah berikut **satu per satu**. Masukkan dua kali sandi yang cocok dengan URL masing-masing saat diminta.

| Perintah psql | Sandi yang dipakai |
| --- | --- |
| `\password lumapos_app` | `GANTI_APP` untuk transaksi dan data usaha |
| `\password lumapos_auth` | `GANTI_AUTH` untuk login dan sesi |
| `\password lumapos_platform` | `GANTI_PLATFORM` untuk pengelolaan akun usaha |
| `\q` | Keluar ke terminal VPS |

Kembali di Bash, terapkan hak akses dan kebijakan keamanan per baris (RLS). Perintah kedua hanya berjalan jika yang pertama sukses.

```bash
docker exec -i lumapos-db psql -X -v ON_ERROR_STOP=1 -U lumapos -d lumapos_db < db/admin/auth-role.sql &&
docker exec -i lumapos-db psql -X -v ON_ERROR_STOP=1 -U lumapos -d lumapos_db < db/admin/runtime-roles.sql
```

Jika ada kesalahan, periksa [hak login](db/admin/auth-role.sql) dan [hak aplikasi](db/admin/runtime-roles.sql). Jangan mematikan RLS atau memberi web akun pemilik database.

### 3. Nyalakan web dengan satu cara

**VPS dengan Traefik.** Pastikan jaringan eksternal sesuai `docker network ls` dan `TRAEFIK_NETWORK`, DNS mengarah ke VPS, serta Traefik menangani HTTPS untuk domain itu. [Konfigurasi Traefik](docker-compose.traefik.yml) memakai entrypoint `web` dan `websecure`. Gunakan checkout `main` bersih untuk menandai image dengan commit Git.

```bash
LUMAPOS_WEB_IMAGE="lumapos-main:$(git rev-parse HEAD)" \
  docker compose --env-file .env.local -f docker-compose.yml -f docker-compose.traefik.yml \
  up -d --build --no-deps lumapos-web
```

**VPS tanpa Traefik.** Arahkan reverse proxy HTTPS di host, misalnya Caddy atau Cloudflare Tunnel, ke `http://127.0.0.1:3200`. Pertahankan PostgreSQL di jaringan privat.

```bash
LUMAPOS_WEB_IMAGE="lumapos-main:$(git rev-parse HEAD)" \
  docker compose --env-file .env.local up -d --build --no-deps lumapos-web
```

**Laptop dengan Next.js langsung.** Biarkan container database aktif, gunakan URL lokal pada langkah 1, lalu buka [localhost:3200](http://localhost:3200).

```bash
npm ci
npm run dev
```

### 4. Verifikasi sebelum menerima transaksi

Jalankan di terminal lain setelah web siap. Untuk laptop, jalankan hanya perintah pertama. Perintah kedua khusus VPS dengan domain tersebut.

```bash
curl -fsS http://127.0.0.1:3200/api/health
curl -fsS https://lumapos.digitune.my.id/api/health
```

Harapkan HTTP 200, `"status":"ok"` dan `"database":"connected"`. Dalam mode ketat, [pemeriksaan kesehatan](src/app/api/health/route.ts) memeriksa ketiga akun dan RLS pada sepuluh tabel. Jika HTTP 503, periksa nama role, host, sandi dan kedua skrip hak akses. Jangan buka kasir sebelum login dan batas cabang juga teruji.

**Cakupan uji panduan** — SQL 01–14, ketiga role dan respons aplikasi sudah diuji pada PostgreSQL 16 lokal yang kosong. Perintah Docker Compose, konfigurasi proxy dan pemulihan dari cadangan perlu diuji di lingkungan terpisah sebelum dipakai di produksi.

## Pengaturan awal

### Super Admin

Di `/login`, pilih **Admin Utama** dan masukkan `PLATFORM_ADMIN_USERNAME` serta `PLATFORM_ADMIN_PASSWORD`. Setelah diarahkan ke `/superadmin`, isi **Buat Akun Pembeli (Owner UMKM)**, atur masa aktif serta kuota cabang dan pegawai. Pilih **Buat Akun Owner & Aktifkan Lisensi**. Sampaikan akun dan sandi sementara melalui jalur privat. Panel ini juga dipakai untuk mengubah masa aktif, menangguhkan akun atau mengatur ulang sandi.

### Admin Utama atau pemilik usaha

1. Di `/login` pilih **Admin Utama**. Masuk dengan akun usaha, ganti sandi sementara di `/change-password`, lalu selesaikan `/onboarding`. Periksa metode HPP, cabang pertama dan saldo awal.
2. Di `/owner/staff` buat cabang dan atur mode POS, logo, struk, QRIS, serta aturan lokasi. Catat kode toko. Pilih cabang tugas saat membuat pegawai, lalu tetapkan username, PIN enam digit, peran dan batas diskon. Periksa filter cabang jika pegawai belum terlihat.
3. Di `/owner/finance` pilih cabang dan siapkan kas laci, brankas serta rekening penerima sesuai kebutuhan. Periksa saldo awal per cabang. Rekening pusat tanpa cabang tidak otomatis dipakai untuk penjualan lokal.
4. Di `/owner/products` pilih cabang pada formulir produk. Pilihan ini didahulukan dari filter dasbor. Untuk produk bersama, periksa stok awal **per cabang** sebelum menyimpan. Siapkan satuan, varian, resep, harga bertingkat atau impor CSV sesuai kebutuhan.
5. Masuk sebagai kasir uji. Pastikan produk, harga, laci dan rekening sesuai cabang tugas. Uji transaksi dan penutupan shift di lingkungan latihan sebelum memakai data riil.

### Pembayaran QRIS

Di `/owner/finance` pilih cabang transaksi lalu buat rekening aktif **Settlement QRIS / Ojol (CoA 1104)** bertipe `qris_settlement`. Isi biaya MDR dan batas bebas MDR sesuai perjanjian dengan penyedia. Di **Staf & Cabang → Struk & QRIS**, cocokkan gambar QR dengan rekening tujuan.

Jika ada beberapa rekening QRIS aktif, kasir harus memilih rekening yang sesuai. Jika pilihan kosong, cek cabang, jenis dan status rekening. Setelah dana benar-benar cair, cocokkan bruto, potongan dan neto dengan mutasi bank. Pakai **Transfer Antar Kas / Cairkan QRIS** untuk pemindahan dana. Jangan mencatat pencairan sebagai penjualan kedua. Untuk transaksi lama tanpa referensi, gunakan [pemeriksaan QRIS baca saja](db/admin/qris-review.sql) dan cocokkan dengan bukti penyedia sebelum melakukan koreksi.

## Operasional kasir

1. **Masuk.** Di `/login` pilih **Pegawai / Kasir**, lalu isi kode toko, username pegawai dan PIN enam digit.
2. **Buka shift.** Di `/pos/shift` periksa cabang dan isi modal awal sesuai uang di laci, termasuk jika nilainya nol. Izinkan GPS dan kamera bila diwajibkan. Gunakan HTTPS pada perangkat kasir.
3. **Catat penjualan.** Di `/pos` pilih mode ritel, dine-in, ojol atau jasa. Pindai barcode atau pilih produk, varian dan satuan. Periksa jumlah, diskon dan total. Pesanan dapat ditahan lalu dilanjutkan.
4. **Terima pembayaran.** Pilih metode yang tersedia, misalnya tunai, QRIS, transfer atau pembayaran gabungan. Verifikasi pembayaran nontunai dan rekening tujuan sebelum menyelesaikan nota. Cetak struk atau bagikan melalui WhatsApp.
5. **Koreksi transaksi.** Untuk nota selesai, buka `/pos/history` dan ajukan void atau refund dengan alasan. Tunggu keputusan Admin Utama. Periksa status nota, stok dan jurnal pembalik setelah disetujui.
6. **Tutup shift.** Pastikan antrean offline sudah terkirim dan pengajuan kas selesai. Di `/pos/shift` pilih **Blind Closing Shift**. Hitung dan masukkan uang fisik. Ekspektasi serta selisih ditampilkan setelah penutupan. Simpan rekap untuk serah terima.

Jika jaringan putus, pertahankan data browser. Sambungkan kembali perangkat dengan usaha, cabang, kasir dan shift asal. Periksa riwayat sebelum memasukkan ulang transaksi agar nota tidak ganda.

| Pekerjaan tambahan | Halaman |
| --- | --- |
| Memantau pesanan dapur | `/pos/kds` |
| Mengelola meja | `/pos/tables` |
| Memantau antrean jasa | `/pos/jobs` |
| Memeriksa kasbon dan cicilan | `/pos/receivables` |

## Panduan pemilik

### Cabang, pembelian dan persediaan

- **Stok cepat** di `/owner/products` dipakai pemilik untuk penyesuaian. Pilih cabang dan varian sebelum mengisi jumlah. Untuk pembelian yang menimbulkan pembayaran atau utang, gunakan PO.
- **Pembelian** di `/owner/purchases` mengikuti cabang penerima. Saat menerima barang, periksa supplier, kuantitas, harga dan rekening cabang. Cocokkan stok, HPP dan pembayaran atau utang setelahnya.
- **Persediaan** di `/owner/inventory` memuat stok, opname dan transfer. Untuk transfer, produk harus tersedia di kedua cabang. Staf pengirim menyiapkan pengiriman. Pemilik atau keuangan mengonfirmasi perpindahan saldo.
- **Pelanggan dan promo** di `/owner/crm` memuat data member dan voucher. Periksa kasbon dan poin sebelum mengarsipkan pelanggan.

### Persetujuan, penghapusan dan audit

Buka **Security Hub → Remote Approval** di `/owner/security`. Admin Utama memeriksa cabang, pelaku, nominal dan alasan sebelum menyetujui atau menolak. Pengajuan biasanya berlaku 30 menit. Setelah kedaluwarsa, ajukan ulang jika masih diperlukan.

| Tindakan | Aturan |
| --- | --- |
| Kas masuk manual, kas keluar dan setor laci oleh kasir atau manajer | Tunggu persetujuan sebelum memindahkan uang. Pengajuan kas aktif menahan penutupan shift. |
| Menghapus atau mengosongkan meja, membatalkan jasa yang belum ditagih dan menghapus pesanan tersimpan | Kasir atau manajer mengajukan ke pemilik. Periksa apakah objek masih sesuai saat mengambil keputusan. |
| Menghapus produk bersama | Produk masuk arsip di semua cabang. Stok dan histori penjualan tetap ada. Pulihkan melalui **Tampilkan Arsip** di Produk. |
| Mengarsipkan rekening | Perlu saldo nol, tanpa riwayat pembayaran pesanan, tanpa shift terbuka terkait dan sesi pemilik yang masih baru. |
| Membatalkan PO atau transfer | Hanya dokumen yang memenuhi [batas pembatalan](docs/TAHAP-6C.md). Pembatalan bersifat final. |

Gunakan **Security Hub → Arsip** untuk data utama selain produk. Periksa riwayat keputusan, audit, pembatalan keranjang dan perangkat aktif saat menyelidiki selisih. Data audit yang tidak dapat dipetakan ke cabang tertentu dapat ditinjau melalui **Semua Cabang** sesuai hak akses.

### Tutup hari dan laporan bulanan

1. Di `/owner/reports` pilih cabang dan tanggal WIB. Buka laporan **13 — Rekap Shift & Selisih Kas**. Bandingkan nota, pembayaran, retur tunai, mutasi laci, ekspektasi, kas fisik dan selisih. Shift lintas hari mengikuti tanggal tutup. Angka penutupan shift aktif masih kosong.
2. Jika ada selisih, cocokkan riwayat nota, void, setoran, pembayaran PO tunai dan transaksi laci dengan `/owner/finance` dan jurnal di `/owner/accounting`. Hindari memasukkan mutasi yang sudah tercatat untuk kedua kali.
3. Tinjau omzet, HPP, beban dan laba bersih di `/owner`. Gunakan jurnal, laba rugi, neraca serta arus kas untuk memeriksa sumber angkanya.
4. Saat bulan berganti, tampilan **Bulan Ini** mengikuti tanggal 1 sampai hari ini dalam WIB. Gunakan **Riwayat bulanan** untuk membuka bulan lalu. Produk, stok, saldo, jurnal dan audit tetap tersimpan. Laporan posisi terkini tidak merekonstruksi saldo historis.
5. Untuk mengunduh seluruh laporan, pilih **Siapkan ZIP 23 laporan**, tunggu data siap lalu **Unduh ZIP (23 CSV + 23 Excel)**. Jika terlalu besar, persempit rentang tanggal atau cabang. Ekspor satuan juga tersedia.

Baca lebih lanjut tentang [isolasi cabang](docs/TAHAP-2.md), [rekonsiliasi transaksi](docs/TAHAP-4.md), [laporan shift](docs/TAHAP-5.md), [persetujuan kasir](docs/TAHAP-6B.md), [riwayat bulanan](docs/TAHAP-7.md) dan [mutasi laci](docs/TAHAP-8BC.md).

## Backup dan pemulihan

| Cakupan | Lokasi atau cara membuat |
| --- | --- |
| Data satu usaha | Pemilik membuka **Security Hub → Backup & Restore DB** untuk berkas JSON |
| PostgreSQL dan unggahan seluruh VPS | [Skrip backup harian](scripts/backup-lumapos.sh) menghasilkan `.sql.gz` dan `.tar.gz` di `~/lumapos-backups` |
| Cadangan sebelum update | `~/lumapos-backups/main-*` berisi dump database, arsip unggahan, konfigurasi privat dan informasi rilis |

### Jadwal harian dan salinan di luar VPS

Uji backup saat web berjalan. Contoh memakai akun root, nama database dan pengguna bawaan. Sesuaikan `DB_NAME` dan `DB_USER` jika berbeda.

```bash
umask 077
bash /root/lumapos/scripts/backup-lumapos.sh
ls -lh /root/lumapos-backups/lumapos-{db,uploads}-*
```

Cek **kedua** berkas dengan waktu yang sama. Jika web berhenti, arsip unggahan bisa tidak dibuat. Periksa integritas dengan `gzip -t` untuk SQL dan `tar -tzf` untuk unggahan. Uji pemulihan berkala di server terpisah.

Tambahkan satu baris melalui `crontab -e` jika belum ada jadwal. Waktu 02.00 mengikuti zona waktu server. Skrip merotasi backup harian lokal dengan retensi bawaan 14 hari. Cadangan `main-*` dan `riwayat-rilis` dikelola terpisah.

```cron
0 2 * * * umask 077 && /bin/bash /root/lumapos/scripts/backup-lumapos.sh >> /var/log/lumapos-backup.log 2>&1
```

Untuk Google Drive, buat remote `gdrive` melalui `rclone config`. Ikuti [panduan Google Drive](https://rclone.org/drive/) dan [otorisasi untuk VPS tanpa browser](https://rclone.org/remote_setup/). Jaga token tetap privat. Uji salinan dan pastikan kedua berkas muncul di tujuan.

```bash
umask 077
RCLONE_REMOTE="gdrive:lumapos-backups" bash /root/lumapos/scripts/backup-lumapos.sh
rclone ls gdrive:lumapos-backups
```

Agar jadwal yang sama ikut mengunggah backup harian, sisipkan `RCLONE_REMOTE="gdrive:lumapos-backups"` tepat sebelum `/bin/bash` di baris cron. Amankan salinan `.env.local` secara terpisah dan terenkripsi. Skrip harian tidak menyalin konfigurasi itu.

### Jika terjadi gangguan

- **Web baru gagal.** Periksa pesan terakhir. Bila pergantian web gagal, alat update mencoba mengaktifkan kembali image sebelumnya. Jika migrasi gagal, tahan transaksi dan periksa kondisi database. Baca [prosedur pemulihan](docs/UPDATE.md#pemeriksaan-dan-pemulihan).
- **Data perlu dipulihkan.** Pertahankan database saat ini. Siapkan PostgreSQL 16 terpisah dengan database kosong dan ketiga role. Gunakan pasangan backup dari waktu yang sama. Pulihkan SQL harian dengan `gzip -dc` dan `psql -v ON_ERROR_STOP=1`, atau `database.dump` dengan `pg_restore --no-owner --no-privileges --exit-on-error`. Periksa kembali hak akses menggunakan kedua skrip di `db/admin`. Pulihkan unggahan ke volume uji terpisah setelah memeriksa struktur arsip.
- **Sebelum beralih.** Uji login, RLS, jumlah nota, saldo, stok, jurnal dan akses gambar. Rekonsiliasi transaksi sejak waktu backup. Jangan menjalankan `docker compose down -v`, menghapus database aktif atau menimpa unggahan produksi saat pengujian.
- **Disk menipis.** Periksa `df -h /`, `docker system df` dan `du -sh /root/lumapos*`. Bedakan cache build dari volume data, image pemulihan dan cadangan. Simpan salinan terverifikasi di luar VPS sebelum mengurangi arsip lokal.

## Pemeriksaan pengembang

Jalankan dari repo dengan dependensi npm terpasang. Tes pembaruan menggunakan simulasi Docker dan repo Git sementara.

```bash
npm test
python3 -B scripts/test-update.py
npm run lint
npm run build
npx tsc --noEmit
```

Untuk uji lintas cabang gunakan [database sintetis dan akun terbatas](docs/TAHAP-10A.md#uji-regresi). Jangan jalankan skenario pengujian yang menulis transaksi pada database produksi.
