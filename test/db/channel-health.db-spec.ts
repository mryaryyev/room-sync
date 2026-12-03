import { Test, TestingModule } from '@nestjs/testing';
import { Server, createServer } from 'node:http';
import { AddressInfo } from 'node:net';
import { Pool } from 'pg';
import { ChannelAlertKind, ChannelHealthModule, ChannelHealthService } from '@app/channel-health';
import { AppConfigModule } from '@app/config';
import { SmallMotel, openTestDb, resetDb, seedSmallMotel } from './fixtures';

/** Local time at the test property (Asia/Seoul). */
const kst = (date: string, time: string) => new Date(`${date}T${time}:00+09:00`);
const MINUTE = 60_000;

describe('Channel health: silence and failing inventory updates (real PostgreSQL)', () => {
  let pool: Pool;
  let moduleRef: TestingModule;
  let health: ChannelHealthService;
  let motel: SmallMotel;
  let channelId: string;
  let n = 0;

  beforeAll(async () => {
    pool = await openTestDb();
    moduleRef = await Test.createTestingModule({
      imports: [AppConfigModule.forRoot(), ChannelHealthModule],
    }).compile();
    moduleRef.useLogger(false);
    await moduleRef.init();
    health = moduleRef.get(ChannelHealthService);
  });

  beforeEach(async () => {
    await resetDb(pool);
    motel = await seedSmallMotel(pool);
    channelId = (await pool.query<{ id: string }>("SELECT id FROM channel WHERE code = 'test'"))
      .rows[0].id;
  });

  afterAll(async () => {
    await moduleRef.close();
    await pool.end();
  });

  /** One stored event that arrived at the given moment. */
  async function arrived(at: Date, channel = channelId, externalId?: string): Promise<string> {
    n += 1;
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO channel_event (channel_id, external_id, version, type, payload, received_at)
       VALUES ($1, $2, 1, 'CANCEL', '{}', $3) RETURNING id`,
      [channel, externalId ?? `h-${n}`, at],
    );
    return rows[0].id;
  }

  /** Events every 10 minutes from 10:00 to 22:00 local time on each day; `until` cuts the last day. */
  async function trafficEveryTenMinutes(days: string[], until?: Date): Promise<void> {
    for (const day of days) {
      for (
        let t = kst(day, '10:00').getTime();
        t <= kst(day, '22:00').getTime();
        t += 10 * MINUTE
      ) {
        if (until && t > until.getTime()) {
          return;
        }
        await arrived(new Date(t));
      }
    }
  }

  const alerts = async () =>
    (
      await pool.query<{ kind: string; open: boolean; detail: string }>(
        'SELECT kind, resolved_at IS NULL AS open, detail FROM channel_alert ORDER BY id',
      )
    ).rows;

  const week = ['2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29', '2026-11-30'];

  it('a channel quiet for longer than usual at that hour gets a SILENT alert, once; an event resolves it', async () => {
    await trafficEveryTenMinutes([...week, '2026-12-01'], kst('2026-12-01', '14:00'));

    // Usually an event every 10 min in the afternoon: threshold max(30 min, 3 × 10 min).
    const first = await health.check(kst('2026-12-01', '15:00'));
    expect(first.opened).toEqual([
      {
        code: 'test',
        kind: ChannelAlertKind.SILENT,
        detail: 'no event for 60 min (usual at this hour: up to 30 min)',
      },
    ]);
    expect((await health.check(kst('2026-12-01', '15:05'))).opened).toEqual([]);

    await arrived(kst('2026-12-01', '15:06'));
    const back = await health.check(kst('2026-12-01', '15:07'));
    expect(back.resolved).toEqual([{ code: 'test', kind: ChannelAlertKind.SILENT }]);
    expect(await alerts()).toEqual([
      {
        kind: 'SILENT',
        open: false,
        detail: 'no event for 60 min (usual at this hour: up to 30 min)',
      },
    ]);
  });

  it('a quiet night is compared with other nights: no alert', async () => {
    await trafficEveryTenMinutes([...week, '2026-12-01']);
    // Last event 22:00, now 08:00: 10 h quiet, but every night is 12 h quiet.
    const night = await health.check(kst('2026-12-02', '08:00'));
    expect(night.opened).toEqual([]);
    // The same 10 h in the afternoon would be an alert (afternoon gaps are 10 min).
    await trafficEveryTenMinutes(['2026-12-02'], kst('2026-12-02', '12:00'));
    expect((await health.check(kst('2026-12-02', '22:00'))).opened).toHaveLength(1);
  });

  it('little history: the minimum silence applies; a channel that never sent anything is not judged', async () => {
    await pool.query(
      "INSERT INTO channel (property_id, code, mode) VALUES ($1, 'quiet-new', 'B')",
      [motel.propertyId],
    );
    await arrived(kst('2026-12-01', '10:00'));
    await arrived(kst('2026-12-01', '10:05'));
    expect((await health.check(kst('2026-12-01', '10:30'))).opened).toEqual([]);
    const late = await health.check(kst('2026-12-01', '10:40'));
    expect(late.opened.map((o) => o.code)).toEqual(['test']);
  });

  describe('probes', () => {
    let server: Server;
    let url: string;
    /** What the channel's booking list answers next. */
    let answer: { status: number; body: string };

    beforeAll(async () => {
      server = createServer((_req, res) => {
        res.writeHead(answer.status, { 'content-type': 'application/json' });
        res.end(answer.body);
      });
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/channels/test/bookings`;
    });

    afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

    beforeEach(async () => {
      await pool.query('UPDATE channel SET probe_url = $1 WHERE id = $2', [url, channelId]);
    });

    const healthy = { status: 200, body: JSON.stringify({ bookings: [] }) };

    it('a quiet channel that answers its booking list (even empty) gets no alert', async () => {
      await trafficEveryTenMinutes([...week, '2026-12-01'], kst('2026-12-01', '14:00'));
      answer = healthy;
      expect(await health.probe(kst('2026-12-01', '15:00'))).toEqual([
        { code: 'test', ok: true, missing: [] },
      ]);
      // 60 min quiet in a busy afternoon: SILENT without a probe (first test), nothing with one.
      expect(await health.check(kst('2026-12-01', '15:00'))).toEqual({ opened: [], resolved: [] });
      const [test] = await health.overview();
      expect(test.lastProbeOkAt).toEqual(kst('2026-12-01', '15:00'));
    });

    it('3 failed probes in a row → UNREACHABLE once; an answer resolves it', async () => {
      answer = healthy;
      await health.probe(kst('2026-12-01', '10:00'));
      // A server error, then answers that are not a booking list: all count as failures.
      const failures = [
        { status: 500, body: '{}' },
        { status: 200, body: '<html>login</html>' },
        { status: 200, body: JSON.stringify({ items: [] }) },
      ];
      for (const [i, f] of failures.entries()) {
        answer = f;
        expect(await health.probe(kst('2026-12-01', `10:0${i + 1}`))).toEqual([
          { code: 'test', ok: false, missing: [] },
        ]);
        const opened = (await health.check(kst('2026-12-01', `10:0${i + 1}`))).opened;
        expect(opened).toEqual(
          i < 2
            ? []
            : [
                {
                  code: 'test',
                  kind: ChannelAlertKind.UNREACHABLE,
                  detail: `3 probes in a row failed (last answer ${kst('2026-12-01', '10:00').toISOString()})`,
                },
              ],
        );
      }
      answer = { status: 500, body: '{}' };
      await health.probe(kst('2026-12-01', '10:04'));
      expect((await health.check(kst('2026-12-01', '10:04'))).opened).toEqual([]);

      answer = healthy;
      await health.probe(kst('2026-12-01', '10:05'));
      expect((await health.check(kst('2026-12-01', '10:05'))).resolved).toEqual([
        { code: 'test', kind: ChannelAlertKind.UNREACHABLE },
      ]);
      expect(await alerts()).toEqual([
        expect.objectContaining({ kind: 'UNREACHABLE', open: false }),
      ]);
    });

    it('reconciliation: a listed booking sold over 10 min ago that never reached us → MISSED_BOOKINGS; its late arrival resolves it', async () => {
      await arrived(kst('2026-12-01', '09:00'), channelId, 'got-1');
      const list = (...entries: [string, string][]) => ({
        status: 200,
        body: JSON.stringify({
          bookings: entries.map(([externalId, time]) => ({
            externalId,
            soldAt: kst('2026-12-01', time).toISOString(),
          })),
        }),
      });
      // At 10:00: one booking reached us, one never did (sold 09:30), one was sold 2 min ago.
      answer = list(['just-sold', '09:58'], ['lost-1', '09:30'], ['got-1', '09:00']);
      expect(await health.probe(kst('2026-12-01', '10:00'))).toEqual([
        { code: 'test', ok: true, missing: ['lost-1'] },
      ]);
      expect((await health.check(kst('2026-12-01', '10:00'))).opened).toEqual([
        {
          code: 'test',
          kind: ChannelAlertKind.MISSED_BOOKINGS,
          detail: '1 listed bookings sold over 10 min ago never reached us (lost-1)',
        },
      ]);
      expect((await health.overview())[0].missingBookings).toEqual(['lost-1']);

      // A failed probe keeps what we know; the alert stays open.
      answer = { status: 500, body: '{}' };
      await health.probe(kst('2026-12-01', '10:05'));
      expect(await health.check(kst('2026-12-01', '10:05'))).toEqual({ opened: [], resolved: [] });

      // The lost booking arrives late; the next answer has nothing missing.
      await arrived(kst('2026-12-01', '10:09'), channelId, 'lost-1');
      answer = list(['lost-1', '09:30'], ['got-1', '09:00']);
      await health.probe(kst('2026-12-01', '10:10'));
      expect((await health.check(kst('2026-12-01', '10:10'))).resolved).toEqual([
        { code: 'test', kind: ChannelAlertKind.MISSED_BOOKINGS },
      ]);
    });

    it('a booking list with entries that are not bookings is a failed probe', async () => {
      answer = { status: 200, body: JSON.stringify({ bookings: ['b-1'] }) };
      expect(await health.probe()).toEqual([{ code: 'test', ok: false, missing: [] }]);
    });
  });

  describe('inventory updates', () => {
    let eventId: string;
    let second: string;

    beforeEach(async () => {
      eventId = await arrived(new Date());
      second = (
        await pool.query<{ id: string }>(
          "INSERT INTO channel (property_id, code, mode, push_url) VALUES ($1, 'other', 'A', 'http://x') RETURNING id",
          [motel.propertyId],
        )
      ).rows[0].id;
    });

    /** A finished (or pending) update: delivered, or failed after `attempts` attempts. */
    async function push(channel: string, outcome: 'delivered' | 'failed' | 'pending') {
      await pool.query(
        `INSERT INTO inventory_push (channel_id, room_type_id, range, free, event_id, attempts, delivered_at)
         VALUES ($1, $2, tstzrange('2026-12-07', '2026-12-08'), 1, $3, $4, $5)`,
        [
          channel,
          motel.standardId,
          eventId,
          outcome === 'failed' ? 5 : 1,
          outcome === 'delivered' ? new Date() : null,
        ],
      );
    }

    it('3 failed updates in a row → PUSH_FAILING; a later delivered one resolves it', async () => {
      await push(channelId, 'delivered');
      await push(channelId, 'failed');
      await push(channelId, 'failed');
      await push(channelId, 'failed');
      await push(channelId, 'pending'); // still retrying: not counted
      await push(second, 'failed');
      await push(second, 'failed'); // only 2: no alert

      const opened = await health.check();
      expect(opened.opened).toEqual([
        {
          code: 'test',
          kind: ChannelAlertKind.PUSH_FAILING,
          detail: 'last 3 inventory updates failed after 5 attempts each',
        },
      ]);

      const overview = await health.overview();
      const test = overview.find((c) => c.code === 'test');
      expect(test).toMatchObject({ ok: false, mode: 'B', lastDeliveredAt: expect.any(Date) });
      expect(test?.alerts.map((a) => a.kind)).toEqual([ChannelAlertKind.PUSH_FAILING]);
      expect(overview.find((c) => c.code === 'other')).toMatchObject({ ok: true, alerts: [] });

      await push(channelId, 'delivered');
      expect((await health.check()).resolved).toEqual([
        { code: 'test', kind: ChannelAlertKind.PUSH_FAILING },
      ]);
      expect((await health.overview()).every((c) => c.ok)).toBe(true);
    });
  });
});
