import { INestApplication, INestApplicationContext } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { Queue } from 'bullmq';
import { Server, createServer } from 'node:http';
import { AddressInfo } from 'node:net';
import { createClient } from 'graphql-ws';
import { Pool } from 'pg';
import request from 'supertest';
import {
  DemoSeedService,
  EventProcessorService,
  INVENTORY_PUSH_QUEUE,
  bullConnection,
  eventQueueName,
} from '@app/booking';
import { ChannelAlertKind, ChannelHealthService } from '@app/channel-health';
import { Message } from '@app/common';
import { validateConfig } from '@app/config';
import { ChannelViewsService, DEFAULT_SCENARIO, generateEvents, sendAll } from '@app/simulation';
import { AppModule as ApiModule } from '../../apps/room-sync-api/src/app.module';
import { AppModule as SimulatorModule } from '../../apps/ota-simulator/src/app.module';
import { AppModule as WorkerModule } from '../../apps/room-sync-worker/src/app.module';
import { InventoryPushProcessor } from '../../apps/room-sync-worker/src/components/inventory-push/inventory-push.processor';
import { openTestDb, resetDb } from './fixtures';

async function waitFor(check: () => Promise<boolean>, timeoutMs = 20000): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (!(await check())) {
    if (Date.now() > until) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 100));
  }
}

