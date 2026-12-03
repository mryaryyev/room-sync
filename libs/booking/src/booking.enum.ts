/** The worker's decision for one channel event (stored in `channel_event.result`). */
export enum EventResult {
  ASSIGNED = 'ASSIGNED',
  /** Mode B: sold, but no room of the type is free. The stay is kept for later handling. */
  UNASSIGNED = 'UNASSIGNED',
  /** Mode A: no room, the channel will not sell. */
  REJECTED = 'REJECTED',
  CANCELLED = 'CANCELLED',
  /** An older version than what was already applied. */
  STALE = 'STALE',
  /** Unknown room type or product, or the request does not fit the product. */
  INVALID = 'INVALID',
}

/** Matches the CHECK on `channel_booking.status`. */
export enum BookingStatus {
  ACTIVE = 'ACTIVE',
  CANCELLED = 'CANCELLED',
  /** Mode A asked and we said no; the channel did not sell it. */
  REJECTED = 'REJECTED',
}
