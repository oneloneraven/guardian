import { loadStandard } from "../standard/pin.js";

/**
 * @typedef {{ DB: import("../lib/db.js").Database }} ReadEnv
 * @typedef {{ kind: "accept-record" } | { kind: "bootstrap", step: string, link: string | null } | { kind: "github", link: string }} Fix
 * @typedef {{ target: string, check: string, title: string, status: string, reason: string, link: string | null, checkedAt: string }} ResultRow
 * @typedef {ResultRow & { fix: Fix | null, waitingOnRecord: boolean }} ResultView
 */

const RECORD_CHECK = "record-accepted";
/** A record that's missing or can't be read can't be accepted, so only a changed or unaccepted one waits on the owner. */
const UNACCEPTABLE = /is missing|was removed|can't be read/;

/**
 * How a result is fixed: accepting the record in Guardian, re-running the Bootstrap step that set it up, or in GitHub.
 * @param {{ check: string, status: string, reason: string, link: string | null }} result
 * @param {string | undefined} step
 * @returns {Fix | null}
 */
function fixFor(result, step) {
  if (result.status !== "fail" && result.status !== "unknown") return null;
  if (result.check === RECORD_CHECK && result.status === "fail" && !UNACCEPTABLE.test(result.reason)) {
    return { kind: "accept-record" };
  }
  if (step) return { kind: "bootstrap", step, link: result.link };
  return result.link ? { kind: "github", link: result.link } : null;
}

/**
 * @param {ReadEnv & Parameters<typeof loadStandard>[0]} env
 * @returns {Promise<{ titles: Map<string, string>, steps: Map<string, string>, version: string | null }>}
 */
export async function loadTitles(env) {
  const loaded = await loadStandard(env);
  /** @type {Map<string, string>} */
  const titles = new Map([
    ["record-accepted", "Accepted record"],
    ["audit-log", "Cloudflare audit log"],
    ["mints-read", "Coraxia mints"],
    ["check-alerts", "Check alerts"],
    ["server-errors", "Server error check"],
  ]);
  /** @type {Map<string, string>} */
  const steps = new Map();
  if ("standard" in loaded) {
    for (const check of /** @type {{ id: string, title?: string, step?: string }[]} */ (loaded.standard.checks ?? [])) {
      if (check.title && !titles.has(check.id)) titles.set(check.id, check.title);
      if (typeof check.step === "string") steps.set(check.id, check.step);
    }
  }
  return { titles, steps, version: "standard" in loaded ? loaded.version : null };
}

/**
 * @param {ReadEnv} env
 * @param {Map<string, string>} titles
 * @param {string} [target]
 * @returns {Promise<ResultRow[]>}
 */
export async function listResults(env, titles, target) {
  const { results } = await env.DB.prepare(
    `SELECT target, check_id AS "check", status, reason, link, checked_at AS checkedAt FROM results
     WHERE ?1 IS NULL OR target = ?1
     ORDER BY CASE status WHEN 'fail' THEN 0 WHEN 'unknown' THEN 1 WHEN 'skipped' THEN 2 ELSE 3 END, target, check_id`,
  )
    .bind(target ?? null)
    .all();
  return results.map(row => ({
    target: String(row.target),
    check: String(row.check),
    title: titles.get(String(row.check)) ?? String(row.check),
    status: String(row.status),
    reason: String(row.reason),
    link: row.link === null ? null : String(row.link),
    checkedAt: String(row.checkedAt),
  }));
}

/**
 * The owner's view of each result: how it's fixed, and whether it may clear once the repository's record is accepted.
 * @param {ResultRow[]} rows
 * @param {Map<string, string>} steps each check's Bootstrap step, from the pinned standard
 * @returns {ResultView[]}
 */
export function withFixes(rows, steps) {
  const fixed = rows.map(row => ({ ...row, fix: fixFor(row, steps.get(row.check)) }));
  const waiting = new Set(
    fixed.filter(row => row.check === RECORD_CHECK && row.fix?.kind === "accept-record").map(row => row.target),
  );
  return fixed.map(row => ({
    ...row,
    waitingOnRecord:
      row.check !== RECORD_CHECK && waiting.has(row.target) && (row.status === "fail" || row.status === "unknown"),
  }));
}
