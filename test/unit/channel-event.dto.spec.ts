import { ValidationPipe } from '@nestjs/common';
import { ChannelEventDto } from '../../apps/room-sync-api/src/components/channel-intake/dto/channel-event.dto';

/** The same pipe settings as CommonModule registers. */
const pipe = new ValidationPipe({ whitelist: true, transform: true });
const validate = (body: unknown) =>
  pipe.transform(body, { type: 'body', metatype: ChannelEventDto });

const book = {
  externalId: 'ota-b1-00001',
  version: 1,
  type: 'BOOK',
  occurredAt: '2026-12-07T09:00:00Z',
  booking: { roomType: 'Standard', product: 'HOURLY', date: '2026-12-07', startTime: '14:00' },
};

describe('ChannelEventDto', () => {
  it('accepts a BOOK with its booking state', async () => {
    await expect(validate(book)).resolves.toBeInstanceOf(ChannelEventDto);
  });

  it('accepts a CANCEL without a booking state', async () => {
    const cancel = { ...book, version: 2, type: 'CANCEL', booking: undefined };
    await expect(validate(cancel)).resolves.toBeDefined();
  });

  it.each([
    ['BOOK without booking state', { ...book, booking: undefined }],
    ['version 0', { ...book, version: 0 }],
    ['unknown type', { ...book, type: 'UPSERT' }],
    ['unknown product', { ...book, booking: { ...book.booking, product: 'DAY_USE' } }],
    ['date not YYYY-MM-DD', { ...book, booking: { ...book.booking, date: '07.12.2026' } }],
    ['occurredAt not ISO', { ...book, occurredAt: 'yesterday' }],
  ])('rejects %s', async (_name, body) => {
    await expect(validate(body)).rejects.toThrow();
  });

  it('drops unknown fields (whitelist)', async () => {
    const dto = (await validate({ ...book, price: 99 })) as unknown as Record<string, unknown>;
    expect(dto.price).toBeUndefined();
  });
});
