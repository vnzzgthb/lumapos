# LumaPOS

Panduan memasang aplikasi kasir dan akuntansi LumaPOS dari [GitHub main](https://github.com/vnzzgthb/lumapos/tree/main). Aplikasi membutuhkan server Node.js, PostgreSQL 16 dan penyimpanan untuk unggahan. Docker menyediakan ketiganya melalui Compose.

[Metode instalasi](#pilih-metode-instalasi) · [Konfigurasi](#3-isi-konfigurasi-privat) · [Database](#4-siapkan-database-kosong) · [Jalankan web](#6-jalankan-web) · [Verifikasi](#8-verifikasi-instalasi) · [Backup](#backup-dan-pemulihan) · [Penggunaan](#panduan-setelah-instalasi)

**Sudah ada transaksi di VPS?** Langsung ke [Update VPS](#update-vps). Langkah instalasi di bawah hanya untuk sistem kosong. Jangan membuat ulang database, volume atau `.env.local` yang sudah digunakan.

## Tahap 35C · Email pelanggan LumaPOS

Setelah [pembaruan SQL 34](docs/UPDATE.md), buka **Super Admin → Pusat email pelanggan**. Gunakan **Kirim uji ke pengelola** untuk memeriksa subjek dan isi sebelum mengirim promo. Siapkan domain Resend, `BILLING_RESEND_KEY`, `BILLING_EMAIL_FROM`, `BILLING_PUBLIC_URL` HTTPS dan `LUMAPOS_BILLING_WORKER=true` pada satu server. Tombol uji hanya mengirim ke `PLATFORM_SECURITY_EMAIL`. Kunci API tetap di server.

- Akun yang dibuat Super Admin dengan alamat email dan perpanjangan yang lunas mendapat pemberitahuan otomatis jika pengiriman sudah dikonfigurasi. Email akun tidak menyertakan kata sandi. Username internal tanpa alamat email dilewati. Aktivasi mandiri dan pengingat H-7, H-3, H-1 tetap memakai alur sebelumnya.
- Promo awalnya nonaktif. Pemilik dapat mencentang **Terima promo LumaPOS melalui email** di dasbor saat nominal ditampilkan. Pemilik bisa membatalkan lewat dasbor atau tautan di email tanpa login. Berhenti menerima promo tidak memengaruhi email layanan.
- Super Admin memilih semua pemilik aktif yang setuju atau yang masa aktifnya tersisa maksimal tujuh hari. Pratinjau dan periksa jumlah, lalu konfirmasikan dengan kata sandi serta kode Authenticator jika aktif. Promo tidak membuat voucher. Buat voucher yang berlaku untuk perpanjangan sebelum mengumumkannya.
- Penjadwal memproses hingga 12 email baru per menit dengan prioritas email akun. Setiap penerima mendapat pesan terpisah. Jika terjadi kegagalan, sistem mencoba lagi setelah 5, 15 dan 45 menit. Pesan berumur 20 jam dilewati. Periksa status kampanye di riwayat. Diterima penyedia berarti penyedia sudah mengakui permintaan, tanpa jaminan masuk kotak masuk. Penghentian antrean tidak menarik kembali email yang sedang atau sudah dikirim.

## Tahap 34

[Audit akhir dan peluncuran komersial](docs/TAHAP-34.md) menambahkan `bash update.sh launch` untuk instalasi yang menjual langganan mandiri. Jalankan `ready` dahulu untuk pemeriksaan teknis umum. Jalankan `launch` saat meninjau kesiapan pendaftaran berbayar. Keduanya hanya membaca data dan tidak membuka pendaftaran. Hasil teknis tetap perlu dilengkapi bukti uji toko, perangkat, pembayaran dan pemulihan.

Perubahan email bantuan publik memicu build ulang saat menjalankan pembaruan. Perubahan nomor bantuan pemilik diterapkan saat web dibuat ulang.

## Tahap 33

Di **Beranda → Kesehatan bisnis**, lihat tren penjualan, stok menipis, selisih shift yang belum selesai dan nota batal atau retur. Kedua mode tampilan mengikuti filter cabang yang sama.

Pemilik aktif dapat membuka **Pusat bantuan → Tiket & referral**. Superadmin membalas melalui **Buka tiket bantuan member** dan mengatur promosi di **Langganan LumaPOS → Harga harian & voucher**. Lihat [cara memakai tiket, membaca analitik dan menyiapkan referral](docs/TAHAP-33.md).

Pembaruan membutuhkan SQL 33 setelah SQL 32 dan build ulang. Tidak ada variabel baru. Ikuti [panduan pembaruan](docs/UPDATE.md).

## Tahap 32

Di bagian demo beranda atau melalui **Pusat bantuan → Latihan kasir**, pilih Kedai, Ritel, Laundry atau Bengkel. Ganti jenis usaha untuk mengosongkan keranjang latihan. Pindai di contoh ritel hanya mensimulasikan penambahan satu produk. Latihan terpisah dari stok, perangkat, pembayaran, antrean offline dan laporan toko. Galeri menampilkan layar kasir, katalog dan dasbor aplikasi dengan data contoh. Pilih **Perbesar** untuk melihat rinciannya.

Pemilik baru bisa memeriksa kembali isian lewat langkah sebelumnya sebelum memilih **Buat usaha**. Untuk akun yang sudah memiliki cabang dari pendaftaran mandiri, mulai di **Beranda**. Bila ada beberapa cabang, pilih satu cabang dahulu. Panduan membaca kesiapan kas, produk, stok, shift dan transaksi cabang tersebut. Pilihan contoh produk hanya menyesuaikan petunjuk. Panduan otomatis ditutup setelah penjualan pertama tercatat. Membuat akun pegawai bersifat opsional.

**Pemula** dan **Lanjutan** memakai data serta filter yang sama. Gunakan pencarian untuk membuka menu lanjutan dari mode Pemula. Bila kembali ke Pemula saat halaman khusus Lanjutan masih terbuka, halaman tersebut tetap tersedia sampai Anda berpindah menu.

Tidak diperlukan pengaturan atau migrasi baru. Jalankan build ulang agar berkas aplikasi dan galeri diperbarui bersama.

## Tahap 31

Atur bantuan di `.env.local` sebelum membangun web.

- `NEXT_PUBLIC_SUPPORT_EMAIL` menampilkan alamat email di beranda, pendaftaran, login, pemulihan akun, privasi dan ketentuan. Tautan membuka aplikasi email dengan subjek sesuai halaman. Kosongkan untuk menyembunyikannya. Jalankan build ulang setiap kali mengubah alamat.
- `ADMIN_WHATSAPP` adalah nomor bantuan khusus pemilik dengan langganan aktif, termasuk Lifetime. Gunakan format internasional berawalan 62 tanpa spasi. Pengaturan ini dibaca server saat berjalan. Buat ulang container web setelah menggantinya. Pemilik dengan akses khusus perpanjangan hanya melihat email jika tersedia.
- Saat memperbarui, pindahkan nilai `NEXT_PUBLIC_ADMIN_WHATSAPP` ke `ADMIN_WHATSAPP` lalu hapus kunci lama. Server masih membaca kunci lama bila kunci baru belum ada. Untuk mematikan WhatsApp, isi `ADMIN_WHATSAPP=`. Bangun ulang web untuk mengganti versi lama yang memuat nomor publik. Tidak ada migrasi basis data.

## Tahap 30

Di layar Kedai Pagi, pilih **Kasir**, **QRIS**, **Stok** atau **Laporan** untuk melihat contoh penggunaan. Pilihan Anda tetap tampil hingga animasi diputar ulang. Tombol **Bayar** membuka latihan kasir. Semua angka dan status pembayaran di pratinjau adalah contoh. Simulasi tidak mengirim transaksi atau mengubah stok toko.

## Tahap 29

Di beranda, pengunjung dapat mencoba kasir Kedai Pagi tanpa membuat akun atau memulai masa percobaan. Gunakan tombol jeda untuk menghentikan animasi maskot. Beranda juga mengikuti preferensi pengurangan gerakan di perangkat.

Beranda, formulir pendaftaran dan perpanjangan menampilkan paket aktif **30, 90 dan 365 hari**. Atur harga di **Superadmin → Langganan LumaPOS → Harga harian & voucher**. Harga paket kosong mengikuti tarif harian dan diskon durasi. Nilai 0 menutup paket. Periksa batas minimal dan maksimal hari serta pastikan setidaknya satu dari ketiga paket aktif sebelum membuka pendaftaran.

Penyederhanaan ini berlaku pada tampilan pelanggan. Tarif 7, 15 dan 60 hari tetap tersimpan dan didukung API untuk kompatibilitas. Tagihan yang sudah terbit dan tarif khusus pelanggan tetap berlaku. Tidak diperlukan migrasi atau perubahan konfigurasi.

## Tahap 28

Halaman publik menampilkan contoh layar kasir, stok dan penjualan, enam fitur utama, latihan kasir dan paket yang tersedia. Di dasbor pemilik, ketik **QRIS** pada pencarian untuk membuka pengaturan toko. Pemilih cabang di halaman ini mengikuti filter dasbor. Pembaruan tampilan ini tidak memerlukan migrasi atau perubahan konfigurasi.

## Tahap 27

[Halaman publik, latihan kasir dan validasi peluncuran](docs/TAHAP-27.md). Pengunjung dapat mencoba kasir dari `/` tanpa akun. Harga mengikuti paket aktif. Pemilik bisa mencetak bukti langganan dan Superadmin dapat memantau penerimaan di luar simulasi. Tinjau halaman privasi dan ketentuan sesuai operasional Anda sebelum peluncuran.

## Tahap 26B + 26C

[Pemulihan antrean kasir dan rekonsiliasi otomatis](docs/TAHAP-26BC.md) tersedia di **Perangkat dan antrean** serta **Akuntansi**. Selesaikan sinkronisasi dan tutup shift sebelum update. Tidak perlu variabel baru atau migrasi tambahan setelah SQL 32.

## Tahap 26A

[Keandalan checkout dan pemulihan nota](docs/TAHAP-26A.md) memakai SQL 32 setelah SQL 31. Nomor nota baru memiliki akhiran 12 karakter. Nomor lama tetap berlaku. Pertahankan `.env.local` dan selesaikan antrean sebelum pembaruan.

## Tahap 25B + 25C

[Isolasi data, konfirmasi Super Admin dan pemantauan](docs/TAHAP-25BC.md) memerlukan SQL 31 setelah SQL 30. Tidak ada variabel wajib baru. Selesaikan sinkronisasi offline dan tutup shift sebelum memperbarui. Semua pengguna perlu masuk ulang sekali.

## Tahap 25A

[Keamanan akun, Google Authenticator, sesi dan lupa kata sandi](docs/TAHAP-25A.md) memerlukan SQL 30. Untuk VPS lama, pertahankan `.env.local`. Siapkan `AUTH_MFA_KEY` sekali dan simpan salinannya secara privat sebelum mengaktifkan 2FA.

## Tahap 24

Lihat [panduan paket, logo toko L, QRIS dan instalasi](docs/TAHAP-24.md). Midtrans hanya memproses pendaftaran dan perpanjangan LumaPOS. QRIS di kasir memakai kode milik toko. Konfirmasi manual setelah memeriksa pembayaran.

### Manajer 1-Pintu Adaptif (Rekomendasi Utama)

Untuk penggunaan harian di **Windows, Linux, maupun Docker**, cukup jalankan **satu pintu** berikut—skrip otomatis mendeteksi OS, status Docker vs Native, serta `.env.local` Anda:

| Sistem | Jalankan Menu Interaktif `[0–14]` | Contoh Perintah 1 Baris |
| --- | --- | --- |
| **Linux / macOS / WSL** | `bash lumapos.sh` | `bash lumapos.sh update`, `bash lumapos.sh backups`, `bash lumapos.sh reset` |
| **Windows (klik 2× / CMD)** | Klik 2× `lumapos.bat` | `lumapos.bat update`, `lumapos.bat backups`, `lumapos.bat doctor` |
| **Windows (PowerShell)** | `.\lumapos.ps1` | `.\lumapos.ps1 update`, `.\lumapos.ps1 backups`, `.\lumapos.ps1 reset -DryRun` |

Menu di dalam **Manajer 1-Pintu** mencakup:
`[1]` Install · `[2]` Update Aplikasi / Env (pilih update penuh dari GitHub, terapkan `.env.local` cepat tanpa pull, build ulang `.env.local`, atau edit + terapkan — CLI: `update env` / `update env-build`) · `[3]` Start/Restart · `[4]` Stop · `[5]` Backup Sekarang · `[6]` Kelola Backup (lihat daftar, cek SHA-256, hapus satuan/rentang, bersihkan backup lama) · `[7]` Restore · `[8]` Jadwal & Auto-Hapus Backup Lama (Cron / Task Scheduler + `rclone` + retensi otomatis) · `[9]` Diagnostik (`doctor`) · `[10]` Audit Produksi (`ready`/`launch`) · `[11]` Log · `[12]` Cloudflare Tunnel · `[13]` Reset Data (kosongkan semua data seperti baru install / reset pabrik) · `[14]` Uninstall aman.

**Instalasi otomatis 1 baris (opsional).** Untuk salinan Git baru, gunakan Node.js 24 dan pilih salah satu perintah berikut **sebelum** menyalin template (`install.sh` dan `install.ps1` otomatis memakai jalur adaptif yang sama):

| Sistem | Perintah dari folder repo |
| --- | --- |
| Linux dengan Docker | `bash install.sh docker` |
| Linux tanpa Docker | `bash install.sh native` |
| Windows dengan Docker Desktop dan Linux containers | `.\install.ps1 docker` |
| Windows tanpa Docker | `.\install.ps1 native` |

Skrip membuat konfigurasi privat dan database baru. Jalur Docker menjalankan web. Untuk native lanjutkan dengan `npm start -- -H 127.0.0.1` atau `npm.cmd start -- -H 127.0.0.1`. Buka http://localhost:3200/login dan gunakan kredensial Super Admin dari `.env.local`. Ikuti [verifikasi](#8-verifikasi-instalasi). Jangan ulangi langkah instalasi manual setelah skrip berhasil. Jalur Windows dan Docker perlu diuji di sistem tujuan.

## Pilih metode instalasi

| Metode | Kapan dipilih | Dukungan di repo |
| --- | --- | --- |
| [A. Docker Compose](#a-docker-compose) | VPS Linux / server produksi | Ada [Dockerfile](Dockerfile) dan [Compose](docker-compose.yml). Kompatibel dengan Nginx, aaPanel atau Caddy di host. |
| [B. Linux tanpa Docker](#b-linux-tanpa-docker) | Node.js dan PostgreSQL dikelola langsung di server Linux | Build, startup, koneksi database dan login Super Admin diuji di Linux. Contoh systemd perlu disesuaikan. |
| [C. Windows dengan Docker Desktop (WSL 2)](#c-windows-dengan-docker-desktop-wsl-2) | Komputer Windows dengan Docker Desktop | Menggunakan container Linux melalui WSL 2. Belum diuji di Windows. |
| [D. Windows tanpa Docker](#d-windows-tanpa-docker) | Instalasi manual melalui PowerShell | Jalur Node.js dan PostgreSQL tersedia. Belum diuji di Windows. Repo tidak menyediakan installer atau Windows Service. |

Untuk **VPS Linux produksi**, disarankan memilih **A (Docker Compose)** lalu memasang HTTPS melalui Nginx, aaPanel, atau Caddy. [Docker Desktop tidak mendukung Windows Server](https://docs.docker.com/desktop/setup/install/windows-install/). Untuk VPS Windows Server, evaluasi D di lingkungan uji atau gunakan VPS Linux.

**Batas dukungan.** Tidak tersedia build untuk hosting statis, PHP saja, MySQL, SQLite atau container Windows. Aplikasi memakai API Next.js, koneksi PostgreSQL, kebijakan keamanan per baris (RLS) dan [penyimpanan file](src/app/api/uploads/route.ts). Skrip `update.sh` dan backup Docker memiliki persyaratan tersendiri. Lihat [pemeliharaan](#update-vps) sebelum memilih metode.

## 1. Siapkan sistem

Ikuti **satu** pilihan A–D, lalu lanjut ke [langkah 2](#2-ambil-kode).

### A. Docker Compose

Pasang Git, curl, [Docker Engine dan plugin Compose](https://docs.docker.com/engine/install/ubuntu/). Di Ubuntu yang sudah memiliki repositori paket resmi Docker, gunakan perintah berikut. Jika belum, ikuti bagian penyiapan repositori pada tautan tersebut terlebih dahulu.

```bash
sudo apt update
sudo apt install git curl docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
docker version
docker compose version
docker info >/dev/null
```

Jalankan perintah berikutnya sebagai akun yang memiliki akses Docker. Pastikan port lokal `3200` dan `5432` tersedia, serta belum ada container bernama `lumapos-web` atau `lumapos-db` (dan matikan PostgreSQL bawaan host/aaPanel pada port `5432` jika ada). Node.js dan PostgreSQL di host tidak diperlukan. Dockerfile saat ini memakai `node:20-alpine`. [Node.js 20 sudah berakhir dukungannya](https://nodejs.org/en/about/previous-releases). Rencanakan pengujian image Node.js yang masih didukung sebelum penerapan produksi baru.

### B. Linux tanpa Docker

Gunakan akun Linux biasa untuk aplikasi. Siapkan Git, curl, [Node.js 24 LTS dengan npm](https://nodejs.org/en/download), serta [PostgreSQL 16](https://www.postgresql.org/download/linux/ubuntu/) dengan `psql`, `pgcrypto` dan `pg_trgm`. Contoh Ubuntu berikut mengasumsikan repositori paket menyediakan versi 16.

```bash
sudo apt update
sudo apt install git curl postgresql-16 postgresql-client-16
sudo systemctl enable --now postgresql
node --version
npm --version
psql --version
pg_isready -h 127.0.0.1 -p 5432
```

Gunakan PostgreSQL khusus LumaPOS. Jika memakai Debian atau distro lain, ikuti panduan instalasi PostgreSQL 16 untuk distro tersebut. Pastikan administrator instalasi dapat masuk sebagai `postgres` di `127.0.0.1`. Pada instalasi Ubuntu dengan autentikasi lokal, administrator dapat membuka `sudo -u postgres psql`, menjalankan `\password postgres` untuk menetapkan sandi awal pada cluster baru, lalu `\q`. Jangan simpan sandi tersebut di aplikasi.

### C. Windows dengan Docker Desktop (WSL 2)

Di Windows yang mendukung [Docker Desktop](https://docs.docker.com/desktop/setup/install/windows-install/), pasang [WSL 2](https://learn.microsoft.com/en-us/windows/wsl/install) bila belum tersedia. Jalankan di PowerShell Administrator.

```powershell
wsl --install -d Ubuntu
wsl --list --verbose
```

Mulai ulang jika diminta. Aktifkan backend WSL 2, **Linux containers** dan [integrasi Ubuntu](https://docs.docker.com/desktop/features/wsl/) di Docker Desktop. Buka Ubuntu, siapkan Git dan curl, lalu cek `docker info` dan `docker compose version`. Gunakan Bash dalam Ubuntu mulai langkah 2, simpan repo di direktori home Linux, dan ikuti jalur A. Jangan memasang Docker Engine kedua di distribusi yang sudah terintegrasi.

### D. Windows tanpa Docker

Pasang [Git for Windows](https://git-scm.com/download/win), [Node.js 24 LTS](https://nodejs.org/en/download) dan [PostgreSQL 16 untuk Windows](https://www.postgresql.org/download/windows/) dengan command line tools. Catat sandi administrator `postgres` secara privat. Pastikan layanan PostgreSQL aktif. Buka PowerShell biasa.

```powershell
git --version
node --version
npm.cmd --version
$env:Path = "C:\Program Files\PostgreSQL\16\bin;$env:Path"
psql.exe --version
pg_isready.exe -h 127.0.0.1 -p 5432
```

Sesuaikan lokasi PostgreSQL jika berbeda. Tambahan `Path` tersebut berlaku di sesi ini. Gunakan `npm.cmd` agar perintah tidak bergantung pada izin menjalankan `npm.ps1`.

## 2. Ambil kode

Gunakan direktori privat. Untuk VPS lama yang sudah memiliki folder `lumapos`, **jangan** mengulang clone. Contoh operator untuk VPS Docker menggunakan `/root/lumapos`. Contoh Linux tanpa Docker menggunakan akun sistem `lumapos` dengan home `/home/lumapos`.

**A, B dan C** — Bash pada Linux atau Ubuntu WSL. Pada instalasi baru, jalankan dari akun yang memiliki direktori tujuan.

```bash
cd ~
git clone --branch main https://github.com/vnzzgthb/lumapos.git
cd lumapos
cp -n .env.example .env.local
chmod 600 .env.local
```

**D** — PowerShell.

```powershell
Set-Location $HOME
git clone --branch main https://github.com/vnzzgthb/lumapos.git
Set-Location .\lumapos
if (Test-Path .env.local) { throw "Konfigurasi sudah ada" }
Copy-Item .env.example .env.local
notepad .env.local
```

Bila clone gagal, berhenti sebelum menjalankan perintah selanjutnya. Di Windows, batasi izin baca konfigurasi ke akun yang mengelola aplikasi. Jalankan langkah selanjutnya dari direktori repo.

## 3. Isi konfigurasi privat

**Sudah memakai LumaPOS di VPS?** Pertahankan `.env.local` lama. Sejak Tahap 23.2.1, [skrip update](docs/UPDATE.md#konfigurasi-sejak-tahap-2321) mencadangkan konfigurasi dan menambah opsi yang hilang sebagai komentar. Untuk langganan QRIS dan OTP lihat bagian 06 dan 07 pada [template](.env.example). Bagian 08 menjelaskan QRIS toko tanpa gateway.

Edit `.env.local`, ganti nilai pada baris yang sudah ada dan hindari duplikat. Contoh berikut untuk **A dan C**. Gunakan pengelola sandi untuk membuat enam nilai acak yang berbeda (lima untuk B dan D, karena sandi administrator database tetap terpisah). Untuk URI database, gunakan sandi heksadesimal agar aman ditulis langsung di URL. `openssl rand -hex 32` dapat menghasilkan satu nilai per pemanggilan. Gunakan sandi `GANTI_APP` yang sama di dua URL aplikasi.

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
NEXT_PUBLIC_SITE_URL=http://localhost:3200
```

| Metode | Penyesuaian wajib sebelum build |
| --- | --- |
| A dan C (Docker) | Host database tetap `lumapos-db`. Compose mengambil `DATABASE_URL` web dari `APP_DATABASE_URL`. Biarkan volume unggahan di `/app/uploads`. |
| B dan D (tanpa Docker) | Hapus tiga baris `POSTGRES_USER`, `POSTGRES_DB` dan `POSTGRES_PASSWORD` dari konfigurasi web. Ganti `@lumapos-db:5432` dengan `@127.0.0.1:5432` pada keempat URL. Tambahkan `UPLOAD_DIR=./uploads` atau lokasi absolut yang persisten dan dapat ditulis akun aplikasi. |
| Semua server publik | Isi `NEXT_PUBLIC_SITE_URL` dengan URL HTTPS sebenarnya, misalnya `https://pos.example.com`. Untuk akses hanya di komputer sendiri, pertahankan `http://localhost:3200`. |

Ganti semua placeholder. Gunakan `AUTH_SECRET` minimal 32 karakter. Di Windows, simpan sebagai teks UTF-8 dengan nama `.env.local` tanpa akhiran `.txt`. Aplikasi membaca [tiga koneksi terbatas](src/lib/db/pool.ts). Jangan menambahkan parameter kueri ke URL saat RLS ketat aktif. Atur email bantuan publik di `NEXT_PUBLIC_SUPPORT_EMAIL` dan nomor bantuan member di `ADMIN_WHATSAPP` jika dipakai. Perubahan `NEXT_PUBLIC_*` memerlukan build ulang. Jangan unggah `.env.local`, keluaran `docker inspect` atau `docker compose config` ke GitHub.

## 4. Siapkan database kosong

### A dan C dengan Docker Compose

```bash
docker compose --env-file .env.local up -d lumapos-db
docker compose --env-file .env.local ps
```

Pada volume kosong, PostgreSQL menjalankan [SQL 01–34](db/init/) sesuai urutan. Tunggu sampai inisialisasi selesai dan status sehat. Jika gagal, periksa `docker logs --tail 60 lumapos-db` secara privat. Volume yang sudah berisi data tidak menjalankan ulang SQL tersebut.

Buka konsol PostgreSQL di container lalu lanjut ke [langkah 5](#5-buat-tiga-akun-database).

```bash
docker exec -it lumapos-db psql -X -v ON_ERROR_STOP=1 -U lumapos -d lumapos_db
```

### B dan D tanpa Docker

Dari direktori repo, buka `psql` sebagai administrator lokal. Perintah berikut berlaku di Bash dan PowerShell. Gunakan `psql.exe` di Windows jika diperlukan.

```bash
psql -X -h 127.0.0.1 -p 5432 -U postgres -d postgres -v ON_ERROR_STOP=1
```

Di konsol `psql`, pastikan server menggunakan PostgreSQL 16. Hanya pada **cluster baru khusus LumaPOS**, buat database dengan perintah berikut. Jika database atau role sudah ada, berhenti dan periksa instalasi sebelumnya.

```sql
SHOW server_version;
CREATE DATABASE lumapos_db WITH ENCODING 'UTF8' TEMPLATE template0;
ALTER DATABASE lumapos_db SET timezone TO 'Asia/Jakarta';
```

Masih di `psql`, pindah ke database baru. Cek nama database sebelum menjalankan berkas. Perintah dengan awalan `\` dijalankan di `psql`, bukan di terminal sistem.

```text
\connect lumapos_db
\encoding UTF8
\conninfo
```

Jalankan berkas satu per satu sesuai urutan. Hentikan pada kesalahan pertama. Jangan gabungkan semua berkas ke dalam satu transaksi.

```text
\i db/init/01-lumapos-schema.sql
\i db/init/02-saas-hardening.sql
\i db/init/03-audit-phase1-rpc-hardening.sql
\i db/init/04-outlet-scope.sql
\i db/init/05-stock-adjustment.sql
\i db/init/06-staff-account.sql
\i db/init/07-transaction-reconciliation.sql
\i db/init/08-report-periods.sql
\i db/init/09-approval-expiry.sql
\i db/init/10-pos-approvals.sql
\i db/init/11-owner-records.sql
\i db/init/12-monthly-history.sql
\i db/init/13-drawer-reconciliation.sql
\i db/init/14-profit-and-qris.sql
\i db/init/15-tenant-retirement.sql
\i db/init/16-ledger-reconciliation.sql
\i db/init/17-shift-lookup.sql
\i db/init/18-license-management.sql
\i db/init/19-account-postings.sql
\i db/init/20-kds-status.sql
\i db/init/21-shift-waiver.sql
\i db/init/22-stock-postings.sql
\i db/init/23-commerce.sql
\i db/init/24-native-qris.sql
\i db/init/25-qris-mdr.sql
\i db/init/26-register-controls.sql
\i db/init/27-saas-billing.sql
\i db/init/28-flexible-billing.sql
\i db/init/29-self-service.sql
\i db/init/30-account-security.sql
\i db/init/31-security-events.sql
\i db/init/32-checkout-reliability.sql
\i db/init/33-member-care.sql
\i db/init/34-subscriber-email.sql
```

## 5. Buat tiga akun database

Semua metode kini berada di konsol `psql` pada `lumapos_db`. Pastikan kueri pertama menghasilkan `lumapos_db`, `Asia/Jakarta` dan nama kedua fungsi `platform_counts` dan `retire_tenant`. Jika fungsi kosong, periksa SQL 14 dan 15 sebelum melanjutkan.

```sql
SELECT current_database(), current_setting('TimeZone'), to_regprocedure('public.platform_counts(uuid,uuid)'),
       to_regprocedure('public.retire_tenant(uuid,text,uuid,text)');
```

Jalankan sekali sebagai pemilik skema pada instalasi baru.

```sql
CREATE ROLE lumapos_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE lumapos_auth LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE lumapos_platform LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
```

Ketik perintah berikut **satu per satu** di `psql`. Masukkan sandi yang sama dengan URL terkait saat diminta. Jangan menuliskan sandi di baris perintah.

| Perintah | Sandi sesuai langkah 3 |
| --- | --- |
| `\password lumapos_app` | Pengganti `GANTI_APP` untuk transaksi dan data usaha |
| `\password lumapos_auth` | Pengganti `GANTI_AUTH` untuk login dan sesi |
| `\password lumapos_platform` | Pengganti `GANTI_PLATFORM` untuk administrasi tenant |

**A dan C** — keluar dari `psql` dengan `\q`. Jalankan di Bash dari repo.

```bash
docker exec -i lumapos-db psql -X -v ON_ERROR_STOP=1 -U lumapos -d lumapos_db < db/admin/auth-role.sql &&
docker exec -i lumapos-db psql -X -v ON_ERROR_STOP=1 -U lumapos -d lumapos_db < db/admin/runtime-roles.sql
```

**B dan D** — tetap di `psql` dan jalankan kedua berkas dalam urutan ini. Keluar setelah berhasil.

```text
\i db/admin/auth-role.sql
\i db/admin/runtime-roles.sql
\q
```

Jika ada error pada [hak login](db/admin/auth-role.sql) atau [kebijakan akses](db/admin/runtime-roles.sql), perbaiki penyebabnya dahulu. Pertahankan RLS dan gunakan tiga akun terbatas untuk web.

## 6. Jalankan web

### A dan C dengan Docker Compose

```bash
LUMAPOS_WEB_IMAGE="lumapos-main:$(git rev-parse HEAD)" \
  docker compose --env-file .env.local up -d --build --no-deps lumapos-web
docker compose --env-file .env.local ps
```

Di host yang sama, buka [http://localhost:3200](http://localhost:3200). Compose meneruskan `127.0.0.1:3200` ke port `3000` di container. Untuk VPS publik, lanjutkan ke [HTTPS](#7-atur-https).

### B dengan Node.js di Linux

Jalankan sebagai pengguna aplikasi dari direktori repo. Gunakan build biasa. Biarkan `NEXT_OUTPUT_STANDALONE` tidak disetel untuk `npm start`.

```bash
mkdir -p uploads
chmod 700 uploads
npm ci && npm run build && npm start -- --hostname 127.0.0.1
```

Perintah terakhir berjalan di terminal. Uji dari terminal lain. Untuk VPS yang harus tetap aktif setelah SSH ditutup, pasang pengelola layanan setelah pengujian.

<details>
<summary>Contoh layanan systemd untuk Linux</summary>

Contoh memakai akun Linux `lumapos`, repo `/home/lumapos/lumapos` dan Node.js sistem di `/usr/bin/node`. Sesuaikan `User`, `WorkingDirectory` dan hasil `command -v node`. Akun ini harus dapat membaca `.env.local` dan menulis ke `uploads` serta cache `.next`. Hentikan proses uji dengan Ctrl+C sebelum menyalakan layanan.

Simpan konfigurasi berikut sebagai `/etc/systemd/system/lumapos.service` di luar repo. Next.js membaca `.env.local` dari direktori kerja.

```ini
[Unit]
Description=LumaPOS
After=network.target postgresql.service

[Service]
Type=simple
User=lumapos
WorkingDirectory=/home/lumapos/lumapos
Environment=NODE_ENV=production
ExecStart=/usr/bin/node node_modules/next/dist/bin/next start -H 127.0.0.1 -p 3200
Restart=on-failure
RestartSec=5
UMask=0077

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now lumapos.service
sudo systemctl status lumapos.service
```

</details>

### D dengan Node.js di Windows

PowerShell tidak selalu menghentikan langkah berikutnya saat program eksternal gagal. Gunakan pemeriksaan kode keluar berikut dari direktori repo.

```powershell
New-Item -ItemType Directory -Force -Path .\uploads | Out-Null
npm.cmd ci
if ($LASTEXITCODE -ne 0) { throw "Instalasi paket gagal" }
npm.cmd run build
if ($LASTEXITCODE -ne 0) { throw "Build gagal" }
npm.cmd start "--" "--hostname" "127.0.0.1"
```

Buka [http://localhost:3200](http://localhost:3200) di komputer itu. Biarkan terminal aktif saat menguji. Untuk layanan permanen di Windows Server, siapkan sendiri pengelola proses, akun layanan dengan izin folder terbatas, startup otomatis, proxy HTTPS dan backup terjadwal. Uji restart server sebelum menerima transaksi.

## 7. Atur HTTPS

Untuk pemakaian pada komputer lokal saja, lanjut ke langkah 8. Untuk VPS, arahkan DNS ke server dan gunakan URL publik yang sama dengan `NEXT_PUBLIC_SITE_URL`. Batasi akses publik web ke proxy. Jangan membuka port database `5432` ke internet.

- **Nginx / aaPanel** perlu meneruskan `Host $host` dan `X-Forwarded-Proto $scheme`, menonaktifkan cache/buffering untuk SSE (`/api/events`), serta mengatur batas unggahan minimal `10m`.
- **Caddy di host yang sama** dapat meneruskan HTTPS ke Compose standar atau Node.js langsung. Setelah [memasang Caddy](https://caddyserver.com/docs/install), ganti domain dalam contoh Caddyfile di bawah, validasi konfigurasi lalu muat ulang layanan.

```nginx
location / {
    proxy_pass http://127.0.0.1:3200;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header Connection "";
    proxy_buffering off;
    proxy_cache off;
    proxy_read_timeout 3600s;
    client_max_body_size 10m;
}
```

```caddyfile
pos.example.com {
    reverse_proxy 127.0.0.1:3200
}
```

Contoh [Caddy](https://caddyserver.com/docs/quick-starts/reverse-proxy) ini mengasumsikan proxy berjalan langsung di host. Di dalam container lain, `127.0.0.1` menunjuk container itu sendiri. Gunakan jaringan Docker bersama dan target `lumapos-web:3000` bila proxy juga berada di Docker.

## 8. Verifikasi instalasi

Di terminal kedua, pilih pemeriksaan sesuai sistem. Ganti domain contoh dan abaikan perintah HTTPS untuk instalasi lokal.

**Linux atau WSL**

```bash
curl -fsS http://127.0.0.1:3200/api/health
curl -fsS https://pos.example.com/api/health
```

**PowerShell**

```powershell
Invoke-RestMethod http://127.0.0.1:3200/api/health
Invoke-RestMethod https://pos.example.com/api/health
```

Harapkan HTTP 200, `status` bernilai `ok` dan `database` bernilai `connected`. [Endpoint kesehatan](src/app/api/health/route.ts) dalam mode ketat memeriksa ketiga akun dan RLS pada sepuluh tabel. Lanjutkan ke `/login`, pilih **Admin Utama** dan masuk dengan akun Super Admin. Uji pembuatan usaha latihan, login pemilik dan kasir, akses cabang, unggah gambar, penjualan serta penutupan shift sebelum dipakai di toko.

| Gejala | Yang perlu diperiksa |
| --- | --- |
| Database `not_configured` atau HTTP 503 | Cek host, sandi, ketiga role, SQL 14 dan 15, izin dan `LUMAPOS_REQUIRE_RLS=true`. |
| Port sudah dipakai | Cek apakah PostgreSQL atau web lain berjalan. Hindari menjalankan metode Docker dan native bersamaan pada port yang sama. |
| Unggahan gagal atau hilang | Periksa izin `UPLOAD_DIR` pada B/D atau volume `lumapos_uploads` pada A/C. |
| Login kembali ke halaman masuk | Cek `AUTH_SECRET`, HTTPS, domain dan header proxy. |
| Perubahan URL belum terlihat | Build ulang web setelah mengubah `NEXT_PUBLIC_*`. |

**Cakupan uji.** Instalasi dependensi, build produksi, `npm start`, database kosong dengan SQL 01–18, tiga role, kesehatan web dan login Super Admin diuji di Linux dengan Node.js 24 dan PostgreSQL 16. Pengujian SQL memakai driver PostgreSQL. Langkah interaktif `psql`, Docker, proxy, systemd dan Windows perlu divalidasi di lingkungan tujuan.

## Update VPS

### VPS Docker LumaPOS yang sudah aktif

Khusus VPS Linux dengan domain yang sesuai konstanta `SITE` di `scripts/lumapos_10b.py`, dengan skema 14, konfigurasi Compose standar (metode A), tiga akun terbatas dan repo bersih di `/root/lumapos`. Alat ini memerlukan Bash, Python 3, Git, Docker Compose, curl, tar dan flock. Jalankan melalui SSH.

```bash
bash /root/lumapos/update.sh
```

Skrip mengambil `main` dan menampilkan commit tujuan. Untuk membaca perubahan dokumentasi saja, buka GitHub. Commit README juga dapat memicu build bila dijalankan lewat alat update. Tidak perlu mengunggah skrip atau melakukan `git pull` terpisah. Jika versi sudah aktif, web tetap berjalan. Jika ada pembaruan, lakukan langkah berikut.

1. Selesaikan antrean offline di perangkat dan shift asal. Selesaikan pengajuan, tutup semua shift, hentikan transaksi dan jeda pemulihan otomatis web. Pastikan ruang cukup untuk image, cadangan dan uji pemulihan.
2. Ketik `UPDATE` hanya saat siap menghentikan web sementara. Jika memakai HP, Anda bisa membuka `tmux new -As lumamain` sebelum menjalankan perintah. Sambung kembali dengan `tmux attach -t lumamain` bila SSH terputus.
3. Tunggu sampai backup database dan unggahan, uji pemulihan PostgreSQL, pemeriksaan agregat, pergantian web dan verifikasi selesai. Setelah uji pemulihan, skrip menerapkan migrasi yang belum tercatat secara berurutan. [SQL 15](db/init/15-tenant-retirement.sql) menangani pengarsipan akun, [SQL 16](db/init/16-ledger-reconciliation.sql) menangani rekonsiliasi, dan [SQL 17](db/init/17-shift-lookup.sql) menambah indeks untuk [mempercepat pencarian shift](docs/TAHAP-12.md). [SQL 18](db/init/18-license-management.sql) menambah data pelanggan dan riwayat lisensi. [SQL 19](db/init/19-account-postings.sql) mengaitkan jurnal pembayaran dengan rekening. [SQL 20](db/init/20-kds-status.sql) mengizinkan petugas POS memperbarui status tiket dapur di cabang yang sesuai. [SQL 21](db/init/21-shift-waiver.sql) mengatur pembebasan potongan gaji akibat selisih kas. [SQL 22](db/init/22-stock-postings.sql) menghubungkan stok dan jurnal untuk [Tahap 19.1](docs/TAHAP-19.1.md). [SQL 23](db/init/23-commerce.sql) menambah [menu QR, pesanan kanal dan kunci periode](docs/TAHAP-21.md). [SQL 24](db/init/24-native-qris.sql) menambah konfigurasi QRIS nominal per cabang. [SQL 25](db/init/25-qris-mdr.sql) menambah izin dan perhitungan [MDR QRIS](docs/TAHAP-21.2.md). [SQL 26](db/init/26-register-controls.sql) memeriksa stok sebelum checkout dan mencatat penyelesaian selisih kas. [SQL 27](db/init/27-saas-billing.sql) menambahkan [tagihan langganan](docs/TAHAP-22.md). Lihat [pemulihan kasir dan pemeriksaan per rekening](docs/TAHAP-18.md). Lihat [pemeriksaan saldo lama](docs/TAHAP-11B.md). Penanda skema dasar tetap 14. Tabel `lumapos_deployments` mencatat migrasi berikutnya. Jika berhenti, baca pesannya sebelum mencoba lagi.
4. Uji login pemilik dan kasir, akses cabang, stok, saldo dan laporan. Setelah sesuai, aktifkan lagi pemulihan otomatis dan buka kasir.

| Perintah di `/root/lumapos` | Kegunaan |
| --- | --- |
| `bash update.sh check` | Memeriksa prasyarat tanpa mengambil commit baru |
| `bash update.sh verify` | Mencocokkan web aktif dengan commit lokal, volume, koneksi dan domain |
| `bash update.sh launch` | [Audit pendaftaran mandiri](docs/TAHAP-34.md) termasuk paket publik, stok, nota, selisih shift dan pembayaran langganan. |
| `bash update.sh ready` | [Kesiapan produksi](docs/TAHAP-23.md) setelah update. Memeriksa web, isolasi database, tagihan, jurnal, saldo, ruang dan backup harian tanpa menghentikan layanan. |
| `bash update.sh cleanup` | Memeriksa ulang salinan rilis lama yang identik dan sudah tidak dipakai |
| `bash update.sh rollback` | Mengembalikan image web sebelumnya jika tersedia dan sesuai, tanpa memundurkan transaksi |

Jika web masih berjalan dari `/root/lumapos-releases/.../app`, ikuti [aktivasi 10B satu kali](docs/UPDATE.md). Pertahankan folder aktif dan `.env.local` sampai pergantian terverifikasi. Jika database masih skema 13, baca [transisi 13 ke 14](docs/TAHAP-10A.md) dahulu. Jangan mengulang SQL inisialisasi pada volume berisi data.

### Domain lain dan instalasi tanpa Docker

`update.sh` memeriksa domain, container, volume, image dan lokasi checkout tertentu. Jangan menjalankannya pada instalasi B/D (tanpa Docker), komputer pengembangan atau domain lain.

1. Selesaikan sinkronisasi dan tutup shift. Catat commit lama dengan `git rev-parse HEAD`. Cadangkan database, unggahan dan konfigurasi privat. Siapkan pemulihan dan hentikan transaksi.
2. Periksa `git status --short` dan `git branch --show-current`. Pada `main` yang bersih, jalankan `git fetch origin main` lalu `git diff --name-status HEAD FETCH_HEAD`. Tinjau perubahan SQL dan konfigurasi sebelum melanjutkan. Jika perlu migrasi, uji pada salinan database dan ikuti urutan rilis. Jangan menjalankan semua SQL dari awal.
3. Hentikan web saat memasuki pemeliharaan. Jalankan `git merge --ff-only FETCH_HEAD`. Bila Git menolak, pertahankan perubahan lokal dan periksa penyebabnya.
4. Untuk pembaruan manual, gunakan pemilik skema dan pastikan database tujuan benar. Dari SQL 14 jalankan `psql -X -v ON_ERROR_STOP=1 -1 -d lumapos_db -f db/init/15-tenant-retirement.sql -f db/init/16-ledger-reconciliation.sql -f db/init/17-shift-lookup.sql -f db/init/18-license-management.sql -f db/init/19-account-postings.sql -f db/init/20-kds-status.sql -f db/init/21-shift-waiver.sql -f db/init/22-stock-postings.sql -f db/init/23-commerce.sql -f db/init/24-native-qris.sql -f db/init/25-qris-mdr.sql -f db/init/26-register-controls.sql -f db/init/27-saas-billing.sql -f db/init/28-flexible-billing.sql -f db/init/29-self-service.sql -f db/init/30-account-security.sql -f db/init/31-security-events.sql -f db/init/32-checkout-reliability.sql -f db/init/33-member-care.sql -f db/init/34-subscriber-email.sql`. Hilangkan setiap pasangan `-f` dan nama berkas yang sudah diterapkan. Dari SQL 33, cukup sertakan `-f db/init/34-subscriber-email.sql`. Dalam konsol Docker `psql`, gunakan `\set ON_ERROR_STOP on` lalu `BEGIN;`. Muat setiap berkas yang diperlukan sesuai urutan dengan `\i`, misalnya `\i /docker-entrypoint-initdb.d/24-native-qris.sql`. Jalankan `COMMIT;` hanya jika semuanya sukses. Pastikan berkas tersedia di container.
5. Untuk A dan C (Docker), jalankan kembali perintah web dari langkah 6 sesuai metode. Untuk B dan D (tanpa Docker), ulangi instalasi dependensi dan build, lalu hidupkan kembali proses atau layanannya. Jika memakai contoh systemd, gunakan `sudo systemctl stop lumapos` sebelum build dan `sudo systemctl start lumapos` sesudah build berhasil.
6. Ulangi verifikasi langkah 8, cek saldo, stok, laporan dan akses cabang. Jika ada migrasi, pastikan image atau kode lama kompatibel dengan skema baru sebelum memulihkan versi sebelumnya.

### Reset seluruh instalasi percobaan

Gunakan [reset.sh](reset.sh) hanya pada VPS Docker Compose yang dikelola [update.sh](update.sh) dan **semua usahanya berisi data uji**. Reset mengganti database dan unggahan aktif untuk semua cabang. Seluruh pemilik, staf, lisensi, produk, stok, transaksi, saldo, jurnal dan foto harus disiapkan ulang. Kredensial Super Admin dari konfigurasi tetap berlaku. Semua sesi berakhir karena kunci sesi diganti.

1. Selesaikan sinkronisasi perangkat, tutup shift dan pengajuan, hentikan kasir serta penulis lain dan jeda auto-heal. Gunakan terminal stabil atau masuk dulu ke sesi `tmux new -As lumamain`.
2. Jalankan `cd /root/lumapos && bash update.sh && bash reset.sh check`. Update dapat menghentikan web sebentar. Opsi `check` hanya menampilkan cakupan dan memeriksa prasyarat. Tanpa argumen, `reset.sh` juga hanya memeriksa.
3. Pastikan jumlah usaha dan data sesuai. Untuk mengganti **seluruh instalasi**, jalankan `bash reset.sh apply`. Ketik frasa yang ditampilkan. Masukan lain membatalkan sebelum web dihentikan.
4. Skrip menyiapkan dua volume kosong, memeriksa migrasi, izin dan jurnal, lalu menghentikan web. Sebelum pindah, skrip mencadangkan konfigurasi, database dan unggahan di `~/lumapos-backups/before-restore-*`, menguji pemulihan PostgreSQL dan memeriksa arsip unggahan. Simpan folder privat ini dan volume lama. Reset mengubah penunjuk volume dan kunci sesi di `.env.local`. Jangan menggantinya dengan salinan lama atau menjalankan pembersihan volume.
5. Setelah sukses, masuk kembali sebagai Super Admin. Pastikan daftar pelanggan kosong. Buat usaha baru dan periksa cabang, kasir, saldo serta stok. Pastikan perangkat uji tidak mengirim antrean lama. Buat cadangan harian baru dengan `bash scripts/backup-lumapos.sh`, uji dengan `bash restore.sh check`, lalu jalankan `bash update.sh ready`. Cadangan harian sebelum reset masih memuat data lama.

Jika perpindahan tertunda dan belum ada transaksi baru, gunakan `bash restore.sh rollback` dari folder aplikasi. Setelah sukses, rollback otomatis ini tidak berlaku lagi. Backup usaha lama yang tidak memiliki ID usaha bersama dengan instalasi baru memerlukan pemulihan manual. Reset tidak menghapus permanen data dari volume lama atau cadangan.

### Uninstall aplikasi (Aman & Bertahap)

Gunakan menu **`[12] Uninstall Aplikasi`** di `lumapos.sh` / `lumapos.bat` (atau `./lumapos.sh uninstall` / `.\lumapos.ps1 uninstall`):

1. Menghentikan dan menghapus layanan `systemd` (Linux) atau container Docker (`docker compose down` **tanpa** menghapus volume).
2. Membersihkan artefak build lokal (`.next`).
3. Konfirmasi terpisah (default **Tidak**) jika Anda memang ingin menghapus data persisten (database/volume, `uploads`, dan `.env.local`).
4. Folder cadangan (`~/lumapos-backups` atau `BACKUP_DIR`) **tidak pernah dihapus otomatis**.

## Backup dan pemulihan

### Instalasi Docker

Jadwal berikut ditujukan untuk Compose di VPS Linux. Pada WSL, pastikan Docker Desktop dan distribusi berjalan saat backup.

| Cakupan | Lokasi atau cara membuat |
| --- | --- |
| Data satu usaha | Pemilik membuka **Security Hub → Backup & Restore DB** untuk berkas JSON |
| PostgreSQL dan unggahan seluruh VPS | [Skrip backup harian](scripts/backup-lumapos.sh) menghasilkan `.sql.gz`, `.tar.gz` dan `.sha256` di `~/lumapos-backups` |
| Cadangan sebelum update | `~/lumapos-backups/main-*` berisi dump database, arsip unggahan, konfigurasi privat dan informasi rilis |

#### Jadwal harian dan salinan di luar VPS

Gunakan checkout Git lengkap, Bash, Python 3, gzip dan flock di VPS Linux. Uji backup saat web dan database berjalan. Pilih waktu sepi setelah shift ditutup karena dump dan arsip unggahan dibuat berurutan. Contoh memakai akun root, nama database dan pengguna bawaan. Sesuaikan `DB_NAME` dan `DB_USER` jika berbeda.

```bash
umask 077
bash /root/lumapos/scripts/backup-lumapos.sh && bash /root/lumapos/restore.sh verify
```

Skrip memeriksa format dump, integritas gzip dan isi arsip sebelum menerbitkan satu pasangan dengan waktu yang sama. Folder `uploads` kosong diperbolehkan. Backup gagal jika container berhenti, arsip rusak, ada proses pemeliharaan lain atau nama sudah dipakai pada menit yang sama. Periksa log dan ulangi setelah masalah teratasi. Jangan hapus backup lama untuk mencoba ulang.

Tambahkan satu baris melalui `crontab -e` jika belum ada jadwal. Waktu 02.00 mengikuti zona waktu server. Update aplikasi tidak memasang cron. Periksa jadwal dengan `crontab -l` dan hasilnya dengan `tail -n 20 /var/log/lumapos-backup.log`.

Skrip hanya merotasi pasangan lengkap di tingkat teratas folder setelah backup berhasil, termasuk pengiriman jika diaktifkan. Retensi lokal bawaan 14 hari, dapat diubah melalui `RETENTION_DAYS`. Folder `main-*`, `before-restore-*`, `riwayat-rilis`, pasangan tidak lengkap dan salinan luar VPS tetap dipertahankan.

```cron
0 2 * * * umask 077 && /bin/bash /root/lumapos/scripts/backup-lumapos.sh >> /var/log/lumapos-backup.log 2>&1
```

Untuk Google Drive, buat remote `gdrive` melalui `rclone config`. Ikuti [panduan Google Drive](https://rclone.org/drive/) dan [otorisasi untuk VPS tanpa browser](https://rclone.org/remote_setup/). Jaga token tetap privat. Uji salinan dan pastikan ketiga berkas muncul di tujuan. Jika pengiriman gagal, salinan lokal tetap ada dan rotasi ditunda. Setelah uji lokal di atas, tunggu hingga menit berikutnya sebelum membuat backup baru.

```bash
umask 077
RCLONE_REMOTE="gdrive:lumapos-backups" bash /root/lumapos/scripts/backup-lumapos.sh
rclone ls gdrive:lumapos-backups
```

Agar jadwal yang sama ikut mengunggah backup harian, sisipkan `RCLONE_REMOTE="gdrive:lumapos-backups"` tepat sebelum `/bin/bash` di baris cron. Amankan salinan `.env.local` secara terpisah dan terenkripsi. Skrip harian tidak menyalin konfigurasi itu.

#### Restore otomatis dari backup harian di VPS LumaPOS

Gunakan [restore.sh](restore.sh) di VPS Docker Compose yang sama dengan [alat update](#update-vps). Skrip memakai PostgreSQL 16, Python 3, `flock`, Git dan konfigurasi aktif di `/root/lumapos/.env.local`. Web dan database harus masih berjalan. Jika VPS hilang, database tidak bisa dimulai atau Anda hanya ingin memulihkan satu usaha, gunakan prosedur pemulihan terpisah.

**Uji dahulu.** Hanya gunakan cadangan tepercaya milik VPS ini. File SQL dapat menjalankan perintah. Pemeriksaan format tidak membuktikan asal berkas. Perintah berikut menampilkan pasangan lengkap dan menguji satu pasangan pilihan Anda tanpa menghentikan layanan. Tanggal memakai waktu server.

```bash
cd /root/lumapos
bash restore.sh list
bash restore.sh verify
bash restore.sh check
```

`verify` memeriksa pasangan terbaru tanpa menjalankan Docker. Untuk memeriksa waktu tertentu, gunakan `bash restore.sh verify 2026-12-26_0200`. Opsi `BACKUP_DIR` dapat digunakan untuk sumber lain, misalnya `BACKUP_DIR=/root/salinan bash restore.sh verify`. Folder rollback tetap di lokasi semula.

Jika berkas SHA-256 tersedia, `verify`, `check` dan pemulihan menolak ketidakcocokan. Backup lama tanpa SHA-256 memunculkan peringatan. Jangan menghapus berkas SHA-256 untuk mengabaikan kegagalan. Gunakan hanya backup dari sumber tepercaya. Lanjutkan dengan `check` untuk memastikan data bisa dipulihkan.

Untuk waktu tertentu gunakan misalnya `bash restore.sh check 2026-12-26_0200`. Skrip memeriksa `lumapos-db-*.sql.gz` dan `lumapos-uploads-*.tar.gz` dengan waktu yang sama di `~/lumapos-backups`. Arsip JSON dan folder `main-*` memakai prosedur lain. Pada salinan sementara tanpa jaringan, skrip menguji pemulihan database, migrasi skema lama mulai 03, hak akses ketiga role, RLS, agregat dan ekstraksi unggahan. Periksa perbedaan jumlah usaha, cabang, nota, produk dan file. Backup dengan shift terbuka atau pengajuan aktif ditolak. Pastikan ruang cukup untuk volume baru, cadangan dan uji pemulihan.

**Pemulihan nyata mengganti data seluruh usaha.** Transaksi sesudah waktu backup tidak ikut. Akun, sandi pengguna dan status lisensi kembali ke kondisi pada waktu backup. Batasi akses publik selama pemeliharaan dan tinjau akun yang sebelumnya dicabut. Gunakan versi `main` yang sudah aktif melalui `bash update.sh`. Selesaikan antrean offline, tutup shift dan pengajuan, hentikan semua transaksi serta penulis lain. Jeda pemulihan otomatis web dan jadwal backup selama pergantian.

```bash
bash /root/lumapos/restore.sh
```

1. Pilih nomor backup. Skrip mengulangi pengujian dan meminta frasa konfirmasi berisi waktu backup. Tekan Enter tanpa mengetik apa pun untuk batal. Periksa ulang pilihan jika daftar usaha berbeda.
2. Setelah konfirmasi, web berhenti sementara. Skrip menyimpan kondisi awal di `~/lumapos-backups/before-restore-*`, menguji pemulihan dump terbaru, lalu mengganti volume database dan unggahan. Volume lama tetap ada. Jangan jalankan pembersihan volume Docker.
3. Skrip memperbarui `.env.local` dengan penanda volume dan rahasia sesi baru. Simpan salinan terbaru secara privat. Untuk perintah Compose manual, selalu sertakan `--env-file .env.local` agar volume yang dipilih benar.
4. Setelah layanan terverifikasi, masuk ulang. Cocokkan nota, jurnal, saldo, stok tiap cabang, foto dan hak akses. Rekonsiliasi transaksi setelah waktu backup sebelum membuka kasir dan mengaktifkan kembali jadwal serta pemulihan otomatis.

**Jika pergantian terputus**, hentikan transaksi. Bila skrip menandai restore tertunda dan belum ada transaksi baru, jalankan `bash /root/lumapos/restore.sh rollback` dan periksa frasa konfirmasi. Ini mengaktifkan kembali pasangan volume awal. Jika container hilang atau pemeriksaan gagal, pertahankan semua volume dan cadangan untuk pemulihan manual. Jangan menghapus penanda atau memaksa update. Setelah restore sukses, perintah rollback restore tidak berlaku lagi. Perintah `update.sh rollback` hanya mengurus versi aplikasi.

#### Jika terjadi gangguan

- **Web baru gagal.** Periksa pesan terakhir. Bila pergantian web gagal, alat update mencoba mengaktifkan kembali image sebelumnya. Jika migrasi gagal, tahan transaksi dan periksa kondisi database. Baca [prosedur pemulihan](docs/UPDATE.md#pemeriksaan-dan-pemulihan).
- **Data perlu dipulihkan.** Pertahankan database saat ini. Siapkan PostgreSQL 16 terpisah dengan database kosong dan ketiga role. Gunakan pasangan backup dari waktu yang sama. Pulihkan SQL harian dengan `gzip -dc` dan `psql -v ON_ERROR_STOP=1`, atau `database.dump` dengan `pg_restore --no-owner --no-privileges --exit-on-error`. Periksa kembali hak akses menggunakan kedua skrip di `db/admin`. Pulihkan unggahan ke volume uji terpisah setelah memeriksa struktur arsip.
- **Sebelum beralih.** Uji login, RLS, jumlah nota, saldo, stok, jurnal dan akses gambar. Rekonsiliasi transaksi sejak waktu backup. Jangan menjalankan `docker compose down -v`, menghapus database aktif atau menimpa unggahan produksi saat pengujian.
- **Disk menipis.** Periksa `df -h /`, `docker system df` dan `du -sh /root/lumapos*`. Bedakan cache build dari volume data, image pemulihan dan cadangan. Simpan salinan terverifikasi di luar VPS sebelum mengurangi arsip lokal.

### Linux dan Windows tanpa Docker

Skrip `scripts/backup-lumapos.sh` mengakses container Docker. Pada instalasi native, gunakan `pg_dump` dari PostgreSQL 16 dan akun backup yang berwenang membaca seluruh usaha. Jalankan saat tidak ada transaksi atau unggahan baru. Simpan hasil di luar repo dengan akses terbatas.

**Linux** — contoh untuk administrator yang memiliki akses PostgreSQL.

```bash
umask 077
mkdir -p "$HOME/lumapos-backups"
pg_dump -h 127.0.0.1 -U postgres -d lumapos_db -Fc -f "$HOME/lumapos-backups/lumapos-$(date +%Y%m%d-%H%M%S).dump"
```

**Windows** — jalankan di PowerShell dengan `pg_dump.exe` di `Path`.

```powershell
$dir = Join-Path $HOME "lumapos-backups"
New-Item -ItemType Directory -Force -Path $dir | Out-Null
$file = Join-Path $dir ("lumapos-" + (Get-Date -Format "yyyyMMdd-HHmmss") + ".dump")
pg_dump.exe -h 127.0.0.1 -U postgres -d lumapos_db -Fc -f $file
if ($LASTEXITCODE -ne 0) { throw "Backup database gagal" }
```

Salin juga isi `UPLOAD_DIR` dan simpan salinan `.env.local` secara terenkripsi. Dump database tidak memuat file unggahan atau sandi role tingkat server. Uji dengan `pg_restore` pada database terpisah, siapkan kembali ketiga role dan periksa hak akses. Jadwalkan sendiri memakai cron atau Task Scheduler setelah uji pemulihan berhasil.

## Panduan setelah instalasi

<details>
<summary>Pengaturan usaha, kasir, persetujuan dan laporan</summary>

### Pengaturan awal

#### Super Admin

Di `/login`, pilih **Admin Utama** dan masukkan `PLATFORM_ADMIN_USERNAME` serta `PLATFORM_ADMIN_PASSWORD`. Di `/superadmin`, pelanggan berarti pemilik usaha yang berlangganan LumaPOS. Di HP, pilih **Buat akun** untuk menuju formulir.

1. Isi nama pemilik, username, sandi sementara, masa aktif dan kuota. Label usaha, nama paket, nomor WhatsApp (7–15 digit, boleh diawali +) dan catatan internal bersifat opsional. Nama paket hanya penanda. Kuota dan masa aktif diatur terpisah. Kirim sandi sementara secara privat. Pemilik harus menggantinya saat login pertama.
2. Klik angka ringkasan untuk menyaring daftar. **Habis ≤ 7 hari** termasuk dalam lisensi aktif. Cari berdasarkan nama, username, kode toko, paket, nomor atau catatan. Gunakan filter **Kuota penuh** untuk melihat usaha yang mencapai batas cabang atau pegawai aktif selain pemilik.
3. Pilih **Kelola** untuk mengubah profil dan kuota. Kuota tidak boleh lebih kecil dari penggunaan aktif. Jika data berubah di tab lain, tutup dialog, muat ulang dan tinjau ulang sebelum menyimpan. Riwayat memuat hingga 20 tindakan terbaru sejak SQL 18 diterapkan. Nomor, sandi dan catatan tidak disalin ke riwayat.
4. **Perpanjang** menambahkan hari dari akhir masa aktif atau dari saat perpanjangan bila sudah habis. Waktu ditampilkan dalam WIB. **Salin pengingat perpanjangan** hanya menyalin pesan untuk dikirim manual. **Jadikan Lifetime** bersifat permanen. Tidak ada penagihan otomatis.
5. **Tangguhkan** menghentikan akses sementara. Perpanjangan dan Lifetime mempertahankan penangguhan sampai **Cabut penangguhan** dipilih. Pencabutan tidak memperpanjang masa berlaku. Sebelum menangguhkan, selesaikan sinkronisasi dan shift. Untuk penutupan akun, baca konfirmasi **Hapus Akun**. Usaha yang sudah terbentuk diarsipkan, akun tanpa usaha dapat terhapus permanen.
6. Pilih **Tagihan** untuk mengatur [penagihan berulang](docs/TAHAP-22.md) dan mengonfirmasi dana masuk. Gunakan **Konfirmasi lunas** pada tagihan agar masa aktif bertambah tepat sekali. Penjadwal dan penagihan per akun awalnya nonaktif.

Untuk pendaftaran mandiri, OTP email, tarif harian, voucher dan perpanjangan via QRIS Midtrans, terapkan [SQL 29](db/init/29-self-service.sql) sesudah SQL 28 lalu ikuti [Tahap 23.2](docs/TAHAP-23.2.md). Pendaftaran awalnya tertutup. Pembuatan akun manual tetap tersedia melalui Super Admin.

**Hapus Akun** ada di setiap baris akun usaha. Ketik username yang ditampilkan untuk konfirmasi. Akun tanpa usaha dan tanpa keanggotaan dapat dihapus permanen. Untuk akun yang memiliki usaha, pilih **Cabut akses & arsipkan**. Sistem menutup akses pemilik dan staf serta menyimpan transaksi, stok dan username. Selesaikan shift dan pengajuan aktif terlebih dahulu. Gunakan **Suspend** jika akses akan dibuka lagi.

#### Admin Utama atau pemilik usaha

1. Di `/login` pilih **Admin Utama**. Masuk dengan akun usaha, ganti sandi sementara di `/change-password`, lalu selesaikan `/onboarding`. Periksa metode HPP, cabang pertama dan saldo awal.
2. Di `/owner/staff` buat cabang dan atur mode POS, logo, struk serta aturan lokasi. Catat kode toko. Pilih cabang tugas saat membuat pegawai, lalu tetapkan username, PIN enam digit, peran dan batas diskon. Periksa filter cabang jika pegawai belum terlihat.
3. Di `/owner/finance` pilih cabang dan siapkan kas laci, brankas serta rekening penerima sesuai kebutuhan. Periksa saldo awal per cabang. Rekening pusat tanpa cabang tidak otomatis dipakai untuk penjualan lokal.
4. Di `/owner/products` pilih cabang pada formulir produk. Pilihan ini didahulukan dari filter dasbor. Untuk produk bersama, periksa stok awal **per cabang** sebelum menyimpan. Siapkan satuan, varian, resep, harga bertingkat atau impor CSV sesuai kebutuhan.
5. Masuk sebagai kasir uji. Pastikan produk, harga, laci dan rekening sesuai cabang tugas. Uji transaksi dan penutupan shift di lingkungan latihan sebelum memakai data riil.

#### Pembayaran QRIS

1. Masuk sebagai pemilik. Di `/owner/finance` pilih cabang transaksi, lalu buka **Rekening & pencairan QRIS** (Pemula) atau **Multi-Kas & Transfer** (Lanjutan). Buat rekening aktif **Settlement QRIS / Ojol (CoA 1104)** bertipe `qris_settlement`. Isi tarif MDR dan batas bebas MDR sesuai perjanjian dengan penyedia.
2. Klik **Pengaturan QRIS toko** atau buka **Saran & pesanan** (Pemula) atau **Bisnis & Kanal** (Lanjutan) di `/owner/commerce`. Pilih satu cabang. Untuk QRIS statis, klik **Unggah gambar statis**.
3. Untuk nominal otomatis, klik **Pilih gambar QRIS** atau **Baca gambar cabang**, lalu pilih rekening cabang. Periksa tujuan dan nominal uji sebelum memilih **Aktifkan di kasir**. Kasir tetap memeriksa pembayaran di aplikasi merchant. Pembayaran langganan LumaPOS diatur terpisah.

Untuk [MDR per transaksi](docs/TAHAP-21.2.md), pemilik dapat memberi izin pada tombol **MDR** di kartu rekening. Potongan mengurangi penerimaan toko. Nominal QR pelanggan tetap sesuai porsi tagihan.

Jika ada beberapa rekening QRIS aktif, kasir harus memilih rekening yang sesuai. Jika pilihan kosong, cek cabang, jenis dan status rekening. Setelah dana benar-benar cair, cocokkan bruto, potongan dan neto dengan mutasi bank. Pakai **Transfer Antar Kas / Cairkan QRIS** untuk pemindahan dana. Jangan mencatat pencairan sebagai penjualan kedua. Untuk transaksi lama tanpa referensi, gunakan [pemeriksaan QRIS baca saja](db/admin/qris-review.sql) dan cocokkan dengan bukti penyedia sebelum melakukan koreksi.

### Operasional kasir

Lihat [batas stok, kamera, scanner eksternal dan penyelesaian selisih kas](docs/TAHAP-21.2.md#revisi-kasir).

1. **Masuk.** Di `/login` pilih **Pegawai / Kasir**, lalu isi kode toko, username pegawai dan PIN enam digit.
2. **Buka shift.** Di `/pos/shift` periksa cabang dan isi modal awal sesuai uang di laci, termasuk jika nilainya nol. Izinkan GPS dan kamera bila diwajibkan. Gunakan HTTPS pada perangkat kasir.
3. **Catat penjualan.** Di `/pos` pilih mode ritel, dine-in, ojol atau jasa. Pindai barcode atau pilih produk, varian dan satuan. Periksa jumlah, diskon dan total. Pesanan dapat ditahan lalu dilanjutkan.
4. **Terima pembayaran.** Pilih metode yang tersedia, misalnya tunai, QRIS, transfer atau pembayaran gabungan. Verifikasi pembayaran nontunai dan rekening tujuan sebelum menyelesaikan nota. Cetak struk atau bagikan melalui WhatsApp.
5. **Koreksi transaksi.** Untuk nota selesai, buka `/pos/history` dan ajukan void atau refund dengan alasan. Tunggu keputusan Admin Utama. Periksa status nota, stok dan jurnal pembalik setelah disetujui.
6. **Tutup shift.** Pastikan antrean offline sudah terkirim dan pengajuan kas selesai. Di `/pos/shift` pilih **Blind Closing Shift**. Hitung dan masukkan uang fisik. Ekspektasi serta selisih ditampilkan setelah penutupan. Simpan rekap untuk serah terima.

Untuk QRIS toko dengan nominal otomatis dan konfirmasi kasir manual, ikuti [Tahap 21.1](docs/TAHAP-21.1.md). Fitur ini perlu diaktifkan oleh pemilik per cabang.

Lihat [panduan Tahap 21](docs/TAHAP-21.md) untuk rekomendasi stok, kinerja cabang, tutup buku, menu QR dan API mitra. QRIS dinamis nonaktif secara bawaan. Jalankan `npm run test:commerce` untuk uji lokal terisolasi.

Untuk menyiapkan pemindai, printer, laci kas dan monitor kedua, ikuti [panduan perangkat dan antrean Tahap 20](docs/TAHAP-20.md).

Jika jaringan putus, pertahankan data browser dan ikuti [panduan antrean offline dan pemulihan PWA](docs/TAHAP-14.md). Sambungkan kembali perangkat dengan usaha, cabang, kasir dan shift asal. Periksa riwayat sebelum memasukkan ulang transaksi agar nota tidak ganda.

| Pekerjaan tambahan | Halaman |
| --- | --- |
| Memantau pesanan dapur | `/pos/kds` |
| Mengelola meja | `/pos/tables` |
| Memantau antrean jasa | `/pos/jobs` |
| Memeriksa kasbon dan cicilan | `/pos/receivables` |

### Panduan pemilik

Pemilik mulai di mode **Pemula**. Pilih **Lanjutan** untuk mengakses seluruh menu dan ekspor. Lihat [panduan awal, stok, pembayaran dan laporan keuntungan](docs/TAHAP-19.md).

#### Cabang, pembelian dan persediaan

- **Stok cepat** di `/owner/products` dipakai pemilik untuk penyesuaian. Pilih cabang dan varian sebelum mengisi jumlah. Untuk pembelian yang menimbulkan pembayaran atau utang, gunakan PO.
- **Pembelian** di `/owner/purchases` mengikuti cabang penerima. Saat menerima barang, periksa supplier, kuantitas, harga dan rekening cabang. Cocokkan stok, HPP dan pembayaran atau utang setelahnya.
- **Persediaan** di `/owner/inventory` memuat stok, opname dan transfer. Untuk transfer, produk harus tersedia di kedua cabang. Staf pengirim menyiapkan pengiriman. Pemilik atau keuangan mengonfirmasi perpindahan saldo.
- **Pelanggan dan promo** di `/owner/crm` memuat data member dan voucher. Periksa kasbon dan poin sebelum mengarsipkan pelanggan.

#### Persetujuan, penghapusan dan audit

Buka **Security Hub → Remote Approval** di `/owner/security`. Admin Utama memeriksa cabang, pelaku, nominal dan alasan sebelum menyetujui atau menolak. Pengajuan biasanya berlaku 30 menit. Setelah kedaluwarsa, ajukan ulang jika masih diperlukan.

| Tindakan | Aturan |
| --- | --- |
| Kas masuk manual, kas keluar dan setor laci oleh kasir atau manajer | Tunggu persetujuan sebelum memindahkan uang. Pengajuan kas aktif menahan penutupan shift. |
| Menghapus atau mengosongkan meja, membatalkan jasa yang belum ditagih dan menghapus pesanan tersimpan | Kasir atau manajer mengajukan ke pemilik. Periksa apakah objek masih sesuai saat mengambil keputusan. |
| Menghapus produk bersama | Produk masuk arsip di semua cabang. Stok dan histori penjualan tetap ada. Pulihkan melalui **Tampilkan Arsip** di Produk. |
| Mengarsipkan rekening | Perlu saldo nol, tanpa riwayat pembayaran pesanan, tanpa shift terbuka terkait dan sesi pemilik yang masih baru. |
| Membatalkan PO atau transfer | Hanya dokumen yang memenuhi [batas pembatalan](docs/TAHAP-6C.md). Pembatalan bersifat final. |

Gunakan **Security Hub → Arsip** untuk data utama selain produk. Periksa riwayat keputusan, audit, pembatalan keranjang dan perangkat aktif saat menyelidiki selisih. Data audit yang tidak dapat dipetakan ke cabang tertentu dapat ditinjau melalui **Semua Cabang** sesuai hak akses.

#### Tutup hari dan laporan bulanan

1. Di `/owner/reports` pilih cabang dan tanggal WIB. Buka laporan **13 — Rekap Shift & Selisih Kas**. Bandingkan nota, pembayaran, retur tunai, mutasi laci, ekspektasi, kas fisik dan selisih. Shift lintas hari mengikuti tanggal tutup. Angka penutupan shift aktif masih kosong.
2. Jika ada selisih, cocokkan riwayat nota, void, setoran, pembayaran PO tunai dan transaksi laci dengan `/owner/finance` dan jurnal di `/owner/accounting`. Hindari memasukkan mutasi yang sudah tercatat untuk kedua kali.
3. Tinjau omzet, HPP, beban dan laba bersih di `/owner`. Gunakan jurnal, laba rugi, neraca serta arus kas untuk memeriksa sumber angkanya.
4. Saat bulan berganti, tampilan **Bulan Ini** mengikuti tanggal 1 sampai hari ini dalam WIB. Gunakan **Riwayat bulanan** untuk membuka bulan lalu. Produk, stok, saldo, jurnal dan audit tetap tersimpan. Laporan posisi terkini tidak merekonstruksi saldo historis.
5. Untuk mengunduh seluruh laporan, pilih **Siapkan ZIP 23 laporan**, tunggu data siap lalu **Unduh ZIP (23 CSV + 23 Excel)**. Jika terlalu besar, persempit rentang tanggal atau cabang. Ekspor satuan juga tersedia.

Baca lebih lanjut tentang [isolasi cabang](docs/TAHAP-2.md), [rekonsiliasi transaksi](docs/TAHAP-4.md), [laporan shift](docs/TAHAP-5.md), [persetujuan kasir](docs/TAHAP-6B.md), [riwayat bulanan](docs/TAHAP-7.md) dan [mutasi laci](docs/TAHAP-8BC.md).

</details>

## Pemeriksaan pengembang

Jalankan dari repo dengan dependensi npm terpasang. Tes pembaruan menggunakan simulasi Docker dan repo Git sementara.

```bash
npm test
python3 -B scripts/test-update.py
python3 -B scripts/test-backup.py
python3 -B scripts/test-restore.py
python3 -B scripts/test-readiness.py
npm run lint
npm run build
npx tsc --noEmit
```

Ikuti [Tahap 23](docs/TAHAP-23.md) untuk `npm run test:release`, simulasi 20 kasir, pencabutan sesi, pemulihan database uji dan keputusan pilot.

Lihat [hasil uji beban dan langkah pengujian lokal](docs/TAHAP-17.md) untuk `npm run test:integration` dan `npm run test:load` dengan PostgreSQL 16 sementara. Jangan jalankan skenario pengujian yang menulis transaksi pada database produksi.
