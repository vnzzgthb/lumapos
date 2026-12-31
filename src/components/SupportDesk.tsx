"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api/client";
import { dateWIB } from "@/lib/platform/billing";

const states = { open: "Menunggu pengelola", answered: "Sudah dibalas", closed: "Selesai" };
type Ticket = {
  id: string;
  subject: string;
  category: string;
  version: number;
  state: keyof typeof states;
  updated_at: string;
  customer?: string;
};
type Thread = Ticket & { messages: { admin: boolean; message: string; at: string }[] };
type Inbox = {
  tickets: Ticket[];
  more: boolean;
  adminWa?: string;
  codes?: { code: string; percent: number }[];
  paid?: number;
};
const field = "mt-1 w-full min-w-0 min-h-11 rounded-xl border border-pastel-lavender bg-white p-2 text-sm";
const button = "min-h-11 rounded-xl bg-pastel-lilac px-3 text-xs font-bold disabled:opacity-50";
const primary = "min-h-11 rounded-xl bg-ink-primary px-4 text-xs font-bold text-white disabled:opacity-50";

export default function SupportDesk({ scope, admin = false }: { scope: string; admin?: boolean }) {
  const client = useQueryClient();
  const path = admin ? "/api/superadmin/support" : "/api/owner/support";
  const [id, setId] = useState("");
  const [filter, setFilter] = useState(admin ? "open" : "");
  const [page, setPage] = useState(0);
  const [confirm, setConfirm] = useState(false);
  const [copy, setCopy] = useState("");
  const key = [path, scope];
  const inbox = useQuery({
    queryKey: [...key, "inbox", filter, page],
    queryFn: () => apiFetch<Inbox>(path + "?page=" + page + (filter ? "&state=" + filter : "")),
    enabled: !id,
    gcTime: 0,
    retry: false,
    refetchInterval: admin ? 60000 : false,
  });
  const thread = useQuery({
    queryKey: [...key, "thread", id],
    queryFn: () => apiFetch<Thread>(path + "?id=" + id),
    enabled: !!id && id !== "new",
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const current = thread.data;
  const change = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      apiFetch<{ id: string }>(path, { method: "POST", body: JSON.stringify(body) }),
    onSuccess: async ({ id: sent }) => {
      setConfirm(false);
      setPage(0);
      setId(sent);
      await client.invalidateQueries({ queryKey: key });
    },
  });
  function open(next: string) {
    change.reset();
    setConfirm(false);
    setCopy("");
    setId(next);
  }
  const q = id ? thread : inbox;
  const data = inbox.data;
  return (
    <div className="space-y-3 text-sm leading-relaxed text-ink-primary [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {id ? (
          <button type="button" className={button} disabled={change.isPending} onClick={() => open("")}>
            Kembali ke daftar
          </button>
        ) : (
          !admin && (
            <button type="button" className={primary} onClick={() => open("new")}>
              Buat tiket
            </button>
          )
        )}
        {id !== "new" && (
          <button
            type="button"
            className={button}
            disabled={q.isFetching || change.isPending}
            onClick={() => {
              change.reset();
              setConfirm(false);
              void q.refetch();
            }}
          >
            Muat ulang
          </button>
        )}
      </div>
      {id !== "new" && q.isPending && <p role="status">Memuat tiket…</p>}
      {q.isError && <p role="alert">{q.error.message}</p>}
      {!id && data && !q.isError && (
        <>
          {!admin && data.adminWa && (
            <a
              className="inline-block py-2 font-bold underline"
              rel="noopener noreferrer"
              target="_blank"
              href={"https://wa.me/" + data.adminWa}
            >
              WhatsApp pengelola
            </a>
          )}
          <label className="block text-xs font-semibold">
            Status tiket
            <select
              className={field}
              value={filter}
              onChange={(e) => {
                setPage(0);
                setFilter(e.target.value);
              }}
            >
              <option value="">Semua status</option>
              {Object.entries(states).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          {!data.tickets.length && (
            <p className="text-xs" role="status">
              Tidak ada tiket di halaman ini.
            </p>
          )}
          <div className="divide-y divide-pastel-lilac">
            {data.tickets.map((t) => (
              <button
                type="button"
                key={t.id}
                className="block w-full rounded-xl p-2 text-left hover:bg-pastel-lilac/50"
                onClick={() => open(t.id)}
              >
                <span className="block text-xs">
                  {t.customer && t.customer + " · "}
                  {t.category} · {dateWIB(t.updated_at)}
                </span>
                <strong>{t.subject}</strong>{" "}
                <span className="inline-block rounded-full bg-pastel-lilac px-2 py-1 text-xs">
                  {states[t.state]}
                </span>
              </button>
            ))}
          </div>
          {(!!page || data.more) && (
            <div className="flex flex-wrap gap-2">
              <button type="button" className={button} disabled={!page} onClick={() => setPage(page - 1)}>
                Sebelumnya
              </button>
              <button
                type="button"
                className={button}
                disabled={!data.more}
                onClick={() => setPage(page + 1)}
              >
                Berikutnya
              </button>
            </div>
          )}
          {(!!data.codes?.length || !!data.paid) && (
            <section className="space-y-2 rounded-xl bg-pastel-lilac/50 p-3">
              <h3 className="font-bold">Referral saya</h3>
              <p className="text-xs">
                Pendaftaran lunas sejak awal · {data.paid}. Hanya pembayaran produksi yang dihitung.
              </p>
              {data.codes?.map((v) => {
                const url = window.location.origin + "/signup?ref=" + v.code;
                return (
                  <div key={v.code} className="space-y-1">
                    <p className="text-xs">
                      Kode {v.code} · Diskon {v.percent}% untuk pendaftaran baru. Pilih Terapkan setelah
                      verifikasi email. Diskon tidak dijumlahkan.
                    </p>
                    <input
                      readOnly
                      className={field}
                      aria-label={"Tautan " + v.code}
                      value={url}
                      onFocus={(e) => e.target.select()}
                    />
                    <button
                      type="button"
                      className={primary}
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(url);
                          setCopy("Tautan " + v.code + " disalin.");
                        } catch {
                          setCopy("Pilih dan salin tautan secara manual.");
                        }
                      }}
                    >
                      Salin tautan
                    </button>
                  </div>
                );
              })}
              <p role="status" className="text-xs">
                {copy}
              </p>
            </section>
          )}
        </>
      )}
      {current && !q.isError && (
        <>
          <h3 className="font-bold">
            {current.customer && current.customer + " · "}
            {current.category} · {current.subject}
          </h3>
          <p className="text-xs" role="status">
            {states[current.state]}
          </p>
          <ol
            className="max-h-64 space-y-2 overflow-y-auto"
            aria-label="Percakapan tiket"
            tabIndex={0}
            key={current.version}
            ref={(el) => {
              if (el) el.scrollTop = el.scrollHeight;
            }}
          >
            {current.messages.map((m, i) => (
              <li
                key={i}
                className={
                  "rounded-xl p-3 " +
                  (m.admin === admin ? "ml-4 bg-pastel-lilac" : "mr-4 bg-pastel-periwinkle/25")
                }
              >
                <div className="text-xs font-semibold">
                  {m.admin ? "Pengelola" : "Pemilik"} · {dateWIB(m.at)}
                </div>
                <p className="mt-1 whitespace-pre-wrap">{m.message}</p>
              </li>
            ))}
          </ol>
        </>
      )}
      {(id === "new" || (current && current.state !== "closed" && !q.isError)) && (
        <form
          key={id}
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            const form = e.currentTarget;
            change.mutate(
              {
                ...Object.fromEntries(new FormData(form)),
                action: current ? "reply" : "create",
                id: current?.id,
                version: current?.version,
              },
              { onSuccess: () => form.reset() },
            );
          }}
        >
          {!current && (
            <>
              <label className="block">
                Kategori
                <select className={field} name="category">
                  {["Kasir", "Stok", "Pembayaran", "Langganan", "Lainnya"].map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </label>
              <label className="block">
                Judul tiket
                <input className={field} name="subject" minLength={4} maxLength={100} required />
              </label>
            </>
          )}
          <label className="block">
            {current ? "Balasan" : "Pesan"}
            <textarea className={field} rows={3} name="message" maxLength={1500} required />
          </label>
          <p className="text-xs">
            Sebutkan langkah dan waktu kejadian. Jangan kirim PIN, OTP, kata sandi, atau data pelanggan.
          </p>
          <div className="flex flex-wrap gap-2">
            <button className={primary} disabled={change.isPending || q.isFetching || confirm}>
              {current ? "Kirim balasan" : "Kirim tiket"}
            </button>
            {current && (
              <button
                type="button"
                className={button}
                disabled={change.isPending}
                onClick={() => setConfirm(!confirm)}
              >
                {confirm ? "Batal" : "Selesaikan tiket"}
              </button>
            )}
          </div>
          {current && confirm && (
            <div>
              <p className="mb-2">Tiket yang selesai tidak bisa dibalas lagi.</p>
              <button
                type="button"
                className={primary}
                disabled={change.isPending}
                onClick={() => change.mutate({ action: "close", id, version: current.version })}
              >
                Ya, selesaikan
              </button>
            </div>
          )}
        </form>
      )}
      {change.isError && <p role="alert">{change.error.message}</p>}
    </div>
  );
}
