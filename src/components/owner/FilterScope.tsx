'use client';

import { createContext, useContext, useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useOwnerFilterStore, useOwnerSession } from "@/hooks/useOwnerLiveData";
import { lumaposApi } from "@/lib/api/client";

function validDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^[1-9]\d{3}-\d\d-\d\d$/.test(value)) return false;
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

function read(key: string) {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "{}") ?? {};
  } catch {
    return {};
  }
}

const OutletDirectory = createContext<Awaited<ReturnType<typeof lumaposApi.getOutletDirectory>>["outlets"]>([]);
export const useActiveOutlets = () => useContext(OutletDirectory);

// Restore once per authenticated scope, before any dashboard or register query.
export function FilterScope({ children }: { children: React.ReactNode }) {
  const { demoMode, me, meLoading } = useOwnerSession();
  const central = !demoMode && (me?.role === "owner" || me?.role === "co_owner_finance");
  const key = demoMode ? "demo" : me ? [me.businessId, me.userId, me.role, me.outletId].join(":") : "";
  const storage = key ? "lumapos.filters.v1:" + key : "";
  const [ready, setReady] = useState<string | null>(null);
  const directory = useQuery({
    queryKey: ["owner-staff", "directory", me?.businessId, me?.userId, me?.role, me?.outletId],
    queryFn: () => lumaposApi.getOutletDirectory(),
    enabled: central,
    staleTime: 60_000,
  });
  const outlets = directory.data?.outlets;
  const loading = !demoMode && meLoading;
  useEffect(() => {
    if (loading || ready === storage) return;
    const saved = storage ? read(storage) : {};
    if (central && saved.selectedOutletId && directory.isLoading) return;
    const selectedOutletId = central && outlets?.some(o => o.is_active && o.id === saved.selectedOutletId)
      ? saved.selectedOutletId : "";
    useOwnerFilterStore.getState().syncToday(new Date());
    const { today } = useOwnerFilterStore.getState();
    const custom = saved.followMonth === false && validDate(saved.startDate) &&
      validDate(saved.endDate) && saved.startDate <= saved.endDate && saved.endDate <= today;
    useOwnerFilterStore.setState({
      selectedOutletId, followMonth: !custom,
      startDate: custom ? saved.startDate : today.slice(0, 7) + "-01",
      endDate: custom ? saved.endDate : today,
    });
    setReady(storage);
  }, [storage, ready, central, loading, directory.isLoading, outlets]);

  useEffect(() => {
    if (!storage || ready !== storage) return;
    return useOwnerFilterStore.subscribe(({ selectedOutletId, startDate, endDate, followMonth }) => {
      try {
        localStorage.setItem(storage, JSON.stringify({ selectedOutletId, startDate, endDate, followMonth }));
      } catch { /* Storage disabled. The current session can still use filters. */ }
    });
  }, [storage, ready]);

  if (loading || ready !== storage) return <main role="status" className="p-5 text-sm text-ink-secondary">Memuat filter…</main>;
  return (
    <OutletDirectory.Provider value={outlets?.filter(o => o.is_active) ?? []}>
      {children}
    </OutletDirectory.Provider>
  );
}
