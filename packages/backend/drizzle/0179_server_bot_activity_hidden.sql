ALTER TABLE server_bots
  ADD COLUMN IF NOT EXISTS activity_hidden boolean NOT NULL DEFAULT false;
