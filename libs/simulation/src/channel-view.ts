import { BookingProduct, BookingState, InventoryUpdate } from '@app/contracts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** The simulated property is in Asia/Seoul (UTC+9, no daylight saving). */
const KST_OFFSET = 9 * HOUR;

/**
 * The guest's range as the channel computes it, to check its own view before selling.
 * A real channel knows its own products; these are the demo property's
 * (overnight 20:00 → 12:00, hourly 4 h).
 */
export function stayRange(b: BookingState): { start: number; end: number } {
  const day = Date.parse(`${b.date}T00:00:00Z`) - KST_OFFSET;
  if (b.product === BookingProduct.HOURLY) {
    const [h, m] = (b.startTime ?? '10:00').split(':').map(Number);
    const start = day + h * HOUR + m * MINUTE;
    return { start, end: start + 4 * HOUR };
  }
  return { start: day + 20 * HOUR, end: day + (b.nights ?? 1) * 24 * HOUR + 12 * HOUR };
}

interface ViewEntry {
  start: number;
  end: number;
  free: number;
}

/**
 * What one channel believes it can sell. An update says "N rooms of this type are free for
 * this range"; the channel stops selling a type for any range that overlaps a range it was
 * last told has `keepFree` or fewer free rooms, and sells it again after a later update says
 * otherwise. keepFree 0: stop at full. keepFree 1: last room protection (leave the last room
 * to channels that ask first).
 */
export class ChannelView {
  private readonly byType = new Map<string, Map<string, ViewEntry>>();

  apply(u: InventoryUpdate): void {
    const entries = this.byType.get(u.roomType) ?? new Map<string, ViewEntry>();
    entries.set(`${u.start}|${u.end}`, {
      start: Date.parse(u.start),
      end: Date.parse(u.end),
      free: u.free,
    });
    this.byType.set(u.roomType, entries);
  }

  isClosed(b: BookingState, keepFree = 0): boolean {
    const r = stayRange(b);
    for (const e of this.byType.get(b.roomType)?.values() ?? []) {
      if (e.free <= keepFree && e.start < r.end && r.start < e.end) {
        return true;
      }
    }
    return false;
  }
}
