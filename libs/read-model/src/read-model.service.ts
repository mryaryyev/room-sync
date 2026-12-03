import { Injectable } from '@nestjs/common';
import { RoomStatus, SegmentKind } from './read-model.enum';
import { InvalidTimeRangeError, PropertyNotFoundError } from './read-model.errors';
import { ReadModelRepository } from './read-model.repository';
import { ConflictItem, PropertySummary, RoomCard, TimelineRoom } from './read-model.types';

/** The longest timeline one query may ask for. */
export const MAX_TIMELINE_DAYS = 31;
/** The most conflicts one query returns. */
export const MAX_CONFLICTS = 200;

const STATUS_BY_KIND: Record<SegmentKind, RoomStatus> = {
  [SegmentKind.OVERNIGHT]: RoomStatus.OVERNIGHT,
  [SegmentKind.HOURLY]: RoomStatus.HOURLY,
  [SegmentKind.MAINTENANCE]: RoomStatus.MAINTENANCE,
  [SegmentKind.STOP_SELL]: RoomStatus.STOP_SELL,
};

/**
 * What the dashboard reads: room cards at a moment, a timeline and conflicts.
 * Status is derived from the holds, not stored: cleaning = the guest left and the buffer runs.
 */
@Injectable()
export class ReadModelService {
  constructor(private readonly repository: ReadModelRepository) {}

  properties(): Promise<PropertySummary[]> {
    return this.repository.properties();
  }

  /** Every room of the property as it is at `at` (a parameter, so tests can pick the moment). */
  async rooms(propertyId: string, at: Date = new Date()): Promise<RoomCard[]> {
    await this.mustExist(propertyId);
    const rooms = await this.repository.rooms(propertyId);
    const now = new Date(at.getTime() + 1); // [at, at + 1 ms): the hold covering `at`
    const current = new Map(
      (await this.repository.holds(propertyId, at, now)).map((h) => [h.roomId, h]),
    );
    const next = await this.repository.nextStarts(propertyId, at);

    return rooms.map((room) => {
      const hold = current.get(room.roomId);
      const base = { ...room, nextStartAt: next.get(room.roomId) ?? null };
      if (!hold) {
        return { ...base, status: RoomStatus.FOR_SALE, until: null, booking: null };
      }
      const cleaning = hold.booking !== null && at >= hold.end;
      return {
        ...base,
        status: cleaning ? RoomStatus.CLEANING : STATUS_BY_KIND[hold.kind],
        until: cleaning ? hold.occupiedEnd : hold.end,
        booking: hold.booking,
      };
    });
  }

  /** Every room with its holds overlapping [from, to). */
  async timeline(propertyId: string, from: Date, to: Date): Promise<TimelineRoom[]> {
    const days = (to.getTime() - from.getTime()) / 86_400_000;
    if (!(days > 0) || days > MAX_TIMELINE_DAYS) {
      throw new InvalidTimeRangeError(from, to);
    }
    await this.mustExist(propertyId);
    const rooms = await this.repository.rooms(propertyId);
    const holds = await this.repository.holds(propertyId, from, to);
    return rooms.map((room) => ({
      ...room,
      segments: holds
        .filter((h) => h.roomId === room.roomId)
        .map(({ kind, start, end, occupiedEnd, booking, upgraded }) => ({
          kind,
          start,
          end,
          occupiedEnd,
          booking,
          upgraded,
        })),
    }));
  }

  /** Conflicts, newest first. `open`: true = unresolved only, false = resolved only, null = all. */
  async conflicts(
    propertyId: string,
    open: boolean | null = null,
    limit = 50,
  ): Promise<ConflictItem[]> {
    await this.mustExist(propertyId);
    return this.repository.conflicts(propertyId, open, Math.min(Math.max(limit, 1), MAX_CONFLICTS));
  }

  /** Throws PropertyNotFoundError for an unknown (or malformed) id. */
  async mustExist(propertyId: string): Promise<void> {
    if (!/^\d{1,18}$/.test(propertyId) || !(await this.repository.propertyExists(propertyId))) {
      throw new PropertyNotFoundError(propertyId);
    }
  }
}
