-- Index of problem reports. The report JSON and attachments live in the blob store
-- under reports/<id>/; this table only holds what is needed to list and triage.
CREATE TABLE IF NOT EXISTS reports (
  id          TEXT PRIMARY KEY,            -- AR-XXXXXX
  created_at  INTEGER NOT NULL,            -- ms since epoch, server clock
  updated_at  INTEGER NOT NULL,
  status      TEXT NOT NULL DEFAULT 'new', -- new | triaged | closed
  category    TEXT NOT NULL,
  locale      TEXT NOT NULL,
  app_version TEXT,
  platform    TEXT,
  transport   TEXT,
  family      TEXT,
  model       TEXT,
  firmware    TEXT,
  connected   INTEGER NOT NULL DEFAULT 0,
  demo        INTEGER NOT NULL DEFAULT 0,
  has_contact INTEGER NOT NULL DEFAULT 0,  -- the contact itself stays in the report JSON
  verified    INTEGER NOT NULL DEFAULT 0,  -- passed the Turnstile check
  excerpt     TEXT NOT NULL DEFAULT '',    -- first 200 sanitised characters of the description
  attachments TEXT NOT NULL DEFAULT '[]',  -- JSON [{kind,name,contentType,size}]
  bytes       INTEGER NOT NULL DEFAULT 0,
  issue_url   TEXT
);
CREATE INDEX IF NOT EXISTS reports_created ON reports (created_at DESC);
CREATE INDEX IF NOT EXISTS reports_status_created ON reports (status, created_at DESC);

-- Daily submission counters. `bucket` is "ip:<day>:<salted hash>" or "global:<day>";
-- raw IP addresses are never written. Rows are swept two days after creation.
CREATE TABLE IF NOT EXISTS rate_counters (
  bucket     TEXT PRIMARY KEY,
  count      INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS rate_counters_expiry ON rate_counters (expires_at);
