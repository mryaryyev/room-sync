import { Inject, Injectable } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { PG_POOL, Queryable } from '@app/database';
import {
  ActionOutcome,
  ActionSource,
  BlockReason,
  Confirmation,
  OperatorActionKind,
} from './operator.enum';
import { ActiveBlock, OverlappingHold, RoomRef } from './operator.types';

export interface ActionRow {
  propertyId: string;
  actor: string;
  source: ActionSource;
  action: OperatorActionKind;
  input: object;
  confirmation: Confirmation;
  outcome: ActionOutcome;
  assignmentId: string | null;
}

/** Active blocks with their room and the token that placed them. */
const BLOCKS = `
  SELECT a.id, t.property_id, p.timezone, r.id AS room_id, r.number, t.name AS room_type,
         t.id AS room_type_id, a.reason, lower(a.occupied) AS start, upper(a.occupied) AS "end",
         (SELECT o.actor FROM operator_action o
           WHERE o.assignment_id = a.id AND o.action = 'BLOCK_ROOM' AND o.outcome = 'APPLIED'
           LIMIT 1) AS created_by
    FROM assignment a
    JOIN room r ON r.id = a.room_id
    JOIN room_type t ON t.id = r.room_type_id
    JOIN property p ON p.id = t.property_id
   WHERE a.kind = 'BLOCK' AND a.active`;

interface BlockSqlRow {
  id: string;
  property_id: string;
  timezone: string;
  room_id: string;
  number: string;
  room_type: string;
  room_type_id: string;
  reason: BlockReason;
  start: Date;
  end: Date;
  created_by: string | null;
}

const toBlock = (r: BlockSqlRow): ActiveBlock => ({
  id: r.id,
  propertyId: r.property_id,
  timezone: r.timezone,
  room: { roomId: r.room_id, number: r.number, roomType: r.room_type, roomTypeId: r.room_type_id },
  reason: r.reason,
  start: r.start,
  end: r.end,
  createdBy: r.created_by,
});

/** SQL of owner actions: rooms by number, overlapping holds, blocks and the action log. */
@Injectable()
export class OperatorRepository {
  constructor(@Inject(PG_POOL) readonly pool: Pool) {}

  async timezone(propertyId: string, db: Queryable = this.pool): Promise<string | null> {
    const { rows } = await db.query<{ timezone: string }>(
      'SELECT timezone FROM property WHERE id = $1',
      [propertyId],
    );
    return rows[0]?.timezone ?? null;
  }

  /** Local wall-clock times → instants, with PostgreSQL's time zone database. */
  async toInstants(
    from: string,
    to: string,
    timezone: string,
    db: Queryable = this.pool,
  ): Promise<{ start: Date; end: Date }> {
    const { rows } = await db.query<{ start: Date; end: Date }>(
      `SELECT ($1::timestamp AT TIME ZONE $3) AS start, ($2::timestamp AT TIME ZONE $3) AS "end"`,
      [from, to, timezone],
    );
    return rows[0];
  }

  async findRoom(
    propertyId: string,
    number: string,
    db: Queryable = this.pool,
  ): Promise<RoomRef | null> {
    const { rows } = await db.query<{
      id: string;
      number: string;
      room_type: string;
      room_type_id: string;
    }>(
      `SELECT r.id, r.number, t.name AS room_type, t.id AS room_type_id
         FROM room r JOIN room_type t ON t.id = r.room_type_id
        WHERE t.property_id = $1 AND r.number = $2`,
      [propertyId, number],
    );
    const r = rows[0];
    return r
      ? { roomId: r.id, number: r.number, roomType: r.room_type, roomTypeId: r.room_type_id }
      : null;
  }

  /** Active holds of the room overlapping [start, end), buffer included. */
  async overlapping(
    roomId: string,
    start: Date,
    end: Date,
    db: Queryable = this.pool,
  ): Promise<OverlappingHold[]> {
    const { rows } = await db.query<{
      kind: 'STAY' | 'BLOCK';
      reason: string;
      start: Date;
      end: Date;
      channel: string | null;
      external_id: string | null;
    }>(
      `SELECT a.kind, a.reason, lower(a.occupied) AS start, upper(a.occupied) AS "end",
              c.code AS channel, cb.external_id
         FROM assignment a
         LEFT JOIN stay s ON s.id = a.stay_id
         LEFT JOIN channel_booking cb ON cb.id = s.channel_booking_id
         LEFT JOIN channel c ON c.id = cb.channel_id
        WHERE a.room_id = $1 AND a.active AND a.occupied && tstzrange($2, $3, '[)')
        ORDER BY lower(a.occupied)`,
      [roomId, start, end],
    );
    return rows.map((r) => ({
      kind: r.kind,
      reason: r.reason,
      start: r.start,
      end: r.end,
      booking:
        r.channel && r.external_id ? { channel: r.channel, externalId: r.external_id } : null,
    }));
  }

  /** Channels that receive inventory updates (the outbox writes one row per channel). */
  async pushChannels(propertyId: string, db: Queryable = this.pool): Promise<string[]> {
    const { rows } = await db.query<{ code: string }>(
      `SELECT code FROM channel WHERE property_id = $1 AND push_url IS NOT NULL ORDER BY id`,
      [propertyId],
    );
    return rows.map((r) => r.code);
  }

  /** Active blocks of the property that end after `now`, soonest first. */
  async activeBlocks(
    propertyId: string,
    now: Date,
    db: Queryable = this.pool,
  ): Promise<ActiveBlock[]> {
    const { rows } = await db.query<BlockSqlRow>(
      `${BLOCKS} AND t.property_id = $1 AND upper(a.occupied) > $2
       ORDER BY lower(a.occupied), r.number`,
      [propertyId, now],
    );
    return rows.map(toBlock);
  }

  /** An active block of the property; with a transaction, the row is locked until it ends. */
  async findBlock(
    propertyId: string,
    blockId: string,
    tx?: PoolClient,
  ): Promise<ActiveBlock | null> {
    const db: Queryable = tx ?? this.pool;
    const { rows } = await db.query<BlockSqlRow>(
      `${BLOCKS} AND t.property_id = $1 AND a.id = $2${tx ? ' FOR UPDATE OF a' : ''}`,
      [propertyId, blockId],
    );
    return rows[0] ? toBlock(rows[0]) : null;
  }

  async insertAction(row: ActionRow, db: Queryable = this.pool): Promise<string> {
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO operator_action
         (property_id, actor, source, action, input, confirmation, outcome, assignment_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id`,
      [
        row.propertyId,
        row.actor,
        row.source,
        row.action,
        JSON.stringify(row.input),
        row.confirmation,
        row.outcome,
        row.assignmentId,
      ],
    );
    return rows[0].id;
  }
}
