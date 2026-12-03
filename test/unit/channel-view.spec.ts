import { BookingProduct } from '@app/contracts';
import { ChannelView, stayRange } from '@app/simulation';

const night = {
  roomType: 'Standard',
  product: BookingProduct.OVERNIGHT,
  date: '2026-12-07',
  nights: 1,
};
const update = (free: number) => ({
  roomType: 'Standard',
  start: '2026-12-07T11:00:00.000Z',
  end: '2026-12-08T03:30:00.000Z',
  free,
});

describe('Simulator channel view', () => {
  it('computes the guest range in KST (overnight and hourly)', () => {
    const r = stayRange(night);
    expect(new Date(r.start).toISOString()).toBe('2026-12-07T11:00:00.000Z');
    expect(new Date(r.end).toISOString()).toBe('2026-12-08T03:00:00.000Z');
    const h = stayRange({ ...night, product: BookingProduct.HOURLY, startTime: '14:30' });
    expect(new Date(h.start).toISOString()).toBe('2026-12-07T05:30:00.000Z');
    expect(new Date(h.end).toISOString()).toBe('2026-12-07T09:30:00.000Z');
  });

  it('closes a type only for ranges overlapping a "0 free" update, and reopens it', () => {
    const v = new ChannelView();
    expect(v.isClosed(night)).toBe(false);
    v.apply(update(0));
    expect(v.isClosed(night)).toBe(true);
    expect(v.isClosed({ ...night, roomType: 'Deluxe' })).toBe(false);
    expect(v.isClosed({ ...night, date: '2026-12-09' })).toBe(false);
    v.apply(update(1));
    expect(v.isClosed(night)).toBe(false);
  });

  it('last room protection: with keepFree 1 the type closes when one room is left', () => {
    const v = new ChannelView();
    v.apply(update(2));
    expect(v.isClosed(night, 1)).toBe(false);
    v.apply(update(1));
    expect(v.isClosed(night)).toBe(false); // a channel without protection still sells
    expect(v.isClosed(night, 1)).toBe(true);
  });
});
