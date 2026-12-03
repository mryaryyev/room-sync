export enum ChannelEventType {
  BOOK = 'BOOK',
  MODIFY = 'MODIFY',
  CANCEL = 'CANCEL',
}

/** A: the channel asks before confirming the sale. B: it sells first and tells us later. */
export enum ChannelMode {
  A = 'A',
  B = 'B',
}

/** Product code as channels send it. */
export enum BookingProduct {
  OVERNIGHT = 'OVERNIGHT',
  HOURLY = 'HOURLY',
}

/** What the intake API answers. HTTP 200 for everything except a mode A rejection (409). */
export enum IntakeResult {
  /** Stored and queued. */
  ACCEPTED = 'ACCEPTED',
  /** The same (channel, externalId, version) was seen before. */
  DUPLICATE = 'DUPLICATE',
  /** Mode A only: no room, the channel must not sell. */
  REJECTED = 'REJECTED',
}
