import { DEMO_PROPERTY } from '@app/booking';
import { DEFAULT_SCENARIO } from '@app/simulation';

describe('demo property', () => {
  it('has the channels and room types the simulator sends to', () => {
    expect(DEMO_PROPERTY.channels).toEqual(
      DEFAULT_SCENARIO.channels.map(({ code, mode }) => ({ code, mode })),
    );
    expect(DEMO_PROPERTY.roomTypes.map((t) => [t.name, t.rooms])).toEqual(
      DEFAULT_SCENARIO.roomTypes.map((t) => [t.name, t.weight]),
    );
  });
});