/** Jobs left in Redis by an earlier run would point at truncated rows. */
async function emptyQueues(propertyIds: string[]): Promise<void> {
  const connection = bullConnection(validateConfig(process.env).REDIS_URL);
  for (const name of [...propertyIds.map(eventQueueName), INVENTORY_PUSH_QUEUE]) {
    const queue = new Queue(name, { connection });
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
    // No channel listens until a test says so (failed pushes would retry in the background).
    await pool.query('UPDATE channel SET push_url = NULL, probe_url = NULL');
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

  /** A channel endpoint that answers 500 first, then 200. */
  async function flakyChannel(): Promise<{ server: Server; url: string; calls: () => number }> {
    let calls = 0;
    const server = createServer((_req, res) => {
      calls += 1;
      res.writeHead(calls === 1 ? 500 : 200).end();
    });
    await new Promise<void>((r) => server.listen(0, () => r()));
    const port = (server.address() as AddressInfo).port;
    return { server, url: `http://127.0.0.1:${port}/inventory`, calls: () => calls };
  }

  const pushRows = (externalId: string) =>
    pool.query<{ attempts: number; free: number; delivered: boolean }>(
      `SELECT p.attempts, p.free, p.delivered_at IS NOT NULL AS delivered
         FROM inventory_push p JOIN channel_event e ON e.id = p.event_id
        WHERE e.external_id = $1`,
      [externalId],
    );

  it('an inventory update that fails is retried until the channel accepts it', async () => {
    const channel = await flakyChannel();
    await pool.query("UPDATE channel SET push_url = $1 WHERE code = 'ota-b2'", [channel.url]);
    try {
      await post('ota-b1', book('r-1', '2026-12-05')).expect(200);
      await waitFor(async () => (await pushRows('r-1')).rows[0]?.delivered === true);
      // Only ota-b2 has a URL; 15 Standard rooms, one now taken (the earlier tests used other nights).
      expect((await pushRows('r-1')).rows).toEqual([{ attempts: 2, free: 14, delivered: true }]);
    } finally {
      await pool.query('UPDATE channel SET push_url = NULL');
      channel.server.close();
    }
  });

  it('outbox: an update whose job was never queued (worker stopped after commit) is delivered by the sweep', async () => {
    const channel = await flakyChannel();
    await pool.query("UPDATE channel SET push_url = $1 WHERE code = 'ota-b2'", [channel.url]);
    try {
      // Store and process the event the way the worker does, but stop before queuing pushes.
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO channel_event (channel_id, external_id, version, type, payload)
         SELECT id, 'o-1', 1, 'BOOK', $1 FROM channel WHERE code = 'ota-b1' RETURNING id`,
        [book('o-1', '2026-12-05')],
      );
      const outcome = await worker.get(EventProcessorService).process(rows[0].id);
      expect(outcome.pushIds).toHaveLength(1);
      expect((await pushRows('o-1')).rows).toEqual([{ attempts: 0, free: 13, delivered: false }]);

      // The update is in PostgreSQL with the event, so nothing is lost: the sweep finds it.
      expect(await worker.get(InventoryPushProcessor).sweep(0)).toBe(1);
      await waitFor(async () => (await pushRows('o-1')).rows[0].delivered);
      expect(channel.calls()).toBe(2); // 500, then 200
    } finally {
      await pool.query('UPDATE channel SET push_url = NULL');
      channel.server.close();
    }
  });

  /** Removes the simulator's bookings so the next run starts from an empty motel. */
  async function forgetSimulatorBookings(): Promise<void> {
    await pool.query(`
      WITH b AS (SELECT id FROM channel_booking WHERE external_id LIKE 'ota-%'),
           s AS (SELECT id FROM stay WHERE channel_booking_id IN (SELECT id FROM b))
      DELETE FROM assignment WHERE stay_id IN (SELECT id FROM s)`);
    await pool.query(`DELETE FROM conflict WHERE stay_id IN (SELECT s.id FROM stay s
      JOIN channel_booking b ON b.id = s.channel_booking_id WHERE b.external_id LIKE 'ota-%')`);
    await pool.query(`DELETE FROM stay WHERE channel_booking_id IN
      (SELECT id FROM channel_booking WHERE external_id LIKE 'ota-%')`);
    await pool.query(`DELETE FROM inventory_push WHERE event_id IN
      (SELECT id FROM channel_event WHERE external_id LIKE 'ota-%')`);
    await pool.query("DELETE FROM channel_event WHERE external_id LIKE 'ota-%'");
    await pool.query("DELETE FROM channel_booking WHERE external_id LIKE 'ota-%'");
  }

  /**
   * One busy day (seed 3, 60 bookings, the day's sales in ~4 s, mode B notices 0–5 s late in
   * real time). With sync, the channels receive inventory updates on a real simulator app and
   * apply them after their own 0–3 s lag.
   */
  async function simulatorDay(sync: boolean) {
    await forgetSimulatorBookings();
    const plan = generateEvents({
      ...DEFAULT_SCENARIO,
      seed: 3,
      days: 1,
      bookingsPerDay: 60,
      startDate: '2026-12-10',
    });
    const simulator = await NestFactory.create(SimulatorModule, { logger: false });
    await simulator.listen(0);
    const port = (simulator.getHttpServer() as { address(): AddressInfo }).address().port;
    const views = simulator.get(ChannelViewsService);
    views.reset(1);
    if (sync) {
      await pool.query(
        "UPDATE channel SET push_url = 'http://127.0.0.1:' || $1 || '/channels/' || code || '/inventory'",
        [port],
      );
    }
    try {
      const report = await sendAll(plan, {
        baseUrl,
        speed: 86_400_000 / 4000,
        views: sync ? (c) => views.view(c) : undefined,
      });
      await waitFor(async () => (await pending()) === 0, 30000);
      const simPushes = async () =>
        (
          await pool.query<{ n: number; open: number }>(
            `SELECT count(*)::int AS n, count(*) FILTER (WHERE p.delivered_at IS NULL)::int AS open
               FROM inventory_push p JOIN channel_event e ON e.id = p.event_id
              WHERE e.external_id LIKE 'ota-%'`,
          )
        ).rows[0];
      await waitFor(async () => {
        const p = await simPushes();
        return p.open === 0 && views.received === p.n;
      }, 30000);

      const unique = new Set(
        plan.map((p) => `${p.channel}/${p.event.externalId}/${p.event.version}`),
      );
      const stored = (
        await pool.query<{ n: number }>(
          "SELECT count(*)::int AS n FROM channel_event WHERE external_id LIKE 'ota-%'",
        )
      ).rows[0].n;
      const overlaps = (
        await pool.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM assignment a JOIN assignment b
             ON a.room_id = b.room_id AND a.id < b.id AND a.active AND b.active
            AND a.occupied && b.occupied`,
        )
      ).rows[0].n;
      const results = (
        await pool.query<{ result: string; n: number }>(
          `SELECT result, count(*)::int AS n FROM channel_event
            WHERE external_id LIKE 'ota-%' GROUP BY result ORDER BY result`,
        )
      ).rows;
      const gap = (
        await pool.query<{ n: number; channels: number; p50: number; p95: number }>(
          `SELECT count(*)::int AS n, count(DISTINCT p.channel_id)::int AS channels,
                  percentile_cont(0.5) WITHIN GROUP
                    (ORDER BY extract(epoch FROM p.delivered_at - e.received_at) * 1000) AS p50,
                  percentile_cont(0.95) WITHIN GROUP
                    (ORDER BY extract(epoch FROM p.delivered_at - e.received_at) * 1000) AS p95
             FROM inventory_push p JOIN channel_event e ON e.id = p.event_id
            WHERE e.external_id LIKE 'ota-%'`,
        )
      ).rows[0];
      const conflicts = (
        await pool.query<{ open: number; resolved: number }>(
          `SELECT count(*) FILTER (WHERE c.resolved_at IS NULL)::int AS open,
                  count(*) FILTER (WHERE c.resolved_at IS NOT NULL)::int AS resolved
             FROM conflict c JOIN stay s ON s.id = c.stay_id
             JOIN channel_booking b ON b.id = s.channel_booking_id
            WHERE b.external_id LIKE 'ota-%'`,
        )
      ).rows[0];
      // The apps run with logger: false, which silences Nest's Logger here too.
      process.stdout.write(
        `simulator day (sync ${sync ? 'on' : 'off'}): ${JSON.stringify(report)} ` +
          `${JSON.stringify(results)} planned=${unique.size} stored=${stored} ` +
          `conflicts open=${conflicts.open} resolved=${conflicts.resolved} ` +
          `pushes=${gap.n} received=${views.received} ` +
          `gap p50=${Math.round(gap.p50 ?? 0)}ms p95=${Math.round(gap.p95 ?? 0)}ms\n`,
      );
      return { report, unique: unique.size, stored, overlaps, gap, received: views.received };
    } finally {
      await pool.query('UPDATE channel SET push_url = NULL');
      await simulator.close();
    }
  }

  it('simulator, one busy day without sync: every message stored once, no room held twice', async () => {
    const day = await simulatorDay(false);
    expect(day.report.byResult.ERROR).toBe(0);
    // Each (channel, booking, version) at most once; refused mode A bookings send nothing more.
    expect(day.stored).toBeLessThanOrEqual(day.unique);
    expect(day.stored).toBeGreaterThan(day.unique * 0.9);
    expect(day.report.byResult.DUPLICATE).toBeGreaterThan(0);
    expect(day.overlaps).toBe(0);
    expect(day.gap.n).toBe(0); // no channel has a push URL
  }, 90000);

  it('simulator, the same day with sync: every change reaches all 3 channels', async () => {
    const day = await simulatorDay(true);
    expect(day.report.byResult.ERROR).toBe(0);
    expect(day.overlaps).toBe(0);
    expect(day.gap.channels).toBe(3);
    expect(day.received).toBe(day.gap.n);
  }, 90000);

  it('channel health: a channel whose inventory endpoint is broken gets a PUSH_FAILING alert, visible in GraphQL', async () => {
    const simulator = await NestFactory.create(SimulatorModule, { logger: false });
    await simulator.listen(0);
    const port = (simulator.getHttpServer() as { address(): AddressInfo }).address().port;
    const views = simulator.get(ChannelViewsService);
    views.failing.add('ota-b2');
    await pool.query(
      "UPDATE channel SET push_url = 'http://127.0.0.1:' || $1 || '/channels/' || code || '/inventory'",
      [port],
    );
    try {
      for (const [i, date] of ['2026-12-15', '2026-12-16', '2026-12-17'].entries()) {
        await post('ota-b1', book(`f-${i}`, date)).expect(200);
      }
      // Every update finished: delivered, or all 5 attempts used (~3 s of backoff).
      const unfinished = async () =>
        (
          await pool.query<{ n: number }>(
            `SELECT count(*)::int AS n FROM inventory_push
              WHERE delivered_at IS NULL AND attempts < 5`,
          )
        ).rows[0].n;
      await waitFor(async () => (await pending()) === 0 && (await unfinished()) === 0, 30000);

      const result = await worker.get(ChannelHealthService).check();
      expect(result.opened.map((o) => [o.code, o.kind])).toEqual([
        ['ota-b2', ChannelAlertKind.PUSH_FAILING],
      ]);

      const res = await request(baseUrl)
        .post('/graphql')
        .send({ query: '{ channelHealth { code ok alerts { kind detail } } }' })
        .expect(200);
      const channels = res.body.data.channelHealth as {
        code: string;
        ok: boolean;
        alerts: { kind: string }[];
      }[];
      expect(channels.filter((c) => !c.ok).map((c) => c.code)).toEqual(['ota-b2']);
      expect(channels.find((c) => c.code === 'ota-b2')?.alerts[0].kind).toBe('PUSH_FAILING');
    } finally {
      views.failing.clear();
      await pool.query('UPDATE channel SET push_url = NULL');
      await simulator.close();
    }
  }, 60000);

  it('channel health: a channel whose booking list fails 3 probes in a row is UNREACHABLE; an empty list is healthy', async () => {
    const simulator = await NestFactory.create(SimulatorModule, { logger: false });
    await simulator.listen(0);
    const port = (simulator.getHttpServer() as { address(): AddressInfo }).address().port;
    const views = simulator.get(ChannelViewsService);
    views.probeFailing.add('ota-b1');
    views.recordSale('ota-a', 'sold-1');
    await pool.query(
      `UPDATE channel SET probe_url = 'http://127.0.0.1:' || $1 || '/channels/' || code || '/bookings'
        WHERE code IN ('ota-a', 'ota-b1', 'ota-b2')`,
      [port],
    );
    const health = worker.get(ChannelHealthService);
    try {
      for (let i = 0; i < 2; i++) {
        await health.probe();
      }
      expect((await health.check()).opened.map((o) => o.kind)).not.toContain(
        ChannelAlertKind.UNREACHABLE,
      );
      const third = await health.probe();
      expect(third).toEqual([
        { code: 'ota-a', ok: true, missing: [] }, // lists one booking, sold just now
        { code: 'ota-b1', ok: false, missing: [] },
        { code: 'ota-b2', ok: true, missing: [] }, // sold nothing: an empty list, still healthy
      ]);
      const result = await health.check();
      expect(result.opened.filter((o) => o.kind === ChannelAlertKind.UNREACHABLE)).toEqual([
        {
          code: 'ota-b1',
          kind: ChannelAlertKind.UNREACHABLE,
          detail: '3 probes in a row failed (never answered)',
        },
      ]);

      const res = await request(baseUrl)
        .post('/graphql')
        .send({ query: '{ channelHealth { code lastProbeOkAt alerts { kind } } }' })
        .expect(200);
      const channels = res.body.data.channelHealth as {
        code: string;
        lastProbeOkAt: string | null;
        alerts: { kind: string }[];
      }[];
      const b1 = channels.find((c) => c.code === 'ota-b1');
      expect(b1?.alerts.map((a) => a.kind)).toContain('UNREACHABLE');
      expect(b1?.lastProbeOkAt).toBeNull();
      expect(channels.find((c) => c.code === 'ota-b2')?.lastProbeOkAt).not.toBeNull();

      views.probeFailing.clear();
      await health.probe();
      expect((await health.check()).resolved).toContainEqual({
        code: 'ota-b1',
        kind: ChannelAlertKind.UNREACHABLE,
      });
    } finally {
      views.probeFailing.clear();
      await pool.query('UPDATE channel SET probe_url = NULL');
      await simulator.close();
    }
  }, 30000);

  it('channel health: a booking the channel lists but whose event never reached us is MISSED_BOOKINGS, visible in GraphQL; its late arrival resolves it', async () => {
    const simulator = await NestFactory.create(SimulatorModule, { logger: false });
    await simulator.listen(0);
    const port = (simulator.getHttpServer() as { address(): AddressInfo }).address().port;
    const views = simulator.get(ChannelViewsService);
    await pool.query(
      `UPDATE channel SET probe_url = 'http://127.0.0.1:' || $1 || '/channels/' || code || '/bookings'
        WHERE code IN ('ota-a', 'ota-b1', 'ota-b2')`,
      [port],
    );
    const health = worker.get(ChannelHealthService);
    const longAgo = new Date(Date.now() - 30 * 60_000);
    try {
      // ota-b1 sold two bookings half an hour ago; only the first reached us.
      await post('ota-b1', book('m-1', '2026-12-20')).expect(200);
      views.recordSale('ota-b1', 'm-1', longAgo);
      views.recordSale('ota-b1', 'm-2', longAgo);

      const probed = await health.probe();
      expect(probed.find((p) => p.code === 'ota-b1')).toEqual({
        code: 'ota-b1',
        ok: true,
        missing: ['m-2'],
      });
      const result = await health.check();
      expect(result.opened.filter((o) => o.kind === ChannelAlertKind.MISSED_BOOKINGS)).toEqual([
        {
          code: 'ota-b1',
          kind: ChannelAlertKind.MISSED_BOOKINGS,
          detail: '1 listed bookings sold over 10 min ago never reached us (m-2)',
        },
      ]);
      const res = await request(baseUrl)
        .post('/graphql')
        .send({ query: '{ channelHealth { code ok missingBookings } }' })
        .expect(200);
      expect(res.body.data.channelHealth).toContainEqual({
        code: 'ota-b1',
        ok: false,
        missingBookings: ['m-2'],
      });

      await post('ota-b1', book('m-2', '2026-12-21')).expect(200);
      await health.probe();
      expect((await health.check()).resolved).toContainEqual({
        code: 'ota-b1',
        kind: ChannelAlertKind.MISSED_BOOKINGS,
      });
    } finally {
      await pool.query('UPDATE channel SET probe_url = NULL');
      await simulator.close();
    }
  }, 30000);

  it('dashboard: a GraphQL subscriber gets a signal when the worker processes a booking; the queries show it', async () => {
    const gql = async (query: string) =>
      (await request(baseUrl).post('/graphql').send({ query }).expect(200)).body as {
        data?: Record<string, unknown>;
        errors?: { message: string; extensions: Record<string, unknown> }[];
      };
    const { data } = await gql('{ properties { id name } }');
    const propertyId = (data!.properties as { id: string; name: string }[])[0].id;

    const client = createClient({
      url: `${baseUrl.replace('http', 'ws')}/graphql`,
      webSocketImpl: WebSocket, // built into Node 22
      retryAttempts: 0,
    });
    const signals: { propertyId: string; changedAt: string }[] = [];
    const subscribed = new Promise<void>((resolve, reject) => {
      client.on('connected', () => resolve());
      client.on('error', reject);
    });
    const stop = client.subscribe<{
      inventoryChanged: { propertyId: string; changedAt: string };
    }>(
      {
        query: `subscription { inventoryChanged(propertyId: "${propertyId}") { propertyId changedAt } }`,
      },
      {
        next: (m) => signals.push(m.data!.inventoryChanged),
        error: () => undefined,
        complete: () => undefined,
      },
    );
    try {
      await subscribed;
      await new Promise((r) => setTimeout(r, 200)); // the server has registered the subscription
      await post('ota-b1', book('dash-1', '2026-12-22')).expect(200);
      await waitFor(async () => signals.length > 0, 10000);
      expect(signals[0].propertyId).toBe(propertyId);

      const timeline = await gql(
        `{ timeline(propertyId: "${propertyId}", from: "2026-12-22T00:00:00Z", to: "2026-12-24T00:00:00Z") {
             number segments { kind booking { channel externalId } } } }`,
      );
      const held = (
        timeline.data!.timeline as {
          number: string;
          segments: { kind: string; booking: { externalId: string } | null }[];
        }[]
      ).filter((r) => r.segments.some((s) => s.booking?.externalId === 'dash-1'));
      expect(held).toHaveLength(1);
      expect(held[0].segments[0].kind).toBe('OVERNIGHT');

      const room = held[0].number;
      const cards = await gql(
        `{ rooms(propertyId: "${propertyId}", at: "2026-12-23T00:00:00Z") { number status booking { externalId } } }`,
      );
      expect(cards.data!.rooms).toContainEqual({
        number: room,
        status: 'OVERNIGHT',
        booking: { externalId: 'dash-1' },
      });

      // Errors carry the message and code only, no stack trace.
      const missing = await gql('{ rooms(propertyId: "999999") { number } }');
      expect(missing.errors![0].message).toBe(Message.PROPERTY_NOT_FOUND);
      expect(missing.errors![0].extensions.code).toBe('NOT_FOUND');
      expect(JSON.stringify(missing)).not.toContain('stacktrace');
    } finally {
      stop();
      await client.dispose();
    }
  }, 30000);
});
