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
