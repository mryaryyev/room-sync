import { BookingProduct, ChannelEventType, ChannelMode } from '@app/contracts';
import { DEFAULT_SCENARIO, ScenarioConfig, arrivalTime, generateEvents } from '@app/simulation';

const cfg: ScenarioConfig = { ...DEFAULT_SCENARIO, days: 14, bookingsPerDay: 40 };

describe('OTA simulator: generated events', () => {
  const plan = generateEvents(cfg);
  const originals = plan.filter((p) => !p.duplicate);
  const books = originals.filter((p) => p.event.type === ChannelEventType.BOOK);

  it('is deterministic for a seed and different for another seed', () => {
    expect(generateEvents(cfg)).toEqual(plan);
    expect(generateEvents({ ...cfg, seed: 7 })).not.toEqual(plan);
  });

  it('creates one BOOK per booking with version 1', () => {
    expect(books).toHaveLength(cfg.days * cfg.bookingsPerDay);
    expect(books.every((p) => p.event.version === 1 && p.event.booking)).toBe(true);
    const ids = books.map((p) => `${p.channel}/${p.event.externalId}`);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('versions grow in the order the channel creates them', () => {
    const byBooking = new Map<string, typeof originals>();
    for (const p of originals) {
      const key = `${p.channel}/${p.event.externalId}`;
      byBooking.set(key, [...(byBooking.get(key) ?? []), p]);
    }
    for (const events of byBooking.values()) {
      const created = [...events].sort((a, b) => a.at - b.at).map((p) => p.event.version);
      expect(created).toEqual(created.map((_, i) => i + 1));
    }
  });

  it('roughly matches the configured rates', () => {
    const share = (n: number, of: number) => n / of;
    const dup = share(plan.length - originals.length, originals.length);
    const cancel = share(
      originals.filter((p) => p.event.type === ChannelEventType.CANCEL).length,
      books.length,
    );
    const hourly = share(
      books.filter((p) => p.event.booking!.product === BookingProduct.HOURLY).length,
      books.length,
    );
    expect(dup).toBeGreaterThan(0.03);
    expect(dup).toBeLessThan(0.07);
    expect(cancel).toBeGreaterThan(0.07);
    expect(cancel).toBeLessThan(0.13);
    expect(hourly).toBeGreaterThan(0.35);
    expect(hourly).toBeLessThan(0.45);
  });

  it('mode A messages have no notification delay; mode B ones are delayed up to 5 s', () => {
    const a = originals.filter((p) => p.mode === ChannelMode.A);
    const b = originals.filter((p) => p.mode === ChannelMode.B);
    expect(a.length).toBeGreaterThan(0);
    // Reordering may move a message later, so look only at untouched ones.
    expect(a.filter((p) => p.delayMs === 0).length / a.length).toBeGreaterThan(0.9);
    expect(plan.every((p) => p.delayMs >= 0)).toBe(true); // nothing arrives before it is created
    expect(b.filter((p) => p.delayMs <= 5000).length / b.length).toBeGreaterThan(0.9);
  });

  it('delivers some messages out of order (a higher version arrives before a lower one)', () => {
    const seen = new Map<string, number>();
    let inversions = 0;
    for (const p of plan) {
      const key = `${p.channel}/${p.event.externalId}`;
      const max = seen.get(key) ?? 0;
      if (p.event.version < max) inversions += 1;
      seen.set(key, Math.max(max, p.event.version));
    }
    expect(inversions).toBeGreaterThan(0);
  });

  it('is sorted by arrival time and every stay falls inside the period', () => {
    for (let i = 1; i < plan.length; i++) {
      expect(arrivalTime(plan[i], cfg.speed)).toBeGreaterThanOrEqual(
        arrivalTime(plan[i - 1], cfg.speed),
      );
    }
    const last = '2026-12-20';
    expect(
      books.every((p) => p.event.booking!.date >= cfg.startDate && p.event.booking!.date <= last),
    ).toBe(true);
  });
});
