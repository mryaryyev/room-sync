import { Injectable, Logger } from '@nestjs/common';
import { InventoryPushService, PushQueueService } from '@app/booking';
import { withTransaction } from '@app/database';
import {
  HoldReason,
  InventoryService,
  RoomUnavailableError,
  TypeAvailability,
} from '@app/inventory';
import { InventorySignalService, ReadModelService } from '@app/read-model';
import { ActionOutcome, Confirmation, OperatorActionKind } from './operator.enum';
import { BlockNotFoundError, InvalidBlockRangeError, RoomNotFoundError } from './operator.errors';
import { OperatorRepository } from './operator.repository';
import {
  ActionResult,
  ActiveBlock,
  Actor,
  BlockPreview,
  BlockRequest,
  LocalRange,
  ReleasePreview,
} from './operator.types';

/** The longest block (and availability range) one call may ask for. */
export const MAX_RANGE_DAYS = 31;

const LOCAL_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

/** 'YYYY-MM-DDTHH:MM' that is a real calendar date and time (no 2026-02-30, no 25:00). */
export function isLocalTime(value: string): boolean {
  if (!LOCAL_TIME.test(value)) {
    return false;
  }
  const parsed = new Date(`${value}:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 16) === value;
}

/**
 * What the owner may change by hand: take a room off sale for a time (a block) and put it back.
 * Every change is written in one transaction with its action log row and its inventory updates
 * (outbox), then queued and signalled like a channel event. Reads that the AI tools need in local
 * time (availability, active blocks) live here too.
 *
 * Writes take a preview first: callers show it to the person before they confirm.
 */
@Injectable()
export class OperatorService {
  private readonly logger = new Logger(OperatorService.name);

  constructor(
    private readonly repository: OperatorRepository,
    private readonly readModel: ReadModelService,
    private readonly inventory: InventoryService,
    private readonly pushes: InventoryPushService,
    private readonly pushQueue: PushQueueService,
    private readonly signal: InventorySignalService,
  ) {}

  /**
   * Local range at the property → instants. `future`: the range must end after `now`
   * (a block in the past would change nothing).
   */
  async localRange(
    propertyId: string,
    from: string,
    to: string,
    opts: { future: boolean; now?: Date } = { future: false },
  ): Promise<LocalRange> {
    await this.readModel.mustExist(propertyId);
    if (!isLocalTime(from) || !isLocalTime(to)) {
      throw new InvalidBlockRangeError(`bad local time ${from} / ${to}`);
    }
    const timezone = (await this.repository.timezone(propertyId)) as string;
    const { start, end } = await this.repository.toInstants(from, to, timezone);
    const days = (end.getTime() - start.getTime()) / 86_400_000;
    if (!(days > 0) || days > MAX_RANGE_DAYS) {
      throw new InvalidBlockRangeError(`range ${from} – ${to} is empty or too long`);
    }
    if (opts.future && end <= (opts.now ?? new Date())) {
      throw new InvalidBlockRangeError(`range ${from} – ${to} is over`);
    }
    return { timezone, start, end };
  }

  /** Free and total rooms per type for a local range. */
  async availability(
    propertyId: string,
    from: string,
    to: string,
  ): Promise<{ range: LocalRange; types: TypeAvailability[] }> {
    const range = await this.localRange(propertyId, from, to);
    const types = await this.inventory.availability(
      propertyId,
      range.start.toISOString(),
      range.end.toISOString(),
    );
    return { range, types };
  }

  /** Active blocks that end after `now`. */
  async blocks(propertyId: string, now: Date = new Date()): Promise<ActiveBlock[]> {
    await this.readModel.mustExist(propertyId);
    return this.repository.activeBlocks(propertyId, now);
  }

  /** What blocking would do. Writes nothing. */
  async previewBlock(req: BlockRequest, now: Date = new Date()): Promise<BlockPreview> {
    const range = await this.localRange(req.propertyId, req.from, req.to, { future: true, now });
    const room = await this.repository.findRoom(req.propertyId, req.roomNumber);
    if (!room) {
      throw new RoomNotFoundError(req.propertyId, req.roomNumber);
    }
    return {
      propertyId: req.propertyId,
      timezone: range.timezone,
      room,
      reason: req.reason,
      start: range.start,
      end: range.end,
      overlapping: await this.repository.overlapping(room.roomId, range.start, range.end),
      channels: await this.repository.pushChannels(req.propertyId),
    };
  }

  /**
   * Blocks the room. The room row is locked and the EXCLUDE constraint decides: if anything
   * took the room after the preview, nothing is written and the outcome is REFUSED.
   */
  async block(
    req: BlockRequest,
    actor: Actor,
    confirmation: Confirmation,
    now: Date = new Date(),
  ): Promise<ActionResult> {
    const p = await this.previewBlock(req, now);
    const log = {
      propertyId: req.propertyId,
      actor: actor.name,
      source: actor.source,
      action: OperatorActionKind.BLOCK_ROOM,
      input: req,
      confirmation,
    };
    try {
      const written = await withTransaction(this.repository.pool, async (tx) => {
        const blockId = await this.inventory.hold(
          {
            roomId: p.room.roomId,
            start: p.start.toISOString(),
            occupiedEnd: p.end.toISOString(),
            reason: HoldReason[req.reason],
          },
          tx,
        );
        const actionId = await this.repository.insertAction(
          { ...log, outcome: ActionOutcome.APPLIED, assignmentId: blockId },
          tx,
        );
        const pushIds = await this.pushes.record(
          req.propertyId,
          [
            {
              roomTypeId: p.room.roomTypeId,
              start: p.start.toISOString(),
              occupiedEnd: p.end.toISOString(),
            },
          ],
          { operatorActionId: actionId },
          tx,
        );
        return { blockId, actionId, pushIds };
      });
      await this.afterCommit(req.propertyId, written.pushIds);
      this.logger.log(`room ${req.roomNumber} blocked by ${actor.name} (${written.blockId})`);
      return {
        actionId: written.actionId,
        outcome: ActionOutcome.APPLIED,
        blockId: written.blockId,
        updates: written.pushIds.length,
      };
    } catch (error) {
      if (!(error instanceof RoomUnavailableError)) {
        throw error;
      }
      const actionId = await this.repository.insertAction({
        ...log,
        outcome: ActionOutcome.REFUSED,
        assignmentId: null,
      });
      return { actionId, outcome: ActionOutcome.REFUSED, blockId: null, updates: 0 };
    }
  }

  /** What releasing would do. Writes nothing. */
  async previewRelease(propertyId: string, blockId: string): Promise<ReleasePreview> {
    await this.readModel.mustExist(propertyId);
    const block = /^\d{1,18}$/.test(blockId)
      ? await this.repository.findBlock(propertyId, blockId)
      : null;
    if (!block) {
      throw new BlockNotFoundError(blockId);
    }
    return { block, channels: await this.repository.pushChannels(propertyId) };
  }

  /** Puts the room back on sale. The block row stays (inactive) for history. */
  async release(
    propertyId: string,
    blockId: string,
    actor: Actor,
    confirmation: Confirmation,
  ): Promise<ActionResult> {
    await this.previewRelease(propertyId, blockId);
    const written = await withTransaction(this.repository.pool, async (tx) => {
      const block = await this.repository.findBlock(propertyId, blockId, tx);
      if (!block) {
        throw new BlockNotFoundError(blockId); // released by someone else meanwhile
      }
      await this.inventory.release(blockId, tx);
      const actionId = await this.repository.insertAction(
        {
          propertyId,
          actor: actor.name,
          source: actor.source,
          action: OperatorActionKind.RELEASE_BLOCK,
          input: { propertyId, blockId },
          confirmation,
          outcome: ActionOutcome.APPLIED,
          assignmentId: blockId,
        },
        tx,
      );
      const pushIds = await this.pushes.record(
        propertyId,
        [
          {
            roomTypeId: block.room.roomTypeId,
            start: block.start.toISOString(),
            occupiedEnd: block.end.toISOString(),
          },
        ],
        { operatorActionId: actionId },
        tx,
      );
      return { actionId, pushIds };
    });
    await this.afterCommit(propertyId, written.pushIds);
    this.logger.log(`block ${blockId} released by ${actor.name}`);
    return {
      actionId: written.actionId,
      outcome: ActionOutcome.APPLIED,
      blockId,
      updates: written.pushIds.length,
    };
  }

  /** The person said no: nothing changes, but the request is kept in the log. */
  declined(
    action: OperatorActionKind,
    propertyId: string,
    input: object,
    actor: Actor,
    confirmation: Confirmation,
    assignmentId: string | null = null,
  ): Promise<string> {
    return this.repository.insertAction({
      propertyId,
      actor: actor.name,
      source: actor.source,
      action,
      input,
      confirmation,
      outcome: ActionOutcome.DECLINED,
      assignmentId,
    });
  }

  /**
   * Queue the updates and tell the screens. Both may fail without undoing the change:
   * the worker re-queues undelivered updates, and a lost signal only delays the screen.
   */
  private async afterCommit(propertyId: string, pushIds: string[]): Promise<void> {
    try {
      await this.pushQueue.enqueue(pushIds);
    } catch (error) {
      this.logger.warn(`updates not queued, the worker will resend: ${(error as Error).message}`);
    }
    await this.signal.publish(propertyId);
  }
}
