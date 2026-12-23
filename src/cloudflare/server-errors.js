import { log } from "../lib/log.js";
import { saveResult } from "../results/store.js";

/**
 * @typedef {{ query: (request: { query: string, params?: Record<string, string> }) => Promise<{ data: Record<string, unknown>[] }> }} AnalyticsSql
 * @typedef {{ DB: import("../lib/db.js").Database, ANALYTICS_SQL?: AnalyticsSql } & import("../lib/log.js").LogEnv} ServerErrorsEnv
 * @typedef {import("../checks/result.js").Result} Result
 */

export const SERVER_ERRORS_CHECK = "server-errors";

/** Each repository whose production Worker records its requests, with the dataset it writes to. */
export const REQUEST_DATASETS = {
  "beyond-borders": "beyond_borders_requests",
  "climbing-logbook": "climbing_logbook_requests",
  coraxia: "coraxia_requests",
  "deaftly-website": "deaftly_requests",
  engage: "engage_requests",
  guardian: "guardian_requests",
  "oneloneraven-website": "oneloneraven_website_requests",
};

const HOUR_MS = 3_600_000;
const TIMEOUT_MS = 10_000;
// A rate alone would alert on one failed request in a quiet hour, so it also takes several.
const FEWEST_ERRORS = 5;
const LOWEST_RATE = 0.05;

/** @param {Date} now */
const windowEnd = now => {
  const time = now.toISOString().slice(11, 16);
  const day = now.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
  return `${time} UTC on ${day}`;
};

/**
 * @template T
 * @param {Promise<T>} promise
 * @param {number} ms
 * @returns {Promise<T>}
 */
async function within(promise, ms) {
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;
  const expired = new Promise((_resolve, reject) => {
    timer = setTimeout(() => reject(new DOMException("No answer in time", "TimeoutError")), ms);
  });
  try {
    return /** @type {T} */ (await Promise.race([promise, expired]));
  } finally {
    clearTimeout(timer);
  }
}

/**
 * @param {AnalyticsSql} sql
 * @param {string} dataset
 * @param {Date} now
 * @param {number} timeoutMs
 */
async function countRequests(sql, dataset, now, timeoutMs) {
  const answer = await within(
    sql.query({
      query: `SELECT COUNT(*) AS requests, countIf(double1 >= 500) AS errors FROM events.analyticsEngine.${dataset} WHERE index1 = 'production' AND blob1 NOT IN ('/api/health', '/-/api/health', '/-/api/health/ready') AND timestamp >= $since`,
      params: { since: new Date(now.getTime() - HOUR_MS).toISOString() },
    }),
    timeoutMs,
  );
  const requests = Number(answer.data?.[0]?.requests ?? Number.NaN);
  const errors = Number(answer.data?.[0]?.errors ?? Number.NaN);
  if (!Number.isFinite(requests) || !Number.isFinite(errors)) throw new TypeError("Unexpected answer");
  return { requests, errors };
}

/**
 * @param {{ requests: number, errors: number }} counts
 * @param {Date} now
 * @returns {Result}
 */
function judge({ requests, errors }, now) {
  if (errors >= FEWEST_ERRORS && errors / requests >= LOWEST_RATE) {
    const reason = `${errors} of ${requests} requests got a server error in the hour to ${windowEnd(now)}`;
    return { status: "fail", reason, link: null };
  }
  return { status: "pass", reason: "", link: null };
}

/**
 * @param {ServerErrorsEnv} env
 * @param {string} dataset
 * @param {Date} now
 * @param {number} timeoutMs
 * @returns {Promise<Result>}
 */
async function check(env, dataset, now, timeoutMs) {
  if (!env.ANALYTICS_SQL) return { status: "unknown", reason: "Guardian has no Analytics SQL binding", link: null };
  try {
    return judge(await countRequests(env.ANALYTICS_SQL, dataset, now, timeoutMs), now);
  } catch (error) {
    log(env, "error", "server_errors.read.failed", { error });
    return { status: "unknown", reason: "Couldn't read its request figures from Cloudflare", link: null };
  }
}

/**
 * @param {ServerErrorsEnv} env
 * @param {string} target
 * @returns {Promise<string | null>} the owner's reason for skipping this check, if there is one
 */
async function exceptionFor(env, target) {
  const row = await env.DB.prepare(
    "SELECT reason FROM exceptions WHERE target = ?1 AND check_id = ?2 AND match IS NULL ORDER BY id LIMIT 1",
  )
    .bind(target, SERVER_ERRORS_CHECK)
    .first();
  return row ? String(row.reason) : null;
}

/**
 * Checks each product's last hour of production requests for server errors.
 * @param {ServerErrorsEnv} env
 * @param {Date} now
 * @param {number} [timeoutMs]
 * @returns {Promise<import("../results/store.js").Transition[]>}
 */
export async function watchServerErrors(env, now, timeoutMs = TIMEOUT_MS) {
  return Promise.all(
    Object.entries(REQUEST_DATASETS).map(async ([target, dataset]) => {
      const save = (/** @type {Result} */ result) =>
        saveResult(env, { target, check: SERVER_ERRORS_CHECK, result, by: "sweep", at: now.toISOString() });
      const excepted = await exceptionFor(env, target);
      if (excepted !== null) return save({ status: "skipped", reason: excepted, link: null });
      const result = await check(env, dataset, now, timeoutMs);
      const saved = await env.DB.prepare("SELECT status, reason FROM results WHERE target = ?1 AND check_id = ?2")
        .bind(target, SERVER_ERRORS_CHECK)
        .first();
      // A failure stands, with its first figures, until a read shows it's over: anything else would alert twice for one
      // problem, or never say it had ended.
      if (saved?.status === "fail" && result.status !== "pass")
        return save({ status: "fail", reason: String(saved.reason), link: null });
      return save(result);
    }),
  );
}
