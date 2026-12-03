# room-sync

NestJS 11 monorepo: time-range room inventory (PostgreSQL `tstzrange` + `EXCLUDE`)
and multi-channel booking sync (Redis + BullMQ). REST for channel intake, GraphQL for reads and
room blocks, MCP (Streamable HTTP at `/mcp`) for AI tools.
Full rules: `docs/architecture.md`.

## Commands

```bash
docker compose up -d          # postgres:16 + redis:7 for local development
npm ci
npm run build && npm run cli -- migrate   # migrations run from ./migrations (cwd)
npm run cli -- seed           # demo property; start the worker after it (it reads properties at startup)
npm run lint                  # tsc --noEmit + eslint + prettier --check
npm run build
npm test                      # unit tests, no database
npm run test:db               # needs postgres + redis (DATABASE_URL, REDIS_URL)
npm run start:dev:sim         # OTA simulator → SIM_TARGET_URL (default http://localhost:3000)
npm run measure               # after build; ~30 min; writes docs/measurements.md (MEASURE_* env for small runs)
```

Dev scripts (`start:dev*`) read `.env`; prod scripts (`start:prod*`) set
`NODE_ENV=production` and read only `.env.production`. Copy `.env.example` to `.env`.

## Layout

- `apps/<app>/src/components/<feature>/` — module + controller/resolver/processor + `dto/`
- `libs/<domain>/src/` — `module`, `service` (rules), `repository` (all SQL), `errors`, `types`, `index.ts`
- Libraries: `common`, `config`, `database`, `inventory`, `booking`, `channel-health`, `read-model`, `operator`, `access`, `contracts`, `simulation`
- `migrations/NNN_name.sql` — raw SQL, applied in order by `room-sync-cli migrate`; never edit an applied file, add a new one
- `test/unit/`, `test/db/` — Jest; db specs run with `--runInBand`

## Architecture rules

- Apps are thin; business rules live in libs. Apps never import from another app.
- Import libs only through their `index.ts` (`@app/<lib>`).
- All SQL in repositories. No ORM.
- Services throw domain errors; `libs/common` maps them to HTTP/GraphQL. No HTTP exceptions in libs.
- App API DTOs in `components/<feature>/dto/`; cross-app types in `libs/contracts`.
- Nest `Logger` only; no `console.log`. User-facing text from the `Message` enum.
- Config is typed and validated in `libs/config`; missing values stop the app at startup.

## Pitfalls

- Lock the room row (`SELECT … FOR UPDATE`) before inserting a hold. Concurrent inserts
  against the same `EXCLUDE` constraint can deadlock and wait `deadlock_timeout` (1 s).
- Use a `SAVEPOINT` per room attempt inside an event transaction (`withSavepoint`).
- `stay.room_type_id` is the type that was sold; an upgrade shows only in
  `assignment.reason = 'UPGRADE'`. Count upgrades from assignments, not from stays.
- Tests switch the strategy with `jest.spyOn(config, 'upgradeSteps', 'get')`, not env.
- The room-row lock matters once released holds pile up on a range: without it, concurrent
  holds deadlock (`inventory.db-spec`: "stays fast after many holds were released").
- BullMQ jobs survive in Redis between test runs; `intake.db-spec` empties the queues first.
- Repository methods take an optional `PoolClient`; pass it to stay in the caller's transaction.
- Unit tests must not need env: `AppConfigModule.forRoot()` validates only when an app module is built.
- One BullMQ queue per property with concurrency 1; ordering depends on it.
- Inventory pushes go through the outbox, written in the event's transaction. Never push
  directly after commit.
- `seed` stores `push_url` from `CHANNEL_PUSH_BASE_URL`; `intake.db-spec` sets it to NULL and
  points one channel at a test server only inside a test (failed pushes retry in the background).
- `ChannelHealthService.check(now)` and `probe(now)` take the time as a parameter; tests move the
  clock instead of waiting. Alerts are idempotent (partial unique index), so the check may run on
  every worker. A channel with `probe_url` is never judged on silence; missing bookings are
  judged only on a successful probe, and a failed one keeps the last known list.
- `seed` also stores `probe_url`; `intake.db-spec` sets it to NULL like `push_url`.
- `ReadModelService.rooms(id, at)` takes the moment as a parameter; status is derived, not stored.
- `InventorySignalService.changes()` returns a hand-written iterator, not an async generator: a
  generator waiting for a value cannot be closed, so an unsubscribed client would leak a listener.
- `graphql-ws` is pinned to the version `@nestjs/graphql` uses; tests use Node 22's built-in `WebSocket`.
- `measure` starts a fresh simulator app per run: channels apply updates 0–3 s late, and
  `ChannelViewsService.reset()` does not cancel those pending timers.
- The simulator compresses sale times by `speed`, but network and processing delays stay in real milliseconds.
- `overrides` pins `ws ^8.23.1` and `@graphql-tools/utils ^12.1.0`; Apollo on Express 5
  needs `@as-integrations/express5`.
- MCP sessions live in memory (`McpSessionsService`): an elicitation answer must reach the session
  that asked, so more than one API process needs sticky sessions.
- MCP tools catch errors themselves (`McpToolsService.run`): the Nest exception filter does not see
  them. Domain errors return their `publicMessage` as a tool error.
- A write tool never asks when the preview already shows the room taken; the write itself is
  still guarded by the room lock and `EXCLUDE` (outcome `REFUSED`).
- Operator writes enqueue pushes from the API process (`PushQueueService`); delivery stays in the
  worker. `inventory_push` has either `event_id` or `operator_action_id`.
- Tests mock `AppConfigService.accessTokens` with `jest.spyOn(…prototype, 'accessTokens', 'get')`
  and `PushQueueService.enqueue`, so no jobs are left in Redis.
