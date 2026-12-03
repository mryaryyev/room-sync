import { BookingProduct, ChannelMode } from '@app/contracts';

/**
 * Development property that matches the channel simulator's default scenario:
 * the same room types (Standard 15, Deluxe 10, Suite 5), products and channel codes.
 * Configuration only: no bookings.
 */
export const DEMO_PROPERTY = {
  name: 'Demo Motel',
  timezone: 'Asia/Seoul',
  roomTypes: [
    { name: 'Standard', upgradeRank: 1, rooms: 15, firstNumber: 201 },
    { name: 'Deluxe', upgradeRank: 2, rooms: 10, firstNumber: 301 },
    { name: 'Suite', upgradeRank: 3, rooms: 5, firstNumber: 401 },
  ],
  overnight: { code: BookingProduct.OVERNIGHT, checkIn: '20:00', checkOut: '12:00', buffer: 30 },
  hourly: {
    code: BookingProduct.HOURLY,
    minutes: 240,
    sellFrom: '10:00',
    sellUntil: '22:00',
    buffer: 30,
  },
  channels: [
    { code: 'ota-a', mode: ChannelMode.A },
    { code: 'ota-b1', mode: ChannelMode.B },
    { code: 'ota-b2', mode: ChannelMode.B },
  ],
};

export type DemoProperty = typeof DEMO_PROPERTY;
