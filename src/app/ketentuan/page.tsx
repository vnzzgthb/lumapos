import { ServiceInfo } from "@/components/ServiceInfo";

export const metadata = { title: "Ketentuan layanan · LumaPOS" };

export default function Terms() {
  return (
    <ServiceInfo
      title="Ketentuan layanan"
      sections={[
        [
          "Akun usaha",
          "Gunakan alamat email yang dapat Anda akses. Pemilik bertanggung jawab mengatur hak akses sesuai tugas tiap pegawai dan mencabut akses yang sudah tidak diperlukan.",
        ],
        [
          "Langganan",
          "Periksa harga total dan durasi pada tagihan sebelum membayar. Aktivasi atau perpanjangan mengikuti konfirmasi pembayaran. Periksa tanggal aktif pada bukti bayar. Penerbitan tagihan berikutnya tidak mendebit rekening secara otomatis.",
        ],
        [
          "Jika pembayaran tertunda",
          "Periksa status tagihan dan mutasi sebelum membayar lagi. Untuk koreksi atau permintaan pengembalian dana, hubungi pengelola dengan nomor tagihan dan waktu pembayaran.",
        ],
        [
          "Penjualan toko",
          "Pembayaran langganan terpisah dari penerimaan toko. Kasir perlu memastikan dana QRIS toko telah diterima sebelum menyelesaikan transaksi. Demo kasir hanya untuk latihan.",
        ],
        [
          "Saat koneksi terputus",
          "Nota sementara memerlukan sinkronisasi dari browser dan perangkat asal. Jangan menghapus data situs sebelum seluruh transaksi terkonfirmasi. Cocokkan laporan dengan kas, persediaan dan mutasi bank.",
        ],
      ]}
    />
  );
}
