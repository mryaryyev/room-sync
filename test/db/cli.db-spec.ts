import { Test } from '@nestjs/testing';
import { AppModule } from '../../apps/room-sync-cli/src/app.module';
import { CliRunner } from '../../apps/room-sync-cli/src/cli-runner';

describe('CLI wired to real services', () => {
  it('`health` exits 0 when PostgreSQL and Redis answer', async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    moduleRef.useLogger(false);
    await moduleRef.init();
    try {
      await expect(moduleRef.get(CliRunner).run(['health'])).resolves.toBe(0);
    } finally {
      await moduleRef.close();
    }
  });
});
