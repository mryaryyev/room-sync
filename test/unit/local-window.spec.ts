import {
  InvalidStayRequestError,
  ProductKind,
  ProductRule,
  StayRequest,
  resolveLocalWindow,
} from '@app/inventory';

const overnight: ProductRule = {
  kind: ProductKind.OVERNIGHT,
  checkInTime: '20:00:00',
  checkOutTime: '12:00:00',
  durationMinutes: null,
  sellFrom: null,
  sellUntil: null,
  bufferMinutes: 30,
};

const hourly: ProductRule = {
  kind: ProductKind.HOURLY,
  checkInTime: null,
  checkOutTime: null,
  durationMinutes: 240,
  sellFrom: '10:00',
  sellUntil: '22:00',
  bufferMinutes: 30,
};

describe('resolveLocalWindow', () => {
  it('overnight: check-in on the date, check-out the next day', () => {
    expect(resolveLocalWindow(overnight, { date: '2026-12-31' })).toEqual({
      startDate: '2026-12-31',
      startTime: '20:00',
      endDate: '2027-01-01',
      endTime: '12:00',
      bufferMinutes: 30,
    });
  });

  it('overnight: several nights', () => {
    const w = resolveLocalWindow(overnight, { date: '2026-02-27', nights: 3 });
    expect([w.endDate, w.endTime]).toEqual(['2026-03-02', '12:00']);
  });

  it('hourly: fixed length from the start time', () => {
    const w = resolveLocalWindow(hourly, { date: '2026-12-03', startTime: '10:00' });
    expect([w.startTime, w.endDate, w.endTime]).toEqual(['10:00', '2026-12-03', '14:00']);
  });

  it('hourly: a late start ends after midnight', () => {
    const w = resolveLocalWindow(hourly, { date: '2026-12-03', startTime: '22:00' });
    expect([w.endDate, w.endTime]).toEqual(['2026-12-04', '02:00']);
  });

  it.each<[StayRequest, string]>([
    [{ date: '2026-12-03', startTime: '09:59' }, 'before the selling window'],
    [{ date: '2026-12-03', startTime: '22:01' }, 'after the selling window'],
    [{ date: '2026-12-03' }, 'without a start time'],
    [{ date: '2026-02-30', startTime: '10:00' }, 'on a date that does not exist'],
    [{ date: '2026-12-03', startTime: '25:00' }, 'at an invalid time'],
  ])('hourly: rejects %j (%s)', (req) => {
    expect(() => resolveLocalWindow(hourly, req)).toThrow(InvalidStayRequestError);
  });

  it('overnight: rejects zero nights', () => {
    expect(() => resolveLocalWindow(overnight, { date: '2026-12-03', nights: 0 })).toThrow(
      InvalidStayRequestError,
    );
  });
});
