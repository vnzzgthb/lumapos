# LumaPOS — Standalone Multi-Tenant UMKM POS & Accounting (PostgreSQL 16)

Aplikasi kasir (POS) dan manajemen bisnis UMKM mandiri berbasis **Next.js 15** dan **PostgreSQL 16** tanpa ketergantungan cloud/SaaS pihak ketiga. Mendukung banyak tenant UMKM dalam satu server dengan isolasi **Row Level Security (RLS)**, akuntansi otomatis **SAK EMKM**, dan mode kasir **offline-first**.

## Fitur Utama

- **Super Admin Panel (`/superadmin`)**: Pendaftaran akun Owner UMKM, kontrol masa aktif lisensi (custom hari atau lifetime), kuota cabang/staf, suspend/aktifkan akun, dan reset password.
- **Dashboard Admin Utama / Owner (`/owner`)**:
  - **Overview Live**: KPI Kas/Bank, Omzet, HPP & OPEX, Laba Bersih, Arus Kas, Watchlist Produk & Antrean Dapur/Jasa, serta Transaksi Live real-time via PostgreSQL `LISTEN/NOTIFY` SSE.
  - **Produk, Kategori & BOM (`/owner/products`)**: Produk tunggal, varian, paket bundling, jasa, resep BOM otomatis hitung HPP, harga grosir bertingkat, konversi Multi-Satuan (UoM), upload foto produk, import CSV massal, dan cetak label barcode rak.
  - **Stok & Opname (`/owner/inventory`)**: Saldo stok per cabang, batch/FEFO, transfer antar cabang, dan stock opname dengan jurnal selisih otomatis.
  - **Pembelian & Supplier (`/owner/purchases`)**: Purchase Order (PO) dan penerimaan barang otomatis update stok + HPP Moving Average/FIFO.
  - **Kas & Keuangan (`/owner/finance`)**: Multi-akun kas/bank/e-wallet, transfer antar akun, catat OPEX/Prive/Modal, aset tetap + penyusutan bulanan, dan pelunasan Hutang/Piutang (AP/AR).
  - **Akuntansi & 23 Laporan (`/owner/accounting`, `/owner/reports`)**: Laba Rugi, Neraca, Arus Kas, Neraca Saldo, Jurnal Umum, estimasi PPh Final 0,5% UMKM, serta ekspor **CSV, Excel Formula, dan PDF**.
  - **CRM & Promo (`/owner/crm`)**: Segmentasi RFM member, pencarian member, template chat promo WhatsApp kustom, dan manajemen kode voucher (buat, aktif/nonaktif, hapus permanen).
  - **SDM & Cabang (`/owner/staff`)**: Buat akun kasir pegawai (Username + PIN 6 digit), batas diskon per kasir, pengaturan cabang (logo struk, QRIS statis, footer struk, pajak PB1/PPN, service charge, mode POS aktif, geofencing).
  - **Security Hub (`/owner/security`)**: Remote Approval void/refund, Active Devices & Remote Kill Switch (logout paksa perangkat kasir), Immutable Audit Trail, log Anti-Fraud Cart Cancel, serta **Backup & Restore JSON** per usaha.
- **Panel Kasir Omni-Mode (`/pos`)**:
  - Mode **Ritel, Dine-In, Ojol, dan Jasa** dengan penyesuaian harga channel otomatis.
  - Scan barcode (`Enter` + beep), pemilih Varian & Multi-Satuan (UoM), pilih meja Dine-In, catatan dapur, Hold/Resume pesanan, tambah member cepat (`+ Member Baru`), dan validasi voucher.
  - **Split Payment** (kombinasi Tunai/QRIS/Transfer), cetak struk via **Web Bluetooth Thermal ESC/POS** & browser print, kirim struk via WhatsApp, serta antrean **Offline Sync** (`IndexedDB/Dexie`).
  - **Shift & Blind Closing (`/pos/shift`)**: Modal awal laci, selfie check-in + GPS, mutasi Petty Cash/Cash Drop, tutup shift buta anti-fraud, dan rekap tutup shift via WhatsApp.
  - **KDS Dapur (`/pos/kds`)**, **Meja F&B (`/pos/tables`)**, **Job Board Jasa (`/pos/jobs`)**, **Riwayat & Void (`/pos/history`)**, dan **Kasbon & Cicilan (`/pos/receivables`)**.

---

## Prasyarat

- **Node.js 20+** dan **npm** (untuk jalankan lokal tanpa Docker web)
- **Docker & Docker Compose** (disarankan untuk PostgreSQL 16 lokal maupun deploy produksi di VPS)

