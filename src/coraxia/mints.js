import { raiseFor } from "../alerts/raise-for.js";
import { saveResult } from "../results/store.js";

/**
 * @typedef {{
 *   DB: import("../lib/db.js").Database,
 *   CORAXIA_URL?: string,
 *   MINTS_CLIENT_ID?: string,
 *   MINTS_CLIENT_SECRET?: string,
 * }} MintsEnv
 */

const CURSOR = "coraxia-mints";
const LIMIT = 500;
const MAX_PAGES = 20;
const TIMEOUT_MS = 10_000;
const REPOSITORY = /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/;
const SHAPE = "coraxia-shape";

/** @param {string} reason */
const unreadable = reason => ({ unreadable: reason });

/** @param {unknown} value */
const isCount = value => Number.isSafeInteger(value) && /** @type {number} */ (value) > 0;
/** @param {unknown} value */
const isTime = value => typeof value === "string" && value !== "" && !Number.isNaN(Date.parse(value));

/**
 * @param {unknown} record
 * @param {number} after
 */
function validMint(record, after) {
  if (typeof record !== "object" || record === null) return false;
  const mint = /** @type {Record<string, unknown>} */ (record);
  return (
    isCount(mint.sequence) &&
    /** @type {number} */ (mint.sequence) > after &&
    typeof mint.tokenId === "string" &&
    mint.tokenId !== "" &&
    typeof mint.repo === "string" &&
    REPOSITORY.test(mint.repo) &&
    typeof mint.environment === "string" &&
    mint.environment !== "" &&
    isCount(mint.runId) &&
    isCount(mint.runAttempt) &&
    (mint.approvalId === null || (typeof mint.approvalId === "string" && mint.approvalId !== "")) &&
    isTime(mint.createdAt) &&
    isTime(mint.expiresAt)
  );
}

/**
 * A page is well-formed when every record is, their sequences rise past the cursor, and `next` is the last one (or the
 * cursor again when the page is empty).
 * @param {unknown} body
 * @param {number} after
 * @returns {{ mints: any[], next: number } | null}
 */
function validPage(body, after) {
  if (typeof body !== "object" || body === null) return null;
  const { mints, next } = /** @type {Record<string, unknown>} */ (body);
  if (!Array.isArray(mints) || mints.length > LIMIT || !Number.isSafeInteger(next)) return null;
  let previous = after;
  for (const record of mints) {
    if (!validMint(record, previous)) return null;
    previous = record.sequence;
  }
  return next === previous ? { mints, next: previous } : null;
}

/**
 * Pages Coraxia's mint records from the stored cursor. Each page's inserts and the cursor move are one batch, so a
 * failure leaves the cursor where it was.
 * @param {MintsEnv} env
 * @param {typeof fetch} [fetchImpl]
 * @param {Date | string | number} [now]
 * @returns {Promise<{ read: number, complete: boolean } | { unreadable: string }>}
 */
export async function readMints(env, fetchImpl = fetch, now = new Date()) {
  const { CORAXIA_URL: base, MINTS_CLIENT_ID: id, MINTS_CLIENT_SECRET: secret } = env;
  if (!base || !id || !secret) return unreadable("not-configured");
  const seenAt = new Date(now).toISOString();
  const row = await env.DB.prepare("SELECT position FROM cursors WHERE name = ?1").bind(CURSOR).first();
  let after = Number.parseInt(String(row?.position ?? "0"), 10);
  if (!Number.isSafeInteger(after) || after < 0) after = 0;
  let read = 0;
  let complete = false;
  for (let page = 0; page < MAX_PAGES; page++) {
    const query = new URLSearchParams({ after: String(after), limit: String(LIMIT) });
    let response;
    try {
      response = await fetchImpl(`${base.replace(/\/+$/, "")}/v1/mints?${query}`, {
        headers: { "CF-Access-Client-Id": id, "CF-Access-Client-Secret": secret },
        redirect: "manual",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      return unreadable("unreachable");
    }
    if (!response.ok) return unreadable(`coraxia-${response.status}`);
    /** @type {unknown} */
    let body;
    try {
      body = await response.json();
    } catch {
      return unreadable(SHAPE);
    }
    const valid = validPage(body, after);
    if (!valid) return unreadable(SHAPE);
    if (valid.mints.length > 0) {
      try {
        await env.DB.batch([
          ...valid.mints.map(mint =>
            env.DB.prepare(
              `INSERT INTO mints (sequence, token_id, repo, environment, run_id, run_attempt, approval_id, created_at, expires_at, first_seen_at)
               VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10) ON CONFLICT (sequence) DO NOTHING`,
            ).bind(
              mint.sequence,
              mint.tokenId,
              mint.repo,
              mint.environment,
              mint.runId,
              mint.runAttempt,
              mint.approvalId,
              mint.createdAt,
              mint.expiresAt,
              seenAt,
            ),
          ),
          env.DB.prepare(
            `INSERT INTO cursors (name, position, updated_at) VALUES (?1, ?2, ?3)
             ON CONFLICT (name) DO UPDATE SET position = excluded.position, updated_at = excluded.updated_at
             WHERE CAST(excluded.position AS INTEGER) > CAST(cursors.position AS INTEGER)`,
          ).bind(CURSOR, String(valid.next), seenAt),
        ]);
      } catch {
        return unreadable(SHAPE);
      }
      read += valid.mints.length;
    }
    after = valid.next;
    if (valid.mints.length < LIMIT) {
      complete = true;
      break;
    }
  }
  return { read, complete };
}

/**
 * Reads Coraxia's mints and records the outcome as the `coraxia/mints-read` result. An unreachable or refusing Coraxia
 * is unknown, never a missing mint.
 * @param {MintsEnv & Parameters<typeof raiseFor>[0]} env
 * @param {Date | string | number} now
 * @param {typeof fetch} [fetchImpl]
 * @returns {Promise<import("../checks/result.js").Result & { complete: boolean }>}
 */
export async function watchMints(env, now, fetchImpl = fetch) {
  const at = new Date(now).toISOString();
  const read = await readMints(env, fetchImpl, now);
  /** @type {import("../checks/result.js").Result} */
  const result =
    "read" in read
      ? { status: "pass", reason: "", link: null }
      : { status: "unknown", reason: read.unreadable, link: null };
  const complete = "read" in read && read.complete;
  const transition = await saveResult(env, { target: "coraxia", check: "mints-read", result, by: "sweep", at });
  await raiseFor(env, [transition]);
  return { ...result, complete };
}
