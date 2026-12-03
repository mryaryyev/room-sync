import { Test, TestingModule } from '@nestjs/testing';
import { Pool } from 'pg';
import { PushQueueService } from '@app/booking';
import { AppConfigModule } from '@app/config';
import {
  ActionOutcome,
  ActionSource,
  BlockNotFoundError,
  BlockReason,
  BlockRequest,
  Confirmation,
  InvalidBlockRangeError,
  OperatorActionKind,
  OperatorModule,
  OperatorService,
  RoomNotFoundError,
  isLocalTime,
} from '@app/operator';
import { InventorySignalService, PropertyNotFoundError } from '@app/read-model';
import { SmallMotel, openTestDb, resetDb, seedSmallMotel } from './fixtures';

/** Local time at the test property (Asia/Seoul). */
const kst = (local: string) => new Date(`${local}:00+09:00`);
/** The tests' "now": the start of 2026-12-07 in Seoul. */
const NOW = kst('2026-12-07T00:00');
const owner = { name: 'owner', source: ActionSource.MCP };

describe('Operator: room blocks with a preview, an action log and channel updates (real PostgreSQL + Redis)', () => {
  let pool: Pool;
  let moduleRef: TestingModule;
  let operator: OperatorService;
  let signal: InventorySignalService;
  let queued: string[];
  let motel: SmallMotel;

  beforeAll(async () => {
    pool = await openTestDb();
    moduleRef = await Test.createTestingModule({
      imports: [AppConfigModule.forRoot(), OperatorModule],
    }).compile();
    moduleRef.useLogger(false);
    await moduleRef.init();
    operator = moduleRef.get(OperatorService);
    signal = moduleRef.get(InventorySignalService);
    // No worker in this test: keep the queued ids instead of filling Redis.
    jest.spyOn(moduleRef.get(PushQueueService), 'enqueue').mockImplementation(async (ids) => {
      queued.push(...ids);
    });
  });

  beforeEach(async () => {
    await resetDb(pool);
    motel = await seedSmallMotel(pool);
    await pool.query(`UPDATE channel SET push_url = 'http://localhost:1/push'`);
    queued = [];
  });

  afterAll(async () => {
    await moduleRef.close();
    await pool.end();
  });

  const request = (over: Partial<BlockRequest> = {}): BlockRequest => ({
    propertyId: motel.propertyId,
    roomNumber: '301',
    reason: BlockReason.MAINTENANCE,
    from: '2026-12-07T14:00',
    to: '2026-12-07T18:00',
    ...over,
  });

  /** A guest in room 302 from 13:00 to 17:00, plus the 30-minute buffer. */
  async function guestIn302(): Promise<void> {
    const stayId = await motel.newStay();
    await pool.query(
      `INSERT INTO assignment (room_id, kind, stay_id, occupied, reason)
       VALUES ($1, 'STAY', $2, tstzrange($3, $4), 'ASSIGNED')`,
      [motel.deluxeRooms[1], stayId, kst('2026-12-07T13:00'), kst('2026-12-07T17:30')],
    );
  }

  const actions = async () =>
    (
      await pool.query<{ action: string; outcome: string; actor: string; confirmation: string }>(
        'SELECT action, outcome, actor, confirmation FROM operator_action ORDER BY id',
      )
    ).rows;

  it('local times: real calendar values only', () => {
    expect(isLocalTime('2026-12-07T14:00')).toBe(true);
    expect(isLocalTime('2026-02-30T10:00')).toBe(false);
    expect(isLocalTime('2026-12-07T24:00')).toBe(false);
    expect(isLocalTime('2026-12-07 14:00')).toBe(false);
    expect(isLocalTime('2026-12-07T14:00:00')).toBe(false);
  });

  it('preview: local times become instants in the property time zone; nothing is written', async () => {
    await guestIn302();
    const free = await operator.previewBlock(request(), NOW);
    expect(free.start.toISOString()).toBe('2026-12-07T05:00:00.000Z');
    expect(free.end.toISOString()).toBe('2026-12-07T09:00:00.000Z');
    expect(free.timezone).toBe('Asia/Seoul');
    expect(free.room).toMatchObject({ number: '301', roomType: 'Deluxe' });
    expect(free.overlapping).toEqual([]);
    expect(free.channels).toEqual(['test']);

    const taken = await operator.previewBlock(request({ roomNumber: '302' }), NOW);
    expect(taken.overlapping).toEqual([
      expect.objectContaining({
        kind: 'STAY',
        end: kst('2026-12-07T17:30'),
        booking: { channel: 'test', externalId: 't-1' },
      }),
    ]);
    expect(await actions()).toEqual([]);
  });

  it('block: one transaction writes the block, the log row and an update per channel; then signals', async () => {
    const changes = await signal.changes(motel.propertyId);
    const next = changes.next();

    const result = await operator.block(request(), owner, Confirmation.ELICITATION, NOW);

    expect(result).toMatchObject({ outcome: ActionOutcome.APPLIED, updates: 1 });
    const { rows: blocks } = await pool.query(
      `SELECT kind, reason, lower(occupied) AS start, upper(occupied) AS "end", active
         FROM assignment WHERE id = $1`,
      [result.blockId],
    );
    expect(blocks).toEqual([
      {
        kind: 'BLOCK',
        reason: 'MAINTENANCE',
        start: kst('2026-12-07T14:00'),
        end: kst('2026-12-07T18:00'),
        active: true,
      },
    ]);
    expect(await actions()).toEqual([
      { action: 'BLOCK_ROOM', outcome: 'APPLIED', actor: 'owner', confirmation: 'ELICITATION' },
    ]);
    const { rows: pushes } = await pool.query(
      'SELECT id, free, event_id, operator_action_id FROM inventory_push',
    );
    // Deluxe has 2 rooms; 301 is blocked, so channels may sell 1.
    expect(pushes).toEqual([
      { id: expect.any(String), free: 1, event_id: null, operator_action_id: result.actionId },
    ]);
    expect(queued).toEqual([pushes[0].id]);
    await expect(next).resolves.toMatchObject({ value: { propertyId: motel.propertyId } });
    await changes.return?.();

    // The board and the list see it.
    expect(await operator.blocks(motel.propertyId, NOW)).toEqual([
      expect.objectContaining({ id: result.blockId, createdBy: 'owner', reason: 'MAINTENANCE' }),
    ]);
  });

  it('refused when the room is taken: nothing written, the attempt is logged', async () => {
    await guestIn302();
    const result = await operator.block(
      request({ roomNumber: '302' }),
      owner,
      Confirmation.CLIENT,
      NOW,
    );
    expect(result).toEqual({
      actionId: expect.any(String),
      outcome: ActionOutcome.REFUSED,
      blockId: null,
      updates: 0,
    });
    const { rows } = await pool.query(
      `SELECT count(*)::int AS n FROM assignment WHERE kind = 'BLOCK'`,
    );
    expect(rows[0].n).toBe(0);
    expect((await pool.query('SELECT count(*)::int AS n FROM inventory_push')).rows[0].n).toBe(0);
    expect(await actions()).toEqual([
      { action: 'BLOCK_ROOM', outcome: 'REFUSED', actor: 'owner', confirmation: 'CLIENT' },
    ]);
    expect(queued).toEqual([]);
  });

  it('two confirmations of the same block at once: one is applied, the other refused', async () => {
    const results = await Promise.all([
      operator.block(request(), owner, Confirmation.ELICITATION, NOW),
      operator.block(request(), { ...owner, name: 'front-desk' }, Confirmation.ELICITATION, NOW),
    ]);
    expect(results.map((r) => r.outcome).sort()).toEqual([
      ActionOutcome.APPLIED,
      ActionOutcome.REFUSED,
    ]);
  });

  it('bad input is a domain error before anything is written', async () => {
    const bad = (over: Partial<BlockRequest>) => operator.previewBlock(request(over), NOW);
    await expect(bad({ from: '2026-12-07 14:00' })).rejects.toBeInstanceOf(InvalidBlockRangeError);
    await expect(bad({ from: '2026-02-30T10:00' })).rejects.toBeInstanceOf(InvalidBlockRangeError);
    await expect(bad({ to: '2026-12-07T14:00' })).rejects.toBeInstanceOf(InvalidBlockRangeError);
    await expect(bad({ to: '2026-01-20T00:00' })).rejects.toBeInstanceOf(InvalidBlockRangeError);
    await expect(bad({ from: '2026-12-01T00:00', to: '2027-01-02T00:00' })).rejects.toBeInstanceOf(
      InvalidBlockRangeError,
    );
    // Over before "now".
    await expect(bad({ from: '2026-12-06T10:00', to: '2026-12-06T12:00' })).rejects.toBeInstanceOf(
      InvalidBlockRangeError,
    );
    await expect(bad({ roomNumber: '999' })).rejects.toBeInstanceOf(RoomNotFoundError);
    await expect(bad({ propertyId: '999' })).rejects.toBeInstanceOf(PropertyNotFoundError);
    await expect(bad({ propertyId: 'abc' })).rejects.toBeInstanceOf(PropertyNotFoundError);
    expect(await actions()).toEqual([]);
  });

  it('release: the room is back on sale, the block row stays inactive; a second release fails', async () => {
    const { blockId } = await operator.block(request(), owner, Confirmation.ELICITATION, NOW);
    queued = [];

    const preview = await operator.previewRelease(motel.propertyId, blockId as string);
    expect(preview.block).toMatchObject({ id: blockId, room: { number: '301' } });

    const result = await operator.release(
      motel.propertyId,
      blockId as string,
      owner,
      Confirmation.ELICITATION,
    );
    expect(result).toMatchObject({ outcome: ActionOutcome.APPLIED, blockId, updates: 1 });
    const { rows } = await pool.query('SELECT active FROM assignment WHERE id = $1', [blockId]);
    expect(rows[0].active).toBe(false);
    const { rows: pushes } = await pool.query(
      'SELECT free FROM inventory_push WHERE operator_action_id = $1',
      [result.actionId],
    );
    expect(pushes).toEqual([{ free: 2 }]);
    expect(queued).toHaveLength(1);
    expect(await operator.blocks(motel.propertyId, NOW)).toEqual([]);
    expect((await actions()).map((a) => a.action)).toEqual(['BLOCK_ROOM', 'RELEASE_BLOCK']);

    await expect(
      operator.release(motel.propertyId, blockId as string, owner, Confirmation.ELICITATION),
    ).rejects.toBeInstanceOf(BlockNotFoundError);
  });

  it('release only finds blocks of the given property, never stays', async () => {
    const { blockId } = await operator.block(request(), owner, Confirmation.ELICITATION, NOW);
    const other = await pool.query<{ id: string }>(
      `INSERT INTO property (name, timezone) VALUES ('Other', 'Asia/Seoul') RETURNING id`,
    );
    await expect(
      operator.previewRelease(other.rows[0].id, blockId as string),
    ).rejects.toBeInstanceOf(BlockNotFoundError);
    await guestIn302();
    const stay = await pool.query<{ id: string }>(`SELECT id FROM assignment WHERE kind = 'STAY'`);
    await expect(operator.previewRelease(motel.propertyId, stay.rows[0].id)).rejects.toBeInstanceOf(
      BlockNotFoundError,
    );
    await expect(operator.previewRelease(motel.propertyId, 'x')).rejects.toBeInstanceOf(
      BlockNotFoundError,
    );
  });

  it('a declined action is logged and changes nothing', async () => {
    await operator.declined(
      OperatorActionKind.BLOCK_ROOM,
      motel.propertyId,
      request(),
      owner,
      Confirmation.ELICITATION,
    );
    expect(await actions()).toEqual([
      { action: 'BLOCK_ROOM', outcome: 'DECLINED', actor: 'owner', confirmation: 'ELICITATION' },
    ]);
    expect((await pool.query('SELECT count(*)::int AS n FROM assignment')).rows[0].n).toBe(0);
  });

  it('availability: free and total rooms per type for a local range', async () => {
    await guestIn302();
    const { range, types } = await operator.availability(
      motel.propertyId,
      '2026-12-07T14:00',
      '2026-12-07T18:00',
    );
    expect(range.start.toISOString()).toBe('2026-12-07T05:00:00.000Z');
    expect(types.map((t) => [t.name, t.free, t.total])).toEqual([
      ['Standard', 3, 3],
      ['Deluxe', 1, 2],
    ]);
  });
});
