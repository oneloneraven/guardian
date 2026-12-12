-- Whether a known token's DNS record changes are routine; replaces matching "infra" in the purpose text.
ALTER TABLE known_tokens ADD COLUMN changes_dns INTEGER NOT NULL DEFAULT 0 CHECK (changes_dns IN (0, 1));
UPDATE known_tokens SET changes_dns = 1 WHERE lower(purpose) LIKE '%infra%';
