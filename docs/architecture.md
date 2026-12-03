# Architecture

room-sync keeps a small hotel's rooms in sync across several booking channels.
Inventory is stored as time ranges (`tstzrange`) in PostgreSQL, and an `EXCLUDE`
constraint makes double booking impossible at the database level. Channel events
come in over REST, are applied in order per property by a worker, and the new
availability is pushed back to every channel.

## Processes

```
            REST (intake)                    BullMQ (one queue per property)
 channels ───────────────► room-sync-api ──────────────────────► room-sync-worker
    ▲      dashboard ◄──────│  GraphQL (reads,                     │
    │      (WebSocket)      │  subscription)  ◄── Redis pub/sub ───┤ inventory changed
    │      AI client ───────│  MCP /mcp (tools,                    │
    │      (assistant)      │  confirmed writes)                   │
    │                       ▼                                      ▼
    │                   PostgreSQL ◄───────────────────────────────┘
    │                       │ outbox rows (same transaction as the event)
    └───── inventory push ◄─┘
```

| App | Role |
|---|---|
| `apps/room-sync-api` | REST intake for channel events, GraphQL for reads, blocks and the live change subscription, MCP tools at `/mcp`, health |
| `apps/room-sync-worker` | Consumes the per-property queues, applies events, signals the dashboard, sends inventory pushes from the outbox, probes the channels and checks channel health every minute |
| `apps/room-sync-cli` | `migrate`, `seed` and `token` commands; built like the other apps, no `ts-node` in production |
| `apps/ota-simulator` | Test tool: generates channel traffic, sends it to the API, receives inventory pushes |

## Layering

```
apps/<app>/src/
  main.ts                    bootstrap only
  app.module.ts              imports ConfigModule, DatabaseModule, ComponentsModule
  components/
    components.module.ts     lists every feature module
    <feature>/
      <feature>.module.ts
      <feature>.controller.ts | <feature>.resolver.ts | <feature>.processor.ts
      dto/                   request/response DTOs of this app's API

libs/<domain>/src/
  <domain>.module.ts
  <domain>.service.ts        business rules; throws domain errors, never HTTP exceptions
  <domain>.repository.ts     all SQL of the domain
  <domain>.errors.ts         domain error classes
  <domain>.types.ts          domain types (and <domain>.enum.ts for enums)
  index.ts                   the only public entry; other code imports '@app/<domain>'
```

Rules:

1. **Apps are thin.** A controller, resolver or processor validates input, calls one
   lib service and maps the result. No SQL and no business rules in apps.
2. **Apps never import from another app.** Shared code lives in a lib.
3. **Libs are imported only through `index.ts`** (`@app/inventory`, never a deep path).
4. **All SQL lives in repositories.** A service gets a repository, not a pool. A
   repository method that must run inside a caller's transaction takes a `PoolClient`.
5. **Domain errors, not HTTP errors.** Services throw classes from `<domain>.errors.ts`;
   the exception filter in `libs/common` maps them to HTTP status codes and GraphQL errors.
6. **DTO placement:** an app's API DTOs sit in `components/<feature>/dto/`; types shared
   between apps (channel events, push payloads) live in `libs/contracts`; domain types
   and enums live in their own lib.
7. **Logging:** Nest `Logger` only, never `console.log`. A `LoggingInterceptor` in
   `libs/common` logs each request with its duration.
8. **User-facing messages** come from the `Message` enum in `libs/common`.

## Libraries

| Lib | Contents |
|---|---|
| `common` | `Message` enum, `LoggingInterceptor`, exception filter (domain error → HTTP/GraphQL) |
| `config` | Typed, validated configuration; an app does not start with missing or invalid values |
| `database` | `pg` pool, Redis connection, health checks, migrator |
| `inventory` | Rooms, room types, holds on time ranges, free-room search, availability |
| `booking` | Channel event processing (store once, apply in order, version check), room assignment, inventory push to channels through an outbox, with retry |
| `read-model` | Dashboard reads (room cards, timeline, conflicts) and the inventory-changed signal over Redis pub/sub |
| `channel-health` | Channel probes, reconciliation of the listed bookings, and unreachable, missed-booking, silence and failing-push alerts |
| `operator` | The owner's changes (room blocks): preview, write with an action log row and outbox updates, release; local-time ranges |
| `access` | Bearer tokens with read or write scope; only SHA-256 hashes are configured |
| `simulation` | Simulated channels: traffic plan, sender, channel views |
| `contracts` | Event and payload types shared by the API, the worker and the simulator |

## Configuration

`start:dev*` scripts read `.env`. `start:prod*` scripts set `NODE_ENV=production` and
read only `.env.production`. Values are validated at startup in `libs/config`.

## Database

- Raw SQL migrations in `migrations/NNN_name.sql`, applied in order by the migrator
  (`room-sync-cli migrate`). No ORM.
- A room hold is a row with a `tstzrange`; `EXCLUDE USING gist (room_id WITH =, period WITH &&)`
  rejects overlaps.

## Concurrency rules

| Rule | Why |
|---|---|
| Lock the room row (`SELECT … FOR UPDATE`) before inserting a hold | Two concurrent inserts checked by the same `EXCLUDE` constraint can deadlock; PostgreSQL then waits `deadlock_timeout` (1 s) before failing one of them |
| One `SAVEPOINT` per room attempt inside the event transaction | A failed attempt on one room does not abort the whole transaction; the next room can be tried |
| One BullMQ queue per property, concurrency 1 | Events of a property are applied strictly in order; different properties run in parallel |
| Event version check | An older version of a booking never overwrites a newer one |
| Outbox for inventory push | Push rows are written in the same transaction as the event, so a push is never lost or sent for a rolled-back change |

## Channel modes

- **Mode A** channels ask before they sell. The API waits for the worker's decision
  (up to 5 s): `200` booked, `409` no room, `503` no decision in time. A retried
  rejected request gets `409` again.
- **Mode B** channels sell first. The API answers as soon as the event is queued; if no
  room of the type is free, assignment tries a type up (`UPGRADED`) or keeps the stay
  without a room and opens a conflict (`CONFLICT`).

## Assignment (mode B)

- Order: a free room of the requested type, then the next type up
  (`UPGRADE_STEPS`, default `1`; `0` = no upgrade), recorded with reason `UPGRADE`.
- When no room is found, a row is written to the conflict table; it is resolved again on
  cancel or modify.
- A guest's previous room is preferred only within the same room type.
