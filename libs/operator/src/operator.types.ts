import type { BookingRef } from '@app/read-model';
import { ActionOutcome, ActionSource, BlockReason } from './operator.enum';

/** Who acts: the name of the access token, and the door it came through. */
export interface Actor {
  name: string;
  source: ActionSource;
}

/** Times are local to the property, 'YYYY-MM-DDTHH:MM'; `to` is exclusive. */
export interface BlockRequest {
  propertyId: string;
  roomNumber: string;
  reason: BlockReason;
  from: string;
  to: string;
}

export interface RoomRef {
  roomId: string;
  number: string;
  roomType: string;
  roomTypeId: string;
}

/** An active hold that overlaps the asked range: a stay (with its buffer) or a block. */
export interface OverlappingHold {
  kind: 'STAY' | 'BLOCK';
  reason: string;
  start: Date;
  /** End of the hold, cleaning buffer included. */
  end: Date;
  booking: BookingRef | null;
}

/** What a block would do, before anything is written. */
export interface BlockPreview {
  propertyId: string;
  timezone: string;
  room: RoomRef;
  reason: BlockReason;
  start: Date;
  end: Date;
  /** Non-empty: the room is not free for the range and the block would be refused. */
  overlapping: OverlappingHold[];
  /** Channels that get an inventory update when it is applied. */
  channels: string[];
}

export interface ActiveBlock {
  id: string;
  propertyId: string;
  timezone: string;
  room: RoomRef;
  reason: BlockReason;
  start: Date;
  end: Date;
  /** Token name that placed it; null for blocks from the seed. */
  createdBy: string | null;
}

export interface ReleasePreview {
  block: ActiveBlock;
  channels: string[];
}

export interface ActionResult {
  actionId: string;
  outcome: ActionOutcome;
  /** The block written or released; null when nothing was written. */
  blockId: string | null;
  /** Inventory updates queued for the channels. */
  updates: number;
}

/** Instants of a local range at a property. */
export interface LocalRange {
  timezone: string;
  start: Date;
  end: Date;
}
