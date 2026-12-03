import { RoomStatus, SegmentKind } from './read-model.enum';

export interface PropertySummary {
  id: string;
  name: string;
  timezone: string;
}

/** The booking behind a stay, as the channel knows it. */
export interface BookingRef {
  channel: string;
  externalId: string;
}

/** A room at one moment (a card on the board). */
export interface RoomCard {
  roomId: string;
  number: string;
  roomType: string;
  status: RoomStatus;
  /** When the current status ends; null when the room is for sale. */
  until: Date | null;
  /** The stay in the room or being cleaned after; null otherwise. */
  booking: BookingRef | null;
  /** Start of the next hold after the moment; null when none. */
  nextStartAt: Date | null;
}

/** A hold on the timeline: a stay (with its cleaning buffer) or a block. */
export interface TimelineSegment {
  kind: SegmentKind;
  start: Date;
  /** Guest leaves (stays) or the block ends. */
  end: Date;
  /** End of the hold, cleaning buffer included. */
  occupiedEnd: Date;
  booking: BookingRef | null;
  /** True when the guest got a higher room type than sold. */
  upgraded: boolean;
}

export interface TimelineRoom {
  roomId: string;
  number: string;
  roomType: string;
  segments: TimelineSegment[];
}

/** A sold stay that could not get a room (step 07). */
export interface ConflictItem {
  id: string;
  booking: BookingRef;
  roomType: string;
  product: string;
  start: Date;
  end: Date;
  reason: string;
  detectedAt: Date;
  resolvedAt: Date | null;
  resolution: string | null;
}

/** "Something changed at this property": the client fetches again. */
export interface InventoryChange {
  propertyId: string;
  changedAt: Date;
}
