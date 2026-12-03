import { Injectable } from '@nestjs/common';
import { withTransaction } from '@app/database';
import { DEMO_PROPERTY } from './demo-property';
import { DemoSeedRepository } from './demo-seed.repository';

export type SeedOutcome = 'seeded' | 'skipped';

/** Creates the development property on an empty database; does nothing otherwise. */
@Injectable()
export class DemoSeedService {
  constructor(private readonly repository: DemoSeedRepository) {}

  seed(): Promise<SeedOutcome> {
    return withTransaction(this.repository.pool, async (tx) => {
      if (await this.repository.anyProperty(tx)) {
        return 'skipped';
      }
      await this.repository.insert(DEMO_PROPERTY, tx);
      return 'seeded';
    });
  }
}
