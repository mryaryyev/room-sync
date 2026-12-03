import { Injectable } from '@nestjs/common';
import { AppConfigService } from '@app/config';
import { withTransaction } from '@app/database';
import { DEMO_PROPERTY } from './demo-property';
import { DemoSeedRepository } from './demo-seed.repository';

export type SeedOutcome = 'seeded' | 'skipped';

/** Creates the development property on an empty database; does nothing otherwise. */
@Injectable()
export class DemoSeedService {
  constructor(
    private readonly repository: DemoSeedRepository,
    private readonly config: AppConfigService,
  ) {}

  seed(): Promise<SeedOutcome> {
    return withTransaction(this.repository.pool, async (tx) => {
      if (await this.repository.anyProperty(tx)) {
        return 'skipped';
      }
      await this.repository.insert(DEMO_PROPERTY, this.config.channelPushBaseUrl, tx);
      return 'seeded';
    });
  }
}
