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
  created_at INTEGER NOT NULL      -- Unix seconds
);
CREATE INDEX IF NOT EXISTS builds_created_at ON builds (created_at);
CREATE INDEX IF NOT EXISTS builds_level ON builds (level);

-- Per-IP daily share counts. IPs are stored only as salted SHA-256 hashes and pruned after two days.
CREATE TABLE IF NOT EXISTS submissions (
  ip_hash TEXT NOT NULL,
  day TEXT NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (ip_hash, day)
);
