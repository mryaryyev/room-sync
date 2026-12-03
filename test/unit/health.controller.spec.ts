import { ServiceUnavailableException } from '@nestjs/common';
import { Message } from '@app/common';
import { HealthController } from '../../apps/room-sync-api/src/components/health/health.controller';

describe('HealthController (GET /health)', () => {
  it('returns the report when everything is up', async () => {
    const report = { ok: true, db: 'up', redis: 'up' };
    const controller = new HealthController({ check: async () => report } as never);
    await expect(controller.check()).resolves.toEqual(report);
  });

  it('answers 503 with the report when a dependency is down', async () => {
    const report = { ok: false, db: 'down', redis: 'up' };
    const controller = new HealthController({ check: async () => report } as never);
    const error = await controller.check().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ServiceUnavailableException);
    expect((error as ServiceUnavailableException).getResponse()).toEqual({
      message: Message.DEPENDENCY_DOWN,
      ...report,
    });
  });
});
