ALTER TABLE channels
  ADD COLUMN voice_guests_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN voice_guests_mode text NOT NULL DEFAULT 'listen',
  ADD CONSTRAINT channels_voice_guests_mode_check CHECK (voice_guests_mode IN ('listen', 'speak')),
  ADD CONSTRAINT channels_voice_guests_voice_only CHECK (NOT voice_guests_enabled OR type = 'voice');

CREATE TABLE voice_guest_invites (
  id text PRIMARY KEY,
  channel_id text NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  issuer_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash text NOT NULL UNIQUE,
  mode text NOT NULL CHECK (mode IN ('listen', 'speak')),
  expires_at timestamptz NOT NULL,
  closed_at timestamptz
);
CREATE INDEX voice_guest_invites_channel_expiry_idx ON voice_guest_invites (channel_id, expires_at);
CREATE INDEX voice_guest_invites_issuer_idx ON voice_guest_invites (issuer_id);

CREATE TABLE voice_guest_sessions (
  id text PRIMARY KEY,
  invite_id text NOT NULL UNIQUE REFERENCES voice_guest_invites(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  token_nonce text NOT NULL,
  nickname text NOT NULL,
  revoked_at timestamptz
);
