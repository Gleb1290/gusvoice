-- NULL у обычных и существующих сообщений; исход пишется вместе с новой строкой.
ALTER TABLE messages
  ADD COLUMN game_emoji jsonb,
  ADD COLUMN client_id text,
  ADD COLUMN payload_hash text;

ALTER TABLE conversation_messages ADD COLUMN game_emoji jsonb;

CREATE UNIQUE INDEX messages_client_idx ON messages (author_id, client_id)
  WHERE client_id IS NOT NULL;
