import { raise } from "../alerts/outbox.js";
import { raiseFor } from "../alerts/raise-for.js";
import { saveResult } from "../results/store.js";
import { classify, isTokenCreation, isTokenDeletion } from "./actions.js";
import { readAudit, recordAudit } from "./audit.js";

/**
 * @typedef {import("./audit.js").AuditEnv & import("../settings/store.js").SettingsEnv} WatchEnv
 * @typedef {{ readAudit: typeof readAudit, recordAudit: typeof recordAudit, raiseFor: typeof raiseFor }} WatchDeps
 */

const AUDIT_LINK = "https://dash.cloudflare.com/?to=/:account/audit-log";
const PENDING_MS = 60 * 60_000;
const BROKER_PURPOSE = "coraxia broker";

/** @type {WatchDeps} */
const REAL = { readAudit, recordAudit, raiseFor };

/** @param {WatchEnv} env */
async function knownTokens(env) {
  const { results } = await env.DB.prepare(
    "SELECT token_id, name, purpose, repository, changes_dns FROM known_tokens",
  ).all();
  return results.map(row => ({
    tokenId: String(row.token_id),
    name: String(row.name),
    purpose: String(row.purpose),
    repository: row.repository === null ? null : String(row.repository),
    changesDns: row.changes_dns === 1,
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
    mint: { repo: String(row.repo), environment: String(row.environment) },
  };
}

/**
 * A token the Coraxia broker created is evidence of a mint. One that names no mint yet is kept for the mint checks.
 * @param {WatchEnv} env
 * @param {import("./audit.js").AuditEntry} entry
 */
async function joinCreation(env, entry) {
  if (!entry.resourceId) return;
  const { meta } = await env.DB.prepare(
    "UPDATE mints SET creation_seen_at = COALESCE(creation_seen_at, ?1) WHERE token_id = ?2",
  )
    .bind(entry.time, entry.resourceId)
    .run();
  if (meta.changes > 0) return;
  await env.DB.prepare("INSERT OR IGNORE INTO broker_creations (entry_id, resource_id, audit_time) VALUES (?1, ?2, ?3)")
    .bind(entry.id, entry.resourceId, entry.time)
    .run();
}

/**
 * Classifies an entry whose token is known or minted, and raises what needs raising. Returns false when the token
 * matches neither.
 * @param {WatchEnv} env
 * @param {import("./audit.js").AuditEntry} entry
 * @param {import("./actions.js").KnownToken[]} tokens
 * @param {boolean} [force] classify an unmatched token anyway, as before mints were configured
 * @param {string} [broker] the Coraxia broker's token id, whose token creations join to mints
 * @param {boolean} [final] the deletion's mint has had its time to arrive, so classify it as any other action
 */
async function decide(env, entry, tokens, force = false, broker = "", final = false) {
  if (!force && broker && entry.tokenId === broker && isTokenCreation(entry)) {
    await joinCreation(env, entry);
    return true;
  }
  if (!force && !final && broker && entry.tokenId === broker && isTokenDeletion(entry)) {
    return entry.resourceId ? (await mintToken(env, entry.resourceId)) !== undefined : false;
  }
  const minted = entry.tokenId ? await mintToken(env, entry.tokenId) : undefined;
  if (!force && entry.tokenId && !minted && !tokens.some(token => token.tokenId === entry.tokenId)) return false;
  if (minted) {
    await env.DB.prepare("UPDATE mints SET used_at = ?1 WHERE token_id = ?2 AND used_at IS NULL")
      .bind(entry.time, entry.tokenId)
      .run();
  }
  const { level, text } = classify(entry, minted ? [minted, ...tokens] : tokens);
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
  const broker = tokens.find(token => token.purpose.toLowerCase().startsWith(BROKER_PURPOSE))?.tokenId ?? "";
  for (const entry of fresh) {
    if (await decide(env, entry, tokens, !mintsConfigured, broker)) continue;
    const audited = Number.isNaN(Date.parse(entry.time)) ? at : entry.time;
    await env.DB.prepare(
      "INSERT OR IGNORE INTO pending_joins (entry_id, token_id, audit_time, seen_at, entry) VALUES (?1, ?2, ?3, ?4, ?5)",
    )
      .bind(entry.id, entry.tokenId, audited, at, JSON.stringify(entry))
      .run();
  }
  await recheckPending(env, new Date(now).getTime(), tokens, mintsRead, !mintsConfigured, broker);
}

/**
 * @param {WatchEnv} env
 * @param {number} now
 * @param {import("./actions.js").KnownToken[]} tokens
 * @param {boolean} mintsRead
 * @param {boolean} force
 * @param {string} broker
 */
async function recheckPending(env, now, tokens, mintsRead, force, broker) {
  const { results } = await env.DB.prepare(
    "SELECT entry_id, audit_time, entry FROM pending_joins ORDER BY seen_at",
  ).all();
  for (const row of results) {
    const entry = /** @type {import("./audit.js").AuditEntry} */ (JSON.parse(String(row.entry)));
    const joined = await decide(env, entry, tokens, force, broker);
    const due = mintsRead && now - Date.parse(String(row.audit_time)) > PENDING_MS;
    if (!joined && due && !(await decide(env, entry, tokens, force, broker, true))) {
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
