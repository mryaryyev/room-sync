import { BookingProduct, ChannelEventType, IntakeResult } from './channel-event.enum';

/** A booking as the channel sees it after a change. */
export interface BookingState {
  /** Room type name as the channel lists it, e.g. "Standard". */
  roomType: string;
  product: BookingProduct;
  /** Local date in the property time zone, YYYY-MM-DD. */
  date: string;
  /** OVERNIGHT only. */
  nights?: number;
  /** HOURLY only, local HH:MM. */
  startTime?: string;
}

/**
 * The message a sales channel sends about one of its bookings. It carries the full state,
 * not a diff, so a later version can be applied even if an earlier one never arrived.
 */
export interface ChannelEvent {
  /** The channel's own booking number. Unique per channel. */
  externalId: string;
  /** Increases with every change the channel makes to this booking. */
  version: number;
  type: ChannelEventType;
  /** Full state after this change. Omitted for CANCEL. */
  booking?: BookingState;
  /** When the channel created this version (ISO). */
  occurredAt: string;
}

export interface IntakeResponse {
  result: IntakeResult;
}
