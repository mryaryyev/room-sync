import { Test, TestingModule } from '@nestjs/testing';
import { Pool } from 'pg';
import { AppConfigModule } from '@app/config';
import {
  InvalidTimeRangeError,
  InventorySignalService,
  PropertyNotFoundError,
  ReadModelModule,
  ReadModelService,
  RoomStatus,
  SegmentKind,
} from '@app/read-model';
import { SmallMotel, openTestDb, resetDb, seedSmallMotel } from './fixtures';

/** Local time at the test property (Asia/Seoul). */
const kst = (date: string, time: string) => new Date(`${date}T${time}:00+09:00`);

describe('Read model: room cards, timeline, conflicts, change signal (real PostgreSQL + Redis)', () => {
  let pool: Pool;
  let moduleRef: TestingModule;
  let readModel: ReadModelService;
  let signal: InventorySignalService;
  let motel: SmallMotel;
  let channelId: string;
  let n = 0;

  beforeAll(async () => {
    pool = await openTestDb();
    moduleRef = await Test.createTestingModule({
      imports: [AppConfigModule.forRoot(), ReadModelModule],
    }).compile();
    moduleRef.useLogger(false);
    await moduleRef.init();
    readModel = moduleRef.get(ReadModelService);
    signal = moduleRef.get(InventorySignalService);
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

  const one = async (sql: string, params: unknown[]): Promise<string> =>
    (await pool.query<{ id: string }>(sql, params)).rows[0].id;

  /** A booked stay held in `roomId`: guest from start to end, plus the buffer. */
  async function stay(
    roomId: string,
    product: 'overnight' | 'hourly',
    start: Date,
    end: Date,
    opts: { buffer?: number; reason?: 'ASSIGNED' | 'UPGRADE'; typeId?: string } = {},
  ): Promise<{ stayId: string; externalId: string }> {
    n += 1;
    const externalId = `r-${n}`;
    const buffer = opts.buffer ?? 30;
    const bookingId = await one(
      `INSERT INTO channel_booking (channel_id, external_id, version, status)
       VALUES ($1, $2, 1, 'ACTIVE') RETURNING id`,
      [channelId, externalId],
    );
    const stayId = await one(
      `INSERT INTO stay (channel_booking_id, product_id, room_type_id, range, buffer_minutes)
       VALUES ($1, $2, $3, tstzrange($4, $5), $6) RETURNING id`,
      [
        bookingId,
        product === 'overnight' ? motel.overnightId : motel.hourlyId,
        opts.typeId ?? motel.standardId,
        start,
        end,
        buffer,
      ],
    );
    if (roomId) {
      await pool.query(
        `INSERT INTO assignment (room_id, kind, stay_id, occupied, reason)
         VALUES ($1, 'STAY', $2, tstzrange($3, $4::timestamptz + make_interval(mins => $5)), $6)`,
        [roomId, stayId, start, end, buffer, opts.reason ?? 'ASSIGNED'],
      );
    }
    return { stayId, externalId };
  }

  async function block(roomId: string, reason: string, start: Date, end: Date): Promise<void> {
    await pool.query(
      `INSERT INTO assignment (room_id, kind, occupied, reason)
       VALUES ($1, 'BLOCK', tstzrange($2, $3), $4)`,
      [roomId, start, end, reason],
    );
  }

  /** 201 overnight tonight, 202 hourly this afternoon, 203 free until tomorrow night, 301 in maintenance. */
  async function busyDay() {
    const [s201, s202, s203] = motel.standardRooms;
    const overnight = await stay(
      s201,
      'overnight',
      kst('2026-12-07', '20:00'),
      kst('2026-12-08', '12:00'),
    );
    const hourly = await stay(
      s202,
      'hourly',
      kst('2026-12-07', '14:00'),
      kst('2026-12-07', '18:00'),
    );
    await stay(s203, 'overnight', kst('2026-12-08', '20:00'), kst('2026-12-09', '12:00'));
    await block(
      motel.deluxeRooms[0],
      'MAINTENANCE',
      kst('2026-12-07', '00:00'),
      kst('2026-12-09', '00:00'),
    );
    // A released hold never shows.
    await pool.query(
      `INSERT INTO assignment (room_id, kind, occupied, reason, active)
       VALUES ($1, 'BLOCK', tstzrange($2, $3), 'STOP_SELL', false)`,
      [motel.deluxeRooms[1], kst('2026-12-07', '00:00'), kst('2026-12-09', '00:00')],
    );
    return { overnight, hourly };
  }

  const cards = async (at: Date) =>
    (await readModel.rooms(motel.propertyId, at)).map((c) => [
      c.number,
      c.status,
      c.until?.toISOString() ?? null,
      c.booking?.externalId ?? null,
    ]);

  it('room cards: guest, cleaning buffer, maintenance and free rooms at a given moment', async () => {
    const { overnight, hourly } = await busyDay();
    const iso = (d: string, t: string) => kst(d, t).toISOString();

    expect(await cards(kst('2026-12-07', '15:00'))).toEqual([
      ['201', RoomStatus.FOR_SALE, null, null],
      ['202', RoomStatus.HOURLY, iso('2026-12-07', '18:00'), hourly.externalId],
      ['203', RoomStatus.FOR_SALE, null, null],
      ['301', RoomStatus.MAINTENANCE, iso('2026-12-09', '00:00'), null],
      ['302', RoomStatus.FOR_SALE, null, null],
    ]);
    // The guest left at 18:00; the 30-minute buffer runs until 18:30.
    expect((await cards(kst('2026-12-07', '18:10')))[1]).toEqual([
      '202',
      RoomStatus.CLEANING,
      iso('2026-12-07', '18:30'),
      hourly.externalId,
    ]);
    expect((await cards(kst('2026-12-07', '18:30')))[1][1]).toBe(RoomStatus.FOR_SALE);
    expect((await cards(kst('2026-12-07', '21:00')))[0]).toEqual([
      '201',
      RoomStatus.OVERNIGHT,
      iso('2026-12-08', '12:00'),
      overnight.externalId,
    ]);

    const at15 = await readModel.rooms(motel.propertyId, kst('2026-12-07', '15:00'));
    expect(at15[0].nextStartAt).toEqual(kst('2026-12-07', '20:00'));
    expect(at15[2].nextStartAt).toEqual(kst('2026-12-08', '20:00'));
    expect(at15[4].nextStartAt).toBeNull();
  });

  it('timeline: every room with its holds in the range, buffer and upgrade shown', async () => {
    await busyDay();
    await stay(
      motel.deluxeRooms[1],
      'hourly',
      kst('2026-12-07', '10:00'),
      kst('2026-12-07', '14:00'),
      {
        reason: 'UPGRADE',
      },
    );
    const rows = await readModel.timeline(
      motel.propertyId,
      kst('2026-12-07', '00:00'),
      kst('2026-12-08', '00:00'),
    );
    expect(rows.map((r) => [r.number, r.roomType, r.segments.map((s) => s.kind)])).toEqual([
      ['201', 'Standard', [SegmentKind.OVERNIGHT]],
      ['202', 'Standard', [SegmentKind.HOURLY]],
      ['203', 'Standard', []], // its stay starts tomorrow night
      ['301', 'Deluxe', [SegmentKind.MAINTENANCE]],
      ['302', 'Deluxe', [SegmentKind.HOURLY]],
    ]);
    expect(rows[1].segments[0]).toMatchObject({
      start: kst('2026-12-07', '14:00'),
      end: kst('2026-12-07', '18:00'),
      occupiedEnd: kst('2026-12-07', '18:30'),
      upgraded: false,
      booking: { channel: 'test' },
    });
    expect(rows[3].segments[0]).toMatchObject({ booking: null, end: kst('2026-12-09', '00:00') });
    expect(rows[4].segments[0].upgraded).toBe(true);
  });

  it('bad input: unknown or malformed property, empty or too long range', async () => {
    await expect(readModel.rooms('999999')).rejects.toBeInstanceOf(PropertyNotFoundError);
    await expect(readModel.rooms('abc')).rejects.toBeInstanceOf(PropertyNotFoundError);
    const day = kst('2026-12-07', '00:00');
    await expect(readModel.timeline(motel.propertyId, day, day)).rejects.toBeInstanceOf(
      InvalidTimeRangeError,
    );
    await expect(
      readModel.timeline(motel.propertyId, day, kst('2027-01-08', '00:00')),
    ).rejects.toBeInstanceOf(InvalidTimeRangeError);
  });

  it('conflicts: newest first, open or resolved, limited', async () => {
    const lost = await stay(
      '',
      'overnight',
      kst('2026-12-10', '20:00'),
      kst('2026-12-11', '12:00'),
    );
    const found = await stay(
      '',
      'overnight',
      kst('2026-12-11', '20:00'),
      kst('2026-12-12', '12:00'),
    );
    await pool.query(
      `INSERT INTO conflict (stay_id, reason, detected_at, resolved_at, resolution)
       VALUES ($1, 'NO_ROOM', '2026-12-01T10:00Z', '2026-12-01T11:00Z', 'ASSIGNED'),
              ($2, 'NO_ROOM', '2026-12-01T12:00Z', NULL, NULL)`,
      [found.stayId, lost.stayId],
    );
    const all = await readModel.conflicts(motel.propertyId);
    expect(all.map((c) => [c.booking.externalId, c.resolution])).toEqual([
      [lost.externalId, null],
      [found.externalId, 'ASSIGNED'],
    ]);
    expect(all[0]).toMatchObject({ roomType: 'Standard', product: 'OVERNIGHT', reason: 'NO_ROOM' });
    expect((await readModel.conflicts(motel.propertyId, true)).map((c) => c.id)).toEqual([
      all[0].id,
    ]);
    expect((await readModel.conflicts(motel.propertyId, false)).map((c) => c.id)).toEqual([
      all[1].id,
    ]);
    expect(await readModel.conflicts(motel.propertyId, null, 1)).toHaveLength(1);
  });

  it('change signal: a subscriber gets its own property only; returning the iterator stops it at once', async () => {
    const changes = await signal.changes(motel.propertyId);
    const first = changes.next();
    await signal.publish('other-property');
    await signal.publish(motel.propertyId, new Date('2026-12-07T06:00:00Z'));
    expect(await first).toEqual({
      done: false,
      value: { propertyId: motel.propertyId, changedAt: new Date('2026-12-07T06:00:00Z') },
    });
    const pending = changes.next();
    await changes.return!();
    expect(await pending).toEqual({ done: true, value: undefined });
  });
});
