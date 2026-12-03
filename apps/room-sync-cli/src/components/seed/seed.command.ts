import { Injectable, Logger } from '@nestjs/common';
import { DemoSeedService } from '@app/booking';
import { CliCommand } from '../../cli-command';

/** `room-sync-cli seed`: creates the development property on an empty database. */
@Injectable()
export class SeedCommand implements CliCommand {
  readonly name = 'seed';
  readonly description = 'create the demo property (empty database only)';
  private readonly logger = new Logger('Seed');

  constructor(private readonly seeder: DemoSeedService) {}

  async run(): Promise<number> {
    this.logger.log(await this.seeder.seed());
    return 0;
  }
}