---

## Cara Penginstalan

### A. Instalasi Lokal (Laptop / PC)

1. **Clone repository dan masuk ke folder proyek:**
   ```bash
   git clone https://github.com/vnzzgthb/lumapos.git
   cd lumapos
   ```

2. **Salin file environment dan sesuaikan kredensial:**
   - macOS / Linux:
     ```bash
     cp .env.example .env.local
     ```
   - Windows (PowerShell / CMD):
     ```powershell
     copy .env.example .env.local
     ```
   Edit `.env.local` dan ubah minimal:
   - `POSTGRES_PASSWORD` (samakan juga password di dalam `DATABASE_URL`)
   - `AUTH_SECRET` (string acak minimal 32 karakter)
   - `PLATFORM_ADMIN_USERNAME` & `PLATFORM_ADMIN_PASSWORD` (kredensial login `/superadmin`)
   - `NEXT_PUBLIC_ADMIN_WHATSAPP` (nomor WA admin untuk tombol perpanjangan lisensi, format `628...`)

3. **Jalankan database PostgreSQL 16 via Docker:**
   ```bash
   docker compose up -d lumapos-db
   ```
   > Saat pertama kali dijalankan, Docker otomatis mengeksekusi seluruh file SQL di folder `db/init/` (`01-lumapos-schema.sql` dan `02-saas-hardening.sql`) ke database `lumapos_db`.

   *(Jika volume database sudah pernah ada sebelumnya dan ingin menerapkan pembaruan skema `02-saas-hardening.sql` secara manual)*:
   - Linux / macOS:
     ```bash
     docker exec -i lumapos-db psql -v ON_ERROR_STOP=1 -U lumapos -d lumapos_db < db/init/02-saas-hardening.sql
     ```
   - Windows PowerShell:
     ```powershell
     Get-Content -Raw "db\init\02-saas-hardening.sql" | docker exec -i lumapos-db psql -v ON_ERROR_STOP=1 -U lumapos -d lumapos_db
     ```

4. **Install dependensi, build, dan jalankan aplikasi (Port 3200):**
   ```bash
   npm install
   npm run build
   npm run start
   ```
   *(Untuk mode pengembangan dengan hot-reload, gunakan `npm run dev`.)*

5. **Buka di browser:**
   - Super Admin: `http://localhost:3200/superadmin`
   - Login Owner & Kasir: `http://localhost:3200/login`

---

### B. Deploy Produksi di VPS (Docker Compose + Traefik / Caddy / Cloudflare Tunnel)

> **VPS yang sudah menjalankan 10B (skema 14)** — ikuti [pembaruan dari GitHub main](docs/UPDATE.md). Lewati langkah instalasi baru di bawah ini.

> **Wajib HTTPS di Produksi:** Browser mensyaratkan HTTPS agar **Kamera Selfie Shift**, **GPS Geofencing**, **PWA**, dan **Web Bluetooth Printer Thermal** berfungsi normal.

#### 1. Siapkan Environment `.env.local` di VPS
```bash
git clone https://github.com/vnzzgthb/lumapos.git
cd lumapos
cp .env.example .env.local
nano .env.local
```
Isi variabel produksi berikut di `.env.local`:
```env
POSTGRES_USER=lumapos
POSTGRES_PASSWORD=password_database_kuat_anda
POSTGRES_DB=lumapos_db
DATABASE_URL=postgresql://lumapos:password_database_kuat_anda@lumapos-db:5432/lumapos_db

AUTH_SECRET=buat_dengan_openssl_rand_hex_32
PLATFORM_ADMIN_USERNAME=superadmin
PLATFORM_ADMIN_PASSWORD=PasswordSuperAdminKuat123!
NEXT_PUBLIC_ADMIN_WHATSAPP=6281200000000

NEXT_PUBLIC_SITE_URL=https://lumapos.digitune.my.id
NEXT_PUBLIC_ENABLE_DEMO_PREVIEW=false

# Khusus Traefik (cek nama network Traefik via `docker network ls`, umumnya `traefik_default`)
TRAEFIK_DOMAIN=lumapos.digitune.my.id
TRAEFIK_NETWORK=traefik_default
TRAEFIK_ENTRYPOINT=websecure
TRAEFIK_CERTRESOLVER=letsencrypt
```

