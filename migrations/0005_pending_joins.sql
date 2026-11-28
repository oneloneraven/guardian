-- Audit entries whose token matched no known token or mint when first read, held until Coraxia's mint record arrives.
CREATE TABLE pending_joins (
  entry_id TEXT PRIMARY KEY,
  token_id TEXT NOT NULL,
  audit_time TEXT NOT NULL,
  seen_at TEXT NOT NULL,
  entry TEXT NOT NULL
);
