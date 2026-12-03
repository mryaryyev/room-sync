import { Test, TestingModule } from '@nestjs/testing';
import { Pool } from 'pg';
import { AppConfigModule } from '@app/config';
import { runMigrations } from '@app/database';
import {
  HoldReason,
  InventoryModule,
  InventoryService,
  ProductNotFoundError,
  RoomUnavailableError,
} from '@app/inventory';
import { SmallMotel, openTestDb, resetDb, seedSmallMotel } from './fixtures';

describe('Time-range inventory (real PostgreSQL)', () => {
  let pool: Pool;
  let moduleRef: TestingModule;
  let inventory: InventoryService;
  let motel: SmallMotel;

  beforeAll(async () => {
    pool = await openTestDb();
    // The service comes from the real module: checks the wiring too.
    moduleRef = await Test.createTestingModule({
      imports: [AppConfigModule.forRoot(), InventoryModule],
    }).compile();
    moduleRef.useLogger(false);
    await moduleRef.init();
    inventory = moduleRef.get(InventoryService);
  });

  beforeEach(async () => {
    await resetDb(pool);
    motel = await seedSmallMotel(pool);
  });

  afterAll(async () => {
    await moduleRef.close();
    await pool.end();
  });

  const hourly = (date: string, startTime: string) =>
    inventory.resolveRange(motel.hourlyId, { date, startTime });
  const overnight = (date: string, nights = 1) =>
    inventory.resolveRange(motel.overnightId, { date, nights });

  it('an unknown product is a domain error, not a crash', async () => {
    await expect(inventory.resolveRange('999999', { date: '2026-12-03' })).rejects.toBeInstanceOf(
      ProductNotFoundError,
    );
  });

  it('resolves local times in the property time zone (KST = UTC+9)', async () => {
    expect(await hourly('2026-12-03', '10:00')).toEqual({
      start: '2026-12-03T01:00:00.000Z',
      end: '2026-12-03T05:00:00.000Z',
      occupiedEnd: '2026-12-03T05:30:00.000Z',
    });
    expect(await overnight('2026-12-03')).toEqual({
      start: '2026-12-03T11:00:00.000Z',
      end: '2026-12-04T03:00:00.000Z',
      occupiedEnd: '2026-12-04T03:30:00.000Z',
    });
  });

  it('sells the same room as 대실 in the day and 숙박 at night', async () => {
    const room = motel.standardRooms[0];
    const day = await hourly('2026-12-03', '10:00'); // 10:00–14:00, cleaning until 14:30
    const night = await overnight('2026-12-03'); // 20:00–next day 12:00
    await inventory.hold({
      roomId: room,
      ...day,
      reason: HoldReason.ASSIGNED,
      stayId: await motel.newStay(),
    });
    await expect(
      inventory.hold({
        roomId: room,
        ...night,
        reason: HoldReason.ASSIGNED,
        stayId: await motel.newStay(),
      }),
    ).resolves.toBeDefined();
  });

  it('the cleaning buffer blocks the next guest', async () => {
    const room = motel.standardRooms[0];
    await inventory.hold({
      roomId: room,
      ...(await hourly('2026-12-03', '10:00')),
      reason: HoldReason.ASSIGNED,
      stayId: await motel.newStay(),
    });

    // 14:00 start: inside the 14:00–14:30 cleaning buffer.
    await expect(
      inventory.hold({
        roomId: room,
        ...(await hourly('2026-12-03', '14:00')),
        reason: HoldReason.ASSIGNED,
        stayId: await motel.newStay(),
      }),
    ).rejects.toBeInstanceOf(RoomUnavailableError);

    // 14:30 start: half-open ranges, the buffer ends exactly when this starts.
    await expect(
      inventory.hold({
        roomId: room,
        ...(await hourly('2026-12-03', '14:30')),
        reason: HoldReason.ASSIGNED,
        stayId: await motel.newStay(),
      }),
    ).resolves.toBeDefined();
  });

  it('a maintenance block makes the room unavailable', async () => {
    const room = motel.standardRooms[0];
    const night = await overnight('2026-12-03');
    await inventory.hold({ roomId: room, ...night, reason: HoldReason.MAINTENANCE });
    await expect(
      inventory.hold({
        roomId: room,
        ...night,
        reason: HoldReason.ASSIGNED,
        stayId: await motel.newStay(),
      }),
    ).rejects.toBeInstanceOf(RoomUnavailableError);
  });

  it('a released hold frees the room', async () => {
    const room = motel.standardRooms[0];
    const night = await overnight('2026-12-03');
    const id = await inventory.hold({
      roomId: room,
      ...night,
      reason: HoldReason.ASSIGNED,
      stayId: await motel.newStay(),
    });
    await inventory.release(id);
    await expect(
      inventory.hold({
        roomId: room,
        ...night,
        reason: HoldReason.ASSIGNED,
        stayId: await motel.newStay(),
      }),
    ).resolves.toBeDefined();
  });

  it('finds free rooms in the owner order and counts availability per type', async () => {
    const night = await overnight('2026-12-03');
    await inventory.hold({
      roomId: motel.standardRooms[0],
      ...night,
      reason: HoldReason.ASSIGNED,
      stayId: await motel.newStay(),
    });

    const free = await inventory.findFreeRooms(motel.standardId, night.start, night.occupiedEnd);
    expect(free.map((r) => r.number)).toEqual(['202', '203']);

    const availability = await inventory.availability(
      motel.propertyId,
      night.start,
      night.occupiedEnd,
    );
    expect(availability.map((a) => [a.name, a.free, a.total])).toEqual([
      ['Standard', 2, 3],
      ['Deluxe', 2, 2],
    ]);
  });

  it('20 concurrent holds on one room: exactly one wins, the rest get RoomUnavailableError', async () => {
    const room = motel.standardRooms[0];
    const night = await overnight('2026-12-03');
    const stays: string[] = [];
    for (let i = 0; i < 20; i++) stays.push(await motel.newStay());
    const started = Date.now();
    const results = await Promise.allSettled(
      stays.map((stayId) =>
        inventory.hold({ roomId: room, ...night, reason: HoldReason.ASSIGNED, stayId }),
      ),
    );
    const won = results.filter((r) => r.status === 'fulfilled');
    const lost = results.filter(
      (r) => r.status === 'rejected' && r.reason instanceof RoomUnavailableError,
    );
    expect(won).toHaveLength(1);
    expect(lost).toHaveLength(19);
    // The room-row lock keeps this fast. Without it, exclusion-index deadlocks each cost
    // deadlock_timeout (1 s) and the batch takes several seconds.
    expect(Date.now() - started).toBeLessThan(1000);

    const { rows } = await pool.query(
      'SELECT count(*)::int AS n FROM assignment WHERE room_id = $1 AND active',
      [room],
    );
    expect(rows[0].n).toBe(1);
  });

  it('stays fast after many holds were released on the same room and range', async () => {
    // Released holds stay as inactive rows; their old index entries make concurrent inserts
    // wait on each other. Without the room-row lock this deadlocks (40P01 after 1 s each).
    const room = motel.standardRooms[0];
    const night = await overnight('2026-12-03');
    for (let i = 0; i < 20; i++) {
      const id = await inventory.hold({ roomId: room, ...night, reason: HoldReason.MAINTENANCE });
      await inventory.release(id);
    }
    for (let round = 0; round < 5; round++) {
      const stays: string[] = [];
      for (let i = 0; i < 10; i++) stays.push(await motel.newStay());
      const started = Date.now();
      const results = await Promise.allSettled(
        stays.map((stayId) =>
          inventory.hold({ roomId: room, ...night, reason: HoldReason.ASSIGNED, stayId }),
        ),
      );
      expect(Date.now() - started).toBeLessThan(1000);
      const won = results.find((r) => r.status === 'fulfilled') as PromiseFulfilledResult<string>;
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      await inventory.release(won.value);
    }
  });

  it('check-then-insert without the constraint would double-book: both readers see the room free', async () => {
    // Two concurrent requests read availability before either writes.
    const night = await overnight('2026-12-03');
    const [a, b] = await Promise.all([
      inventory.findFreeRooms(motel.standardId, night.start, night.occupiedEnd),
      inventory.findFreeRooms(motel.standardId, night.start, night.occupiedEnd),
    ]);
    expect(a[0].id).toBe(b[0].id); // both would pick the same room

    const [stayA, stayB] = [await motel.newStay(), await motel.newStay()];
    const holds = await Promise.allSettled([
      inventory.hold({ roomId: a[0].id, ...night, reason: HoldReason.ASSIGNED, stayId: stayA }),
      inventory.hold({ roomId: b[0].id, ...night, reason: HoldReason.ASSIGNED, stayId: stayB }),
    ]);
    // The database, not the read, decides: one of them is rejected.
    expect(holds.filter((h) => h.status === 'fulfilled')).toHaveLength(1);
  });

  it('the migration runner is idempotent', async () => {
    await expect(runMigrations(pool)).resolves.toEqual([]);
  });
});
