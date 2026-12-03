# room-sync

Time-range room inventory for small hotels and motels that sell the same room by the hour and overnight, with bookings coming in from several sales channels.

Status: time-range inventory (rooms, products, holds). Booking intake and channel sync are added step by step.

## Layout

NestJS monorepo. All apps share one PostgreSQL and one Redis. Architecture rules: [docs/architecture.md](docs/architecture.md).

```
apps/
  room-sync-api/      HTTP: REST for channel events, GraphQL for reads, GET /health
  room-sync-worker/   background process: queue processors and scheduled jobs (no HTTP port)
  room-sync-cli/      one-shot commands: migrate, health
libs/
  common/             Message enum, logging interceptor, domain error filter
  config/             typed, validated settings; apps stop at startup on missing values
  database/           PostgreSQL pool, Redis client, health check, migration runner
  inventory/          rooms held per time range; overlaps rejected by an EXCLUDE constraint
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

Development scripts read `.env`. Production scripts (`start:prod*`, `cli:prod`) set `NODE_ENV=production` and read only `.env.production`. Real environment variables win over the file. A missing or invalid value stops the app at startup with a list of every problem.

## Scripts

| Script | What it does |
|---|---|
| `npm run lint` | Type check + ESLint + Prettier check |
| `npm run build` | Build the API, the worker and the CLI to `dist/apps/` |
| `npm test` | Unit tests, no services needed |
| `npm run test:db` | Integration tests; needs `DATABASE_URL` and `REDIS_URL` |
| `npm run start:prod` / `npm run start:prod:worker` | Run the built API / worker in production mode |
| `npm run cli -- migrate` | Built CLI: apply pending migrations from `./migrations` (`cli:prod -- migrate` in production) |
| `npm run cli -- health` | Built CLI: exit code 0 when PostgreSQL and Redis answer |

## Inventory model

A room is held for a time range (`tstzrange`), not for a day. The cleaning buffer is part of the held range, so the same room can be sold as a 4-hour stay in the afternoon and overnight in the evening, and the database keeps the buffer between them:

```sql
EXCLUDE USING gist (room_id WITH =, occupied WITH &&) WHERE (active)
```

Local times are converted to instants in PostgreSQL with the property's time zone. Cancelled holds stay as inactive rows for history. A hold first locks the room row (`FOR UPDATE`) so concurrent holds on one room queue instead of deadlocking in the exclusion index.

## Notes

`package.json` pins patched versions of `ws` and `@graphql-tools/utils` through `overrides`, because `@nestjs/graphql` 13 still depends on vulnerable versions. Remove them when upgrading to a version that ships the fixes.
