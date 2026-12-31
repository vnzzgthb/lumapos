import { ServiceInfo } from "@/components/ServiceInfo";

export const metadata = { title: "Kebijakan privasi · LumaPOS" };

export default function Privacy() {
  return (
    <ServiceInfo
      title="Kebijakan privasi"
      sections={[
        [
          "Data yang digunakan",
          "LumaPOS menggunakan identitas akun, email, data usaha dan cabang, aktivitas masuk serta riwayat pembayaran untuk mengelola akses, memverifikasi akun dan menjalankan langganan.",
        ],
        [
          "Data toko",
          "Produk, stok, transaksi, informasi pegawai dan data pelanggan yang Anda masukkan digunakan untuk kegiatan kasir dan pelaporan. Pemilik mengatur akses staf. Masukkan hanya informasi yang dibutuhkan untuk kegiatan usaha.",
        ],
        [
          "Bantuan dan referral",
          "Pengelola dapat membaca tiket dan balasan untuk menangani kendala. Jangan cantumkan PIN, kata sandi, OTP atau data pelanggan. Jika Anda memakai kode referral, pemilik kode hanya melihat jumlah pendaftaran yang lunas, tanpa identitas Anda.",
        ],
        [
          "Penyimpanan di perangkat",
          "Cookie menjaga sesi masuk. Browser menyimpan preferensi dan dapat menyimpan keranjang serta nota tertunda. Pada perangkat bersama, selesaikan sinkronisasi dan keluar sebelum menyerahkan perangkat.",
        ],
        [
          "Layanan pendukung",
          "Penyedia email memproses alamat dan isi pesan verifikasi. Penyedia pembayaran memproses tagihan langganan. Bila asisten AI eksternal diaktifkan, pertanyaan, riwayat percakapan dan ringkasan usaha dapat dikirim untuk menghasilkan jawaban.",
        ],
        [
          "Penyimpanan dan permintaan data",
          "Data tersimpan di server pengelola dan dapat disertakan dalam cadangan. Hubungi pengelola untuk mengetahui masa penyimpanan, meminta salinan, koreksi atau penghapusan. Untuk data pembelian di toko, hubungi pemilik toko terkait.",
        ],
      ]}
    />
  );
}
