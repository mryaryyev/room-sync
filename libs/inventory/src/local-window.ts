import { InvalidStayRequestError } from './inventory.errors';
import { ProductKind } from './inventory.enum';
import { LocalWindow, ProductRule, StayRequest } from './inventory.types';

/*
 * Turns a product and a local booking request into local start/end wall-clock times.
 * Pure: no time zone math here; the database converts local times to instants
 * with the property's time zone.
 */

const DAY = 24 * 60;

export function toMinutes(time: string): number {
  const m = /^(\d{2}):(\d{2})(?::\d{2})?$/.exec(time);
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) {
    throw new InvalidStayRequestError(`invalid time "${time}"`);
  }
  return Number(m[1]) * 60 + Number(m[2]);
}

function formatMinutes(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function addDays(date: string, days: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) {
    throw new InvalidStayRequestError(`invalid date "${date}"`);
  }
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  if (d.toISOString().slice(0, 10) !== date) {
    throw new InvalidStayRequestError(`invalid date "${date}"`);
  }
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function resolveLocalWindow(product: ProductRule, req: StayRequest): LocalWindow {
  if (product.kind === ProductKind.OVERNIGHT) {
    const nights = req.nights ?? 1;
    if (!Number.isInteger(nights) || nights < 1) {
      throw new InvalidStayRequestError('nights must be a positive integer');
    }
    // The CHECK constraint guarantees both times for OVERNIGHT products.
    const checkIn = toMinutes(product.checkInTime!);
    const checkOut = toMinutes(product.checkOutTime!);
    return {
      startDate: addDays(req.date, 0),
      startTime: formatMinutes(checkIn),
      endDate: addDays(req.date, nights),
      endTime: formatMinutes(checkOut),
      bufferMinutes: product.bufferMinutes,
    };
  }

  if (!req.startTime) {
    throw new InvalidStayRequestError('startTime is required for an hourly product');
  }
  const start = toMinutes(req.startTime);
  if (start < toMinutes(product.sellFrom!) || start > toMinutes(product.sellUntil!)) {
    throw new InvalidStayRequestError(
      `hourly stays start between ${product.sellFrom} and ${product.sellUntil}`,
    );
  }
  const end = start + product.durationMinutes!;
  return {
    startDate: addDays(req.date, 0),
    startTime: formatMinutes(start),
    endDate: addDays(req.date, Math.floor(end / DAY)),
    endTime: formatMinutes(end % DAY),
    bufferMinutes: product.bufferMinutes,
  };
}
