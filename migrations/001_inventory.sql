-- Inventory: rooms are held per time range. The cleaning buffer is part of the held range.
CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE property (
  id         bigserial PRIMARY KEY,
  name       text NOT NULL,
  timezone   text NOT NULL DEFAULT 'Asia/Seoul'
);

CREATE TABLE room_type (
  id            bigserial PRIMARY KEY,
  property_id   bigint NOT NULL REFERENCES property (id),
  name          text NOT NULL,
  -- 1 = lowest. "One type up" = upgrade_rank + 1.
  upgrade_rank  int NOT NULL CHECK (upgrade_rank > 0),
  UNIQUE (property_id, name),
  UNIQUE (property_id, upgrade_rank)
);

CREATE TABLE room (
  id            bigserial PRIMARY KEY,
  room_type_id  bigint NOT NULL REFERENCES room_type (id),
  number        text NOT NULL,
  -- Owner-defined order for automatic assignment (lower first).
  assign_order  int NOT NULL,
  UNIQUE (room_type_id, number),
  UNIQUE (room_type_id, assign_order)
);

CREATE TYPE product_kind AS ENUM ('OVERNIGHT', 'HOURLY');

CREATE TABLE product (
  id                bigserial PRIMARY KEY,
  property_id       bigint NOT NULL REFERENCES property (id),
  name              text NOT NULL,
  kind              product_kind NOT NULL,
  -- OVERNIGHT: fixed local check-in / check-out times.
  check_in_time     time,
  check_out_time    time,
  -- HOURLY: fixed length, may start between sell_from and sell_until (local time).
  duration_minutes  int CHECK (duration_minutes > 0),
  sell_from         time,
  sell_until        time,
  buffer_minutes    int NOT NULL DEFAULT 0 CHECK (buffer_minutes >= 0),
  CONSTRAINT product_kind_fields CHECK (
    (kind = 'OVERNIGHT' AND check_in_time IS NOT NULL AND check_out_time IS NOT NULL)
    OR (kind = 'HOURLY' AND duration_minutes IS NOT NULL
        AND sell_from IS NOT NULL AND sell_until IS NOT NULL AND sell_from <= sell_until)
  )
);

CREATE TYPE assignment_kind AS ENUM ('STAY', 'BLOCK');

CREATE TABLE assignment (
  id          bigserial PRIMARY KEY,
  room_id     bigint NOT NULL REFERENCES room (id),
  kind        assignment_kind NOT NULL,
  -- Set for STAY assignments; the foreign key is added together with the stay table.
  stay_id     bigint,
  -- [start, end + buffer): what the room is unavailable for.
  occupied    tstzrange NOT NULL,
  active      boolean NOT NULL DEFAULT true,
  reason      text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT assignment_occupied_bounded CHECK (
    NOT isempty(occupied) AND NOT lower_inf(occupied) AND NOT upper_inf(occupied)
    AND lower_inc(occupied) AND NOT upper_inc(occupied)
  ),
  CONSTRAINT assignment_reason_by_kind CHECK (
    (kind = 'STAY' AND reason IN ('ASSIGNED', 'UPGRADE'))
    OR (kind = 'BLOCK' AND reason IN ('MAINTENANCE', 'STOP_SELL'))
  ),
  -- The core rule: one room cannot be held twice for overlapping time.
  CONSTRAINT assignment_no_overlap
    EXCLUDE USING gist (room_id WITH =, occupied WITH &&) WHERE (active)
);
