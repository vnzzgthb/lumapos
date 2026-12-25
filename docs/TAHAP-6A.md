# Tahap 6A — kedaluwarsa persetujuan

Temuan 12. Masa berlaku mengikuti `expires_at` yang sudah ada, secara bawaan 30 menit. Tepat pada batas waktu, keputusan setuju atau tolak tidak berlaku. Fungsi `approve_void_refund` memeriksa waktu setelah memperoleh kunci baris, menyimpan status `expired` dan mengembalikannya sebagai hasil. API mengirim HTTP 409 setelah transaksi database selesai. Pemanggil SQL harus membaca status hasil. Kedaluwarsa otomatis memakai waktu batas dan tidak mencatat pegawai sebagai pengambil keputusan.

Antrean aktif dan penghitung mengecualikan permintaan lewat waktu. Security Hub menampilkan semua yang aktif dan 100 hasil terakhir. Layar aktif meminta data ulang saat jatuh tempo. Tanpa perangkat aktif tidak ada penjadwal latar belakang. Status tersimpan diperbarui ketika antrean dibaca, keputusan diproses atau permintaan void diajukan kembali sesuai cakupan akses. Riwayat lama tetap disimpan. Tahap ini tidak mengubah kewenangan persetujuan maupun kebijakan penghapusan.

## Penerapan dan pengujian

- Setelah cadangan terverifikasi, terapkan `db/init/09-approval-expiry.sql` setelah 01–08 bersama kode baru dalam jendela pemeliharaan. Perubahan fungsi memeriksa definisi Tahap 4. Bila berbeda, migrasi berhenti dan perlu ditinjau. Jika perlu pemulihan, kembalikan kode dan definisi fungsi persetujuan serta dasbor dari 07 secara bersamaan. Pertahankan riwayat kedaluwarsa.
- Ikuti petunjuk database sementara Tahap 2. Jalankan `node scripts/test-outlet-scope.mjs`, `npm test`, `npm run lint`, `npx tsc --noEmit` dan `npm run build`. PostgreSQL 16 lokal diuji dengan migrasi 09 dua kali, kasus lewat waktu, pengajuan ulang, antrean di atas 100, cakupan cabang, serta invariansi transaksi, stok, kas dan jurnal.
- Chromium lokal memakai konfigurasi peran Compose dan data sintetis. Penghitung berubah dari 1 ke 0 tanpa memuat ulang, kedua tombol keputusan hilang dan riwayat tetap menampilkan Kedaluwarsa setelah halaman dimuat ulang. Kendala login peran terbatas dari Tahap 5 masih terpisah.
