import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Pool } from 'pg';
import { PG_POOL, defaultMigrationsDir, runMigrations } from '@app/database';
import { CliCommand } from '../../cli-command';

/** `room-sync-cli migrate`: applies pending SQL migrations from ./migrations. */
@Injectable()
export class MigrateCommand implements CliCommand {
  readonly name = 'migrate';
  readonly description = 'apply pending SQL migrations';
  private readonly logger = new Logger('Migrate');

  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async run(): Promise<number> {
    const applied = await runMigrations(this.pool, defaultMigrationsDir());
    this.logger.log(applied.length > 0 ? `applied: ${applied.join(', ')}` : 'nothing to apply');
    return 0;
  }
}
