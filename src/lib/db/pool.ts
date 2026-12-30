import { Pool, type PoolClient, type QueryResult, type QueryResultRow } from "pg";

const globalForPg = globalThis as unknown as { __lumaposPgPool?: Pool; __lumaposAuthPool?: Pool; __lumaposPlatformPool?: Pool };

function runtimeUrl(key: "DATABASE_URL" | "AUTH_DATABASE_URL" | "PLATFORM_DATABASE_URL", role: string) {
  const url = process.env[key];
  if (process.env.LUMAPOS_REQUIRE_RLS === "true" &&
      (!url || new URL(url).username !== role || new URL(url).search)) {
    throw new Error(`Periksa konfigurasi role ${key}.`);
  }
  return url;
}

export function getDbPool(): Pool {
  if (!globalForPg.__lumaposPgPool) {
    const connectionString = runtimeUrl("DATABASE_URL", "lumapos_app");
    if (!connectionString) {
      throw new Error("DATABASE_URL belum diatur pada environment variables.");
    }
    globalForPg.__lumaposPgPool = new Pool({
      connectionString,
      max: Number(process.env.PG_POOL_MAX ?? 20),
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
      statement_timeout: 15_000,
    });
  }
  return globalForPg.__lumaposPgPool;
}

/**
 * Menjalankan kueri / RPC PostgreSQL di dalam transaksi yang menyuntikkan
 * `app.current_user_id` sehingga seluruh Row Level Security (RLS) dan
 * fungsi RPC PostgreSQL berjalan dengan isolasi Zero-Trust.
 */
export async function withUserDbContext<T>(
  userId: string,
  fn: (client: PoolClient) => Promise<T>,
  pool = getDbPool()
): Promise<T> {
  const client = await pool.connect();

  // Satu koneksi pg hanya boleh menjalankan satu query sekaligus (Promise.all di route
  // memicu DeprecationWarning dan error di pg@9). Antrekan query secara berurutan.
  // Simpan referensi asli. Mengembalikan fungsi hasil bind menumpuk pembungkus setiap kali koneksi dipakai.
  const originalQuery = client.query;
  let queue: Promise<unknown> = Promise.resolve();
  (client as unknown as { query: (...args: unknown[]) => Promise<unknown> }).query = (
    ...args: unknown[]
  ) => {
    const run = queue.then(() => Reflect.apply(originalQuery, client, args));
    queue = run.catch(() => undefined);
    return run;
  };

  let releaseError: Error | undefined;
  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('app.current_user_id', $1, TRUE)", [userId]);
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackErr) {
      releaseError =
        rollbackErr instanceof Error ? rollbackErr : new Error(String(rollbackErr));
    }
    throw err;
  } finally {
    client.query = originalQuery;
    client.release(releaseError);
  }
}

export async function dbQuery<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params?: unknown[]
): Promise<QueryResult<T>> {
  const pool = getDbPool();
  return pool.query<T>(text, params);
}

// Only identity, session and subscription queries run before a user context
// exists. A restricted application role keeps its existing RLS policies.
export async function authQuery<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params?: unknown[],
  userId?: string
): Promise<QueryResult<T>> {
  const pool = authPool();
  return userId
    ? withUserDbContext(userId, client => client.query<T>(text, params), pool)
    : pool.query<T>(text, params);
}

function authPool(): Pool {
  const connectionString = runtimeUrl("AUTH_DATABASE_URL", "lumapos_auth");
  if (!connectionString) return getDbPool();
  globalForPg.__lumaposAuthPool ??= new Pool({
    connectionString,
    max: 5,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    statement_timeout: 15_000,
  });
  return globalForPg.__lumaposAuthPool;
}

export function withAuthTransaction<T>(userId: string, fn: (client: PoolClient) => Promise<T>) {
  return withUserDbContext(userId, fn, authPool());
}

// For verified platform administrators, scoped owner renewals and internal billing reconciliation.
function platformPool(): Pool {
  const connectionString = runtimeUrl("PLATFORM_DATABASE_URL", "lumapos_platform");
  if (!connectionString) {
    if (process.env.LUMAPOS_REQUIRE_RLS === "true" || process.env.AUTH_DATABASE_URL)
      throw new Error("Koneksi administrasi belum diatur.");
    return getDbPool();
  }
  globalForPg.__lumaposPlatformPool ??= new Pool({
    connectionString, max: 3, idleTimeoutMillis: 30000, connectionTimeoutMillis: 5000, statement_timeout: 15000,
  });
  return globalForPg.__lumaposPlatformPool;
}

export async function platformQuery<T extends QueryResultRow = QueryResultRow>(
  text: string, params?: unknown[]
): Promise<QueryResult<T>> {
  return platformPool().query<T>(text, params);
}

export function withPlatformTransaction<T>(userId: string, fn: (client: PoolClient) => Promise<T>) {
  return withUserDbContext(userId, fn, platformPool());
}
