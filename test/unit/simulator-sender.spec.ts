import { AddressInfo } from 'node:net';
import { Server, createServer } from 'node:http';
import { BookingProduct, ChannelEvent, ChannelEventType, ChannelMode } from '@app/contracts';
import {
  ChannelView,
  PlannedEvent,
  arrivalTime,
  creationTime,
  dayStartOf,
  elapsedSinceStart,
  remainingPlan,
  sendAll,
} from '@app/simulation';

interface FakeApi {
  server: Server;
  url: string;
  /** "path externalId vN" and the wall-clock ms after `started` when it arrived. */
  received: { line: string; atMs: number }[];
  started: number;
}

/** A fake intake: rejects mode A bookings whose id ends in an odd digit; can fail the first call. */
function fakeApi(failFirst: boolean): Promise<FakeApi> {
  const api = { received: [], started: Date.now() } as unknown as FakeApi;
  let failed = !failFirst;
  api.server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const e = JSON.parse(body) as ChannelEvent;
      if (!failed) {
        failed = true;
        res.writeHead(503).end();
        return;
      }
      api.received.push({
        line: `${req.url} ${e.externalId} v${e.version}`,
        atMs: Date.now() - api.started,
      });
      const reject =
        req.url!.includes('ota-a') &&
        e.type === ChannelEventType.BOOK &&
        /[13579]$/.test(e.externalId);
      res.writeHead(reject ? 409 : 200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ result: reject ? 'REJECTED' : 'ACCEPTED' }));
    });
  });
  return new Promise((resolve) =>
    api.server.listen(0, () => {
      api.url = `http://127.0.0.1:${(api.server.address() as AddressInfo).port}`;
      resolve(api);
    }),
  );
}

const ev = (
  channel: string,
  mode: ChannelMode,
  externalId: string,
  version: number,
  type: ChannelEventType,
  at: number,
  delayMs = 0,
): PlannedEvent => ({
  channel,
  mode,
  at,
  delayMs,
  duplicate: false,
  event: {
    externalId,
    version,
    type,
    occurredAt: new Date(at).toISOString(),
    booking:
      type === ChannelEventType.CANCEL
        ? undefined
        : {
            roomType: 'Standard',
            product: BookingProduct.OVERNIGHT,
            date: '2026-12-07',
            nights: 1,
          },
  },
});

describe('OTA simulator: clock', () => {
  it('compresses the sale moment by speed but keeps the notification delay in real ms', () => {
    const p = ev('ota-b1', ChannelMode.B, 'b-1', 1, ChannelEventType.BOOK, 7200 * 100, 300);
    expect(creationTime(p, 7200)).toBe(100);
    expect(arrivalTime(p, 7200)).toBe(400); // not 100 + 300 / 7200
  });

  it('a resumed run measures from 00:00 UTC of the first day, never negative', () => {
    const HOUR = 3_600_000;
    expect(elapsedSinceStart('2026-12-04', Date.parse('2026-12-04T10:30:00Z'))).toBe(10.5 * HOUR);
    expect(elapsedSinceStart('2026-12-04', Date.parse('2026-12-03T23:00:00Z'))).toBe(0);
  });

  it('a resumed run keeps only the messages the channels have not created yet', () => {
    const plan = [
      ev('ota-a', ChannelMode.A, 'a-1', 1, ChannelEventType.BOOK, 1_000),
      ev('ota-a', ChannelMode.A, 'a-2', 1, ChannelEventType.BOOK, 5_000),
      ev('ota-a', ChannelMode.A, 'a-3', 1, ChannelEventType.BOOK, 9_000),
    ];
    const ids = (left: PlannedEvent[]) => left.map((p) => p.event.externalId);
    expect(ids(remainingPlan(plan, 1, 5_000))).toEqual(['a-2', 'a-3']);
    expect(ids(remainingPlan(plan, 1, 0))).toEqual(['a-1', 'a-2', 'a-3']);
    // At speed 2 the 9 s message is created 4.5 s into the run.
    expect(ids(remainingPlan(plan, 2, 4_000))).toEqual(['a-3']);
    // A horizon cuts what lies further ahead; the next run picks it up.
    expect(ids(remainingPlan(plan, 1, 0, 6_000))).toEqual(['a-1', 'a-2']);
  });

  it('a resumed run starts at the beginning of the current plan day', () => {
    const HOUR = 3_600_000;
    expect(dayStartOf(10.5 * HOUR, 1)).toBe(0);
    expect(dayStartOf(30 * HOUR, 1)).toBe(24 * HOUR);
    // At speed 2 a plan day lasts 12 real hours.
    expect(dayStartOf(30 * HOUR, 2)).toBe(24 * HOUR);
    expect(dayStartOf(11 * HOUR, 2)).toBe(0);
  });
});

