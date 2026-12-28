# Tahap 20 — Kasir, koneksi dan perangkat

## Menggunakan kasir

Ketuk status koneksi di samping nama cabang untuk membuka **Perangkat dan antrean**. Pilih lebar kertas dan uji printer sebelum membuka toko. Preferensi kertas berlaku pada peramban perangkat tersebut. Di dasbor pemilik, pencarian mengenali istilah dari kedua mode. Hasil bertanda **Buka di mode Lanjutan** berpindah mode setelah dipilih.

| Tombol | Fungsi |
| --- | --- |
| F2 | Fokus ke pencarian. Pemindai USB atau Bluetooth harus bekerja sebagai keyboard dan mengirim Enter setelah kode. |
| F4 | Buka pemindai kamera jika didukung dan diizinkan. |
| F8 | Tinjau pembayaran. Kasir tetap harus mengonfirmasi. |
| Esc | Tutup panel aktif. |

## Saat koneksi putus

- Masuk saat terhubung, buka shift dan muat katalog. Selama tab kasir tetap terbuka, tunai dan kasbon dapat diantrekan pada perangkat. QRIS, transfer dan pembayaran campuran memerlukan koneksi.
- Kode OFF menandai nota sementara. Jangan menagih ulang. Harga, ketersediaan dan pencatatan akhir diperiksa oleh server. Transaksi elektronik yang kehilangan respons hanya diperiksa dengan kunci asal.
- Jika peramban dimuat ulang setelah halaman pemulihan PWA tersimpan, tunggu koneksi kembali. Katalog baru, login dan pembukaan shift memerlukan server. Cache PWA hanya menyimpan halaman pemulihan publik.
- Buka kembali kasir pada perangkat, profil peramban, akun dan cabang yang sama. Periksa daftar nota tertunda dan sepuluh konfirmasi lokal terbaru. Periksa konflik sebelum menutup shift. Jangan hapus penyimpanan peramban.
- Jika versi lama masih aktif, selesaikan antrean lalu tutup semua tab LumaPOS dan buka kembali saat terhubung.

## Perangkat

1. **Printer ESC/POS** mendukung format 58 mm (32 kolom) dan 80 mm (48 kolom). Pilih printer kelas USB 7 dengan saluran bulk OUT atau Bluetooth Low Energy yang kompatibel. Gunakan HTTPS atau localhost. Jika izin atau driver tidak mendukung akses langsung, gunakan cetak browser dengan lebar kertas yang sama.
2. **Laci kas** harus terhubung ke port laci printer yang sesuai. Setelah transaksi tunai tunggal terkonfirmasi, pilih sambungan dan konfirmasi **Buka laci kas**. Perintah ESC p dikirim terpisah. Cetak ulang, uji printer, mode demo dan nota sementara tidak mengaktifkan laci. Jika pengiriman terputus, periksa laci sebelum melanjutkan.
3. **Layar pelanggan** menggunakan jendela kedua pada perangkat kasir. Izinkan pop-up dan pindahkan jendela ke monitor pelanggan. Jendela menampilkan barang, jumlah, nilai, status dan kembalian. Jendela ditutup saat meninggalkan kasir atau berganti lingkup.

## Pengujian

Gunakan Node.js 24 dan PostgreSQL 16 lokal dengan pengguna non-root. Jalankan pengujian di lingkungan pengembangan terpisah. Uji peramban memerlukan Python 3, Playwright dan Chromium. Jika tersedia, variabel LUMAPOS_CHROMIUM dapat menunjuk ke berkas eksekusi Chromium.

```sh
npm test
npm run test:integration
npm run lint
NEXT_OUTPUT_STANDALONE=true NEXT_PUBLIC_ENABLE_DEMO_PREVIEW=false npm run build
cp -r .next/static .next/standalone/.next/
cp -r public .next/standalone/
npm run test:register
npm run test:load
```

Uji kasir memakai server lokal dan database sementara. Tiga penjualan offline masing-masing dikirim tiga kali dengan kunci yang sama. Setelah satu pembayaran online, harus ada empat nota unik, kas Rp180.000, sisa enam unit dan jurnal persediaan Rp48.000.

Sebelum dipakai di toko, uji cetak kedua lebar kertas, sambungan ulang, pemotong, pulsa laci, pembacaan kode, kamera dan monitor kedua pada perangkat sebenarnya. Simulasi memeriksa perintah yang dikirim. Hasil fisik bergantung pada model dan konfigurasi toko.
