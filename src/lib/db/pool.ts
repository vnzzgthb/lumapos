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
      max: 15,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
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
  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('app.current_user_id', $1, TRUE)", [userId]);
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function dbQuery<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params?: unknown[]
): Promise<QueryResult<T>> {
  const pool = getDbPool();
  return pool.query<T>(text, params);
}
