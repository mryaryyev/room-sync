import Redis from 'ioredis';
import { Pool } from 'pg';
import { validateConfig } from '@app/config';
import { createPool, createRedis } from '@app/database';

describe('PostgreSQL and Redis (real services)', () => {
  let pool: Pool;
  let redis: Redis;

  beforeAll(() => {
    const config = validateConfig(process.env);
    pool = createPool(config.DATABASE_URL);
    redis = createRedis(config.REDIS_URL);
  });

  afterAll(async () => {
    await pool.end();
    await redis.quit();
  });

  it('PostgreSQL answers a query', async () => {
    const { rows } = await pool.query<{ one: number }>('SELECT 1 AS one');
    expect(rows[0].one).toBe(1);
  });

  it('PostgreSQL can enable btree_gist, needed for EXCLUDE on (room_id, range)', async () => {
    await pool.query('CREATE EXTENSION IF NOT EXISTS btree_gist');
    const { rows } = await pool.query("SELECT 1 FROM pg_extension WHERE extname = 'btree_gist'");
    expect(rows).toHaveLength(1);
  });

  it('Redis answers PING', async () => {
    await expect(redis.ping()).resolves.toBe('PONG');
  });
});
