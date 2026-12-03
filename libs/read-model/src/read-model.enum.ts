/** What a room card shows at a given moment. */
export enum RoomStatus {
  /** Free: nothing holds the room now (판매중). */
  FOR_SALE = 'FOR_SALE',
  /** A guest on an overnight stay (숙박). */
  OVERNIGHT = 'OVERNIGHT',
  /** A guest on an hourly stay (대실). */
  HOURLY = 'HOURLY',
  /** The guest left; the cleaning buffer is still running (청소). */
  CLEANING = 'CLEANING',
  /** Blocked for maintenance (점검). */
  MAINTENANCE = 'MAINTENANCE',
  /** Blocked from sale by the owner. */
  STOP_SELL = 'STOP_SELL',
}

/** One bar on the timeline. */
export enum SegmentKind {
  OVERNIGHT = 'OVERNIGHT',
  HOURLY = 'HOURLY',
  MAINTENANCE = 'MAINTENANCE',
  STOP_SELL = 'STOP_SELL',
}
