import { Test, TestingModule } from '@nestjs/testing';
import { Pool } from 'pg';
import { BookingModule, EventProcessorService, EventResult } from '@app/booking';
import { AppConfigModule } from '@app/config';
import { BookingProduct, ChannelEvent, ChannelEventType } from '@app/contracts';
import { HoldReason, InventoryService } from '@app/inventory';
import { SmallMotel, openTestDb, resetDb, seedSmallMotel } from './fixtures';

describe('Event processor: bookings, versions, rooms (real PostgreSQL)', () => {
  let pool: Pool;
  let moduleRef: TestingModule;
  let processor: EventProcessorService;
  let inventory: InventoryService;
  let motel: SmallMotel;
  let channelA: string;
  let channelB: string;

  beforeAll(async () => {
    pool = await openTestDb();
    moduleRef = await Test.createTestingModule({
      imports: [AppConfigModule.forRoot(), BookingModule],
    }).compile();
    moduleRef.useLogger(false);
    await moduleRef.init();
    processor = moduleRef.get(EventProcessorService);
    inventory = moduleRef.get(InventoryService);
  });

  beforeEach(async () => {
    await resetDb(pool);
    motel = await seedSmallMotel(pool);
    const channel = async (code: string, mode: string) =>
      (
        await pool.query<{ id: string }>(
          'INSERT INTO channel (property_id, code, mode) VALUES ($1, $2, $3) RETURNING id',
          [motel.propertyId, code, mode],
        )
      ).rows[0].id;
    channelA = await channel('chan-a', 'A');
    channelB = await channel('chan-b', 'B');
  });

  afterAll(async () => {
    await moduleRef.close();
    await pool.end();
  });

  const night = {
    roomType: 'Standard',
    product: BookingProduct.OVERNIGHT,
    date: '2026-12-07',
    nights: 1,
  };
  const { BOOK, MODIFY, CANCEL } = ChannelEventType;

  /** Stores an event like the API does and processes it like the worker does. */
  async function send(channelId: string, e: Omit<ChannelEvent, 'occurredAt'>) {
    const event = { ...e, occurredAt: '2026-12-07T00:00:00Z' };
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO channel_event (channel_id, external_id, version, type, payload)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [channelId, e.externalId, e.version, e.type, event],
    );
    const outcome = await processor.process(rows[0].id);
    return { id: rows[0].id, result: outcome.result, pushIds: outcome.pushIds };
  }

  async function roomOf(externalId: string): Promise<string | null> {
    const { rows } = await pool.query<{ number: string }>(
      `SELECT r.number FROM channel_booking b
         JOIN stay s ON s.channel_booking_id = b.id
         JOIN assignment a ON a.stay_id = s.id AND a.active
         JOIN room r ON r.id = a.room_id
        WHERE b.external_id = $1`,
      [externalId],
    );
    return rows[0]?.number ?? null;
  }

  async function bookingOf(externalId: string) {
    const { rows } = await pool.query<{ version: number; status: string }>(
      'SELECT version, status FROM channel_booking WHERE external_id = $1',
      [externalId],
    );
    return rows[0];
  }

  async function fillStandard() {
    const r = await inventory.resolveRange(motel.overnightId, { date: '2026-12-07' });
    for (const roomId of motel.standardRooms) {
      await inventory.hold({ roomId, ...r, reason: HoldReason.STOP_SELL });
    }
  }

  const count = async (sql: string) =>
    (await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${sql}`)).rows[0].n;

  it('BOOK assigns the first free room in the owner order', async () => {
    const x1 = await send(channelB, { externalId: 'x1', version: 1, type: BOOK, booking: night });
    const x2 = await send(channelB, { externalId: 'x2', version: 1, type: BOOK, booking: night });
    expect([x1.result, x2.result]).toEqual([EventResult.ASSIGNED, EventResult.ASSIGNED]);
    expect([await roomOf('x1'), await roomOf('x2')]).toEqual(['201', '202']);
  });

  it('MODIFY keeps the same room when it is still free', async () => {
    await send(channelB, { externalId: 'x2', version: 1, type: BOOK, booking: night });
    await send(channelB, { externalId: 'x1', version: 1, type: BOOK, booking: night });
    expect(await roomOf('x1')).toBe('202');
    await send(channelB, {
      externalId: 'x1',
      version: 2,
      type: MODIFY,
      booking: { ...night, nights: 2 },
    });
    expect(await roomOf('x1')).toBe('202');
    expect(await bookingOf('x1')).toEqual({ version: 2, status: 'ACTIVE' });
  });

  it('an older version arriving late is STALE and changes nothing', async () => {
    await send(channelB, {
      externalId: 'x1',
      version: 2,
      type: MODIFY,
      booking: { ...night, nights: 2 },
    });
    const late = await send(channelB, { externalId: 'x1', version: 1, type: BOOK, booking: night });
    expect(late.result).toBe(EventResult.STALE);
    const { rows } = await pool.query('SELECT upper(range) - lower(range) AS len FROM stay');
    expect(rows).toHaveLength(1);
    expect(rows[0].len.days).toBe(1); // 2 nights: 20:00 → +2 days 12:00 = 1 day 16 hours
  });

  it('CANCEL frees the room', async () => {
    await send(channelB, { externalId: 'x1', version: 1, type: BOOK, booking: night });
    const cancel = await send(channelB, { externalId: 'x1', version: 2, type: CANCEL });
    expect(cancel.result).toBe(EventResult.CANCELLED);
    expect(await roomOf('x1')).toBeNull();
    const x2 = await send(channelB, { externalId: 'x2', version: 1, type: BOOK, booking: night });
    expect(x2.result).toBe(EventResult.ASSIGNED);
    expect(await roomOf('x2')).toBe('201');
  });

  it('CANCEL before BOOK leaves a tombstone: the late BOOK is STALE and holds no room', async () => {
    await send(channelB, { externalId: 'x1', version: 2, type: CANCEL });
    expect(await bookingOf('x1')).toEqual({ version: 2, status: 'CANCELLED' });
    const late = await send(channelB, { externalId: 'x1', version: 1, type: BOOK, booking: night });
    expect(late.result).toBe(EventResult.STALE);
    expect(await roomOf('x1')).toBeNull();
  });

  it('mode A: no room → REJECTED, the booking is marked refused and keeps no stay', async () => {
    await fillStandard();
    const a1 = await send(channelA, { externalId: 'a1', version: 1, type: BOOK, booking: night });
    expect(a1.result).toBe(EventResult.REJECTED);
    expect(await bookingOf('a1')).toEqual({ version: 1, status: 'REJECTED' });
    expect(await count('stay')).toBe(0);
  });

  it('mode B: no room → UNASSIGNED, the stay is kept (the guest already has a confirmation)', async () => {
    await fillStandard();
    const b1 = await send(channelB, { externalId: 'b1', version: 1, type: BOOK, booking: night });
    expect(b1.result).toBe(EventResult.UNASSIGNED);
    expect(await bookingOf('b1')).toEqual({ version: 1, status: 'ACTIVE' });
    expect(await roomOf('b1')).toBeNull();
    expect(await count('stay')).toBe(1);
  });

  it('an unknown room type or a time outside the product is INVALID', async () => {
    const villa = await send(channelB, {
      externalId: 'x1',
      version: 1,
      type: BOOK,
      booking: { ...night, roomType: 'Villa' },
    });
    const late = await send(channelB, {
      externalId: 'x2',
      version: 1,
      type: BOOK,
      booking: {
        roomType: 'Standard',
        product: BookingProduct.HOURLY,
        date: '2026-12-07',
        startTime: '23:00',
      },
    });
    expect([villa.result, late.result]).toEqual([EventResult.INVALID, EventResult.INVALID]);
  });

  it('processing the same event twice (a retried job) returns the stored result', async () => {
    const first = await send(channelB, {
      externalId: 'x1',
      version: 1,
      type: BOOK,
      booking: night,
    });
    expect(await processor.process(first.id)).toEqual({
      result: EventResult.ASSIGNED,
      pushIds: [], // the first run already wrote the updates
    });
    expect(await count('assignment WHERE active')).toBe(1);
  });

  describe('inventory updates (outbox)', () => {
    beforeEach(async () => {
      await pool.query("UPDATE channel SET push_url = 'http://127.0.0.1:9/' || code");
    });

    const pushes = async () =>
      (
        await pool.query<{ channel: string; free: number; start: Date }>(
          `SELECT c.code AS channel, p.free, lower(p.range) AS start
             FROM inventory_push p JOIN channel c ON c.id = p.channel_id
            ORDER BY p.id`,
        )
      ).rows;

    it('BOOK writes one update per channel with a push URL, in the same transaction', async () => {
      const x1 = await send(channelB, { externalId: 'x1', version: 1, type: BOOK, booking: night });
      expect(x1.pushIds).toHaveLength(3); // chan-a, chan-b and the fixture's 'test' channel
      // 3 Standard rooms, one now taken; the selling channel is told too.
      expect((await pushes()).map((p) => [p.channel, p.free])).toEqual([
        ['test', 2],
        ['chan-a', 2],
        ['chan-b', 2],
      ]);
    });

    it('MODIFY to another date announces both ranges: the freed one and the new one', async () => {
      await send(channelB, { externalId: 'x1', version: 1, type: BOOK, booking: night });
      const modify = await send(channelB, {
        externalId: 'x1',
        version: 2,
        type: MODIFY,
        booking: { ...night, date: '2026-12-09' },
      });
      expect(modify.pushIds).toHaveLength(6);
      const latest = (await pushes()).slice(3);
      expect(latest.filter((p) => p.free === 3)).toHaveLength(3); // 12-07 is free again
      expect(latest.filter((p) => p.free === 2)).toHaveLength(3); // 12-09 has one taken
    });

    it('an event that changes nothing (STALE) writes no updates', async () => {
      await send(channelB, { externalId: 'x1', version: 2, type: CANCEL });
      const late = await send(channelB, {
        externalId: 'x1',
        version: 1,
        type: BOOK,
        booking: night,
      });
      expect(late.pushIds).toEqual([]);
    });
  });
});
