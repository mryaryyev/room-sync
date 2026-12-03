import { Injectable, Logger } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { AppConfigService } from '@app/config';
import { BookingState, ChannelEventType, ChannelMode } from '@app/contracts';
import { withSavepoint, withTransaction } from '@app/database';
import {
  HoldReason,
  InvalidStayRequestError,
  InventoryService,
  RoomUnavailableError,
} from '@app/inventory';
import { BookingStatus, ConflictResolution, EventResult } from './booking.enum';
import { ChannelEventNotFoundError } from './booking.errors';
import { BookingRepository } from './booking.repository';
import { Footprint, ProcessOutcome, StayTarget, StoredEvent } from './booking.types';
import { InventoryPushService } from './inventory-push.service';

/**
 * Applies one stored channel event to bookings, stays and room assignments, in a single
 * transaction. Called by the worker, one event at a time per property.
 */
@Injectable()
export class EventProcessorService {
  private readonly logger = new Logger(EventProcessorService.name);

  constructor(
    private readonly repository: BookingRepository,
    private readonly inventory: InventoryService,
    private readonly pushes: InventoryPushService,
    private readonly config: AppConfigService,
  ) {}

  /** Every property; the worker starts one queue consumer per property. */
  propertyIds(): Promise<string[]> {
    return this.repository.propertyIds();
  }

  /**
   * Applies the event and, in the same transaction, writes an inventory update for every
   * channel and every (type, range) whose availability may have changed (outbox).
   * Idempotent: an event that was already processed returns its stored result and no new updates.
   */
  process(eventId: string): Promise<ProcessOutcome> {
    return withTransaction(this.repository.pool, async (tx) => {
      const event = await this.repository.lockEvent(eventId, tx);
      if (!event) {
        throw new ChannelEventNotFoundError(eventId);
      }
      if (event.result) {
        return { result: event.result, pushIds: [] };
      }
      const before = await this.repository.footprints(event.channelId, event.externalId, tx);
      const result = await this.apply(event, tx);
      const after = await this.repository.footprints(event.channelId, event.externalId, tx);
      await this.repository.markProcessed(eventId, result, tx);
      const pushIds = await this.pushes.record(
        event.propertyId,
        distinct([...before, ...after]),
        { eventId },
        tx,
      );
      return { result, pushIds };
    });
  }

  private async apply(e: StoredEvent, tx: PoolClient): Promise<EventResult> {
    const booking = await this.repository.lockBooking(e.channelId, e.externalId, tx);
    if (booking && e.version <= booking.version) {
      return EventResult.STALE;
    }

    if (e.type === ChannelEventType.CANCEL) {
      if (booking) {
        await this.repository.updateBooking(booking.id, e.version, BookingStatus.CANCELLED, tx);
        await this.repository.releaseStay(booking.id, tx);
        await this.repository.resolveConflict(booking.id, ConflictResolution.CANCELLED, tx);
      } else {
        // Cancel arrived before the booking: keep a tombstone so the late BOOK is STALE.
        await this.repository.insertBooking(
          e.channelId,
          e.externalId,
          e.version,
          BookingStatus.CANCELLED,
          tx,
        );
      }
      return EventResult.CANCELLED;
    }

    if (booking && booking.status !== BookingStatus.ACTIVE) {
      // A newer change to a cancelled or refused booking: nothing to sell.
      await this.repository.updateBooking(booking.id, e.version, booking.status, tx);
      return EventResult.STALE;
    }

    const target = await this.resolveTarget(e.propertyId, e.payload.booking, tx);
    if (!target) {
      return EventResult.INVALID;
    }

    let bookingId: string;
    if (booking) {
      bookingId = booking.id;
      await this.repository.updateBooking(bookingId, e.version, BookingStatus.ACTIVE, tx);
    } else {
      bookingId = await this.repository.insertBooking(
        e.channelId,
        e.externalId,
        e.version,
        BookingStatus.ACTIVE,
        tx,
      );
    }
    const previousRoom = booking ? await this.repository.releaseStay(bookingId, tx) : null;
    const stayId = await this.repository.upsertStay(bookingId, target, tx);

    if (await this.assign(target, stayId, previousRoom, HoldReason.ASSIGNED, tx)) {
      await this.repository.resolveConflict(bookingId, ConflictResolution.ASSIGNED, tx);
      return EventResult.ASSIGNED;
    }
    if (e.mode === ChannelMode.A && e.type === ChannelEventType.BOOK) {
      await this.repository.updateBooking(bookingId, e.version, BookingStatus.REJECTED, tx);
      await this.repository.deleteStay(stayId, tx);
      return EventResult.REJECTED;
    }
    // The guest already has a confirmation (a mode B sale, or a change to an accepted booking):
    // a room in a type up at the same price is better than an overbooking.
    const upper = await this.repository.upperTypes(target.roomTypeId, this.config.upgradeSteps, tx);
    for (const roomTypeId of upper) {
      const t = { ...target, roomTypeId };
      if (await this.assign(t, stayId, previousRoom, HoldReason.UPGRADE, tx)) {
        await this.repository.resolveConflict(bookingId, ConflictResolution.ASSIGNED, tx);
        return EventResult.UPGRADED;
      }
    }
    // No room anywhere: keep the stay without a room and record the overbooking.
    await this.repository.openConflict(stayId, tx);
    this.logger.warn(`overbooking: no room for ${e.externalId} (stay ${stayId})`);
    return EventResult.CONFLICT;
  }

