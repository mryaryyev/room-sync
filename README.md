# room-sync

Time-range room inventory for small hotels and motels that sell the same room by the hour and overnight, with bookings coming in from several sales channels.

Status: time-range inventory (rooms, products, holds) and a seeded sales-channel simulator. Booking intake and channel sync are added step by step.

## Layout

NestJS monorepo. All apps share one PostgreSQL and one Redis. Architecture rules: [docs/architecture.md](docs/architecture.md).

```
apps/
  room-sync-api/      HTTP: REST for channel events, GraphQL for reads, GET /health
  room-sync-worker/   background process: queue processors and scheduled jobs (no HTTP port)
  room-sync-cli/      one-shot commands: migrate, health
  ota-simulator/      fake sales channels that send booking events to the API over HTTP
libs/
  common/             Message enum, logging interceptor, domain error filter
  config/             typed, validated settings; apps stop at startup on missing values
  contracts/          channel event shape shared by the API and the simulator
  database/           PostgreSQL pool, Redis client, health check, migration runner
  inventory/          rooms held per time range; overlaps rejected by an EXCLUDE constraint
  simulation/         seeded scenario: plan generator and HTTP sender
migrations/           raw SQL, applied in file order
```

Each app registers its features in `src/components/components.module.ts`; each feature is a folder under `src/components/`. Libs are imported only through their `index.ts` (`@app/<lib>`).

## Stack

- NestJS 11 (TypeScript), Node 22
- PostgreSQL 16 (`tstzrange` + `EXCLUDE` constraints via `btree_gist`)
- Redis 7 (queue)
- GraphQL (Apollo, code-first)
- Jest: unit tests and integration tests against real PostgreSQL and Redis
- GitHub Actions CI with PostgreSQL and Redis services

## Run locally

```bash
cp .env.example .env
docker compose up -d
npm ci
npm run build && npm run cli -- migrate
npm run start:dev          # API on :3000
npm run start:dev:worker   # worker, in a second terminal
curl localhost:3000/health # {"ok":true,"db":"up","redis":"up"}
```

GraphQL: `POST /graphql` with `{ health { ok db redis } }`.

## Configuration

| Variable | Required | Default |
|---|---|---|
| `DATABASE_URL` | yes | – |
| `REDIS_URL` | yes | – |
| `PORT` | no | `3000` |

The simulator needs no database. Its settings, all optional:

| Variable | Default | Meaning |
|---|---|---|
| `SIM_TARGET_URL` | `http://localhost:3000` | API that receives the events |
| `SIM_SEED` | `42` | Same seed, same messages |
| `SIM_DAYS` | `14` | Days of sales |
| `SIM_BOOKINGS_PER_DAY` | `40` | New bookings per day |
| `SIM_SPEED` | `7200` | Simulated ms per real ms (one day ≈ 12 s) |

Development scripts read `.env`. Production scripts (`start:prod*`, `cli:prod`) set `NODE_ENV=production` and read only `.env.production`. Real environment variables win over the file. A missing or invalid value stops the app at startup with a list of every problem.

## Scripts

| Script | What it does |
|---|---|
| `npm run lint` | Type check + ESLint + Prettier check |
| `npm run build` | Build the API, the worker, the CLI and the simulator to `dist/apps/` |
| `npm test` | Unit tests, no services needed |
| `npm run test:db` | Integration tests; needs `DATABASE_URL` and `REDIS_URL` |
| `npm run start:prod` / `npm run start:prod:worker` | Run the built API / worker in production mode |
| `npm run cli -- migrate` | Built CLI: apply pending migrations from `./migrations` (`cli:prod -- migrate` in production) |
| `npm run cli -- health` | Built CLI: exit code 0 when PostgreSQL and Redis answer |
| `npm run start:dev:sim` / `npm run start:sim` | Run the simulator (dev / built) |

## Inventory model

A room is held for a time range (`tstzrange`), not for a day. The cleaning buffer is part of the held range, so the same room can be sold as a 4-hour stay in the afternoon and overnight in the evening, and the database keeps the buffer between them:

```sql
EXCLUDE USING gist (room_id WITH =, occupied WITH &&) WHERE (active)
```

Local times are converted to instants in PostgreSQL with the property's time zone. Cancelled holds stay as inactive rows for history. A hold first locks the room row (`FOR UPDATE`) so concurrent holds on one room queue instead of deadlocking in the exclusion index.

## Channel simulator

There is no real sales channel to connect to, so `ota-simulator` produces the traffic that causes overbooking. It plans every message first from a seed, then replays the plan over HTTP (`POST /channels/:code/events`).

- Three channels: one **mode A** (asks before selling; a `409 REJECTED` means it does not sell) and two **mode B** (sell first, notify 0–5 s later).
- Bookings, changes and cancellations; 5% duplicate deliveries and 2% out-of-order ones; 5xx and network errors are retried 3 times with backoff.
- Two clocks: sale times are compressed by `SIM_SPEED`, network and notification delays stay in real milliseconds. Compressing the delays too would make races between channels disappear.

The default scenario is 676 messages over 14 days and takes about 3 minutes.

## Notes

`package.json` pins patched versions of `ws` and `@graphql-tools/utils` through `overrides`, because `@nestjs/graphql` 13 still depends on vulnerable versions. Remove them when upgrading to a version that ships the fixes.
