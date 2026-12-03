import { INestApplication, INestApplicationContext } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { Queue } from 'bullmq';
import { AddressInfo } from 'node:net';
import { Pool } from 'pg';
import request from 'supertest';
import { DemoSeedService, bullConnection, eventQueueName } from '@app/booking';
import { Message } from '@app/common';
import { validateConfig } from '@app/config';
import { DEFAULT_SCENARIO, generateEvents, sendAll } from '@app/simulation';
import { AppModule as ApiModule } from '../../apps/room-sync-api/src/app.module';
import { AppModule as WorkerModule } from '../../apps/room-sync-worker/src/app.module';
import { openTestDb, resetDb } from './fixtures';

async function waitFor(check: () => Promise<boolean>, timeoutMs = 20000): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (!(await check())) {
    if (Date.now() > until) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 100));
  }
}

/** Jobs left in Redis by an earlier run would point at truncated events. */
async function emptyQueues(propertyIds: string[]): Promise<void> {
  const connection = bullConnection(validateConfig(process.env).REDIS_URL);
  for (const id of propertyIds) {
    const queue = new Queue(eventQueueName(id), { connection });
    await queue.obliterate({ force: true });
    await queue.close();
  }
}

describe('Intake end to end: API → queue → worker → PostgreSQL', () => {
  let pool: Pool;
  let api: INestApplication;
  let worker: INestApplicationContext;
  let baseUrl: string;

  beforeAll(async () => {
    pool = await openTestDb();
    await resetDb(pool);
    await emptyQueues(['1', '2']);
    const apiRef = await Test.createTestingModule({ imports: [ApiModule] }).compile();
    api = apiRef.createNestApplication({ logger: false });
    await api.listen(0);
    baseUrl = `http://127.0.0.1:${(api.getHttpServer() as { address(): AddressInfo }).address().port}`;
    await api.get(DemoSeedService).seed();
    // The worker reads the properties at startup, so it starts after the seed.
    worker = await NestFactory.createApplicationContext(WorkerModule, { logger: false });
  });

  afterAll(async () => {
    await worker.close();
    await api.close();
    await emptyQueues(['1', '2']);
    await pool.end();
  });

  const pending = async () =>
    (
      await pool.query<{ n: number }>(
        'SELECT count(*)::int AS n FROM channel_event WHERE result IS NULL',
      )
    ).rows[0].n;

  const book = (externalId: string, date = '2026-12-07') => ({
    externalId,
    version: 1,
    type: 'BOOK',
    occurredAt: '2026-12-07T00:00:00Z',
    booking: { roomType: 'Standard', product: 'OVERNIGHT', date, nights: 1 },
  });

  const post = (code: string, body: object) =>
    request(api.getHttpServer()).post(`/channels/${code}/events`).send(body);

  it('malformed event → 400; unknown channel → 404 with the domain error body', async () => {
    await post('ota-b1', { externalId: 'x' }).expect(400);
    const res = await post('nope', book('x')).expect(404);
    expect(res.body).toEqual({
      statusCode: 404,
      error: 'ChannelNotFoundError',
      message: Message.CHANNEL_NOT_FOUND,
    });
  });

  it('mode B: answers at once, the worker assigns a room; a retry is DUPLICATE', async () => {
    expect((await post('ota-b1', book('b-1')).expect(200)).body).toEqual({ result: 'ACCEPTED' });
    expect((await post('ota-b1', book('b-1')).expect(200)).body).toEqual({ result: 'DUPLICATE' });
    await waitFor(async () => (await pending()) === 0);
    const { rows } = await pool.query("SELECT result FROM channel_event WHERE external_id = 'b-1'");
    expect(rows).toEqual([{ result: 'ASSIGNED' }]);
  });

  it('mode A: waits for the decision; 409 REJECTED when the type is full, also on retry', async () => {
    await pool.query(
      `INSERT INTO assignment (room_id, kind, occupied, reason)
       SELECT r.id, 'BLOCK', tstzrange('2026-12-08 13:00+09', '2026-12-10 00:00+09'), 'STOP_SELL'
         FROM room r JOIN room_type t ON t.id = r.room_type_id WHERE t.name = 'Standard'`,
    );
    expect((await post('ota-a', book('a-1')).expect(200)).body).toEqual({ result: 'ACCEPTED' });
    // A retry after the decision: already sold, nothing new.
    expect((await post('ota-a', book('a-1')).expect(200)).body).toEqual({ result: 'DUPLICATE' });
    expect((await post('ota-a', book('a-2', '2026-12-08')).expect(409)).body).toEqual({
      result: 'REJECTED',
    });
    expect((await post('ota-a', book('a-2', '2026-12-08')).expect(409)).body).toEqual({
      result: 'REJECTED',
    });
  });

  it('mode A: no decision within 5 s → 503 with the domain error body; a retry while pending is 503 too', async () => {
    // A property added after the worker started has no consumer yet, so nothing decides.
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO property (name, timezone) VALUES ('Late Motel', 'Asia/Seoul') RETURNING id`,
    );
    await pool.query(`INSERT INTO channel (property_id, code, mode) VALUES ($1, 'late-a', 'A')`, [
      rows[0].id,
    ]);
    const res = await post('late-a', book('l-1')).expect(503);
    expect(res.body).toEqual({
      statusCode: 503,
      error: 'DecisionPendingError',
      message: Message.DECISION_PENDING,
    });
    // The channel retries while the decision is still pending: 503 again, not DUPLICATE
    // (DUPLICATE would let it sell a booking the worker may still refuse).
    const retry = await post('late-a', book('l-1')).expect(503);
    expect(retry.body.error).toBe('DecisionPendingError');
    const stored = await pool.query("SELECT result FROM channel_event WHERE external_id = 'l-1'");
    expect(stored.rows).toEqual([{ result: null }]);
    await pool.query("DELETE FROM channel_event WHERE external_id = 'l-1'");
  }, 15000);

  it('simulator, one busy day: every message stored once and processed, no room held twice', async () => {
    const plan = generateEvents({
      ...DEFAULT_SCENARIO,
      seed: 3,
      days: 1,
      bookingsPerDay: 60,
      startDate: '2026-12-10',
    });
    // The day's sales in ~4 s; mode B notices still arrive 0–5 s late in real time.
    const report = await sendAll(plan, { baseUrl, speed: 86_400_000 / 4000 });
    await waitFor(async () => (await pending()) === 0, 30000);

    const unique = new Set(
      plan.map((p) => `${p.channel}/${p.event.externalId}/${p.event.version}`),
    );
    const stored = (
      await pool.query<{ n: number }>(
        "SELECT count(*)::int AS n FROM channel_event WHERE external_id LIKE 'ota-%'",
      )
    ).rows[0].n;
    expect(report.byResult.ERROR).toBe(0);
    // Each (channel, booking, version) at most once; refused mode A bookings send nothing more.
    expect(stored).toBeLessThanOrEqual(unique.size);
    expect(stored).toBeGreaterThan(unique.size * 0.9);
    expect(report.byResult.DUPLICATE).toBeGreaterThan(0);

    const overlaps = await pool.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM assignment a JOIN assignment b
         ON a.room_id = b.room_id AND a.id < b.id AND a.active AND b.active
        AND a.occupied && b.occupied`,
    );
    expect(overlaps.rows[0].n).toBe(0);

    const results = await pool.query(
      `SELECT result, count(*)::int AS n FROM channel_event
        WHERE external_id LIKE 'ota-%' GROUP BY result ORDER BY result`,
    );
    // The apps run with logger: false, which silences Nest's Logger here too.
    process.stdout.write(
      `simulator day: ` +
        `${JSON.stringify(report)} ${JSON.stringify(results.rows)} planned=${unique.size} stored=${stored}\n`,
    );
  }, 60000);
});
