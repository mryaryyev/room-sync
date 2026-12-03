import { HoldReason, ProductKind } from './inventory.enum';

/** A product's selling rule, as stored in the `product` table. Times are local 'HH:MM[:SS]'. */
export interface ProductRule {
  kind: ProductKind;
  checkInTime: string | null;
  checkOutTime: string | null;
  durationMinutes: number | null;
  sellFrom: string | null;
  sellUntil: string | null;
  bufferMinutes: number;
}

/** A product rule plus the time zone of its property. */
export interface ProductWithZone extends ProductRule {
  timezone: string;
}

export interface StayRequest {
  /** Local date 'YYYY-MM-DD': the night (OVERNIGHT) or the day (HOURLY). */
  date: string;
  /** OVERNIGHT only, default 1. */
  nights?: number;
  /** HOURLY only, local 'HH:MM'. */
  startTime?: string;
}

/** Local wall-clock start and end, before time zone conversion. */
export interface LocalWindow {
  startDate: string;
  startTime: string;
  endDate: string;
  endTime: string;
  bufferMinutes: number;
}

/** Instants as ISO strings. `[start, end)` is the guest's stay; `occupiedEnd` adds the buffer. */
export interface StayRange {
  start: string;
  end: string;
  occupiedEnd: string;
}

export interface HoldInput {
  roomId: string;
  start: string;
  occupiedEnd: string;
  reason: HoldReason;
  stayId?: string | null;
}

export interface FreeRoom {
  id: string;
  number: string;
  assignOrder: number;
}

export interface TypeAvailability {
  roomTypeId: string;
  name: string;
  upgradeRank: number;
  total: number;
  free: number;
}
