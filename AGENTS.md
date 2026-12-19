# Aturan Wajib Proyek LumaPOS (PostgreSQL 16 Mandiri)

1. **Acuan Utama:** Selalu baca `PRD-v4-PostgreSQL.md` sebelum membuat atau mengubah fitur.
2. **Zero Cloud Lock-In:** Dilarang menginstal atau mengimpor SDK database cloud pihak ketiga. Semua akses database WAJIB melalui `src/lib/db/pool.ts` (`withUserDbContext` untuk rute terautentikasi agar PostgreSQL RLS aktif via `SET LOCAL app.current_user_id`, dan `dbQuery` khusus publik/auth).
3. **Auth & Port:** Gunakan Google OAuth 2.0 PKCE di `/api/auth/google` & cookie `lumapos_session` (`src/lib/auth/session.ts`). Port standar adalah `3200`.
4. **Anti-AI-Slop Design System:**
   - Hanya gunakan 6 warna pastel (`#F4E7F8`, `#F2DDDC`, `#F6BCBA`, `#E3AADD`, `#C8A8E9`, `#C3C7F4`) beserta companion ink (`#1F1D36`, `#6B6885`, `#7C5CBF`, `#5B6AD0`).
   - DILARANG menggunakan emoji di UI; gunakan ikon `lucide-react` (`strokeWidth={1.75}`).
   - Semua angka nominal/persentase wajib menggunakan class `tabular-nums` dan kalkulasi presisi `Decimal.js` di frontend (`NUMERIC(18,2)` / `NUMERIC(18,4)` di PostgreSQL).
   - Pertahankan animasi 60fps dari `src/lib/motion/presets.ts`.
5. **Dual Mode Aman:** Jika `NEXT_PUBLIC_ENABLE_DEMO_PREVIEW === "true"`, tetap dukung fallback demo store agar UI mudah dipratinjau; jika `"false"`, semua halaman wajib membaca & menulis langsung ke API `/api/*` (PostgreSQL).
6. **Validasi Wajib:** Setiap selesai 1 tahap, jalankan `npm run lint` dan `npm run build` dan pastikan 0 error TypeScript.
