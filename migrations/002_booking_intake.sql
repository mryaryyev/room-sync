-- Booking intake: channels, their bookings, the raw event inbox and what was sold (stay).

ALTER TABLE product ADD COLUMN code text;
UPDATE product SET code = kind::text WHERE code IS NULL;
ALTER TABLE product ALTER COLUMN code SET NOT NULL;
ALTER TABLE product ADD CONSTRAINT product_code_unique UNIQUE (property_id, code);

CREATE TABLE channel (
  id           bigserial PRIMARY KEY,
  property_id  bigint NOT NULL REFERENCES property (id),
  code         text NOT NULL UNIQUE,
  -- A: asks before selling. B: sells first, tells us later.
  mode         char(1) NOT NULL CHECK (mode IN ('A', 'B'))
);

CREATE TABLE channel_booking (
  id           bigserial PRIMARY KEY,
  channel_id   bigint NOT NULL REFERENCES channel (id),
  external_id  text NOT NULL,
  -- Highest version applied. Older events are ignored (STALE).
  version      int NOT NULL,
  -- REJECTED: mode A asked and we said no; the channel did not sell it.
  status       text NOT NULL CHECK (status IN ('ACTIVE', 'CANCELLED', 'REJECTED')),
  received_at  timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (channel_id, external_id)
);

-- Every message as received. The unique key makes retries harmless.
CREATE TABLE channel_event (
  id            bigserial PRIMARY KEY,
  channel_id    bigint NOT NULL REFERENCES channel (id),
  external_id   text NOT NULL,
  version       int NOT NULL,
  type          text NOT NULL CHECK (type IN ('BOOK', 'MODIFY', 'CANCEL')),
  payload       jsonb NOT NULL,
  received_at   timestamptz NOT NULL DEFAULT now(),
  -- Set by the worker: ASSIGNED, UNASSIGNED, REJECTED, CANCELLED, STALE, INVALID.
  result        text,
  processed_at  timestamptz,
  UNIQUE (channel_id, external_id, version)
);

-- What the guest bought: type and time range. The room lives in assignment.
CREATE TABLE stay (
  id                  bigserial PRIMARY KEY,
  channel_booking_id  bigint NOT NULL UNIQUE REFERENCES channel_booking (id),
  product_id          bigint NOT NULL REFERENCES product (id),
  room_type_id        bigint NOT NULL REFERENCES room_type (id),
  range               tstzrange NOT NULL,
  -- Copied from the product when booked, so later product changes do not move old stays.
  buffer_minutes      int NOT NULL
);

ALTER TABLE assignment
  ADD CONSTRAINT assignment_stay_fk FOREIGN KEY (stay_id) REFERENCES stay (id);
ALTER TABLE assignment
  ADD CONSTRAINT assignment_stay_by_kind CHECK ((kind = 'STAY') = (stay_id IS NOT NULL));
CREATE INDEX assignment_stay_idx ON assignment (stay_id) WHERE active;
