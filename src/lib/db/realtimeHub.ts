import { EventEmitter } from "events";
import { Client } from "pg";

interface RealtimeHubState {
  emitter: EventEmitter;
  client: Client | null;
  connecting: boolean;
  reconnectTimer: ReturnType<typeof setTimeout> | null;
  backoffMs: number;
}

const globalForHub = globalThis as unknown as { __lumaposRealtimeHub?: RealtimeHubState };

function getHubState(): RealtimeHubState {
  if (!globalForHub.__lumaposRealtimeHub) {
    const emitter = new EventEmitter();
    emitter.setMaxListeners(500);
    globalForHub.__lumaposRealtimeHub = {
      emitter,
      client: null,
      connecting: false,
      reconnectTimer: null,
      backoffMs: 2_000,
    };
  }
  return globalForHub.__lumaposRealtimeHub;
}

function scheduleReconnect(hub: RealtimeHubState) {
  if (hub.reconnectTimer || hub.emitter.eventNames().length === 0) return;
  const delay = hub.backoffMs;
  hub.backoffMs = Math.min(15_000, hub.backoffMs * 2);
  hub.reconnectTimer = setTimeout(() => {
    hub.reconnectTimer = null;
    void ensureListenerConnected(hub);
  }, delay);
}

async function ensureListenerConnected(hub: RealtimeHubState) {
  if (hub.client || hub.connecting || !process.env.DATABASE_URL) return;
  hub.connecting = true;

  const client = new Client({
    connectionString: process.env.DATABASE_URL,
    connectionTimeoutMillis: 5_000,
  });

  const handleDisconnect = () => {
    if (hub.client === client) {
      hub.client = null;
    }
    client.removeAllListeners();
    client.end().catch(() => {});
    scheduleReconnect(hub);
  };

  client.on("error", handleDisconnect);
  client.on("end", handleDisconnect);
  client.on("notification", (msg) => {
    if (!msg.payload) return;
    try {
      const parsed = JSON.parse(msg.payload) as { business_id?: string };
      if (parsed.business_id) {
        hub.emitter.emit(`biz:${parsed.business_id}`, parsed);
      }
    } catch {
      // Abaikan payload non-JSON
    }
  });

  try {
    await client.connect();
    await client.query("LISTEN lumapos_events");
    hub.client = client;
    hub.backoffMs = 2_000;
  } catch {
    client.removeAllListeners();
    client.end().catch(() => {});
    scheduleReconnect(hub);
  } finally {
    hub.connecting = false;
  }
}

/**
 * Berlangganan event PostgreSQL LISTEN/NOTIFY untuk satu business_id menggunakan
 * 1 koneksi dedicated singleton (bukan 1 koneksi per tab browser).
 */
export function subscribeBusinessEvents(
  businessId: string,
  listener: (payload: Record<string, unknown>) => void
): () => void {
  const hub = getHubState();
  const channel = `biz:${businessId}`;
  hub.emitter.on(channel, listener);
  void ensureListenerConnected(hub);

  return () => {
    hub.emitter.off(channel, listener);
  };
}
