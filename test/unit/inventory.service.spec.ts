import {
  AssignmentKind,
  HoldReason,
  InventoryService,
  ProductKind,
  ProductNotFoundError,
  assignmentKindFor,
} from '@app/inventory';

const range = { start: 'a', end: 'b', occupiedEnd: 'c' };

function fakeRepository(product: unknown = null) {
  return {
    pool: {},
    findProduct: jest.fn().mockResolvedValue(product),
    toInstants: jest.fn().mockResolvedValue(range),
    lockRoom: jest.fn().mockResolvedValue(undefined),
    insertAssignment: jest.fn().mockResolvedValue('42'),
  };
}

describe('assignmentKindFor', () => {
  it('guests are STAY, owner blocks are BLOCK', () => {
    expect(assignmentKindFor(HoldReason.ASSIGNED)).toBe(AssignmentKind.STAY);
    expect(assignmentKindFor(HoldReason.UPGRADE)).toBe(AssignmentKind.STAY);
    expect(assignmentKindFor(HoldReason.MAINTENANCE)).toBe(AssignmentKind.BLOCK);
    expect(assignmentKindFor(HoldReason.STOP_SELL)).toBe(AssignmentKind.BLOCK);
  });
});

describe('InventoryService', () => {
  it('resolveRange: unknown product → ProductNotFoundError', async () => {
    const service = new InventoryService(fakeRepository(null) as never);
    await expect(service.resolveRange('9', { date: '2026-12-03' })).rejects.toBeInstanceOf(
      ProductNotFoundError,
    );
  });

  it('resolveRange: converts the local window in the property time zone', async () => {
    const repo = fakeRepository({
      kind: ProductKind.OVERNIGHT,
      checkInTime: '20:00',
      checkOutTime: '12:00',
      durationMinutes: null,
      sellFrom: null,
      sellUntil: null,
      bufferMinutes: 30,
      timezone: 'Asia/Seoul',
    });
    const service = new InventoryService(repo as never);
    await expect(service.resolveRange('1', { date: '2026-12-03' })).resolves.toBe(range);
    expect(repo.toInstants).toHaveBeenCalledWith(
      expect.objectContaining({ startDate: '2026-12-03', endDate: '2026-12-04' }),
      'Asia/Seoul',
      undefined,
    );
  });

  it('hold inside a caller transaction: locks the room, then inserts, on the same client', async () => {
    const repo = fakeRepository();
    const service = new InventoryService(repo as never);
    const tx = {} as never;
    const input = { roomId: '7', ...range, reason: HoldReason.MAINTENANCE };

    await expect(service.hold(input, tx)).resolves.toBe('42');
    expect(repo.lockRoom).toHaveBeenCalledWith('7', tx);
    expect(repo.insertAssignment).toHaveBeenCalledWith(input, AssignmentKind.BLOCK, tx);
    expect(repo.lockRoom.mock.invocationCallOrder[0]).toBeLessThan(
      repo.insertAssignment.mock.invocationCallOrder[0],
    );
  });
});
