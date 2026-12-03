import Redis from 'ioredis';
import { Pool } from 'pg';

/** PostgreSQL pool. Also used directly by tests and the migrator. */
export function createPool(connectionString: string): Pool {
  return new Pool({ connectionString });
}

/** Redis client. One retry per command, so a down Redis fails fast instead of hanging. */
export function createRedis(url: string): Redis {
  return new Redis(url, { maxRetriesPerRequest: 1 });
}
