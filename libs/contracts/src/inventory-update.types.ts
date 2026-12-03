/**
 * What we send a channel after every change: how many rooms of a type are still free
 * for a range. Channels sell types, not rooms, so the count alone is enough.
 */
export interface InventoryUpdate {
  roomType: string;
  /** Range whose availability changed (ISO instants; cleaning buffer included in `end`). */
  start: string;
  end: string;
  free: number;
}

/** Where a channel receives updates, relative to its base URL. */
export const inventoryPushPath = (channelCode: string): string =>
  `/channels/${encodeURIComponent(channelCode)}/inventory`;

/**
 * A channel's answer to "list your recent bookings" (the health probe). An empty list is a
 * healthy answer: the connection works, nothing was sold.
 */
export interface ChannelBookingList {
  /** The channel's latest bookings, newest first. */
  bookings: ChannelBookingEntry[];
}

/** One booking in a channel's list: enough to check that its events reached us. */
export interface ChannelBookingEntry {
  externalId: string;
  /** When the channel sold it (ISO instant); recent sales may still be on their way. */
  soldAt: string;
}

/** Where a channel lists its recent bookings, relative to its base URL. */
export const channelBookingsPath = (channelCode: string): string =>
  `/channels/${encodeURIComponent(channelCode)}/bookings`;
