-- #279. Only the current edition is retained. A fresh snapshot replaces both
-- tables atomically. No channel IDs, peer lists, messages or raw ticks here.
CREATE TABLE year_reviews (
  server_id text PRIMARY KEY REFERENCES servers(id) ON DELETE CASCADE,
  year integer NOT NULL,
  through text NOT NULL,
  fingerprint text NOT NULL,
  team jsonb NOT NULL
);

CREATE TABLE year_review_members (
  server_id text NOT NULL REFERENCES year_reviews(server_id) ON DELETE CASCADE,
  user_id text NOT NULL,
  personal jsonb NOT NULL,
  PRIMARY KEY (server_id, user_id),
  FOREIGN KEY (server_id, user_id) REFERENCES server_members(server_id, user_id) ON DELETE CASCADE
);
