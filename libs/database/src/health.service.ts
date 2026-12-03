import { Inject, Injectable } from '@nestjs/common';
import type Redis from 'ioredis';
import type { Pool } from 'pg';
import { PG_POOL, REDIS_CLIENT } from './database.constants';
import { DependencyState, HealthReport } from './database.types';

/** Checks that PostgreSQL and Redis answer. Used by every app. */
@Injectable()
export class HealthService {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pick<Pool, 'query'>,
    @Inject(REDIS_CLIENT) private readonly redis: Pick<Redis, 'ping'>,
  ) {}

  async check(): Promise<HealthReport> {
    const [db, redis] = await Promise.all([
      this.probe(() => this.pool.query('SELECT 1')),
      this.probe(() => this.redis.ping()),
    ]);
    return { ok: db === 'up' && redis === 'up', db, redis };
  }

  private async probe(fn: () => Promise<unknown>): Promise<DependencyState> {
    try {
      await fn();
      return 'up';
    } catch {
      return 'down';
    }
  }
}
