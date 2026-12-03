import { Test, TestingModule } from '@nestjs/testing';
import { AppModule } from '../../apps/room-sync-cli/src/app.module';
import { CliRunner } from '../../apps/room-sync-cli/src/cli-runner';

describe('CLI wired to real services', () => {
  let moduleRef: TestingModule;
  let cli: CliRunner;

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    moduleRef.useLogger(false);
    await moduleRef.init();
    cli = moduleRef.get(CliRunner);
  });

  afterAll(async () => {
    await moduleRef.close();
  });

  it('`health` exits 0 when PostgreSQL and Redis answer', async () => {
    await expect(cli.run(['health'])).resolves.toBe(0);
  });

  it('`migrate` exits 0 and can run again (nothing to apply)', async () => {
    await expect(cli.run(['migrate'])).resolves.toBe(0);
    await expect(cli.run(['migrate'])).resolves.toBe(0);
  });
});
