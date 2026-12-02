ALTER TABLE bots
  ADD COLUMN listening_allowed boolean NOT NULL DEFAULT false,
  ADD COLUMN listening_generation text NOT NULL DEFAULT gen_random_uuid()::text;

CREATE TABLE bot_listening_channels (
  server_id text NOT NULL,
  bot_id text NOT NULL,
  channel_id text NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  generation text NOT NULL DEFAULT gen_random_uuid()::text,
  PRIMARY KEY (server_id, bot_id, channel_id),
  CONSTRAINT bot_listening_channels_server_bot_fk FOREIGN KEY (server_id, bot_id)
    REFERENCES server_bots(server_id, bot_id) ON DELETE CASCADE
);
CREATE INDEX bot_listening_channels_channel_idx ON bot_listening_channels (channel_id);

CREATE TABLE bot_listening_consents (
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  bot_id text NOT NULL REFERENCES bots(user_id) ON DELETE CASCADE,
  allowed boolean NOT NULL,
  PRIMARY KEY (user_id, bot_id)
);
CREATE INDEX bot_listening_consents_bot_idx ON bot_listening_consents (bot_id);

CREATE FUNCTION clear_bot_listening_consents_on_user_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM bot_listening_consents WHERE user_id = NEW.id OR bot_id = NEW.id;
  RETURN NEW;
END;
$$;

CREATE TRIGGER clear_bot_listening_consents_on_user_delete
  AFTER UPDATE OF deleted_at ON users
  FOR EACH ROW WHEN (OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL)
  EXECUTE FUNCTION clear_bot_listening_consents_on_user_delete();