  /**
   * Free rooms of the target type in the owner's order. The guest's previous room goes first,
   * but only when it is of this type: an upgraded guest keeps the upgrade marker on MODIFY,
   * and a regular guest is not moved up by accident.
   */
  private async assign(
    t: StayTarget,
    stayId: string,
    previousRoom: string | null,
    reason: HoldReason.ASSIGNED | HoldReason.UPGRADE,
    tx: PoolClient,
  ): Promise<string | null> {
    const free = await this.inventory.findFreeRooms(t.roomTypeId, t.start, t.occupiedEnd, tx);
    const ids = free.map((r) => r.id);
    const candidates =
      previousRoom && ids.includes(previousRoom)
        ? [previousRoom, ...ids.filter((id) => id !== previousRoom)]
        : ids;
    for (const roomId of candidates) {
      if (await this.tryHold(roomId, t, stayId, reason, tx)) {
        return roomId;
      }
    }
    return null;
  }

  /** A failed INSERT aborts the transaction, so each attempt runs inside a savepoint. */
  private async tryHold(
    roomId: string,
    t: StayTarget,
    stayId: string,
    reason: HoldReason.ASSIGNED | HoldReason.UPGRADE,
    tx: PoolClient,
  ): Promise<boolean> {
    try {
      await withSavepoint(tx, 'hold', () =>
        this.inventory.hold(
          {
            roomId,
            start: t.start,
            occupiedEnd: t.occupiedEnd,
            reason,
            stayId,
          },
          tx,
        ),
      );
      return true;
    } catch (error) {
      if (error instanceof RoomUnavailableError) {
        return false;
      }
      throw error;
    }
  }

  /** Room type, product and instants for the booking state; null if it cannot be sold. */
  private async resolveTarget(
    propertyId: string,
    state: BookingState | undefined,
    tx: PoolClient,
  ): Promise<StayTarget | null> {
    if (!state) {
      return null;
    }
    const target = await this.repository.findTarget(propertyId, state.roomType, state.product, tx);
    if (!target) {
      return null;
    }
    try {
      const range = await this.inventory.resolveRange(
        target.productId,
        { date: state.date, nights: state.nights, startTime: state.startTime },
        tx,
      );
      return { ...target, ...range };
    } catch (error) {
      if (error instanceof InvalidStayRequestError) {
        return null;
      }
      throw error;
    }
  }
}

/** The stay before and after a change often cover the same type and range; send it once. */
function distinct(footprints: Footprint[]): Footprint[] {
  const seen = new Set<string>();
  return footprints.filter((f) => {
    const key = `${f.roomTypeId}|${f.start}|${f.occupiedEnd}`;
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}
