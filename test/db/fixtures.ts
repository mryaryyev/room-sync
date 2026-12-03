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
    'TRUNCATE assignment, room, room_type, product, property RESTART IDENTITY CASCADE',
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
    `INSERT INTO product (property_id, name, kind, check_in_time, check_out_time, buffer_minutes)
     VALUES ($1, 'Overnight', 'OVERNIGHT', '20:00', '12:00', 30) RETURNING id`,
    [propertyId],
  );
  const hourlyId = await one(
    `INSERT INTO product (property_id, name, kind, duration_minutes, sell_from, sell_until, buffer_minutes)
     VALUES ($1, 'Hourly 4h', 'HOURLY', 240, '10:00', '22:00', 30) RETURNING id`,
    [propertyId],
  );
  return { propertyId, standardId, deluxeId, standardRooms, deluxeRooms, overnightId, hourlyId };
}
