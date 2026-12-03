/** The worker's decision for one channel event (stored in `channel_event.result`). */
export enum EventResult {
  ASSIGNED = 'ASSIGNED',
  /** The type was full; placed in a type up at the same price (`assignment.reason = UPGRADE`). */
  UPGRADED = 'UPGRADED',
  /** Sold, but no room in the type or the types up: the stay is kept and a conflict is opened. */
  CONFLICT = 'CONFLICT',
  /** Mode A: no room, the channel will not sell. */
  REJECTED = 'REJECTED',
  CANCELLED = 'CANCELLED',
  /** An older version than what was already applied. */
  STALE = 'STALE',
  /** Unknown room type or product, or the request does not fit the product. */
  INVALID = 'INVALID',
}

/** Matches the CHECK on `conflict.resolution`. */
export enum ConflictResolution {
  /** A later change found a room. */
  ASSIGNED = 'ASSIGNED',
  CANCELLED = 'CANCELLED',
}

/** Matches the CHECK on `channel_booking.status`. */
export enum BookingStatus {
  ACTIVE = 'ACTIVE',
  CANCELLED = 'CANCELLED',
  /** Mode A asked and we said no; the channel did not sell it. */
  REJECTED = 'REJECTED',
}
