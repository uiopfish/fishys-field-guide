-- Shared builds database (Cloudflare D1). Apply with:
--   npx wrangler d1 execute fo2-shared-builds --remote --file=schema.sql
CREATE TABLE IF NOT EXISTS builds (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL,              -- canonical version 2 build code, re-encoded by the Worker
  outfit TEXT NOT NULL,            -- JSON array of [outfitSlotCode, itemId]
  name TEXT,                       -- optional, allow-listed characters only
  author TEXT,                     -- optional, NULL means anonymous
  level INTEGER NOT NULL,
  progression TEXT NOT NULL,
  item_count INTEGER NOT NULL,
  fingerprint TEXT NOT NULL UNIQUE, -- SHA-256 of code + outfit, blocks exact duplicates
  created_at INTEGER NOT NULL,     -- Unix seconds
  likes INTEGER NOT NULL DEFAULT 0 -- cached COUNT(*) of the build's rows in likes
);
CREATE INDEX IF NOT EXISTS builds_created_at ON builds (created_at);
CREATE INDEX IF NOT EXISTS builds_level ON builds (level);
CREATE INDEX IF NOT EXISTS builds_likes ON builds (likes, id);

-- Per-IP daily share counts. IPs are stored only as salted SHA-256 hashes and pruned after two days.
CREATE TABLE IF NOT EXISTS submissions (
  ip_hash TEXT NOT NULL,
  day TEXT NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (ip_hash, day)
);

-- One like per IP per build, keyed by the same salted hash. Removed with the build.
CREATE TABLE IF NOT EXISTS likes (
  build_id INTEGER NOT NULL,
  ip_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (build_id, ip_hash)
);

-- Per-IP daily like/unlike counts, pruned after two days like submissions.
CREATE TABLE IF NOT EXISTS like_actions (
  ip_hash TEXT NOT NULL,
  day TEXT NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (ip_hash, day)
);
