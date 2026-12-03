-- Channel health: alerts when a channel cannot be reached, goes quiet or stops accepting
-- inventory updates.

-- Probe: the worker asks the channel for its recent bookings. An empty answer is healthy.
ALTER TABLE channel
  ADD COLUMN probe_url        text,
  ADD COLUMN probe_failures   int NOT NULL DEFAULT 0 CHECK (probe_failures >= 0),
  ADD COLUMN last_probe_at    timestamptz,
  ADD COLUMN last_probe_ok_at timestamptz,
  -- Reconciliation: bookings the last successful probe listed, sold long enough ago, that never
  -- reached us (the channel's sending side is broken).
  ADD COLUMN probe_missing    text[] NOT NULL DEFAULT '{}';

CREATE TABLE channel_alert (
  id           bigserial PRIMARY KEY,
  channel_id   bigint NOT NULL REFERENCES channel (id),
  -- UNREACHABLE: probes failed. MISSED_BOOKINGS: the channel lists bookings that never reached us.
  -- SILENT: no event for longer than usual (channels without a probe).
  -- PUSH_FAILING: recent inventory updates all failed.
  kind         text NOT NULL
               CHECK (kind IN ('UNREACHABLE', 'MISSED_BOOKINGS', 'SILENT', 'PUSH_FAILING')),
  detail       text NOT NULL,
  opened_at    timestamptz NOT NULL,
  resolved_at  timestamptz,
  CHECK (resolved_at IS NULL OR resolved_at >= opened_at)
);
-- At most one open alert per channel and kind; resolved rows stay (time to repair).
CREATE UNIQUE INDEX channel_alert_open_idx ON channel_alert (channel_id, kind)
  WHERE resolved_at IS NULL;

-- The silence check reads a channel's recent arrivals.
CREATE INDEX channel_event_arrival_idx ON channel_event (channel_id, received_at);
