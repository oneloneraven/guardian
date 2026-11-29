import { raise } from "../alerts/outbox.js";
import { raiseFor } from "../alerts/raise-for.js";
import { saveResult } from "../results/store.js";
import { classify } from "./actions.js";
import { readAudit, recordAudit } from "./audit.js";

/**
 * @typedef {import("./audit.js").AuditEnv & import("../settings/store.js").SettingsEnv} WatchEnv
 * @typedef {{ readAudit: typeof readAudit, recordAudit: typeof recordAudit, raiseFor: typeof raiseFor }} WatchDeps
 */

const AUDIT_LINK = "https://dash.cloudflare.com/?to=/:account/audit-log";
const CORAXIA_PURPOSE = "coraxia infra";
const PENDING_MS = 60 * 60_000;

/** @type {WatchDeps} */
const REAL = { readAudit, recordAudit, raiseFor };

/** @param {WatchEnv} env */
async function knownTokens(env) {
  const { results } = await env.DB.prepare("SELECT token_id, name, purpose, repository FROM known_tokens").all();
  return results.map(row => ({
    tokenId: String(row.token_id),
    name: String(row.name),
    purpose: String(row.purpose),
    repository: row.repository === null ? null : String(row.repository),
  }));
}

/** @param {WatchEnv} env @param {string} tokenId */
async function mintToken(env, tokenId) {
  const row = await env.DB.prepare("SELECT sequence, repo, environment FROM mints WHERE token_id = ?1")
    .bind(tokenId)
    .first();
  if (!row) return undefined;
  return {
    tokenId,
    name: `mint ${row.sequence}`,
    purpose: String(row.environment),
    repository: String(row.repo).split("/").slice(1).join("/"),
  };
}

/**
 * Classifies an entry whose token is known or minted, and raises what needs raising. Returns false when the token
 * matches neither.
 * @param {WatchEnv} env
 * @param {import("./audit.js").AuditEntry} entry
 * @param {import("./actions.js").KnownToken[]} tokens
 * @param {string} coraxia
 * @param {boolean} [force] classify an unmatched token anyway, as before mints were configured
 */
async function decide(env, entry, tokens, coraxia, force = false) {
  const minted = entry.tokenId ? await mintToken(env, entry.tokenId) : undefined;
  if (!force && entry.tokenId && !minted && !tokens.some(token => token.tokenId === entry.tokenId)) return false;
  if (minted) {
    await env.DB.prepare("UPDATE mints SET used_at = ?1 WHERE token_id = ?2 AND used_at IS NULL")
      .bind(entry.time, entry.tokenId)
      .run();
  }
  const { level, text } = classify(entry, minted ? [minted, ...tokens] : tokens, coraxia);
  if (level !== "record")
    await raise(env, { kind: "cloudflare", target: "cloudflare", subject: `cf:${entry.id}`, text });
  return true;
}

/**
 * @param {WatchEnv} env
 * @param {Date | string | number} now
 * @param {Partial<WatchDeps>} [overrides]
 * @param {boolean} [mintsRead] whether this run's Coraxia mint read was complete and passing
 * @param {boolean} [mintsConfigured] false while Guardian has no Coraxia mint settings, when nothing is deferred
 * @returns {Promise<void>}
 */
export async function watchAudit(env, now, overrides = {}, mintsRead = false, mintsConfigured = true) {
  const deps = { ...REAL, ...overrides };
  const at = new Date(now).toISOString();
  const read = await deps.readAudit(env, now);
  const fresh = "entries" in read ? await deps.recordAudit(env, read.entries, now, read.complete) : [];
  const result =
    "entries" in read
      ? { status: /** @type {const} */ ("pass"), reason: "", link: AUDIT_LINK }
      : { status: /** @type {const} */ ("unknown"), reason: read.unreadable, link: AUDIT_LINK };
  const transition = await saveResult(env, { target: "cloudflare", check: "audit-log", result, by: "sweep", at });
  await deps.raiseFor(env, [transition]);
  const tokens = await knownTokens(env);
  const coraxia = tokens.find(token => token.purpose.toLowerCase().startsWith(CORAXIA_PURPOSE))?.tokenId ?? "";
  for (const entry of fresh) {
    if (await decide(env, entry, tokens, coraxia, !mintsConfigured)) continue;
    const audited = Number.isNaN(Date.parse(entry.time)) ? at : entry.time;
    await env.DB.prepare(
      "INSERT OR IGNORE INTO pending_joins (entry_id, token_id, audit_time, seen_at, entry) VALUES (?1, ?2, ?3, ?4, ?5)",
    )
      .bind(entry.id, entry.tokenId, audited, at, JSON.stringify(entry))
      .run();
  }
  await recheckPending(env, new Date(now).getTime(), tokens, coraxia, mintsRead, !mintsConfigured);
}

/**
 * @param {WatchEnv} env
 * @param {number} now
 * @param {import("./actions.js").KnownToken[]} tokens
 * @param {string} coraxia
 * @param {boolean} mintsRead
 * @param {boolean} force
 */
async function recheckPending(env, now, tokens, coraxia, mintsRead, force) {
  const { results } = await env.DB.prepare(
    "SELECT entry_id, audit_time, entry FROM pending_joins ORDER BY seen_at",
  ).all();
  for (const row of results) {
    const entry = /** @type {import("./audit.js").AuditEntry} */ (JSON.parse(String(row.entry)));
    const joined = await decide(env, entry, tokens, coraxia, force);
    const due = mintsRead && now - Date.parse(String(row.audit_time)) > PENDING_MS;
    if (!joined && due) {
      await raise(env, {
        kind: "cloudflare",
        target: "cloudflare",
        subject: `cf:${entry.id}`,
        text: `Cloudflare action by an unknown token \`${entry.tokenId}\``,
      });
    }
    if (joined || due) await env.DB.prepare("DELETE FROM pending_joins WHERE entry_id = ?1").bind(row.entry_id).run();
  }
}
