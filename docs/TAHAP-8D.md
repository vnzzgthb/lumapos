# Kandidat rilis LumaPOS · skema 13

Cabang `work/lumapos-revisi` berisi perubahan sampai Tahap 8D. Publikasi cabang tidak menjalankan migrasi atau mengubah aplikasi di VPS. Gunakan commit yang disetujui untuk staging dan produksi. Catat SHA aplikasi lama, versi skema terpasang, nama project Compose, image dan volume sebelum beralih.

## Konfigurasi

- Target produksi adalah https://lumapos.digitune.my.id. Setel `NEXT_PUBLIC_SITE_URL` ke URL tersebut, `TRAEFIK_DOMAIN=lumapos.digitune.my.id` dan `NEXT_PUBLIC_ENABLE_DEMO_PREVIEW=false` sebelum build. Di staging gunakan URL staging. Pertahankan jaringan dan konfigurasi TLS VPS yang sudah berfungsi.
- Simpan rahasia di luar Git. Jangan menimpa `.env.local` lama. Di Compose, `APP_DATABASE_URL` mengatur koneksi operasional web ke PostgreSQL di `lumapos-db:5432`. Jika kosong, Compose memakai konfigurasi `POSTGRES_*` sebelumnya. Untuk proses Node di luar Compose gunakan `DATABASE_URL`.
- Gunakan role aplikasi nonpemilik tanpa hak admin atau BYPASSRLS. Untuk autentikasi terpisah, ikuti [pengaturan role login](TAHAP-8BC.md), termasuk `db/admin/auth-role.sql` dan `AUTH_DATABASE_URL` ke database yang sama. Jangan memberikan role login kepada role operasional. Uji login pemilik dan kasir menggunakan kedua koneksi.
- Pada instalasi baru, entrypoint PostgreSQL menjalankan 01–13 otomatis saat membuat volume kosong. Pada volume lama, nomor terakhir harus diketahui dari catatan instalasi dan diverifikasi di staging. Versi branch tidak menentukan versi database.

## Persiapan pembaruan volume lama

1. Uji pada salinan staging yang dipulihkan dari cadangan. Catat saldo laci dan bank, nilai persediaan, utang, piutang dan total debit/kredit per cabang. Periksa transaksi offline tiap terminal. Selesaikan sinkronisasi, pengajuan kas dan shift aktif sebelum pergantian versi.
2. Periksa konfigurasi dan bangun image di lingkungan tujuan sebelum waktu pemeliharaan. Contoh berikut memakai Bash, Compose dan Traefik. Untuk instalasi tanpa Traefik hilangkan opsi berkas kedua. Pertahankan nama project yang sama agar volume yang digunakan tetap benar.

```bash
set -euo pipefail
compose=(docker compose --env-file .env.local -f docker-compose.yml -f docker-compose.traefik.yml)
"${compose[@]}" config --quiet
"${compose[@]}" build lumapos-web
```

3. Pada jendela pemeliharaan yang disetujui, hentikan penulisan dari web dan proses lain. Ambil cadangan final PostgreSQL dan volume uploads, simpan konfigurasi sebelumnya secara aman dan verifikasi pemulihan. Jangan menghapus volume. Pastikan database benar, PostgreSQL 16 memakai Asia/Jakarta dan role migrasi adalah pemilik skema.
4. Jalankan hanya migrasi yang belum dipasang. Jika terakhir 03, urutannya 04–13. Jika terakhir 04, gunakan 05–13. Jika terakhir 12, hanya 13. Gunakan sesi psql terpisah per berkas agar perubahan enum 05 sudah commit sebelum dipakai. Hentikan proses pada kesalahan. Jangan menjalankan ulang 01–03 untuk memperbarui volume lama.

```bash
# Tetapkan LAST_APPLIED berdasarkan bukti dari database target sebelum menjalankan blok ini.
: "${LAST_APPLIED:?Versi terakhir belum diverifikasi}"
[[ "$LAST_APPLIED" =~ ^(0?[3-9]|1[0-3])$ ]] || exit 1
psql_owner() {
  "${compose[@]}" exec -T lumapos-db sh -ec \
    'exec psql -X -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"'
}
for file in db/init/{04..13}-*.sql; do
  n=${file#db/init/}
  n=${n%%-*}
  if (( 10#$n > 10#$LAST_APPLIED )); then
    printf 'Migrasi %s\n' "$file"
    psql_owner < "$file"
  fi
done
psql_owner < db/admin/check-release-13.sql
```

5. Pemeriksaan hanya membaca penanda skema, versi server, zona waktu, trigger dan jumlah shift serta pengajuan aktif. Hasil `schema-13` tidak menggantikan riwayat migrasi. Periksa jumlah yang tidak nol sebelum lanjut. Jika koneksi autentikasi terpisah baru dipasang, selesaikan konfigurasi role sebelum aplikasi dijalankan.

## Verifikasi dan pemulihan

Setelah semua pemeriksaan lolos, ganti hanya layanan web saat rilis telah diizinkan.

```bash
"${compose[@]}" up -d --no-deps lumapos-web
"${compose[@]}" ps
curl --fail --silent --show-error https://lumapos.digitune.my.id/api/health
```

Pastikan status aplikasi `ok` dan database `connected`. Endpoint ini tidak menyatakan versi commit. Cocokkan image yang aktif dengan catatan build. Uji login, cabang, kas, laporan dan ekspor. Cocokkan ulang angka per cabang sebelum menerima transaksi. Jangan membuat penjualan fiktif di produksi.

Jika migrasi gagal, catat berkas terakhir yang berhasil, tahan akses tulis dan perbaiki di staging. Bila belum ada penulisan baru, pulihkan pasangan aplikasi dan database yang sudah diuji. Bila sudah ada transaksi baru, simpan cadangan terbaru dan lakukan rekonsiliasi serta migrasi korektif. Pemulihan cadangan lama secara langsung dapat menghilangkan transaksi baru.

## Hasil uji lokal

Build Next.js standalone dengan mode demo mati, pemeriksaan skema pada PostgreSQL 16 sementara, 15 uji unit, 45 skenario integrasi, lint dan TypeScript lulus. Chromium memakai akun sintetis untuk pengajuan kas, penolakan pemilik, pembayaran Rp5.000, penutupan tanpa selisih dan unduhan 23 CSV. Image Docker, koneksi VPS, cadangan produksi dan konfigurasi reverse proxy perlu diverifikasi di lingkungan tujuan.
