# Tahap 6B — keputusan Admin Utama

Terapkan SQL 10 setelah 01–09 bersamaan dengan kode aplikasi. Verifikasi cadangan dan uji di staging. Perubahan constraint dapat menahan penulisan. Hentikan pengajuan selama pergantian versi. Bila perlu pemulihan, pertahankan arsip dan antrean, gunakan perbaikan maju. Versi lama tidak mengenali jenis persetujuan baru.

- Kasir dan manajer mengajukan kas masuk manual, kas keluar, setor laci, hapus meja kosong, pengosongan meja, pembatalan jasa yang belum ditagih, atau hapus pesanan tersimpan. Hanya pemilik memutuskan. Tindakan pemilik sendiri untuk jenis baru langsung dijalankan dan dicatat. Keuangan tidak memutuskan. Void tetap memakai fungsi khusus beserta jurnal pembalik.
- Selama menunggu, uang belum boleh dipindah. Selesaikan pengajuan kas sebelum tutup shift. Shift yang sudah ditutup, pegawai yang berpindah cabang, pekerjaan yang sudah ditagih dan data yang berubah ditolak saat eksekusi. Tolak pengajuan lama dan ajukan kembali bila masih perlu. Satu pengajuan aktif per jenis dan objek. Batas waktu mengikuti Tahap 6A.
- Melanjutkan hold milik sendiri mengarsipkan salinan server dan menyimpan jejak audit. Koreksi keranjang sebelum bayar tetap mengikuti audit keranjang. Diskon manual tetap dibatasi kewenangan yang ada. Jenis keputusan yang belum didukung tidak dijalankan sebagai void.
- Uji PostgreSQL 16 dengan peran aplikasi terbatas dan sesi sintetis mencakup persetujuan serentak, jurnal kas, penolakan, perubahan status, cabang, jasa dan hold. Jalankan `node scripts/test-outlet-scope.mjs` pada basis data uji sementara sesuai Tahap 2.
