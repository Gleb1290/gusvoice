-- Не меняем ни одну действующую роль. Отдельная база сохраняется даже при равенстве с @everyone.
CREATE TABLE IF NOT EXISTS external_policy_versions (
  version BIGSERIAL PRIMARY KEY,
  server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  role JSONB NOT NULL,
  overrides JSONB NOT NULL
);
CREATE INDEX IF NOT EXISTS external_policy_lookup ON external_policy_versions (server_id, version DESC);
