import { useState } from "react";

const PAGE_SIZE = 50;

export function useReportPages<T>(rows: T[], scope: string, hasTotal = false) {
  const [position, setPosition] = useState({ scope, page: 1 });
  const count = hasTotal && rows.length ? rows.length - 1 : rows.length;
  const pages = Math.ceil(count / PAGE_SIZE);
  const page = Math.max(1, Math.min(pages, scope === position.scope ? position.page : 1));
  const start = (page - 1) * PAGE_SIZE;
  const end = Math.min(start + PAGE_SIZE, count);
  const visible = rows.slice(start, end);
  if (hasTotal && rows.length) visible.push(rows[count]);
  const controls = pages > 1 && (
    <nav aria-label="Halaman laporan" className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs font-semibold text-ink-secondary tabular-nums">
      <button type="button" disabled={page === 1} className="text-accent-violet disabled:opacity-40"
        onClick={() => setPosition({ scope, page: page - 1 })}>Sebelumnya</button>
      <span>{start + 1}–{end} dari {count} baris</span>
      <button type="button" disabled={page === pages} className="text-accent-violet disabled:opacity-40"
        onClick={() => setPosition({ scope, page: page + 1 })}>Berikutnya</button>
    </nav>
  );
  return { visible, controls, page };
}
