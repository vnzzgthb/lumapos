# Tahap 27 · Tampilan publik dan validasi peluncuran

## Penggunaan

- Buka `/` tanpa sesi untuk melihat fitur dan mencoba kasir Kedai Pagi. Pengguna yang sudah masuk diarahkan sesuai peran. Tautan langsung `/login` tetap tersedia.
- Katalog publik mengikuti pendaftaran mandiri dan harga Superadmin. Paket nonaktif tidak ditawarkan. Tautan `/signup?paket=90` hanya memilih durasi yang masih tersedia. Periksa total akhir sebelum membayar. Jika pendaftaran ditutup, pengunjung tetap bisa mencoba demo dan masuk.
- Di dasbor pemilik, ikuti Panduan awal per cabang sampai nota pertama. Buka **Pusat bantuan → Latihan kasir** untuk mencoba memasukkan pesanan, menerima uang dan menghitung kembalian. Latihan memakai data contoh di halaman. Transaksi kasir toko tetap tercatat seperti biasa.
- Pemilik dapat membuka **Riwayat langganan LumaPOS** atau `/renew` untuk melihat hingga 12 pembayaran terakhir, mengunduh teks atau mencetak bukti ke PDF. Izinkan jendela cetak bila diperlukan. Bukti simulasi diberi penanda khusus.
- Superadmin dapat memeriksa koneksi database dan status penjadwal. Penerimaan bulanan mengikuti WIB, mencakup tagihan manual yang dikonfirmasi serta pembayaran produksi. Pembayar dihitung per lisensi unik. Simulasi ditampilkan terpisah. Angka ini perlu dicocokkan dengan mutasi bank dan biaya penyedia pembayaran.
- Grafik lanjutan dimuat sesuai kebutuhan. Mode Pemula dan Lanjutan memakai data usaha yang sama.

## Pembaruan

Dari 26C, ikuti [panduan pembaruan](UPDATE.md). Tidak ada migrasi tambahan setelah SQL 32. Pertahankan konfigurasi yang ada. Periksa nomor bantuan publik `NEXT_PUBLIC_ADMIN_WHATSAPP` dan [pengaturan pendaftaran](TAHAP-23.2.md). Gunakan basis data uji terpisah untuk simulasi.

## Pemeriksaan sebelum peluncuran

Jalankan `npm run lint`, `npm run build` dan `npm run test:release` di [lingkungan uji lokal](TAHAP-23.md). Simpan bukti berikut secara privat. Jangan masukkan kredensial atau data pelanggan ke repositori.

| Pemeriksaan | Bukti yang dicatat |
| --- | --- |
| Isi layanan | Pengelola meninjau identitas layanan, kontak, penyedia data, retensi, prosedur penghapusan, harga dan penanganan sengketa. Sesuaikan `/privasi` dan `/ketentuan` dengan praktik aktual sebelum dibuka ke publik. |
| Audit independen | Nama peninjau eksternal, ruang lingkup, commit, tanggal, tingkat risiko, perbaikan dan hasil uji ulang. Sertakan isolasi akun, pembagian hak akses, pencadangan dan verifikasi pembayaran. |
| Pilot pemilik dan kasir | Dengan persetujuan peserta, catat perangkat, waktu hingga nota pertama, bantuan yang dibutuhkan, pencetakan dan total akhir shift. Coba koneksi putus, buka ulang browser, lalu pastikan setiap nota tercatat sekali. |
| Operasional | Cocokkan status pembayaran, masa aktif, bukti bayar dan laporan Superadmin. Uji pemulihan cadangan operasional di mesin terpisah. Pastikan petugas dan kanal dukungan tersedia. |

Tunda pembukaan luas bila ada data lintas usaha, selisih yang belum dijelaskan, penagihan ganda atau pemulihan gagal. Catat keputusan peluncuran setelah hasil pilot dan audit ditinjau. Pengujian otomatis tidak mencakup perangkat fisik, pembayaran produksi, audit independen atau peserta nyata.
