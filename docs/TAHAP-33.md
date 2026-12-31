# Tahap 33 · Kesehatan bisnis dan bantuan pelanggan

## Membaca dasbor

Buka **Beranda** dan pilih cabang serta rentang tanggal. Kartu dapat dibuka untuk memeriksa data sumber. Pemula dan Lanjutan menggunakan data yang sama.

- **Penjualan** membandingkan penjualan bersih dengan periode sebelumnya yang sama panjang. Jika pembanding tidak positif, dasbor tidak menampilkan angka pertumbuhan.
- **Stok** menampilkan produk dengan saldo terendah di antara stok yang mencapai batas pemesanan ulang. Saldo ini selalu terkini. Periksa cabang, varian dan pesanan masuk sebelum membeli lagi.
- **Selisih** dihitung per shift yang ditutup pada periode pilihan dalam WIB. Nilai positif dan negatif tidak saling menghapus. Status dalam pemeriksaan tetap dihitung. Periksa riwayat shift di **Pegawai**.
- **Pembatalan dan retur** memakai tanggal pembuatan nota dalam WIB. Dua atau lebih nota batal atau retur dalam satu shift memicu sorotan untuk ditinjau. Buka **Laporan Audit & Anti-Fraud** untuk memeriksa alasan. Peringatan di dasbor tidak mengubah kas, stok atau jurnal.

## Menangani tiket

1. Pemilik aktif membuka **Pusat bantuan → Tiket & referral → Buat tiket**. Pilih kategori dan jelaskan waktu serta langkah kejadian. Hindari data pelanggan, OTP, PIN dan kata sandi.
2. Superadmin membuka **Buka tiket bantuan member**. Filter awal menampilkan tiket yang menunggu pengelola. Periksa akun yang tertera sebelum membalas.
3. Pemilik membuka kembali tiket atau menekan **Muat ulang**. Balasan pemilik mengembalikan tiket ke antrean pengelola. Jika percakapan berubah saat mengetik, muat ulang dan periksa pesan terakhir sebelum mengirim ulang.
4. Jika kendala sudah teratasi, salah satu pihak dapat memilih **Selesaikan tiket** dan mengonfirmasi. Riwayat tetap dapat dibaca. Setiap lisensi dapat memiliki lima tiket aktif, dengan batas 50 pesan per tiket dan 1.500 karakter per pesan.

Tiket tersimpan di server. Akses memerlukan sesi pemilik dengan lisensi aktif atau sesi Superadmin. WhatsApp pengelola menggunakan `ADMIN_WHATSAPP` khusus pemilik aktif. Bantuan publik tetap memakai `NEXT_PUBLIC_SUPPORT_EMAIL` dan disembunyikan saat kosong.

## Mengaktifkan referral

1. Di **Superadmin → Langganan LumaPOS → Harga harian & voucher**, tambahkan satu kode unik dan persentase per baris, misalnya `KEDAI15 15`. Simpan tarif. Kode baru masih berupa voucher biasa.
2. Di **Referral member**, pilih pemilik aktif untuk kode tersebut dan simpan kembali. Kode kini khusus pendaftaran baru. Gunakan kode terpisah untuk voucher perpanjangan.
3. Saat pendaftaran tersedia, pemilik bisa menyalin tautan dari **Pusat bantuan → Tiket & referral → Referral saya**. Pendaftar memverifikasi email, memilih paket dan menekan **Terapkan** untuk melihat harga akhir. Diskon tidak dijumlahkan dengan diskon durasi.
4. Untuk menghentikan promo, hapus baris kode lalu simpan. Memilih **Voucher biasa** mengizinkan penggunaan umum lagi. Kode referral dari akun yang sudah tidak aktif ditolak saat pendaftaran. Perubahan tidak mengubah atribusi tagihan yang sudah diterbitkan.

Superadmin melihat lisensi yang pertama kali membayar bulan ini dan lisensi yang kembali membayar setelah pernah membayar sebelum bulan ini. Keduanya dihitung sekali per lisensi per bulan WIB. Indikator tujuh hari memakai masa aktif lisensi saat ini. Hasil referral menghitung pendaftaran lunas melalui Midtrans produksi sejak awal. Pemilik hanya melihat jumlah miliknya. Tidak ada komisi atau penambahan hari otomatis.

## Pembaruan dan verifikasi

Ikuti [panduan pembaruan](UPDATE.md). SQL 33 menambahkan tabel tiket dengan pembatasan akses per lisensi serta indeks. Cadangkan database terlebih dahulu. Sesudah pemulihan cadangan tanpa hak akses, terapkan kembali `db/admin/runtime-roles.sql` sesuai prosedur rilis. Pertahankan skema dan data tiket jika perlu mengembalikan aplikasi ke versi sebelumnya.

Pada mesin uji gunakan PostgreSQL 16 dan build standalone. Jalankan `npm test`, `python3 scripts/test-update.py`, `npm run test:integration`, `npm run test:billing`, `npm run test:renewal` dan `npm run test:security`. Pengujian browser memerlukan Playwright, `LUMAPOS_CHROMIUM` dan aset statis di build standalone. Seluruh pembayaran uji menggunakan simulasi dan data lokal.
