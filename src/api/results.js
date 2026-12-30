import { linksFor } from "../results/links.js";
import { listResults, loadTitles, withFixes } from "../results/read.js";

/** @typedef {Parameters<typeof loadTitles>[0]} ResultsEnv */

const REPOSITORY_NAME = /^[A-Za-z0-9._-]{1,100}$/;
const HEADERS = { "Cache-Control": "no-store" };

/** @param {number} status @param {unknown} body @param {Record<string, string>} [extra] */
const reply = (status, body, extra = {}) => Response.json(body, { status, headers: { ...HEADERS, ...extra } });

/**
 * Each result with where in Guardian to fix it, as paths on the admin page.
 * @param {ResultsEnv} env
 * @param {Awaited<ReturnType<typeof loadTitles>>} catalogue
 * @param {string} [repository]
 */
const linkedResults = async (env, { titles, steps }, repository) =>
  withFixes(await listResults(env, titles, repository), steps).map(result => {
    const { waitingOnRecord, ...row } = result;
    return { ...row, ...linksFor(result) };
  });

/** @param {string} segment */
function decode(segment) {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

/**
 * @param {Request} request
 * @param {ResultsEnv} env
 * @returns {Promise<Response>}
 */
export async function routeResults(request, env) {
  const { pathname } = new URL(request.url);
  const match = /^\/v1\/results(?:\/([^/]+))?$/.exec(pathname);
  if (!match) return reply(404, { error: "Not found" });
  if (request.method !== "GET") return reply(405, { error: "Method not allowed" }, { Allow: "GET" });
  const catalogue = await loadTitles(env);
  const { version } = catalogue;
  if (match[1] === undefined) {
    return reply(200, { standard: version ? { version } : null, results: await linkedResults(env, catalogue) });
  }
  const repository = decode(match[1]);
  if (repository === null || !REPOSITORY_NAME.test(repository)) return reply(404, { error: "Not found" });
  const results = await linkedResults(env, catalogue, repository);
  const known =
    results.length > 0 || (await env.DB.prepare("SELECT 1 FROM repositories WHERE name = ?1").bind(repository).first());
  if (!known) return reply(404, { error: "Not found" });
  const { results: events } = await env.DB.prepare(
    "SELECT action, actor, detail, occurred_at AS at FROM security_events WHERE target = ?1 ORDER BY occurred_at DESC, id DESC LIMIT 10",
  )
    .bind(repository)
    .all();
  return reply(200, { repository, results, events });
}
