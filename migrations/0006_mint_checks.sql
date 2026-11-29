-- Engage's answer for a mint, cached so each is asked once (1 approved, 0 not approved, NULL not yet asked).
ALTER TABLE mints ADD COLUMN engage_approved INTEGER;
-- Token creations by the Coraxia broker that named a token no mint matched when first read.
CREATE TABLE broker_creations (
  entry_id TEXT PRIMARY KEY,
  resource_id TEXT NOT NULL,
  audit_time TEXT NOT NULL
);
