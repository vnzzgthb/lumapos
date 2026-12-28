"use client";

import { ChannelInbox } from "@/components/pos/ChannelInbox";
import { usePosLiveData } from "@/hooks/usePosLiveData";

export default function ChannelsPage() {
  const { me, demoMode, effectiveOutletId } = usePosLiveData();
  const scope = me?.businessId + ":" + me?.userId;
  return (
    <div className="flex-1 overflow-y-auto p-4 md:p-6">
      {demoMode ? (
        <p>Pesanan kanal tersedia setelah masuk ke toko.</p>
      ) : me && effectiveOutletId ? (
        <ChannelInbox key={scope + effectiveOutletId} scope={scope} outletId={effectiveOutletId} />
      ) : (
        <p>Pilih cabang aktif.</p>
      )}
    </div>
  );
}
