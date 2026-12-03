import { Global, Inject, Injectable, Module, OnApplicationShutdown } from '@nestjs/common';
import { AppConfigService } from '@app/config';
import { Pool } from 'pg';
import { createPool } from './connections';
import { PG_POOL } from './database.constants';

@Injectable()
class PoolCloser implements OnApplicationShutdown {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async onApplicationShutdown(): Promise<void> {
    await this.pool.end();
  }
}

@Global()
@Module({
  providers: [
    {
      provide: PG_POOL,
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => createPool(config.databaseUrl),
    },
    PoolCloser,
  ],
  exports: [PG_POOL],
})
export class PostgresModule {}
