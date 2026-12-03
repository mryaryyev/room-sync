-- Owner actions that change inventory without a channel event (room blocks), and who asked for them.

CREATE TABLE operator_action (
  id             bigserial PRIMARY KEY,
  property_id    bigint NOT NULL REFERENCES property (id),
  -- Name of the access token that made the call.
  actor          text NOT NULL,
  source         text NOT NULL CHECK (source IN ('MCP', 'GRAPHQL')),
  action         text NOT NULL CHECK (action IN ('BLOCK_ROOM', 'RELEASE_BLOCK')),
  input          jsonb NOT NULL,
  -- ELICITATION: the person answered the server's question. CLIENT: the MCP client's own tool
  -- permission. CALLER: a GraphQL caller with write access (its UI asks the person).
  confirmation   text NOT NULL CHECK (confirmation IN ('ELICITATION', 'CLIENT', 'CALLER')),
  -- APPLIED: written. DECLINED: the person said no. REFUSED: the room was taken meanwhile.
  outcome        text NOT NULL CHECK (outcome IN ('APPLIED', 'DECLINED', 'REFUSED')),
  -- The block written (BLOCK_ROOM, APPLIED) or the block to release (RELEASE_BLOCK).
  assignment_id  bigint REFERENCES assignment (id),
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX operator_action_property_idx ON operator_action (property_id, created_at DESC);

-- An inventory update is caused by a channel event or by an operator action, never both.
ALTER TABLE inventory_push
  ADD COLUMN operator_action_id bigint REFERENCES operator_action (id),
  ADD CONSTRAINT inventory_push_one_cause CHECK (event_id IS NULL OR operator_action_id IS NULL);