#### 2. Jalankan dengan Traefik (Rekomendasi — File `docker-compose.traefik.yml` Sudah Tersedia)
Pastikan Docker network Traefik Anda sudah ada (cek dengan `docker network ls`, lalu samakan nilainya di `TRAEFIK_NETWORK`):
```bash
docker compose -f docker-compose.yml -f docker-compose.traefik.yml --env-file .env.local up -d --build
```
> File `docker-compose.traefik.yml` otomatis menghubungkan container `lumapos-web` ke Traefik (port internal `3000`), mengaktifkan SSL/TLS otomatis, menyetel `flushinterval=100ms` agar **Real-Time SSE (`/api/events`)** lancar tanpa buffering, serta menjaga `lumapos-db` tetap tertutup di jaringan internal (tidak terekspos ke internet).

Cek status container & kesehatan API:
```bash
docker compose ps
curl https://lumapos.digitune.my.id/api/health
```

#### 3. Alternatif Tanpa Traefik (Caddy / Cloudflare Tunnel)
Jika menggunakan **Caddy** atau **Cloudflare Tunnel**, jalankan compose standar saja:
```bash
docker compose --env-file .env.local up -d --build
```
- **Contoh Caddyfile** (`/etc/caddy/Caddyfile`):
  ```caddy
  lumapos.digitune.my.id {
      reverse_proxy 127.0.0.1:3200 {
          flush_interval -1
      }
  }
  ```
- **Cloudflare Tunnel**: Arahkan Public Hostname `lumapos.digitune.my.id` ke Service `http://127.0.0.1:3200`.

#### 4. Pembaruan pada VPS yang sudah berjalan

Untuk VPS LumaPOS yang sudah memakai skema 14 dan tiga koneksi terbatas, ikuti [aktivasi satu kali](docs/UPDATE.md). Setelah itu jalankan perintah yang sama untuk setiap pembaruan.

```bash
bash /root/lumapos/update.sh
```

GitHub `main` menyimpan kode aplikasi dan alat pembaruan. Sandi, data transaksi, unggahan dan cadangan tetap privat di VPS. Jika masih menggunakan skema 13, baca [catatan transisi 10B](docs/TAHAP-10A.md) terlebih dahulu.

---

## Tata Cara Penggunaan

### 1. Pemilik Platform (Super Admin)
1. Buka `/superadmin` dan login menggunakan `PLATFORM_ADMIN_USERNAME` & `PLATFORM_ADMIN_PASSWORD` dari `.env.local`.
2. Klik buat akun **Owner UMKM Baru**: isi nama pemilik, username login, password sementara, kuota cabang/staf, dan durasi aktif (custom hari atau **Lifetime**).
3. Berikan **Username** dan **Password Sementara** kepada pemilik UMKM. Dari halaman yang sama, Super Admin dapat memperpanjang masa aktif, menangguhkan akun, atau mereset password.

### 2. Setup Pertama Pemilik Usaha (Owner)
1. Buka `/login`, pilih tab **Admin Utama**, lalu masuk dengan username & password dari Super Admin.
2. Pada login pertama, sistem otomatis mengarahkan ke `/change-password` untuk mengganti password sementara dengan password pribadi.
3. Lanjutkan wizard `/onboarding`: isi nama usaha, tipe bisnis, entitas pajak, metode HPP (`Moving Average` / `FIFO`), nama & kode cabang pertama, tarif pajak, dan saldo kas/bank awal.
4. Setelah masuk ke `/owner`, lengkapi pengaturan awal:
   - **Produk & Kategori (`/owner/products`)**: Tambah kategori warna, produk (atau import CSV), varian, konversi Multi-Satuan (UoM), resep BOM, dan cetak label barcode.
   - **Pengaturan Cabang & Akun Kasir (`/owner/staff`)**:
     - Klik ikon pengaturan pada cabang untuk mengunggah **Logo Struk**, **QRIS Statis**, footer struk, serta memilih mode POS aktif.
     - Catat **Kode Toko** (tampil di kartu atas `/owner/staff`).
     - Buat akun pegawai kasir (Nama, Username, **PIN 6 digit**, Role, Cabang, batas diskon). Akun kasir otomatis terkunci hanya untuk Panel Kasir dan tidak bisa membuka Dashboard Owner.

