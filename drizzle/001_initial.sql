CREATE TABLE IF NOT EXISTS journal (
  seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  id text UNIQUE NOT NULL, kind text NOT NULL, version int NOT NULL DEFAULT 1,
  trace text NOT NULL, at bigint NOT NULL, data jsonb NOT NULL
);
CREATE TABLE IF NOT EXISTS state (id text PRIMARY KEY, value jsonb NOT NULL);
CREATE TABLE IF NOT EXISTS outbox (
  id text PRIMARY KEY, queue text NOT NULL, priority int NOT NULL DEFAULT 10,
  payload jsonb NOT NULL, sent_at timestamptz
);
CREATE TABLE IF NOT EXISTS results (
  revision int NOT NULL, candidate text NOT NULL, available_at bigint NOT NULL,
  data jsonb NOT NULL, PRIMARY KEY(revision,candidate)
);
CREATE INDEX IF NOT EXISTS results_lookup ON results(candidate, available_at DESC, revision DESC);
CREATE TABLE IF NOT EXISTS inbox (id text PRIMARY KEY);
