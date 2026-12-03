import { Injectable, Logger } from '@nestjs/common';
import { HealthService } from '@app/database';
import { CliCommand } from '../../cli-command';

/** `room-sync-cli health`: exit code 0 when PostgreSQL and Redis answer, 1 otherwise. */
@Injectable()
export class HealthCheckCommand implements CliCommand {
  readonly name = 'health';
  readonly description = 'check PostgreSQL and Redis';
  private readonly logger = new Logger('Health');

  constructor(private readonly health: HealthService) {}

  async run(): Promise<number> {
    const report = await this.health.check();
    this.logger.log(`db: ${report.db}, redis: ${report.redis}`);
    return report.ok ? 0 : 1;
  }
}
