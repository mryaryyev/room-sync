import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Pool } from 'pg';
import request from 'supertest';
import { newAccessToken } from '@app/access';
import { PushQueueService } from '@app/booking';
import { AppConfigService } from '@app/config';
import { AppModule } from '../../apps/room-sync-api/src/app.module';
import { SmallMotel, openTestDb, resetDb, seedSmallMotel } from './fixtures';

/** 'YYYY-MM-DDTHH:MM' in Seoul, `days` from today. */
function seoul(days: number, time: string): string {
  const date = new Date(Date.now() + days * 86_400_000).toLocaleDateString('sv-SE', {
    timeZone: 'Asia/Seoul',
  });
  return `${date}T${time}`;
}

const entry = (line: string) => {
  const [name, scope, sha256] = line.split(':');
  return { name, scope: scope as 'read' | 'write', sha256 };
};

describe('GraphQL room blocks behind a write-scope token (real PostgreSQL + Redis)', () => {
  const owner = newAccessToken('owner', 'write');
  const demo = newAccessToken('demo', 'read');
  let pool: Pool;
  let app: INestApplication;
  let motel: SmallMotel;

  beforeAll(async () => {
    pool = await openTestDb();
    jest
      .spyOn(AppConfigService.prototype, 'accessTokens', 'get')
      .mockReturnValue([entry(owner.entry), entry(demo.entry)]);
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    jest.spyOn(moduleRef.get(PushQueueService), 'enqueue').mockResolvedValue();
    app = moduleRef.createNestApplication({ logger: false });
    await app.init();
  });

  beforeEach(async () => {
    await resetDb(pool);
    motel = await seedSmallMotel(pool);
  });

  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  const gql = (query: string, variables: object, token?: string) => {
    const req = request(app.getHttpServer()).post('/graphql');
    if (token) {
      req.set('authorization', `Bearer ${token}`);
    }
    return req.send({ query, variables });
  };

  const BLOCK = `mutation ($input: BlockRoomInput!) {
    blockRoom(input: $input) { actionId outcome blockId updates }
  }`;
  const input = () => ({
    propertyId: motel.propertyId,
    roomNumber: '301',
    reason: 'MAINTENANCE',
    from: seoul(1, '14:00'),
    to: seoul(1, '18:00'),
  });

  it('without a write token the mutation is refused and nothing is written', async () => {
    const none = await gql(BLOCK, { input: input() });
    expect(none.body.errors[0]).toMatchObject({
      message: 'This action needs an access token with write scope',
      extensions: { code: 'FORBIDDEN' },
    });
    const read = await gql(BLOCK, { input: input() }, demo.token);
    expect(read.body.errors[0].extensions.code).toBe('FORBIDDEN');
    const wrong = await gql(BLOCK, { input: input() }, 'not-a-token');
    expect(wrong.body.errors[0]).toMatchObject({
      message: 'The access token is not valid',
      extensions: { code: 'UNAUTHENTICATED' },
    });
    const { rows } = await pool.query('SELECT count(*)::int AS n FROM assignment');
    expect(rows[0].n).toBe(0);
  });

  it('a write token blocks, lists and releases; the log names the token', async () => {
    const blocked = await gql(BLOCK, { input: input() }, owner.token);
    expect(blocked.body.data.blockRoom).toMatchObject({ outcome: 'APPLIED', updates: 0 });
    const blockId = blocked.body.data.blockRoom.blockId as string;

    // Reading needs no token, like the rest of the dashboard queries.
    const list = await gql(
      `query ($p: ID!) { blocks(propertyId: $p) { id roomNumber reason createdBy } }`,
      { p: motel.propertyId },
    );
    expect(list.body.data.blocks).toEqual([
      { id: blockId, roomNumber: '301', reason: 'MAINTENANCE', createdBy: 'owner' },
    ]);

    const again = await gql(BLOCK, { input: input() }, owner.token);
    expect(again.body.data.blockRoom).toMatchObject({ outcome: 'REFUSED', blockId: null });

    const released = await gql(
      `mutation ($p: ID!, $b: ID!) { releaseBlock(propertyId: $p, blockId: $b) { outcome blockId } }`,
      { p: motel.propertyId, b: blockId },
      owner.token,
    );
    expect(released.body.data.releaseBlock).toEqual({ outcome: 'APPLIED', blockId });

    const { rows } = await pool.query(
      'SELECT actor, source, action, outcome, confirmation FROM operator_action ORDER BY id',
    );
    expect(rows).toEqual([
      {
        actor: 'owner',
        source: 'GRAPHQL',
        action: 'BLOCK_ROOM',
        outcome: 'APPLIED',
        confirmation: 'CALLER',
      },
      {
        actor: 'owner',
        source: 'GRAPHQL',
        action: 'BLOCK_ROOM',
        outcome: 'REFUSED',
        confirmation: 'CALLER',
      },
      {
        actor: 'owner',
        source: 'GRAPHQL',
        action: 'RELEASE_BLOCK',
        outcome: 'APPLIED',
        confirmation: 'CALLER',
      },
    ]);
  });

  it('bad local times are a domain error with its message', async () => {
    const res = await gql(BLOCK, { input: { ...input(), to: input().from } }, owner.token);
    expect(res.body.errors[0].extensions.code).toBe('INVALID_INPUT');
  });
});
