import type { ChannelEvent, ChannelEventType, ChannelMode } from '@app/contracts';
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