### 3. Operasional Harian Kasir (`/pos`)
1. Buka `/login`, pilih tab **Pegawai / Kasir**, masukkan **Kode Toko**, **Username Pegawai**, dan **PIN 6 digit**.
2. **Buka Shift (`/pos/shift`)**: Masukkan modal awal laci, aktifkan GPS/selfie bila diperlukan, lalu klik **Buka Shift**.
3. **Transaksi di Kasir (`/pos`)**:
   - Klik produk atau scan barcode lalu tekan `Enter`.
   - Produk dengan Varian atau Multi-Satuan (misal `box`/`karton`) otomatis membuka jendela pilihan satuan/varian.
   - Pilih tipe order (**Ritel**, **Dine-In** + pilih meja, **Ojol**, atau **Jasa**).
   - Opsional: pilih atau tambah member baru (`+ Member Baru`), pasang kode voucher, atau tahan transaksi (`Hold`).
   - Klik **Bayar Sekarang**: pilih Tunai, QRIS, Transfer Bank, Kasbon, atau aktifkan **Split Payment**.
   - Setelah lunas, cetak struk (browser / printer thermal Bluetooth ESC/POS) atau kirim struk via WhatsApp.
4. **KDS & Antrean (`/pos/kds`, `/pos/tables`, `/pos/jobs`)**: Pantau pesanan dapur (`Mulai Siapkan` -> `Siap Saji` -> `Selesai Diantar`), status meja, atau antrean job jasa.
5. **Void Transaksi (`/pos/history`)**: Kasir mengajukan void dengan alasan; Owner menyetujui/menolak dari `/owner/security` (jurnal pembalik & stok otomatis diproses).
6. **Tutup Shift (`/pos/shift`)**: Buka tab **Blind Closing Shift**, hitung uang fisik di laci, lalu selesaikan tutup shift. Selisih kas otomatis tercatat untuk Owner dan dapat dibagikan via WhatsApp.

### 4. Monitoring, Laporan & Backup (Owner)
- Pantau performa real-time di `/owner`, kelola stok/PO/keuangan, dan unduh 23 jenis laporan di `/owner/reports` (CSV, Excel, PDF).
- Untuk cadangan data mandiri per usaha, buka `/owner/security` -> tab **Backup & Restore DB**.

---

## Backup Database Otomatis (VPS Cron)

Tambahkan cron job harian di VPS untuk backup otomatis **PostgreSQL + folder uploads** (dengan rotasi 14 hari + dukungan upload off-site ke Google Drive/S3 via `rclone`):
```bash
chmod +x ~/lumapos/scripts/backup-lumapos.sh
crontab -e
```
Tambahkan baris berikut (jalan otomatis setiap jam `02:00`):
```bash
# Backup lokal (rotasi 14 hari di ~/lumapos-backups)
0 2 * * * /root/lumapos/scripts/backup-lumapos.sh >> /var/log/lumapos-backup.log 2>&1

# Atau sekaligus kirim off-site ke Google Drive / S3 (butuh rclone config)
# 0 2 * * * RCLONE_REMOTE="gdrive:lumapos-backups" /root/lumapos/scripts/backup-lumapos.sh >> /var/log/lumapos-backup.log 2>&1
```

### Setup Off-Site Backup ke Google Drive (`rclone`)
Agar data tetap aman walaupun disk VPS rusak, hubungkan `rclone` ke Google Drive pribadi dengan **Google OAuth Client ID sendiri** (gratis & permanen, tidak terdampak pensiunnya shared client ID rclone di 2026).

#### Tahap 1 — Buat Google Client ID & Secret (Gratis, 1x Saja)
1. Buka **https://console.cloud.google.com/** → buat Project baru (mis. `LumaPOS`).
2. Menu kiri **APIs & Services → Library** → cari **Google Drive API** → klik **Enable**.
3. Menu kiri **Google Auth Platform → Audience** (`https://console.cloud.google.com/auth/audience`):
   - Atur User Type **External**, isi nama aplikasi `LumaPOS` dan email Anda.
   - Di bagian **Test users**, klik **+ Add users** → masukkan alamat Gmail Google Drive Anda → klik **Save** *(wajib, kalau terlewat akan muncul `Error 403: access_denied`)*.
4. Menu kiri **APIs & Services → Credentials** (`https://console.cloud.google.com/apis/credentials`):
   - Klik **+ CREATE CREDENTIALS → OAuth client ID**.
   - **Application type wajib pilih `Desktop app`** (agar **Client Secret** muncul) → beri nama `rclone` → **Create**.
   - Simpan **Client ID** dan **Client Secret**.

#### Tahap 2 — Install & Konfigurasi `rclone` di VPS
1. Install `rclone` di VPS:
   ```bash
   curl https://rclone.org/install.sh | sudo bash
   ```
