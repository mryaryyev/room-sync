import { Inject, Injectable } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { PG_POOL, Queryable } from '@app/database';
import { AssignmentKind, ProductKind } from './inventory.enum';
import { RoomUnavailableError } from './inventory.errors';
import {
  FreeRoom,
  HoldInput,
  LocalWindow,
  ProductWithZone,
  StayRange,
  TypeAvailability,
} from './inventory.types';

/** PostgreSQL exclusion violation: the EXCLUDE constraint rejected an overlapping row. */
const EXCLUSION_VIOLATION = '23P01';

export function isExclusionViolation(error: unknown): boolean {
  return (error as { code?: string } | null)?.code === EXCLUSION_VIOLATION;
}

/** All SQL of the inventory domain. Every method can run on the pool or inside a transaction. */
@Injectable()
export class InventoryRepository {
  constructor(@Inject(PG_POOL) readonly pool: Pool) {}

  async findProduct(productId: string, db: Queryable = this.pool): Promise<ProductWithZone | null> {
    const { rows } = await db.query<{
      kind: ProductKind;
      check_in_time: string | null;
      check_out_time: string | null;
      duration_minutes: number | null;
      sell_from: string | null;
      sell_until: string | null;
      buffer_minutes: number;
      timezone: string;
    }>(
      `SELECT p.kind, p.check_in_time, p.check_out_time, p.duration_minutes,
              p.sell_from, p.sell_until, p.buffer_minutes, pr.timezone
         FROM product p JOIN property pr ON pr.id = p.property_id
        WHERE p.id = $1`,
      [productId],
    );
    const p = rows[0];
    if (!p) {
      return null;
    }
    return {
      kind: p.kind,
      checkInTime: p.check_in_time,
      checkOutTime: p.check_out_time,
      durationMinutes: p.duration_minutes,
      sellFrom: p.sell_from,
      sellUntil: p.sell_until,
      bufferMinutes: p.buffer_minutes,
      timezone: p.timezone,
    };
  }

  /** Local wall-clock window → instants, using PostgreSQL's time zone database. */
  async toInstants(
    w: LocalWindow,
    timezone: string,
    db: Queryable = this.pool,
  ): Promise<StayRange> {
    const { rows } = await db.query<{ start: Date; end: Date; occupied_end: Date }>(
      `SELECT ($1::date + $2::time) AT TIME ZONE $5 AS start,
              ($3::date + $4::time) AT TIME ZONE $5 AS "end",
              (($3::date + $4::time) AT TIME ZONE $5) + make_interval(mins => $6) AS occupied_end`,
      [w.startDate, w.startTime, w.endDate, w.endTime, timezone, w.bufferMinutes],
    );
    const r = rows[0];
    return {
      start: r.start.toISOString(),
      end: r.end.toISOString(),
      occupiedEnd: r.occupied_end.toISOString(),
    };
  }

  /**
   * Locks the room row until the transaction ends. Concurrent holds on the same room
   * queue here instead of deadlocking inside the exclusion index (see InventoryService.hold).
   */
  async lockRoom(roomId: string, tx: PoolClient): Promise<void> {
    await tx.query('SELECT 1 FROM room WHERE id = $1 FOR UPDATE', [roomId]);
  }

  /** Inserts an active hold. An overlapping active hold → RoomUnavailableError. */
  async insertAssignment(input: HoldInput, kind: AssignmentKind, tx: PoolClient): Promise<string> {
    try {
      const { rows } = await tx.query<{ id: string }>(
        `INSERT INTO assignment (room_id, kind, stay_id, occupied, reason)
         VALUES ($1, $2, $3, tstzrange($4, $5, '[)'), $6)
         RETURNING id`,
        [input.roomId, kind, input.stayId ?? null, input.start, input.occupiedEnd, input.reason],
      );
      return rows[0].id;
    } catch (error) {
      if (isExclusionViolation(error)) {
        throw new RoomUnavailableError(input.roomId);
      }
      throw error;
    }
  }

  /** The row stays for history; only active holds block. */
  async deactivateAssignment(assignmentId: string, db: Queryable = this.pool): Promise<void> {
    await db.query('UPDATE assignment SET active = false WHERE id = $1', [assignmentId]);
  }

  async findFreeRooms(
    roomTypeId: string,
    start: string,
    occupiedEnd: string,
    db: Queryable = this.pool,
  ): Promise<FreeRoom[]> {
    const { rows } = await db.query<{ id: string; number: string; assign_order: number }>(
      `SELECT r.id, r.number, r.assign_order
         FROM room r
        WHERE r.room_type_id = $1
          AND NOT EXISTS (
            SELECT 1 FROM assignment a
             WHERE a.room_id = r.id AND a.active
               AND a.occupied && tstzrange($2, $3, '[)'))
        ORDER BY r.assign_order`,
      [roomTypeId, start, occupiedEnd],
    );
    return rows.map((r) => ({ id: r.id, number: r.number, assignOrder: r.assign_order }));
  }

  async availability(
    propertyId: string,
    start: string,
    occupiedEnd: string,
    db: Queryable = this.pool,
  ): Promise<TypeAvailability[]> {
    const { rows } = await db.query<{
      id: string;
      name: string;
      upgrade_rank: number;
      total: string;
      free: string;
    }>(
      `SELECT t.id, t.name, t.upgrade_rank,
              count(r.id) AS total,
              count(r.id) FILTER (WHERE NOT EXISTS (
                SELECT 1 FROM assignment a
                 WHERE a.room_id = r.id AND a.active
                   AND a.occupied && tstzrange($2, $3, '[)'))) AS free
         FROM room_type t LEFT JOIN room r ON r.room_type_id = t.id
        WHERE t.property_id = $1
        GROUP BY t.id
        ORDER BY t.upgrade_rank`,
      [propertyId, start, occupiedEnd],
    );
    return rows.map((r) => ({
      roomTypeId: r.id,
      name: r.name,
      upgradeRank: r.upgrade_rank,
      total: Number(r.total),
      free: Number(r.free),
    }));
  }
}
