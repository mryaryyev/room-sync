import { Inject, Injectable } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { channelBookingsPath, inventoryPushPath } from '@app/contracts';
import { PG_POOL } from '@app/database';
import { DemoProperty } from './demo-property';

/** SQL for the development property. Inserts configuration rows only. */
@Injectable()
export class DemoSeedRepository {
  constructor(@Inject(PG_POOL) readonly pool: Pool) {}

  async anyProperty(tx: PoolClient): Promise<boolean> {
    const { rowCount } = await tx.query('SELECT 1 FROM property LIMIT 1');
    return (rowCount ?? 0) > 0;
  }

  /**
   * `pushBaseUrl`: channels receive inventory updates at `<pushBaseUrl>/channels/<code>/inventory`
   * and list their recent bookings (the health probe) at `<pushBaseUrl>/channels/<code>/bookings`.
   */
  async insert(p: DemoProperty, pushBaseUrl: string, tx: PoolClient): Promise<string> {
    const one = async (sql: string, params: unknown[]): Promise<string> =>
      (await tx.query<{ id: string }>(sql, params)).rows[0].id;

    const propertyId = await one(
      'INSERT INTO property (name, timezone) VALUES ($1, $2) RETURNING id',
      [p.name, p.timezone],
    );
    for (const t of p.roomTypes) {
      const typeId = await one(
        'INSERT INTO room_type (property_id, name, upgrade_rank) VALUES ($1, $2, $3) RETURNING id',
        [propertyId, t.name, t.upgradeRank],
      );
      await tx.query(
        `INSERT INTO room (room_type_id, number, assign_order)
         SELECT $1, ($2 + i - 1)::text, i FROM generate_series(1, $3) AS i`,
        [typeId, t.firstNumber, t.rooms],
      );
    }
    await tx.query(
      `INSERT INTO product (property_id, code, name, kind, check_in_time, check_out_time, buffer_minutes)
       VALUES ($1, $2, 'Overnight', 'OVERNIGHT', $3, $4, $5)`,
      [propertyId, p.overnight.code, p.overnight.checkIn, p.overnight.checkOut, p.overnight.buffer],
    );
    await tx.query(
      `INSERT INTO product (property_id, code, name, kind, duration_minutes, sell_from, sell_until, buffer_minutes)
       VALUES ($1, $2, 'Hourly 4h', 'HOURLY', $3, $4, $5, $6)`,
      [
        propertyId,
        p.hourly.code,
        p.hourly.minutes,
        p.hourly.sellFrom,
        p.hourly.sellUntil,
        p.hourly.buffer,
      ],
    );
    for (const c of p.channels) {
      await tx.query(
        'INSERT INTO channel (property_id, code, mode, push_url, probe_url) VALUES ($1, $2, $3, $4, $5)',
        [
          propertyId,
          c.code,
          c.mode,
          pushBaseUrl + inventoryPushPath(c.code),
          pushBaseUrl + channelBookingsPath(c.code),
        ],
      );
    }
    return propertyId;
  }
}
