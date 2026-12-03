import { Inject, Injectable } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { PG_POOL, Queryable } from '@app/database';
import { Footprint, PendingPush, PushCause } from './booking.types';

/** SQL of the inventory push outbox (`inventory_push`). */
@Injectable()
export class InventoryPushRepository {
  constructor(@Inject(PG_POOL) readonly pool: Pool) {}

  /**
   * One row per channel of the property that has a push URL. Runs in the transaction of the
   * change (event or operator action): the update exists if and only if the change was committed.
   */
  async insertForChannels(
    propertyId: string,
    f: Footprint,
    free: number,
    cause: PushCause,
    tx: PoolClient,
  ): Promise<string[]> {
    const { rows } = await tx.query<{ id: string }>(
      `INSERT INTO inventory_push (channel_id, room_type_id, range, free, event_id, operator_action_id)
       SELECT c.id, $2, tstzrange($3, $4, '[)'), $5, $6, $7
         FROM channel c
        WHERE c.property_id = $1 AND c.push_url IS NOT NULL
        ORDER BY c.id
       RETURNING id`,
      [
        propertyId,
        f.roomTypeId,
        f.start,
        f.occupiedEnd,
        free,
        'eventId' in cause ? cause.eventId : null,
        'operatorActionId' in cause ? cause.operatorActionId : null,
      ],
    );
    return rows.map((r) => r.id);
  }

  /** The update with the channel's current URL; null if delivered already or unknown. */
  async findPending(pushId: string, db: Queryable = this.pool): Promise<PendingPush | null> {
    const { rows } = await db.query<{
      id: string;
      url: string;
      room_type: string;
      start: Date;
      end: Date;
      free: number;
    }>(
      `SELECT p.id, c.push_url AS url, t.name AS room_type,
              lower(p.range) AS start, upper(p.range) AS "end", p.free
         FROM inventory_push p
         JOIN channel c ON c.id = p.channel_id
         JOIN room_type t ON t.id = p.room_type_id
        WHERE p.id = $1 AND p.delivered_at IS NULL AND c.push_url IS NOT NULL`,
      [pushId],
    );
    const r = rows[0];
    if (!r) {
      return null;
    }
    return {
      id: r.id,
      url: r.url,
      update: {
        roomType: r.room_type,
        start: r.start.toISOString(),
        end: r.end.toISOString(),
        free: r.free,
      },
    };
  }

  async markAttempt(pushId: string, delivered: boolean, db: Queryable = this.pool): Promise<void> {
    await db.query(
      `UPDATE inventory_push
          SET attempts = attempts + 1,
              delivered_at = CASE WHEN $2 THEN now() ELSE delivered_at END
        WHERE id = $1`,
      [pushId, delivered],
    );
  }

  /**
   * Undelivered rows older than `graceMs` that still have attempts left: their job was
   * never queued (the worker stopped between commit and enqueue) or is still retrying.
   */
  async findStale(
    graceMs: number,
    maxAttempts: number,
    limit: number,
    db: Queryable = this.pool,
  ): Promise<string[]> {
    const { rows } = await db.query<{ id: string }>(
      `SELECT id FROM inventory_push
        WHERE delivered_at IS NULL AND attempts < $2
          AND created_at < now() - make_interval(secs => $1::double precision / 1000)
        ORDER BY id
        LIMIT $3`,
      [graceMs, maxAttempts, limit],
    );
    return rows.map((r) => r.id);
  }
}
