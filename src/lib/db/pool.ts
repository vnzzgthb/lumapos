import { Pool, type PoolClient, type QueryResult, type QueryResultRow } from "pg";

const globalForPg = globalThis as unknown as { __lumaposPgPool?: Pool };

export function getDbPool(): Pool {
  if (!globalForPg.__lumaposPgPool) {
    const connectionString = process.env.DATABASE_URL;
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
  fn: (client: PoolClient) => Promise<T>
): Promise<T> {
  const pool = getDbPool();
  const client = await pool.connect();

  // Satu koneksi pg hanya boleh menjalankan satu query sekaligus (Promise.all di route
  // memicu DeprecationWarning dan error di pg@9). Antrekan query secara berurutan.
  const originalQuery = client.query.bind(client) as (...args: unknown[]) => Promise<unknown>;
  let queue: Promise<unknown> = Promise.resolve();
  (client as unknown as { query: (...args: unknown[]) => Promise<unknown> }).query = (
    ...args: unknown[]
  ) => {
    const run = queue.then(() => originalQuery(...args));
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
    (client as unknown as { query: unknown }).query = originalQuery;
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
