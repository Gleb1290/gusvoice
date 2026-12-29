-- Старый код может создавать серверы во время отката. Обе версии получают одно
-- и то же происхождение из БД даже при выключенной федерации.
CREATE TABLE IF NOT EXISTS federation_origin (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  instance_id text NOT NULL CHECK (instance_id <> '')
);

CREATE OR REPLACE FUNCTION gv_server_origin() RETURNS text LANGUAGE sql STABLE AS $$
  SELECT instance_id FROM federation_origin WHERE singleton
$$;

ALTER TABLE servers ADD COLUMN IF NOT EXISTS origin_instance_id text DEFAULT gv_server_origin();

-- Членство остаётся единственным источником ролей, состояния и локального id.
-- Только соответствие для интеграции, само по себе право доступа не даёт.
CREATE OR REPLACE VIEW federation_participants AS
SELECT s.origin_instance_id AS server_origin, m.server_id,
       COALESCE(u.home_instance_id, s.origin_instance_id) AS account_origin,
       CASE WHEN u.home_instance_id IS NULL THEN u.id ELSE u.home_user_id END AS account_id,
       u.id AS local_user_id, m.state, m.nickname, m.joined_at
FROM server_members m
JOIN servers s ON s.id = m.server_id
JOIN users u ON u.id = m.user_id;
