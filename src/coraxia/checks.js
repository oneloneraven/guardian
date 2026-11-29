import { raise } from "../alerts/outbox.js";
import { saveResult } from "../results/store.js";

/**
 * @typedef {import("../checks/result.js").Result} Result
 * @typedef {{
 *   DB: import("../lib/db.js").Database,
 *   ENGAGE_URL?: string,
 *   ENGAGE_RELEASES_CLIENT_ID?: string,
 *   ENGAGE_RELEASES_CLIENT_SECRET?: string,
 * } & import("../alerts/outbox.js").OutboxEnv} ChecksEnv
 * @typedef {{ sequence: number, token_id: string, repo: string, environment: string, run_id: number, run_attempt: number }} MintRow
 */

const WINDOW = "-7 days";
const AUDIT_CURSOR = "cloudflare-audit";
const AUDIT_OVERLAP_MINUTES = 10;
const ORPHAN_MINUTES = 60;
const APPROVED_ENVIRONMENTS = ["production", "infra"];
const ENGAGE_LOOKUPS = 25;
const TIMEOUT_MS = 10_000;

/** @param {string} value */
const code = value => `\`${value}\``;

/** @param {ChecksEnv} env */
async function alerting(env) {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = 'mint_checks_alerting'").first();
  return row?.value === JSON.stringify("on");
}

/**
 * @param {ChecksEnv} env
 * @param {string} check
 * @param {Result} result
 * @param {string} at
 */
const record = (env, check, result, at) => saveResult(env, { target: "coraxia", check, result, by: "sweep", at });

/**
 * @param {ChecksEnv} env
 * @param {boolean} on
 * @param {string} subject
 * @param {string} text
 */
async function flag(env, on, subject, text) {
  if (on) await raise(env, { kind: "fail", target: "coraxia", subject, text });
}

/**
 * @param {number} count
 * @param {string} what
 * @returns {Result}
 */
const failing = (count, what) => ({ status: "fail", reason: `${count} ${what}`, link: null });

/** @param {MintRow} mint */
const describe = mint => `${code(mint.token_id)} for ${code(mint.repo)} ${code(mint.environment)} run ${mint.run_id}`;

/**
 * Asks Engage whether the run was approved. Returns 1 or 0, or a reason class when it can't be answered.
 * @param {ChecksEnv} env
 * @param {MintRow} mint
 * @param {typeof fetch} fetchImpl
 * @returns {Promise<{ approved: 0 | 1 } | { unreadable: string }>}
 */
