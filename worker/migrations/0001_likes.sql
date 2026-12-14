-- Adds likes to a database created before they existed. Run once:
--   npx wrangler d1 execute fo2-shared-builds --remote --file=migrations/0001_likes.sql
-- Only adds a column, an index, and two empty tables; no existing row is changed or removed.
ALTER TABLE builds ADD COLUMN likes INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS builds_likes ON builds (likes, id);
CREATE TABLE IF NOT EXISTS likes (
  build_id INTEGER NOT NULL,
  ip_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (build_id, ip_hash)
);
CREATE TABLE IF NOT EXISTS like_actions (
  ip_hash TEXT NOT NULL,
  day TEXT NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (ip_hash, day)
);
