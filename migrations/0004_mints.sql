-- Coraxia's mint records, mirrored in sequence order (spec 3). token_id is how an audit-log action joins its mint.
CREATE TABLE mints (
  sequence INTEGER PRIMARY KEY,
  token_id TEXT NOT NULL UNIQUE,
  repo TEXT NOT NULL,
  environment TEXT NOT NULL,
  run_id INTEGER NOT NULL,
  run_attempt INTEGER NOT NULL,
  approval_id TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  first_seen_at TEXT NOT NULL,
  creation_seen_at TEXT,
  used_at TEXT
);
