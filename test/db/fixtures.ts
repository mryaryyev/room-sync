import { Pool } from 'pg';
import { validateConfig } from '@app/config';
import { createPool, runMigrations } from '@app/database';

/** Opens a pool to DATABASE_URL and applies all migrations. */
export async function openTestDb(): Promise<Pool> {
  const pool = createPool(validateConfig(process.env).DATABASE_URL);
  await runMigrations(pool);
  return pool;
}

/** Empties all domain tables (keeps schema_migrations). */
export async function resetDb(pool: Pool): Promise<void> {
  await pool.query(
    `TRUNCATE conflict, assignment, stay, channel_event, channel_booking, channel,
              room, room_type, product, property RESTART IDENTITY CASCADE`,
  );
}

export interface SmallMotel {
  propertyId: string;
  standardId: string;
  deluxeId: string;
  standardRooms: string[]; // ids in assign order
  deluxeRooms: string[];
  overnightId: string;
  hourlyId: string;
  /** Creates a booking + stay, so a STAY assignment has something to point at. */
  newStay: () => Promise<string>;
}

/** 3 Standard + 2 Deluxe rooms, overnight 20:00–12:00 and 4-hour hourly 10:00–22:00, 30-minute buffer. */
export async function seedSmallMotel(pool: Pool): Promise<SmallMotel> {
  const one = async (sql: string, params: unknown[]): Promise<string> =>
    (await pool.query<{ id: string }>(sql, params)).rows[0].id;

  const propertyId = await one(
    `INSERT INTO property (name, timezone) VALUES ('Test Motel', 'Asia/Seoul') RETURNING id`,
    [],
  );
  const type = (name: string, rank: number) =>
    one(
      'INSERT INTO room_type (property_id, name, upgrade_rank) VALUES ($1, $2, $3) RETURNING id',
      [propertyId, name, rank],
    );
  const standardId = await type('Standard', 1);
  const deluxeId = await type('Deluxe', 2);
  const room = (typeId: string, number: string, order: number) =>
    one('INSERT INTO room (room_type_id, number, assign_order) VALUES ($1, $2, $3) RETURNING id', [
      typeId,
      number,
      order,
    ]);
  const standardRooms = [
    await room(standardId, '201', 1),
    await room(standardId, '202', 2),
    await room(standardId, '203', 3),
  ];
  const deluxeRooms = [await room(deluxeId, '301', 1), await room(deluxeId, '302', 2)];
  const overnightId = await one(
    `INSERT INTO product (property_id, code, name, kind, check_in_time, check_out_time, buffer_minutes)
     VALUES ($1, 'OVERNIGHT', 'Overnight', 'OVERNIGHT', '20:00', '12:00', 30) RETURNING id`,
    [propertyId],
  );
  const hourlyId = await one(
    `INSERT INTO product (property_id, code, name, kind, duration_minutes, sell_from, sell_until, buffer_minutes)
     VALUES ($1, 'HOURLY', 'Hourly 4h', 'HOURLY', 240, '10:00', '22:00', 30) RETURNING id`,
    [propertyId],
  );
  const channelId = await one(
    `INSERT INTO channel (property_id, code, mode) VALUES ($1, 'test', 'B') RETURNING id`,
    [propertyId],
  );
  let n = 0;
  const newStay = async (): Promise<string> => {
    n += 1;
    const bookingId = await one(
      `INSERT INTO channel_booking (channel_id, external_id, version, status)
       VALUES ($1, $2, 1, 'ACTIVE') RETURNING id`,
      [channelId, `t-${n}`],
    );
    return one(
      `INSERT INTO stay (channel_booking_id, product_id, room_type_id, range, buffer_minutes)
       VALUES ($1, $2, $3, tstzrange('2026-12-03', '2026-12-04'), 30) RETURNING id`,
      [bookingId, overnightId, standardId],
    );
  };
  return {
    propertyId,
    standardId,
    deluxeId,
    standardRooms,
    deluxeRooms,
    overnightId,
    hourlyId,
    newStay,
  };
}
