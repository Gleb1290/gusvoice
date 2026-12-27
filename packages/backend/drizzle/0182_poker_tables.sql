-- Покер #292. Закрытое состояние раздачи никогда не рассылается участникам напрямую.
-- Привязка по паре сервер/канал. Удаление канала сначала выводит средства.
CREATE TABLE poker_tables (
  server_id text NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
  channel_id text NOT NULL,
  table_id text NOT NULL UNIQUE,
  private_state text NOT NULL,
  seen jsonb NOT NULL DEFAULT '{}',
  due_at timestamptz,
  PRIMARY KEY (server_id, channel_id)
);
CREATE INDEX poker_tables_due_idx ON poker_tables (due_at) WHERE due_at IS NOT NULL;
