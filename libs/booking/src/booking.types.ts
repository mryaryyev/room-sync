import type { ChannelEvent, ChannelEventType, ChannelMode, InventoryUpdate } from '@app/contracts';
import { BookingStatus, EventResult } from './booking.enum';

export interface Channel {
  id: string;
  propertyId: string;
  mode: ChannelMode;
}

/** A stored channel event with its channel's mode and property, as the worker needs it. */
export interface StoredEvent {
  id: string;
  channelId: string;
  externalId: string;
  version: number;
  type: ChannelEventType;
  payload: ChannelEvent;
  result: EventResult | null;
  mode: ChannelMode;
  propertyId: string;
}

export interface BookingRecord {
  id: string;
  version: number;
  status: BookingStatus;
}

/** Room type and product a booking state points at. */
export interface BookingTarget {
  roomTypeId: string;
  productId: string;
  bufferMinutes: number;
}

/** What a stay holds: type, product and the resolved instants (buffer included in occupiedEnd). */
export interface StayTarget extends BookingTarget {
  start: string;
  end: string;
  occupiedEnd: string;
}

/** The job put on a property's queue. The event itself is read from PostgreSQL. */
export interface EventJob {
  eventId: string;
}

/** A room type and range whose availability may have changed (buffer included). */
export interface Footprint {
  roomTypeId: string;
  start: string;
  occupiedEnd: string;
}

/** The worker's decision plus the inventory updates written in the same transaction. */
export interface ProcessOutcome {
  result: EventResult;
  /** Outbox rows to deliver; empty when the event had already been processed. */
  pushIds: string[];
}

/** What changed the availability: a channel event or an owner's action (a block). */
export type PushCause = { eventId: string } | { operatorActionId: string };

/** The job put on the inventory push queue. The update itself is read from PostgreSQL. */
export interface PushJob {
  pushId: string;
}

/** An undelivered update, ready to send. */
export interface PendingPush {
  id: string;
  url: string;
  update: InventoryUpdate;
}
