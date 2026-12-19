# LumaPOS — Standalone PostgreSQL 16 Edition (Port 3200, Zero Supabase)

Versi mandiri **100% bebas Supabase** dan **tidak pernah terkena auto-pause 7 hari**.
Database PostgreSQL 16, Google OAuth 2.0 (PKCE), Row Level Security (RLS), dan Real-Time (`LISTEN/NOTIFY` SSE) berjalan langsung di VPS Anda dalam 2 container ringan (~256MB DB + ~512MB Web).

## 1. Jalankan di Laptop (Pengembangan via Antigravity)

```bash
npm install
cp .env.example .env.local
npm run dev
```

Buka browser di port **3200**:
- **Panel Pemilik:** `http://localhost:3200/owner`
- **Panel Kasir:** `http://localhost:3200/pos`
- **Login Google:** `http://localhost:3200/login`
- **Kunci Shift PIN (Demo: `123456`):** `http://localhost:3200/pin-lock`

## 2. Deploy Produksi di VPS (Docker Compose + PostgreSQL 16)

1. Salin `.env.example` ke `.env.local`, lalu isi `POSTGRES_PASSWORD`, `AUTH_SECRET`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, dan `NEXT_PUBLIC_SITE_URL=https://pos.domain-anda.com` (ubah `NEXT_PUBLIC_ENABLE_DEMO_PREVIEW=false`).
2. Di Google Cloud Console, tambahkan **Authorized Redirect URI**:
   `https://pos.domain-anda.com/api/auth/google/callback`
3. Jalankan container Web & PostgreSQL 16:
   ```bash
   docker compose --env-file .env.local up -d --build
   ```
4. Import file skema **`lumapos_postgres_standalone.sql`** (1 kali saja di awal):
   ```bash
   docker exec -i lumapos-db psql -U lumapos -d lumapos_db < lumapos_postgres_standalone.sql
   ```
5. Arahkan **Cloudflare Tunnel** / Reverse Proxy ke **`http://127.0.0.1:3200`**, lalu cek kesehatan sistem di `/api/health`.

## 3. Backup Harian Otomatis di VPS (Cron)

```bash
0 2 * * * docker exec lumapos-db pg_dump -U lumapos lumapos_db | gzip > ~/backup-lumapos-$(date +\%F).sql.gz
```
