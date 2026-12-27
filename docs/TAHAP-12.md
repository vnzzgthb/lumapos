# Tahap 12 — Performa dan kapasitas VPS

## Hasil uji lokal

Perbandingan dengan commit `355687c` menggunakan build produksi tanpa demo, Chromium, Node.js 24 dan PostgreSQL 16 dengan pemisahan peran dan RLS. Dua cabang, 42 anggota usaha, 10.002 shift simulasi. Waktu API adalah median lima permintaan berurutan di localhost setelah satu pemanasan, diukur dari klien Playwright dengan sesi pemilik. Ukuran respons JSON diukur setelah dekompresi.

| Pengukuran | Sebelum | Sesudah |
| --- | ---: | ---: |
| Respons untuk memilih cabang | 552.570 byte | 178 byte |
| Waktu API pemilih cabang | 3.768,2 ms | 24,0 ms |
| Waktu API pegawai lengkap | 3.768,2 ms | 298,8 ms |
| Kueri anggota dan statistik shift | 3.515,0 ms | 83,8 ms |

Sebelumnya kedua layar meminta data pegawai lengkap. Kini pemilih cabang pemilik dan POS meminta `/api/owner/staff?view=outlets` yang hanya mengirim ID, nama, dan status cabang. Cache browser dipisahkan menurut usaha, pengguna, peran dan penugasan. Halaman pegawai tetap memuat rincian absensi dan penggajian.

Kueri diukur terpisah dengan median tiga eksekusi `EXPLAIN (ANALYZE, BUFFERS)` pada database uji. Empat pencarian shift terakhir digabung menjadi satu. Jumlah shift dan potongan kekurangan kas memakai rentang bulan WIB yang sama. Indeks baru mempercepat pencarian per usaha dan kasir. Indeks memerlukan sedikit ruang tambahan dan diperbarui saat shift ditulis. Angka di atas tidak memprediksi kecepatan VPS produksi.

## RAM dan disk

- Koneksi PostgreSQL kembali memakai fungsi kueri asli setelah transaksi berhasil maupun gagal. Simulasi 10.000 pemakaian ulang memeriksa identitas fungsi. Langganan realtime dan timer dilepas saat aliran dibatalkan, termasuk jika tab ditutup sewaktu autentikasi.
- Build standalone membatasi pembuatan halaman statis ke satu pekerja. Proses bisa lebih lama pada mesin dengan banyak inti. Batas memori layanan dan hak akses database tetap sama.
- Docker memakai kembali tahap dependensi dan hanya menyalin sumber serta konfigurasi web untuk build. Cache npm dan cache build Next.js dibuang pada langkah pembuatannya. Cache lama, cadangan, volume, unggahan, dan image rollback di VPS tidak dihapus.
- Compose mengatur rotasi log JSON per kontainer, maksimal tiga berkas dengan ambang 10 MB per berkas. Pengaturan berlaku saat kontainer dibuat. Pembaruan biasa hanya membuat ulang web. Jangan membuat ulang database hanya untuk menerapkan rotasi log.

## Pembaruan dan verifikasi

Ikuti [panduan pembaruan](UPDATE.md). Jalankan saat pemeliharaan karena pembuatan indeks SQL 17 dalam transaksi dapat menahan penulisan shift. Pembaruan web dapat dibatalkan dengan mekanisme rollback yang ada. Indeks tetap kompatibel dengan versi sebelumnya.

Sesudah pembaruan, periksa pilihan cabang pada dasbor dan POS, lalu cocokkan jumlah shift, absensi terakhir dan potongan pada menu pegawai. Untuk melihat penggunaan aktual di VPS, jalankan perintah baca-saja berikut.

```bash
docker stats --no-stream lumapos-web lumapos-db
docker system df
df -h /
docker inspect -f '{{.Name}} {{json .HostConfig.LogConfig}}' lumapos-web lumapos-db
```

Uji regresi PostgreSQL memakai database sementara sesuai petunjuk di awal `scripts/test-outlet-scope.mjs`. Uji pembaruan dan pemulihan memakai simulasi Docker. Konfigurasi Compose diperiksa sebagai YAML. Docker Engine dan VPS produksi belum diuji langsung.
