import { HealthService } from '@app/database';

const ok = () => jest.fn().mockResolvedValue('ok');
const fail = () => jest.fn().mockRejectedValue(new Error('connection refused'));

describe('HealthService', () => {
  it('is ok when PostgreSQL and Redis answer', async () => {
    const query = ok();
    const ping = ok();
    const service = new HealthService({ query } as never, { ping } as never);

    await expect(service.check()).resolves.toEqual({ ok: true, db: 'up', redis: 'up' });
    expect(query).toHaveBeenCalledWith('SELECT 1');
    expect(ping).toHaveBeenCalled();
  });

  it('reports the database as down', async () => {
    const service = new HealthService({ query: fail() } as never, { ping: ok() } as never);
    await expect(service.check()).resolves.toEqual({ ok: false, db: 'down', redis: 'up' });
  });

  it('reports Redis as down', async () => {
    const service = new HealthService({ query: ok() } as never, { ping: fail() } as never);
    await expect(service.check()).resolves.toEqual({ ok: false, db: 'up', redis: 'down' });
  });
});
