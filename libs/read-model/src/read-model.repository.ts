import { Inject, Injectable } from '@nestjs/common';
import type { Pool } from 'pg';
import { PG_POOL } from '@app/database';
import { SegmentKind } from './read-model.enum';
import { BookingRef, ConflictItem, PropertySummary } from './read-model.types';

/** An active hold with what the board needs to draw it. */
export interface HoldRow {
  roomId: string;
  kind: SegmentKind;
  start: Date;
  /** Guest leaves (stays) or the block ends. */
  end: Date;
  occupiedEnd: Date;
  booking: BookingRef | null;
  upgraded: boolean;
}

export interface RoomRow {
  roomId: string;
  number: string;
  roomType: string;
}

/** Active holds joined with their stay, product and booking. Blocks have no stay. */
const HOLDS = `
  SELECT a.room_id,
         CASE WHEN a.kind = 'BLOCK' THEN a.reason ELSE p.kind::text END AS kind,
         lower(a.occupied) AS start,
         COALESCE(upper(s.range), upper(a.occupied)) AS guest_end,
         upper(a.occupied) AS occupied_end,
         c.code AS channel, cb.external_id,
         a.reason = 'UPGRADE' AS upgraded
    FROM assignment a
    JOIN room r ON r.id = a.room_id
    JOIN room_type t ON t.id = r.room_type_id
    LEFT JOIN stay s ON s.id = a.stay_id
    LEFT JOIN product p ON p.id = s.product_id
    LEFT JOIN channel_booking cb ON cb.id = s.channel_booking_id
    LEFT JOIN channel c ON c.id = cb.channel_id
   WHERE a.active AND t.property_id = $1`;

const toHold = (r: {
  room_id: string;
  kind: SegmentKind;
  start: Date;
  guest_end: Date;
  occupied_end: Date;
  channel: string | null;
  external_id: string | null;
  upgraded: boolean;
}): HoldRow => ({
  roomId: r.room_id,
  kind: r.kind,
  start: r.start,
  end: r.guest_end,
  occupiedEnd: r.occupied_end,
  booking: r.channel && r.external_id ? { channel: r.channel, externalId: r.external_id } : null,
  upgraded: r.upgraded,
});

/** Read-only SQL for the dashboard. Writes stay in the inventory and booking libraries. */
@Injectable()
export class ReadModelRepository {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async properties(): Promise<PropertySummary[]> {
    const { rows } = await this.pool.query<PropertySummary>(
      'SELECT id, name, timezone FROM property ORDER BY id',
    );
    return rows;
  }

  async propertyExists(propertyId: string): Promise<boolean> {
    const { rowCount } = await this.pool.query('SELECT 1 FROM property WHERE id = $1', [
      propertyId,
    ]);
    return rowCount === 1;
  }

  /** Rooms of the property in board order: type (lowest first), then assignment order. */
  async rooms(propertyId: string): Promise<RoomRow[]> {
    const { rows } = await this.pool.query<{ id: string; number: string; room_type: string }>(
      `SELECT r.id, r.number, t.name AS room_type
         FROM room r JOIN room_type t ON t.id = r.room_type_id
        WHERE t.property_id = $1
        ORDER BY t.upgrade_rank, r.assign_order`,
      [propertyId],
    );
    return rows.map((r) => ({ roomId: r.id, number: r.number, roomType: r.room_type }));
  }

  /** Active holds that overlap [from, to), in time order. */
  async holds(propertyId: string, from: Date, to: Date): Promise<HoldRow[]> {
    const { rows } = await this.pool.query(
      `${HOLDS} AND a.occupied && tstzrange($2, $3)
        ORDER BY a.room_id, lower(a.occupied)`,
      [propertyId, from, to],
    );
    return rows.map(toHold);
  }

  /** Per room, the start of the first active hold after `at`. */
  async nextStarts(propertyId: string, at: Date): Promise<Map<string, Date>> {
    const { rows } = await this.pool.query<{ room_id: string; next_start: Date }>(
      `SELECT a.room_id, min(lower(a.occupied)) AS next_start
         FROM assignment a
         JOIN room r ON r.id = a.room_id
         JOIN room_type t ON t.id = r.room_type_id
        WHERE a.active AND t.property_id = $1 AND lower(a.occupied) > $2
        GROUP BY a.room_id`,
      [propertyId, at],
    );
    return new Map(rows.map((r) => [r.room_id, r.next_start]));
  }

  /** Conflicts of the property, newest first. */
  async conflicts(
    propertyId: string,
    open: boolean | null,
    limit: number,
  ): Promise<ConflictItem[]> {
    const { rows } = await this.pool.query<{
      id: string;
      channel: string;
      external_id: string;
      room_type: string;
      product: string;
      start: Date;
      end: Date;
      reason: string;
      detected_at: Date;
      resolved_at: Date | null;
      resolution: string | null;
    }>(
      `SELECT x.id, c.code AS channel, cb.external_id, t.name AS room_type, p.code AS product,
              lower(s.range) AS start, upper(s.range) AS "end",
              x.reason, x.detected_at, x.resolved_at, x.resolution
         FROM conflict x
         JOIN stay s ON s.id = x.stay_id
         JOIN room_type t ON t.id = s.room_type_id
         JOIN product p ON p.id = s.product_id
         JOIN channel_booking cb ON cb.id = s.channel_booking_id
         JOIN channel c ON c.id = cb.channel_id
        WHERE t.property_id = $1
          AND ($2::boolean IS NULL OR (x.resolved_at IS NULL) = $2)
        ORDER BY x.detected_at DESC, x.id DESC
        LIMIT $3`,
      [propertyId, open, limit],
    );
    return rows.map((r) => ({
      id: r.id,
      booking: { channel: r.channel, externalId: r.external_id },
      roomType: r.room_type,
      product: r.product,
      start: r.start,
      end: r.end,
      reason: r.reason,
      detectedAt: r.detected_at,
      resolvedAt: r.resolved_at,
      resolution: r.resolution,
    }));
  }
}
