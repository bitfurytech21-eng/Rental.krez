import 'dotenv/config';
import { Pool, PoolClient, QueryResult, QueryResultRow } from 'pg';

const connectionString = String(process.env.DATABASE_URL || '').trim();
let pool: Pool | null = null;

/** Neon PostgreSQL is the only application database after cutover. Never expose this pool to browser code. */
export function isNeonConfigured(): boolean {
  return /^postgres(?:ql)?:\/\//i.test(connectionString);
}

export function getNeonPool(): Pool {
  if (!isNeonConfigured()) throw new Error('NEON_DATABASE_NOT_CONFIGURED: Set DATABASE_URL on the server.');
  if (!pool) {
    pool = new Pool({
      connectionString,
      ssl: { rejectUnauthorized: true },
      max: Number(process.env.DATABASE_POOL_MAX || 10),
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
      allowExitOnIdle: process.env.NODE_ENV !== 'production',
    });
    pool.on('error', (error) => {
      // Do not log connection strings or credentials.
      console.error('[database] Neon pool error:', error.message);
    });
  }
  return pool;
}

export async function neonQuery<T extends QueryResultRow = QueryResultRow>(
  text: string,
  values: readonly unknown[] = [],
): Promise<QueryResult<T>> {
  return getNeonPool().query<T>(text, [...values]);
}

/** Use for financial mutations that must commit or roll back as one unit. */
export async function withNeonTransaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await getNeonPool().connect();
  try {
    await client.query('BEGIN');
    await client.query("SET LOCAL statement_timeout = '15s'");
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function neonDatabaseHealth(): Promise<{ configured: boolean; status: 'healthy' | 'not_configured' | 'degraded'; latencyMs?: number; error?: string }> {
  if (!isNeonConfigured()) return { configured: false, status: 'not_configured' };
  const started = Date.now();
  try {
    await neonQuery('select 1 as ok');
    return { configured: true, status: 'healthy', latencyMs: Date.now() - started };
  } catch (error) {
    return { configured: true, status: 'degraded', latencyMs: Date.now() - started, error: error instanceof Error ? error.message : 'Database connection failed' };
  }
}

export async function closeNeonPool(): Promise<void> {
  if (!pool) return;
  const current = pool;
  pool = null;
  await current.end();
}