async function askEngage(env, mint, fetchImpl) {
  const { ENGAGE_URL: base, ENGAGE_RELEASES_CLIENT_ID: id, ENGAGE_RELEASES_CLIENT_SECRET: secret } = env;
  if (!base || !id || !secret) return { unreadable: "engage-not-configured" };
  const query = new URLSearchParams({
    repo: mint.repo,
    environment: mint.environment,
    run_id: String(mint.run_id),
    run_attempt: String(mint.run_attempt),
  });
  let response;
  try {
    response = await fetchImpl(`${base.replace(/\/+$/, "")}/v1/releases/approved?${query}`, {
      headers: { "CF-Access-Client-Id": id, "CF-Access-Client-Secret": secret },
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    return { unreadable: "engage-unreachable" };
  }
  if (!response.ok) return { unreadable: `engage-${response.status}` };
  /** @type {any} */
  let body;
  try {
    body = await response.json();
  } catch {
    return { unreadable: "engage-shape" };
  }
  return typeof body?.approved === "boolean" ? { approved: body.approved ? 1 : 0 } : { unreadable: "engage-shape" };
}

/**
 * @param {ChecksEnv} env
 * @param {string} at
 * @param {boolean} mintsRead
 * @param {boolean} on
 */
async function checkCreations(env, at, mintsRead, on) {
  await env.DB.batch([
    env.DB.prepare(
      `UPDATE mints SET creation_seen_at = (SELECT audit_time FROM broker_creations b WHERE b.resource_id = mints.token_id)
       WHERE creation_seen_at IS NULL AND token_id IN (SELECT resource_id FROM broker_creations)`,
    ),
    env.DB.prepare("DELETE FROM broker_creations WHERE resource_id IN (SELECT token_id FROM mints)"),
    env.DB.prepare(`DELETE FROM broker_creations WHERE julianday(audit_time) < julianday(?1, '${WINDOW}')`).bind(at),
  ]);
  if (!mintsRead) {
    await record(env, "mint-creations", { status: "unknown", reason: "mints-not-read", link: null }, at);
    return;
  }
  const { results } = await env.DB.prepare(
    `SELECT entry_id, resource_id FROM broker_creations
     WHERE julianday(audit_time) < julianday(?1, '-${ORPHAN_MINUTES} minutes') ORDER BY audit_time`,
  )
    .bind(at)
    .all();
  const result = results.length
    ? failing(results.length, "broker token creations match no mint")
    : { status: /** @type {const} */ ("pass"), reason: "", link: null };
  await record(env, "mint-creations", result, at);
  for (const row of results) {
    await flag(
      env,
      on,
      `mint-creations:${row.entry_id}`,
      `Coraxia's broker created token ${code(String(row.resource_id))} but no mint matches it`,
    );
  }
}

/**
 * @param {ChecksEnv} env
 * @param {string} at
 * @param {boolean} on
 */
async function checkUse(env, at, on) {
  const cursor = await env.DB.prepare("SELECT position FROM cursors WHERE name = ?1").bind(AUDIT_CURSOR).first();
  if (!cursor) {
    await record(env, "mint-use", { status: "unknown", reason: "audit-not-read", link: null }, at);
    return;
  }
  const { results } = await env.DB.prepare(
    `SELECT sequence, token_id, repo, environment, run_id, run_attempt FROM mints
     WHERE creation_seen_at IS NULL AND used_at IS NULL
       AND julianday(expires_at) > julianday(?1, '${WINDOW}')
       AND julianday(expires_at) < julianday(?2, '-${AUDIT_OVERLAP_MINUTES} minutes')
     ORDER BY sequence`,
  )
    .bind(at, String(cursor.position))
    .all();
  const mints = /** @type {MintRow[]} */ (/** @type {unknown} */ (results));
  const result = mints.length
    ? failing(mints.length, "mints show no sign in Cloudflare")
    : { status: /** @type {const} */ ("pass"), reason: "", link: null };
  await record(env, "mint-use", result, at);
  for (const mint of mints) {
    await flag(
      env,
      on,
      `mint-use:${mint.sequence}`,
      `Coraxia minted ${describe(mint)} but Cloudflare shows no sign of it`,
    );
  }
}

/**
 * @param {ChecksEnv} env
 * @param {string} at
 * @param {boolean} on
 * @param {typeof fetch} fetchImpl
 */
async function checkApprovals(env, at, on, fetchImpl) {
  const marks = APPROVED_ENVIRONMENTS.map((_, index) => `?${index + 2}`).join(", ");
  const { results } = await env.DB.prepare(
    `SELECT sequence, token_id, repo, environment, run_id, run_attempt, approval_id, engage_approved FROM mints
     WHERE environment IN (${marks}) AND julianday(expires_at) > julianday(?1, '${WINDOW}') ORDER BY sequence`,
  )
    .bind(at, ...APPROVED_ENVIRONMENTS)
    .all();
  /** @type {string} */
  let unreadable = "";
  let asked = 0;
  /** @type {{ mint: MintRow, why: string }[]} */
  const offenders = [];
  for (const row of results) {
    const mint = /** @type {MintRow} */ (/** @type {unknown} */ (row));
    if (row.approval_id === null) {
      offenders.push({ mint, why: "without an approval" });
      continue;
    }
    let approved = row.engage_approved;
    if (approved === null) {
      if (asked >= ENGAGE_LOOKUPS) continue;
      asked++;
      const answer = await askEngage(env, mint, fetchImpl);
      if ("unreadable" in answer) {
        unreadable ||= answer.unreadable;
        continue;
      }
      approved = answer.approved;
      await env.DB.prepare("UPDATE mints SET engage_approved = ?1 WHERE sequence = ?2")
        .bind(approved, mint.sequence)
        .run();
    }
    if (approved === 0) offenders.push({ mint, why: "without an approved Engage release" });
  }
  /** @type {Result} */
  let result = { status: "pass", reason: "", link: null };
  if (offenders.length) result = failing(offenders.length, "production or infra mints are unapproved");
  else if (unreadable) result = { status: "unknown", reason: unreadable, link: null };
  await record(env, "mint-approvals", result, at);
  for (const { mint, why } of offenders) {
    await flag(env, on, `mint-approvals:${mint.sequence}`, `Coraxia minted ${describe(mint)} ${why}`);
  }
}

/**
 * Records the three mint checks as `coraxia` results. They raise only when the owner has turned
 * `mint_checks_alerting` on, and never through the generic transition alerts.
 * @param {ChecksEnv} env
 * @param {Date | string | number} now
 * @param {{ mintsRead?: boolean, fetchImpl?: typeof fetch }} [options]
 * @returns {Promise<void>}
 */
export async function runMintChecks(env, now, { mintsRead = false, fetchImpl = fetch } = {}) {
  const at = new Date(now).toISOString();
  const on = await alerting(env);
  await checkCreations(env, at, mintsRead, on);
  await checkUse(env, at, on);
  await checkApprovals(env, at, on, fetchImpl);
}
