# room-sync

Time-range room inventory for small hotels and motels that sell the same room by the hour and overnight, with bookings coming in from several sales channels.

**Live demo: [room-sync.rovshen.dev](https://room-sync.rovshen.dev)**: the front desk dashboard ([room-sync-next](https://github.com/mryaryyev/room-sync-next)) on this API, with three simulated sales channels selling in real time. Read-only.

## The problem

A motel sells the same room twice a day: a 4-hour stay in the afternoon, then overnight in the evening, with a cleaning break in between. It lists its rooms on several booking sites at once. Some sites ask before selling; others sell first and tell the motel seconds later. When two sites sell the last room of a type within those seconds, a guest arrives with a confirmation and there is no room. Day-based inventory cannot even describe the case: the room is free at 14:00 and taken at 20:00.

## What it does

- **Time-range inventory.** A room is held for a time range that includes the cleaning buffer; a PostgreSQL `EXCLUDE` constraint makes a double hold impossible, also under concurrent writes. [More](#inventory-model)
- **Safe intake.** Channel events go into an inbox with a unique key and are processed one at a time per property, so retries, duplicates and out-of-order versions never apply twice. [More](#booking-intake)
- **Reassignment.** A confirmed sale whose type is full gets a room one type up at the same price; only when none is free does it become an open conflict. [More](#room-assignment-and-conflicts)
- **Channel sync.** Every change writes inventory updates to an outbox in the same transaction and delivers them with retries, so the other sites stop selling a full type. [More](#inventory-updates-to-channels)
- **Channel health.** The worker probes each channel and compares its recent bookings with what arrived, so a connection that breaks silently raises an alert. [More](#channel-health)
- **Live dashboard.** GraphQL queries and a subscription; the screen redraws on every change. [More](#dashboard-reads)
- **AI tools with a person in the loop.** An MCP server exposes the same services; a write (blocking a room) shows a preview and waits for the person to confirm. [More](#room-blocks-and-ai-tools-mcp)

## Architecture

```mermaid
flowchart LR
    subgraph CH [Booking sites]
        direction TB
        SA[Site A<br/>asks before selling]
        SB[Sites B1, B2<br/>sell first, tell later]
        SA ~~~ SB
    end
    API[API<br/>REST · GraphQL · MCP]
    RD[(Redis<br/>queue · signal)]
    WK[Worker<br/>one event at a time]
    PG[(PostgreSQL<br/>rooms · holds · outbox)]
    DB[Front desk<br/>dashboard]
    AI[AI assistant]

    CH ==>|booking events| API
    API -->|queue| RD
    RD --> WK
    WK -->|hold + outbox,<br/>one transaction| PG
    WK ==>|free rooms per type| CH
    API -->|live updates| DB
    API <-->|MCP tools| AI

    classDef ch fill:#fff4e5,stroke:#e8a33d,color:#5c3b00
    classDef app fill:#e8f0fe,stroke:#4a7bd0,color:#16325c
    classDef store fill:#eef7ee,stroke:#5a9a5a,color:#1f4d1f
    classDef people fill:#f3eefc,stroke:#8a6cc9,color:#3b2766
    class SA,SB ch
    style CH fill:#fffaf2,stroke:#e8c690
    class API,WK app
    class PG,RD store
    class DB,AI people
```

The API and the worker are separate processes from one codebase; the CLI (migrations, seed) and the channel simulator are two more apps in the same repo.

## Results

Measured with `npm run measure` on simulated traffic: 30 rooms, 3 channels, 5 seeds. Full tables: [docs/measurements.md](docs/measurements.md).

| What | Result |
|---|---|
| Overbooking, busy, demand heavy on Standard rooms: no reassignment → reassignment → also keep the last room | 9.8% → 1.7% → 0.9% of sold bookings |
| Overbooking, busy, even demand: no reassignment → reassignment | 5.0% → 1.8% |
| A day replayed in 60 s instead of 6 s (closer to a real day), channel sync off → on | 1.2% → 0.0% |
| Event received → inventory update delivered to the channels (one local run) | p95 about 50 ms |

The overbooking left at compressed speed comes from the channels' own delays (selling first and notifying up to 5 s later, applying updates up to 3 s later), not from the time this system needs.

## Limits

- The traffic is simulated. There is no connection to a real booking site; the channel API (events, inventory updates, booking list) is this project's own.
- Measured with one property. Each property has its own queue, so properties do not wait for each other, but many at once were not measured.
- MCP sessions are kept in memory, so more than one API process needs sticky sessions.
- A booking the health check finds missing is reported, not pulled in.
- The live demo is read-only: no write token is configured there, so blocking a room works only in a local run.

## Layout

NestJS monorepo. All apps share one PostgreSQL and one Redis. Architecture rules: [docs/architecture.md](docs/architecture.md).

```
apps/
  room-sync-api/      HTTP: REST for channel events, GraphQL for reads and blocks, MCP at /mcp, GET /health
  room-sync-worker/   background process: queue processors and scheduled jobs (no HTTP port)
  room-sync-cli/      one-shot commands: migrate, seed, health, token
  ota-simulator/      fake sales channels that send booking events to the API over HTTP
libs/
  access/             bearer tokens with read or write scope (only their hashes are configured)
  booking/            channel event intake: inbox, per-property queue, event processor
  common/             Message enum, logging interceptor, domain error filter, validation
  config/             typed, validated settings; apps stop at startup on missing values
  contracts/          channel event shape shared by the API and the simulator
  database/           PostgreSQL pool, Redis client, health check, migration runner
  inventory/          rooms held per time range; overlaps rejected by an EXCLUDE constraint
  operator/           the owner's changes (room blocks) with a preview and an action log
  simulation/         seeded scenario: plan generator and HTTP sender
migrations/           raw SQL, applied in file order
```

Each app registers its features in `src/components/components.module.ts`; each feature is a folder under `src/components/`. Libs are imported only through their `index.ts` (`@app/<lib>`).

## Stack

- NestJS 11 (TypeScript), Node 22
- PostgreSQL 16 (`tstzrange` + `EXCLUDE` constraints via `btree_gist`)
- Redis 7 (queue)
- GraphQL (Apollo, code-first)
- MCP (Model Context Protocol) over Streamable HTTP, `@modelcontextprotocol/sdk`
- Jest: unit tests and integration tests against real PostgreSQL and Redis
- GitHub Actions CI with PostgreSQL and Redis services

## Run locally

```bash
cp .env.example .env
docker compose up -d
npm ci
npm run build && npm run cli -- migrate
npm run cli -- seed        # demo motel: 30 rooms, channels ota-a, ota-b1, ota-b2
npm run start:dev          # API on :3000
npm run start:dev:worker   # worker, in a second terminal
curl localhost:3000/health # {"ok":true,"db":"up","redis":"up"}
npm run start:dev:sim      # simulator: sends 14 days of channel events to the API
```

The worker reads the properties at startup: run `seed` before starting it, and restart it after adding a property.

GraphQL: `POST /graphql` with `{ health { ok db redis } }`; subscriptions over WebSocket at the same path.

## Configuration

| Variable | Required | Default |
|---|---|---|
| `DATABASE_URL` | yes | – |
| `REDIS_URL` | yes | – |
| `PORT` | no | `3000` |
| `UPGRADE_STEPS` | no | `1`: how many room types up a guest with a confirmation may be moved when their type is full (`0` = never) |
| `HEALTH_MIN_SILENCE_MINUTES` | no | `30`: a channel is never called silent sooner |
| `HEALTH_SILENCE_FACTOR` | no | `3`: silent = quiet for longer than this × the channel's usual gap at that hour |
| `HEALTH_PUSH_FAILURES` | no | `3`: failed inventory updates in a row (every attempt used) that raise an alert |
| `HEALTH_PROBE_EVERY_SECONDS` | no | `300`: how often the worker asks each channel for its recent bookings |
| `HEALTH_PROBE_FAILURES` | no | `3`: failed probes in a row that raise an alert |
| `HEALTH_MISSED_GRACE_MINUTES` | no | `10`: a listed booking whose event has not reached us this long after the sale raises an alert |
| `ACCESS_TOKENS` | no | empty: nobody may write. `name:read\|write:<sha256>` entries, comma-separated; create one with `npm run cli -- token <name> <read\|write>` |
| `CHANNEL_PUSH_BASE_URL` | no | `http://localhost:4100`: where `seed` points the demo channels' inventory and booking-list URLs (the simulator) |

The simulator needs no database. Its settings, all optional:

| Variable | Default | Meaning |
|---|---|---|
| `SIM_TARGET_URL` | `http://localhost:3000` | API that receives the events |
| `SIM_SEED` | `42` | Same seed, same messages |
| `SIM_START_DATE` | `2026-12-07` | First day of sales (YYYY-MM-DD, property time); fixed so runs repeat |
| `SIM_DAYS` | `14` | Days of sales |
| `SIM_BOOKINGS_PER_DAY` | `40` | New bookings per day |
| `SIM_SPEED` | `7200` | Simulated ms per real ms (one day ≈ 12 s) |
| `SIM_SYNC` | `on` | `off`: channels ignore inventory updates (baseline for measuring) |
| `SIM_RESUME` | `off` | `on`: the plan is anchored to 00:00 UTC of `SIM_START_DATE`, so a restart continues the same plan instead of replaying from the first message; the current day's past messages go out at once (the long-running demo) |
| `SIM_PUSH_PORT` | `4100` | Port where the channels receive inventory updates |
| `SIM_PUSH_FAIL_CHANNEL` | – | A channel code whose inventory endpoint answers 500 (a broken connection) |
| `SIM_PROBE_FAIL_CHANNEL` | – | A channel code whose booking list answers 500 (an unreachable channel) |
| `SIM_DROP_EVENTS_CHANNEL` | – | A channel code whose events never reach the API; it still sells and lists those bookings |
| `SIM_MODE_B_KEEP_FREE` | `0` | Last room protection: mode B channels stop selling a type when their view shows this many rooms or fewer free |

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
| `npm run cli -- seed` | Built CLI: create the demo property on an empty database (skips otherwise) |
| `npm run cli -- health` | Built CLI: exit code 0 when PostgreSQL and Redis answer |
| `npm run cli -- token <name> <read\|write>` | Built CLI: a new access token (shown once) and its `ACCESS_TOKENS` entry |
| `npm run start:dev:sim` / `npm run start:sim` | Run the simulator (dev / built) |
| `npm run measure` | Compare strategies on simulated traffic (after `npm run build`; ~30 min); writes `docs/measurements.md` |

## Inventory model

A room is held for a time range (`tstzrange`), not for a day. The cleaning buffer is part of the held range, so the same room can be sold as a 4-hour stay in the afternoon and overnight in the evening, and the database keeps the buffer between them:

```sql
EXCLUDE USING gist (room_id WITH =, occupied WITH &&) WHERE (active)
```

Local times are converted to instants in PostgreSQL with the property's time zone. Cancelled holds stay as inactive rows for history. A hold first locks the room row (`FOR UPDATE`) so concurrent holds on one room queue instead of deadlocking in the exclusion index.

## Booking intake

What happens to one booking:

```mermaid
flowchart TD
    E([Booking event arrives]) --> I{Seen before?}
    I -->|yes| DUP[Same answer as before<br/>nothing changes]
    I -->|no| F{Room of the sold type<br/>free for that time?}
    F -->|yes| H[Hold the room]
    F -->|no · site asks first| REJ[REJECTED<br/>the site does not sell]
    F -->|no · guest already confirmed| U{Room one type up free?}
    U -->|yes| UP[Upgrade at the same price]
    U -->|no| CON[Open conflict<br/>alert the front desk]
    H --> O[Tell every site<br/>how many rooms are left]
    UP --> O

    classDef ok fill:#eef7ee,stroke:#5a9a5a,color:#1f4d1f
    classDef warn fill:#fff4e5,stroke:#e8a33d,color:#5c3b00
    classDef bad fill:#fdecea,stroke:#d0554a,color:#6b1a14
    classDef neutral fill:#f4f4f4,stroke:#999,color:#333
    class H,UP,O ok
    class REJ,DUP neutral
    class CON bad
```

Channels post their booking events to `POST /channels/:code/events`. Each event carries the booking's full state and a version that grows with every change.

| Answer | When |
|---|---|
| `200 ACCEPTED` | Stored and queued |
| `200 DUPLICATE` | The same (channel, booking, version) was received before |
| `409 REJECTED` | Mode A only: no room of the type is free, so the channel must not sell. A retry gets 409 again |
| `400` / `404` | Malformed event / unknown channel |
| `503` | Mode A only: the decision was not ready within 5 s; the event is stored, the channel retries |

```
API: validate → INSERT channel_event ... ON CONFLICT DO NOTHING (inbox) → queue per property
worker (one event at a time per property, one transaction):
  lock event and booking → older version? STALE
  CANCEL → free the room (or keep a tombstone if the booking never arrived)
  BOOK / MODIFY → stay (type + time range) → the previous room first, then free rooms
                  in the owner's order, each attempt in a SAVEPOINT
  no room → mode A BOOK: REJECTED
          · otherwise (the guest has a confirmation): a type up at the same price (UPGRADED),
            or no room at all → conflict record + warning (CONFLICT)
```

Retries are harmless at every step: the inbox has a unique key, and a job that runs again returns the stored result.

## Room assignment and conflicts

A mode B channel has already confirmed the guest when its event arrives, so refusing does not help. When the sold type is full:

1. A room one type up, at the same price (`UPGRADED`; `assignment.reason = UPGRADE`, the stay keeps the type that was sold).
2. Otherwise the stay is kept without a room, a row is opened in `conflict` and a warning is logged (`CONFLICT`). At most one open conflict per stay.
3. The conflict is resolved, not deleted, when the booking is cancelled or a later change finds a room.

A guest's previous room is preferred only within its own type, so an upgraded guest keeps the upgrade on a change. Inventory updates cover the type of the room actually used.

## Inventory updates to channels

After every change the channels learn how many rooms of the type are free for the affected range (`POST <push_url>` with `{ roomType, start, end, free }`), both for the old range and the new one.

```
worker, in the event's transaction: process → count free rooms → INSERT inventory_push (one per channel)
after commit: queue inventory-push (job id = push-<id>) → POST, 3 s timeout, 5 attempts with backoff
every 10 s: re-queue rows still undelivered after 5 s (the worker stopped between commit and queue)
```

The rows are an outbox: an update cannot be lost between the commit and the queue, and `delivered_at − received_at` measures how long the channels stayed unaware. A channel without `push_url` gets no updates.

## Channel health

A channel connection can break silently (for example when a sales site changes its pages). A quiet channel is not proof of that: nothing may have sold. So the worker **probes** each channel that has a `probe_url` every `HEALTH_PROBE_EVERY_SECONDS`: it asks for the channel's recent bookings (`GET /channels/:code/bookings`, answer `{ "bookings": [{ "externalId", "soldAt" }] }`). Any 2xx answer with a booking list counts as healthy, an empty one too. The list is also reconciled with what we received: a listed booking sold more than `HEALTH_MISSED_GRACE_MINUTES` ago without any event from that channel is missing. Every minute the worker checks each channel:

| Alert | When | Resolved when |
|---|---|---|
| `UNREACHABLE` | The last `HEALTH_PROBE_FAILURES` probes failed (error, timeout, or an answer that is not a booking list) | A probe succeeds |
| `MISSED_BOOKINGS` | The last successful probe listed bookings that never reached us (the channel's sending side is broken) | A successful probe finds none missing |
| `SILENT` | Only channels without a probe: no event for longer than `HEALTH_SILENCE_FACTOR` × the channel's usual gap in the local hour the silence started (95th percentile of the last 7 days), and at least `HEALTH_MIN_SILENCE_MINUTES` | An event arrives |
| `PUSH_FAILING` | The last `HEALTH_PUSH_FAILURES` inventory updates to the channel failed after every attempt | An update is delivered |

For channels without a probe, comparing with the same hour keeps quiet nights from raising alerts. At most one alert per channel and kind is open; resolved alerts are kept, so the time to repair can be measured. GraphQL: `{ channelHealth { code ok lastEventAt lastDeliveredAt lastProbeOkAt missingBookings alerts { kind detail openedAt } } }`.

Assumption: a real channel offers some way to list recent bookings (an API call, or its partner pages). The simulator provides one.

Not included: pulling a missing booking in from the list (backfill). The alert names it; nothing pulls it in yet. Cancellations and changes are not reconciled, only whether a booking reached us.

## Dashboard reads

GraphQL queries for the front desk screen. Status is derived from the holds at the asked moment, not stored:

| Status | When |
|---|---|
| `OVERNIGHT` / `HOURLY` | A guest holds the room (product of the stay) |
| `CLEANING` | The guest left and the stay's cleaning buffer still runs |
| `MAINTENANCE` / `STOP_SELL` | A block |
| `FOR_SALE` | Nothing holds the room |

Assumption: cleaning is the buffer's time, not a housekeeping report.

```graphql
{ properties { id name timezone } }
{ rooms(propertyId: "1", at: "2026-12-07T06:00:00Z") { number roomType status until booking { channel externalId } nextStartAt } }
{ timeline(propertyId: "1", from: "2026-12-07T00:00:00Z", to: "2026-12-09T00:00:00Z") { number segments { kind start end occupiedEnd upgraded } } }
{ conflicts(propertyId: "1", open: true, limit: 50) { booking { channel externalId } roomType start end detectedAt } }
subscription { inventoryChanged(propertyId: "1") { changedAt } }
```

`at` defaults to now; a timeline covers at most 31 days. Every field is one SQL query; nothing nested resolves per row.

Live updates: after each processed event the worker publishes the property id on the Redis channel `room-sync:inventory-changed`. Every API process subscribes and passes it to GraphQL subscribers over WebSocket (`graphql-ws`, same `/graphql` path). It is only a signal: the client fetches the queries again. A lost signal delays the screen, never the booking.

Reads need no token (read-only demo). Blocking a room is described below; moving a guest by hand is not included.

## Room blocks and AI tools (MCP)

The owner can take a room off sale for a time (`MAINTENANCE` or `STOP_SELL`) and put it back. A block is written like a channel event: in one transaction with an action log row (`operator_action`) and an inventory update per channel (outbox), then queued and signalled to the dashboard. Only free time can be blocked; a stay is never moved. The room row is locked and the `EXCLUDE` constraint decides, so a room taken after the preview is `REFUSED`, not double held.

Writes need a bearer token with write scope. Only the SHA-256 of each token is configured:

```bash
npm run cli -- token owner write   # prints the token once and the ACCESS_TOKENS entry
```

GraphQL (for screens):

```graphql
{ blocks(propertyId: "1") { id roomNumber reason start end createdBy } }
mutation { blockRoom(input: { propertyId: "1", roomNumber: "301", reason: MAINTENANCE,
  from: "2026-12-07T14:00", to: "2026-12-07T18:00" }) { outcome blockId updates } }
mutation { releaseBlock(propertyId: "1", blockId: "12") { outcome } }
```

Times in `from` / `to` are local to the property (`YYYY-MM-DDTHH:MM`), as the owner says them.

**MCP** at `/mcp` (Streamable HTTP) lets an AI assistant use the same services as tools:

| Tool | Scope | What it does |
|---|---|---|
| `list_properties` | read | Properties with their time zones |
| `room_board` | read | Every room now: status, until when, booking, next hold |
| `timeline` | read | Stays and blocks per room for a local range (≤ 31 days) |
| `availability` | read | Free and total rooms per type for a local range |
| `conflicts` | read | Sold stays that could not get a room |
| `channel_health` | read | Channels with their alerts |
| `list_blocks` | read | Active blocks with their ids |
| `block_room` | write | Preview, confirmation, then the block |
| `release_block` | write | Preview, confirmation, then the room is back on sale |

- **Scopes:** without a token a client gets the read tools; a write-scope token adds the write tools. A session keeps the token it was opened with.
- **The person confirms, not the model.** A write tool first builds a preview (room, local times, what holds the room, which channels get an update). If the client supports elicitation, the server asks the person with that text and waits up to 5 minutes; "no", a closed question or no answer changes nothing. Clients without elicitation ask with their own permission prompt for tools marked `destructiveHint`; the log records which way it was confirmed (`ELICITATION` or `CLIENT`).
- **Data, not instructions:** booking ids and channel codes come from outside channels; the server's instructions tell the model to treat them as data. No guest names, phones or emails are stored, so none reach the model.
- **Sessions** are kept in memory (one API process); a confirmation question is a request from the server in the middle of a tool call, and its answer must reach the same session. Idle sessions close after 30 minutes; at most 100 are open.

A client that speaks Streamable HTTP connects with the URL and, for writes, the token header:

```json
{ "mcpServers": { "room-sync": { "type": "http", "url": "http://localhost:3000/mcp",
  "headers": { "Authorization": "Bearer <token>" } } } }
```

## Channel simulator

There is no real sales channel to connect to, so `ota-simulator` produces the traffic that causes overbooking. It plans every message first from a seed, then replays the plan over HTTP (`POST /channels/:code/events`).

- Three channels: one **mode A** (asks before selling; a `409 REJECTED` means it does not sell) and two **mode B** (sell first, notify 0–5 s later).
- Bookings, changes and cancellations; 5% duplicate deliveries and 2% out-of-order ones; 5xx and network errors are retried 3 times with backoff.
- With `SIM_SYNC=on` the channels receive inventory updates on `SIM_PUSH_PORT` and apply them after their own 0–3 s lag; a mode B channel does not sell a range its view shows as full.
- Two clocks: sale times are compressed by `SIM_SPEED`, network and notification delays stay in real milliseconds. Compressing the delays too would make races between channels disappear.

The default scenario is 676 messages over 14 days and takes about 3 minutes.

## Measurements

`npm run measure` replays the same simulated traffic against three strategies: no reassignment (`UPGRADE_STEPS=0`), reassignment (`UPGRADE_STEPS=1`) and reassignment with last room protection. Each run starts the built API and worker as separate processes with the strategy's settings, so the measured system is the one that ships. It also compares channel sync on and off at two replay speeds. Results: [docs/measurements.md](docs/measurements.md). The traffic is simulated and deliberately busy; the differences between strategies matter more than the absolute rates.

## Deploy

The public demo runs on one small server with Docker and nginx: `compose.prod.yml` starts PostgreSQL, Redis, the API, the worker, the simulator and the dashboard, which is built from `../room-sync-next`. Only the API and the dashboard listen, on `127.0.0.1`; nginx is the public entry and certbot adds HTTPS.

First time, on the server:

```bash
git clone https://github.com/mryaryyev/room-sync.git
git clone https://github.com/mryaryyev/room-sync-next.git
cd room-sync
cp .env.production.example .env.production   # fill in; see the comments in the file
./deploy.sh
sudo cp deploy/nginx/room-sync.conf /etc/nginx/sites-available/room-sync
sudo ln -s /etc/nginx/sites-available/room-sync /etc/nginx/sites-enabled/room-sync
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d room-sync.rovshen.dev
```

After that, `./deploy.sh` deploys `main`. It stops on any other branch or on local changes, pulls both repos, builds the two images one after the other (building both at once needs more memory than a 2 GB server has free), restarts what changed and removes the old images.

Nightly backup, kept for 7 days in `~/backups/room-sync` (`mkdir -p ~/backups/room-sync`, then `crontab -e`):

```
15 3 * * * ~/room-sync/deploy/backup.sh >> ~/backups/room-sync.log 2>&1
```

Restore: `gunzip -c <file> | docker compose -f compose.prod.yml --env-file .env.production exec -T postgres psql -U room_sync -d room_sync` into an empty database.

## Notes

`package.json` pins patched versions of `ws` and `@graphql-tools/utils` through `overrides`, because `@nestjs/graphql` 13 still depends on vulnerable versions. Remove them when upgrading to a version that ships the fixes.
