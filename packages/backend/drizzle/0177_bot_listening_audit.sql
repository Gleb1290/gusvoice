-- A null server_id denotes an instance-level action, visible only to the super-admin.
ALTER TABLE audit_log ALTER COLUMN server_id DROP NOT NULL;

CREATE INDEX audit_log_instance_bot_listening_idx
  ON audit_log (target_id, created_at DESC, id DESC)
  WHERE server_id IS NULL AND action = 'bot.listening.update';
