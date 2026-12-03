-- A sold stay that could not get a room (mode B, type and the next type up full).

CREATE TABLE conflict (
  id           bigserial PRIMARY KEY,
  stay_id      bigint NOT NULL REFERENCES stay (id),
  detected_at  timestamptz NOT NULL DEFAULT now(),
  reason       text NOT NULL,
  resolved_at  timestamptz,
  -- ASSIGNED: a later change found a room. CANCELLED: the booking was cancelled.
  resolution   text CHECK (resolution IN ('ASSIGNED', 'CANCELLED')),
  CHECK ((resolved_at IS NULL) = (resolution IS NULL))
);
-- At most one open conflict per stay.
CREATE UNIQUE INDEX conflict_open_idx ON conflict (stay_id) WHERE resolved_at IS NULL;
