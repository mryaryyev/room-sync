import { Inject, Injectable } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import type { ChannelEvent } from '@app/contracts';
import { PG_POOL, Queryable } from '@app/database';
import { BookingStatus, ConflictResolution, EventResult } from './booking.enum';
import {
  BookingRecord,
  BookingTarget,
  Channel,
  Footprint,
  StayTarget,
  StoredEvent,
} from './booking.types';

/** All SQL of booking intake: channels, the event inbox, channel bookings and stays. */
@Injectable()
export class BookingRepository {
  constructor(@Inject(PG_POOL) readonly pool: Pool) {}

  async findChannel(code: string, db: Queryable = this.pool): Promise<Channel | null> {
    const { rows } = await db.query<Channel>(
      `SELECT id, property_id AS "propertyId", mode FROM channel WHERE code = $1`,
      [code],
    );
    return rows[0] ?? null;
  }

  /** Stores the event once. Returns its id, or null when (channel, booking, version) exists. */
  async insertEvent(
    channelId: string,
    event: ChannelEvent,
    db: Queryable = this.pool,
  ): Promise<string | null> {
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO channel_event (channel_id, external_id, version, type, payload)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (channel_id, external_id, version) DO NOTHING
       RETURNING id`,
      [channelId, event.externalId, event.version, event.type, event],
    );
    return rows[0]?.id ?? null;
  }

  /** An already stored event and the worker's decision (result is null while not processed). */
  async findStoredEvent(
    channelId: string,
    externalId: string,
    version: number,
    db: Queryable = this.pool,
  ): Promise<{ id: string; result: EventResult | null } | null> {
    const { rows } = await db.query<{ id: string; result: EventResult | null }>(
      `SELECT id, result FROM channel_event
        WHERE channel_id = $1 AND external_id = $2 AND version = $3`,
      [channelId, externalId, version],
    );
    return rows[0] ?? null;
  }

  /** Loads and locks the event, so a retried job waits for the first one to finish. */
  async lockEvent(eventId: string, tx: PoolClient): Promise<StoredEvent | null> {
    const { rows } = await tx.query<StoredEvent>(
      `SELECT e.id, e.channel_id AS "channelId", e.external_id AS "externalId", e.version,
              e.type, e.payload, e.result, c.mode, c.property_id AS "propertyId"
         FROM channel_event e JOIN channel c ON c.id = e.channel_id
        WHERE e.id = $1
        FOR UPDATE OF e`,
      [eventId],
    );
    return rows[0] ?? null;
  }

  async markProcessed(eventId: string, result: EventResult, tx: PoolClient): Promise<void> {
    await tx.query('UPDATE channel_event SET result = $2, processed_at = now() WHERE id = $1', [
      eventId,
      result,
    ]);
  }

  /** The booking row, locked: two events of one booking are never applied at the same time. */
  async lockBooking(
    channelId: string,
    externalId: string,
    tx: PoolClient,
  ): Promise<BookingRecord | null> {
    const { rows } = await tx.query<BookingRecord>(
      `SELECT id, version, status FROM channel_booking
        WHERE channel_id = $1 AND external_id = $2 FOR UPDATE`,
      [channelId, externalId],
    );
    return rows[0] ?? null;
  }

  async insertBooking(
    channelId: string,
    externalId: string,
    version: number,
    status: BookingStatus,
    tx: PoolClient,
  ): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO channel_booking (channel_id, external_id, version, status)
       VALUES ($1, $2, $3, $4) RETURNING id`,
      [channelId, externalId, version, status],
    );
    return rows[0].id;
  }

  async updateBooking(
    id: string,
    version: number,
    status: BookingStatus,
    tx: PoolClient,
  ): Promise<void> {
    await tx.query(
      'UPDATE channel_booking SET version = $2, status = $3, updated_at = now() WHERE id = $1',
      [id, version, status],
    );
  }

  /** Room type and product by the names a channel uses. Null if either is unknown. */
  async findTarget(
    propertyId: string,
    roomTypeName: string,
    productCode: string,
    tx: PoolClient,
  ): Promise<BookingTarget | null> {
    const { rows } = await tx.query<BookingTarget>(
      `SELECT t.id AS "roomTypeId", p.id AS "productId", p.buffer_minutes AS "bufferMinutes"
         FROM room_type t, product p
        WHERE t.property_id = $1 AND t.name = $2 AND p.property_id = $1 AND p.code = $3`,
      [propertyId, roomTypeName, productCode],
    );
    return rows[0] ?? null;
  }

  /** Frees the booking's room (the row stays for history). Returns the room it had, if any. */
  async releaseStay(bookingId: string, tx: PoolClient): Promise<string | null> {
    const { rows } = await tx.query<{ room_id: string }>(
      `UPDATE assignment a SET active = false
         FROM stay s
        WHERE s.channel_booking_id = $1 AND a.stay_id = s.id AND a.active
        RETURNING a.room_id`,
      [bookingId],
    );
    return rows[0]?.room_id ?? null;
  }

  /** One stay per booking: created on BOOK, replaced on MODIFY. */
  async upsertStay(bookingId: string, t: StayTarget, tx: PoolClient): Promise<string> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO stay (channel_booking_id, product_id, room_type_id, range, buffer_minutes)
       VALUES ($1, $2, $3, tstzrange($4, $5, '[)'), $6)
       ON CONFLICT (channel_booking_id) DO UPDATE
         SET product_id = EXCLUDED.product_id, room_type_id = EXCLUDED.room_type_id,
             range = EXCLUDED.range, buffer_minutes = EXCLUDED.buffer_minutes
       RETURNING id`,
      [bookingId, t.productId, t.roomTypeId, t.start, t.end, t.bufferMinutes],
    );
    return rows[0].id;
  }

  async deleteStay(stayId: string, tx: PoolClient): Promise<void> {
    await tx.query('DELETE FROM stay WHERE id = $1', [stayId]);
  }

  /**
   * Where the booking's stay sits now: its room type and, if a room is held, that room's type
   * (they differ once a guest is moved to another type). Empty when there is no stay.
   */
  async footprints(channelId: string, externalId: string, tx: PoolClient): Promise<Footprint[]> {
    const { rows } = await tx.query<{ room_type_id: string; start: Date; end: Date }>(
      `SELECT t.room_type_id, lower(s.range) AS start,
              upper(s.range) + make_interval(mins => s.buffer_minutes) AS "end"
         FROM channel_booking b
         JOIN stay s ON s.channel_booking_id = b.id
         CROSS JOIN LATERAL (
           SELECT s.room_type_id
           UNION
           SELECT r.room_type_id FROM assignment a JOIN room r ON r.id = a.room_id
            WHERE a.stay_id = s.id AND a.active
         ) t
        WHERE b.channel_id = $1 AND b.external_id = $2`,
      [channelId, externalId],
    );
    return rows.map((r) => ({
      roomTypeId: r.room_type_id,
      start: r.start.toISOString(),
      occupiedEnd: r.end.toISOString(),
    }));
  }

  /** Room types above the given one in the same property, nearest first, at most `steps` of them. */
  async upperTypes(roomTypeId: string, steps: number, tx: PoolClient): Promise<string[]> {
    if (steps < 1) {
      return [];
    }
    const { rows } = await tx.query<{ id: string }>(
      `SELECT u.id FROM room_type t
         JOIN room_type u ON u.property_id = t.property_id
          AND u.upgrade_rank > t.upgrade_rank AND u.upgrade_rank <= t.upgrade_rank + $2
        WHERE t.id = $1
        ORDER BY u.upgrade_rank`,
      [roomTypeId, steps],
    );
    return rows.map((r) => r.id);
  }

  /** Opens a conflict for the stay unless one is already open (counted once). */
  async openConflict(stayId: string, tx: PoolClient): Promise<void> {
    await tx.query(
      `INSERT INTO conflict (stay_id, reason) VALUES ($1, 'NO_ROOM')
       ON CONFLICT (stay_id) WHERE resolved_at IS NULL DO NOTHING`,
      [stayId],
    );
  }

  /** Marks the booking's open conflict as resolved; the row stays for measuring. */
  async resolveConflict(
    bookingId: string,
    resolution: ConflictResolution,
    tx: PoolClient,
  ): Promise<void> {
    await tx.query(
      `UPDATE conflict c SET resolved_at = now(), resolution = $2
         FROM stay s
        WHERE s.channel_booking_id = $1 AND c.stay_id = s.id AND c.resolved_at IS NULL`,
      [bookingId, resolution],
    );
  }

  /** Every property; the worker starts one queue consumer per property. */
  async propertyIds(db: Queryable = this.pool): Promise<string[]> {
    const { rows } = await db.query<{ id: string }>('SELECT id FROM property ORDER BY id');
    return rows.map((r) => r.id);
  }
}
