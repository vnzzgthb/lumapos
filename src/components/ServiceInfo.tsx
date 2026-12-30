import Link from "next/link";
import Image from "next/image";

export function ServiceInfo({ title, sections }: { title: string; sections: [string, string][] }) {
  const contact = (process.env.NEXT_PUBLIC_ADMIN_WHATSAPP ?? "").replace(/\D/g, "");
  return (
    <main className="mx-auto max-w-3xl px-4 py-8">
      <Link prefetch={false} href="/" className="inline-flex items-center gap-2 text-lg font-bold">
        <Image alt="" src="/icon.svg" width={36} height={36} />
        LumaPOS
      </Link>
      <article className="my-6 space-y-6 rounded-3xl bg-white p-6 sm:p-10">
        <h1 className="text-3xl font-bold tracking-tight">{title}</h1>
        {sections.map(([name, body]) => (
          <section key={name}>
            <h2 className="mb-1 font-bold">{name}</h2>
            <p className="text-sm leading-7">{body}</p>
          </section>
        ))}
        <section>
          <h2 className="mb-1 font-bold">Kontak pengelola</h2>
          <p className="text-sm leading-7">
            {contact ? (
              <a className="font-bold underline" href={`https://wa.me/${contact}`}>
                Hubungi pengelola lewat WhatsApp
              </a>
            ) : (
              "Hubungi pengelola layanan melalui kanal tempat Anda memperoleh akses LumaPOS."
            )}{" "}
            Sertakan email akun atau nomor tagihan bila relevan. Jangan kirim kata sandi, PIN atau kode
            verifikasi.
          </p>
        </section>
      </article>
      <nav className="flex flex-wrap gap-5 text-sm font-semibold underline">
        <Link prefetch={false} href="/">
          Beranda
        </Link>
        <a href="/privasi">Kebijakan privasi</a>
        <a href="/ketentuan">Ketentuan layanan</a>
      </nav>
    </main>
  );
}
