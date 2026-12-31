"use client";

import { useCallback, useEffect, useState } from "react";

type List = { key: string; ids: string[]; temporary: boolean };
const empty: string[] = [];

// Never expose a previous account's values while a new scope is loading.
export function useDeviceList(key: string) {
  const [current, setCurrent] = useState<List>();
  useEffect(() => {
    if (!key) return;
    function read() {
      try {
        const values: unknown = JSON.parse(localStorage.getItem(key) || "[]");
        const ids = Array.isArray(values) ? values.filter(v => typeof v === "string") : [];
        setCurrent({ key, ids, temporary: false });
      } catch {
        setCurrent({ key, ids: [], temporary: true });
      }
    }
    read();
    function sync(event: StorageEvent) {
      if (event.key === key || event.key === null) read();
    }
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [key]);

  const save = useCallback((ids: string[]) => {
    if (!key) return;
    let temporary = false;
    try {
      if (ids.length) localStorage.setItem(key, JSON.stringify(ids));
      else localStorage.removeItem(key);
    } catch {
      temporary = true;
    }
    setCurrent({ key, ids, temporary });
  }, [key]);

  const selection = current?.key === key ? current : undefined;
  const ids = selection?.ids ?? empty;
  return {
    ids, save, ready: !!selection, temporary: selection?.temporary,
    toggle: (id: string) => save(ids.includes(id) ? ids.filter(v => v !== id) : [id, ...ids]),
  };
}
