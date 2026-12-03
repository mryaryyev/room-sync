-- Inventory updates sent to channels after every change, with delivery times for measuring the gap.

ALTER TABLE channel ADD COLUMN push_url text;

CREATE TABLE inventory_push (
  id            bigserial PRIMARY KEY,
  channel_id    bigint NOT NULL REFERENCES channel (id),
  room_type_id  bigint NOT NULL REFERENCES room_type (id),
  -- The range whose availability changed (occupied range, buffer included).
  range         tstzrange NOT NULL,
  free          int NOT NULL CHECK (free >= 0),
  -- The event that caused it; its received_at starts the gap measurement.
  event_id      bigint REFERENCES channel_event (id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  delivered_at  timestamptz,
  attempts      int NOT NULL DEFAULT 0
);
CREATE INDEX inventory_push_pending_idx ON inventory_push (channel_id) WHERE delivered_at IS NULL;
