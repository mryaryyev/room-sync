import { BookingProduct, BookingState, ChannelEventType, ChannelMode } from '@app/contracts';
import { arrivalTime } from './clock';
import { Rng } from './rng';
import { PlannedEvent, ScenarioConfig } from './simulation.types';

const DAY_MS = 24 * 60 * 60 * 1000;
const SIM_EPOCH = Date.UTC(2026, 0, 1);

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function randomState(rng: Rng, cfg: ScenarioConfig, day: number): BookingState {
  const roomType = rng.weighted(cfg.roomTypes.map((t) => ({ value: t.name, weight: t.weight })));
  const date = addDays(cfg.startDate, day);
  if (rng.chance(cfg.hourlyShare)) {
    const hour = rng.int(10, 20);
    return {
      roomType,
      product: BookingProduct.HOURLY,
      date,
      startTime: `${String(hour).padStart(2, '0')}:00`,
    };
  }
  return { roomType, product: BookingProduct.OVERNIGHT, date, nights: rng.chance(0.85) ? 1 : 2 };
}

function modified(rng: Rng, s: BookingState): Partial<BookingState> {
  return s.product === BookingProduct.OVERNIGHT
    ? { nights: (s.nights ?? 1) === 1 ? 2 : 1 }
    : { startTime: `${String(rng.int(10, 20)).padStart(2, '0')}:00` };
}

/**
 * Builds every message of the scenario, sorted by when it reaches us.
 * Pure and deterministic: same config, same output.
 */
export function generateEvents(cfg: ScenarioConfig): PlannedEvent[] {
  const rng = new Rng(cfg.seed);
  const out: PlannedEvent[] = [];
  const seq = new Map<string, number>();
  const channelPick = cfg.channels.map((c) => ({ value: c, weight: c.weight }));
  const delay = (mode: ChannelMode) =>
    mode === ChannelMode.B ? rng.int(cfg.notifyDelayMs.min, cfg.notifyDelayMs.max) : 0;
  const byArrival = (a: PlannedEvent, b: PlannedEvent) =>
    arrivalTime(a, cfg.speed) - arrivalTime(b, cfg.speed);

  for (let day = 0; day < cfg.days; day++) {
    for (let i = 0; i < cfg.bookingsPerDay; i++) {
      const ch = rng.weighted(channelPick);
      const n = (seq.get(ch.code) ?? 0) + 1;
      seq.set(ch.code, n);
      const externalId = `${ch.code}-${String(n).padStart(5, '0')}`;
      // Sold on the day of the stay: motels sell mostly same-day (hourly stays especially).
      const at = day * DAY_MS + rng.int(0, DAY_MS - 1);
      const state = randomState(rng, cfg, day);
      const plan = (version: number, type: ChannelEventType, t: number, b?: BookingState) =>
        out.push({
          channel: ch.code,
          mode: ch.mode,
          at: t,
          delayMs: delay(ch.mode),
          duplicate: false,
          event: {
            externalId,
            version,
            type,
            booking: b,
            occurredAt: new Date(SIM_EPOCH + t).toISOString(),
          },
        });

      plan(1, ChannelEventType.BOOK, at, state);
      let version = 1;
      let last = at;
      if (rng.chance(cfg.modifyRate)) {
        version += 1;
        last += rng.int(60_000, 3_600_000);
        plan(version, ChannelEventType.MODIFY, last, { ...state, ...modified(rng, state) });
      }
      if (rng.chance(cfg.cancelRate)) {
        version += 1;
        last += rng.int(60_000, 3_600_000);
        plan(version, ChannelEventType.CANCEL, last);
      }
    }
  }

  // Retries: the same message again, a little later.
  for (const p of [...out]) {
    if (rng.chance(cfg.duplicateRate)) {
      out.push({ ...p, duplicate: true, delayMs: p.delayMs + rng.int(200, 3000) });
    }
  }

  out.sort(byArrival);

  // Reordering: hold a message back until just after the next message of the same booking,
  // so the higher version arrives first. Nothing arrives before it was created.
  for (let i = 0; i < out.length; i++) {
    if (!out[i].duplicate && rng.chance(cfg.reorderRate)) {
      const j = out.findIndex(
        (p, k) =>
          k > i && p.channel === out[i].channel && p.event.externalId === out[i].event.externalId,
      );
      if (j > 0) {
        const wait = arrivalTime(out[j], cfg.speed) - out[i].at / cfg.speed + 1;
        out[i] = { ...out[i], delayMs: Math.ceil(wait) };
        out.sort(byArrival);
      }
    }
  }
  return out;
}
