import { Pool } from 'pg';
import { env } from '../config/env.js';

let pool: Pool | null = null;

export function getPool(): Pool | null {
  if (!env.DATABASE_URL) {
    return null;
  }
  if (!pool) {
    try {
      const isLocal =
        env.DATABASE_URL.includes('localhost') || env.DATABASE_URL.includes('127.0.0.1');
      pool = new Pool({
        connectionString: env.DATABASE_URL,
        ssl: isLocal ? false : { rejectUnauthorized: false },
        max: 15,
        idleTimeoutMillis: 30000,
        connectionTimeoutMillis: 5000,
      });
      pool.on('error', (err) => {
        console.warn('[FindOne DB Pool Warning]', err.message);
      });
    } catch {
      console.warn('DB not connected — in-memory mock active');
      return null;
    }
  }
  return pool;
}

export async function closePool(): Promise<void> {
  if (pool) {
    await pool.end();
    pool = null;
  }
}