2. Jalankan konfigurasi interaktif:
   ```bash
   rclone config
   ```
   Isi jawaban secara berurutan:
   - `n` (New remote) → beri nama **`gdrive`**
   - Storage → pilih **Google Drive** (`drive`)
   - `client_id>` → paste **Client ID** dari Tahap 1
   - `client_secret>` → paste **Client Secret** dari Tahap 1
   - `scope>` → pilih **`1`** (`drive` / Full access)
   - `service_account_file>` → tekan **Enter** (kosongkan)
   - `Edit advanced config?` → ketik **`n`**
   - `Use web browser to automatically authenticate...` → ketik **`n`** *(karena VPS tanpa browser)*
3. Terminal VPS akan menampilkan perintah `rclone authorize "drive" "..."`. **Jangan tutup terminal VPS**, lalu di **laptop Windows Anda**:
   - Install `rclone` via PowerShell: `winget install Rclone.Rclone` (atau unduh di https://rclone.org/downloads/).
   - Jalankan perintah `rclone authorize "drive" "..."` persis seperti yang ditampilkan VPS.
   - Login akun Google Anda di browser → jika muncul peringatan *"Google hasn't verified this app"*, klik **Advanced / Lanjutan → Go to LumaPOS (unsafe) → Allow**.
   - Copy 1 baris token JSON `{"access_token":...}` yang muncul di PowerShell laptop, lalu **paste** ke `config_token>` di terminal VPS → Enter.
4. Selesaikan prompt terakhir di VPS:
   - `Configure this as a Shared Drive (Team Drive)?` → **`n`**
   - `Keep this "gdrive" remote?` → **`y`**
   - Keluar → **`q`**

#### Tahap 3 — Uji Backup & Pasang Cron Harian
1. Pastikan nama remote cocok (cek dengan `rclone listremotes`, misalnya keluar `gdrive:`):
   ```bash
   chmod +x ~/lumapos/scripts/backup-lumapos.sh
   RCLONE_REMOTE="gdrive:lumapos-backups" /root/lumapos/scripts/backup-lumapos.sh
   ```
   Pastikan di Google Drive muncul folder **`lumapos-backups`** berisi **2 file**:
   - `lumapos-db-YYYY-MM-DD_HHMM.sql.gz` (seluruh database PostgreSQL)
   - `lumapos-uploads-YYYY-MM-DD_HHMM.tar.gz` (foto produk, logo struk, QRIS, selfie shift)
2. Daftarkan cron otomatis setiap jam `02:00` (ganti `gdrive` jika nama remote Anda berbeda):
   ```bash
   (crontab -l 2>/dev/null | grep -v backup-lumapos.sh; echo '0 2 * * * RCLONE_REMOTE="gdrive:lumapos-backups" /root/lumapos/scripts/backup-lumapos.sh >> /var/log/lumapos-backup.log 2>&1') | crontab -
   crontab -l
   ```
   Cek log backup kapan saja: `tail -n 30 /var/log/lumapos-backup.log`.

#### Cara Restore Lengkap dari Backup Google Drive (`rclone`)
Gunakan langkah ini saat pindah VPS baru atau ingin mengembalikan data ke tanggal backup tertentu *(ganti `gdrive` jika nama remote Anda berbeda)*:

```bash
# 1. Cek daftar file backup di Google Drive & unduh 2 file tanggal yang diinginkan
rclone ls gdrive:lumapos-backups
mkdir -p ~/restore
rclone copy "gdrive:lumapos-backups/lumapos-db-YYYY-MM-DD_HHMM.sql.gz" ~/restore/
rclone copy "gdrive:lumapos-backups/lumapos-uploads-YYYY-MM-DD_HHMM.tar.gz" ~/restore/

# 2. Hentikan container web sementara agar tidak ada koneksi aktif ke database
cd ~/lumapos
docker compose stop lumapos-web

# 3. Reset database kosong lalu restore dari file backup PostgreSQL
docker exec -i lumapos-db psql -U lumapos -d postgres -c "DROP DATABASE IF EXISTS lumapos_db; CREATE DATABASE lumapos_db OWNER lumapos;"
gunzip -c ~/restore/lumapos-db-YYYY-MM-DD_HHMM.sql.gz | docker exec -i lumapos-db psql -v ON_ERROR_STOP=1 -U lumapos -d lumapos_db

# 4. Nyalakan kembali web & restore folder uploads (foto produk, logo struk, QRIS, selfie)
docker compose start lumapos-web
docker exec -i lumapos-web tar -xzf - -C /app < ~/restore/lumapos-uploads-YYYY-MM-DD_HHMM.tar.gz
```