describe('OTA simulator: sender', () => {
  it('mode A sells only accepted bookings and stops after a refusal; mode B sells first; 5xx is retried', async () => {
    const api = await fakeApi(true);
    try {
      const plan = [
        ev('ota-a', ChannelMode.A, 'a-2', 1, ChannelEventType.BOOK, 0),
        ev('ota-a', ChannelMode.A, 'a-1', 1, ChannelEventType.BOOK, 10),
        ev('ota-a', ChannelMode.A, 'a-1', 2, ChannelEventType.CANCEL, 200), // a-1 was refused
        ev('ota-b1', ChannelMode.B, 'b-1', 1, ChannelEventType.BOOK, 30),
      ];
      const report = await sendAll(plan, { baseUrl: api.url, speed: 1, retryDelayMs: 10 });

      expect(report.retries).toBe(1);
      expect(report.refused).toBe(1);
      expect(report.sold).toBe(2); // a-2 (accepted) + b-1 (mode B)
      expect(report.byResult).toMatchObject({ ACCEPTED: 2, REJECTED: 1, SKIPPED: 1, ERROR: 0 });
      expect(api.received.some((r) => r.line.includes('a-1 v2'))).toBe(false);
    } finally {
      api.server.close();
    }
  });

  it('a resumed run times messages from its offset, not from the process start', async () => {
    const api = await fakeApi(false);
    try {
      // Planned 2 s into the run; the run resumes 1.9 s in, so it is sent about 100 ms from now.
      const plan = [ev('ota-a', ChannelMode.A, 'a-2', 1, ChannelEventType.BOOK, 2_000)];
      api.started = Date.now();
      await sendAll(plan, { baseUrl: api.url, speed: 1, startOffsetMs: 1_900 });

      expect(api.received).toHaveLength(1);
      expect(api.received[0].atMs).toBeLessThan(1_000);
    } finally {
      api.server.close();
    }
  });

  it('a mode B notice arrives after its real delay, even at a high speed', async () => {
    const api = await fakeApi(false);
    try {
      // Sold at simulated 100 s = 14 ms wall clock at speed 7200; notice 300 ms later.
      const plan = [ev('ota-b1', ChannelMode.B, 'b-1', 1, ChannelEventType.BOOK, 100_000, 300)];
      api.started = Date.now();
      const report = await sendAll(plan, { baseUrl: api.url, speed: 7200 });

      expect(report.sold).toBe(1);
      expect(api.received).toHaveLength(1);
      expect(api.received[0].atMs).toBeGreaterThanOrEqual(300);
    } finally {
      api.server.close();
    }
  });

  it('with sync, a mode B channel does not sell a type its view shows as full', async () => {
    const api = await fakeApi(false);
    try {
      const view = new ChannelView();
      view.apply({
        roomType: 'Standard',
        start: '2026-12-07T11:00:00.000Z',
        end: '2026-12-08T03:30:00.000Z',
        free: 0,
      });
      const plan = [
        ev('ota-b1', ChannelMode.B, 'b-1', 1, ChannelEventType.BOOK, 0),
        ev('ota-b1', ChannelMode.B, 'b-1', 2, ChannelEventType.CANCEL, 20),
      ];
      const report = await sendAll(plan, { baseUrl: api.url, speed: 1, views: () => view });
      expect(report).toMatchObject({ sold: 0, closedByView: 1, sent: 0 });
      expect(report.byResult.SKIPPED).toBe(2); // the CANCEL of a booking never sold is not sent
      expect(api.received).toHaveLength(0);
    } finally {
      api.server.close();
    }
  });

  it('a channel whose events are dropped still sells and lists mode B bookings, but sends nothing', async () => {
    const api = await fakeApi(false);
    try {
      const plan = [
        ev('ota-b1', ChannelMode.B, 'b-1', 1, ChannelEventType.BOOK, 0),
        ev('ota-b2', ChannelMode.B, 'b-2', 1, ChannelEventType.BOOK, 0),
      ];
      const sold: string[] = [];
      const report = await sendAll(plan, {
        baseUrl: api.url,
        speed: 1,
        dropEventsOf: new Set(['ota-b1']),
        onSold: (channel, id) => sold.push(`${channel}/${id}`),
      });
      expect(sold).toEqual(['ota-b1/b-1', 'ota-b2/b-2']);
      expect(api.received.map((r) => r.line)).toEqual(['/channels/ota-b2/events b-2 v1']);
      expect(report.byResult.SKIPPED).toBe(1);
    } finally {
      api.server.close();
    }
  });

  it('gives up after the retries when the API cannot be reached; mode B still counts as sold', async () => {
    const plan = [ev('ota-b1', ChannelMode.B, 'b-1', 1, ChannelEventType.BOOK, 0)];
    const report = await sendAll(plan, {
      baseUrl: 'http://127.0.0.1:9',
      speed: 1,
      retryDelayMs: 1,
    });
    expect(report.byResult.ERROR).toBe(1);
    expect(report.retries).toBe(3);
    expect(report.sold).toBe(1);
  });
});
