import { env } from "cloudflare:test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { raiseFor } from "../src/alerts/raise-for.js";
import { REQUEST_DATASETS, watchServerErrors } from "../src/cloudflare/server-errors.js";

const NOW = new Date("2026-12-23T14:15:00.000Z");
const LATER = new Date("2026-12-23T14:30:00.000Z");

beforeEach(async () => {
  await env.DB.batch(
    ["alerts", "results", "settings", "exceptions"].map(table => env.DB.prepare(`DELETE FROM ${table}`)),
  );
});
afterEach(() => vi.restoreAllMocks());

/**
 * An Analytics SQL binding that answers for Engage and gives every other product a healthy hour.
 * @param {() => unknown} engage
 */
function answering(engage) {
  /** @type {{ query: string, params?: Record<string, string> }[]} */
  const asked = [];
  const sql = {
    query: async (/** @type {{ query: string, params?: Record<string, string> }} */ request) => {
      asked.push(request);
      const row = request.query.includes("engage_requests") ? await engage() : { requests: 100, errors: 0 };
      return /** @type {any} */ ({ data: [row], rows: 1 });
    },
  };
  return { asked, config: { ...env, ANALYTICS_SQL: sql } };
}

/** @param {number} requests @param {number} errors */
const counts = (requests, errors) => answering(() => ({ requests, errors })).config;

/** @param {import("../src/results/store.js").Transition[]} transitions */
const engageIn = transitions => transitions.find(({ target }) => target === "engage");

const alertTexts = async () =>
  (await env.DB.prepare("SELECT reason FROM alerts ORDER BY id").all()).results.map(row => row.reason);

test("a product returning many server errors fails, and alerts once with the figures", async () => {
  const transitions = await watchServerErrors(counts(80, 12), NOW);
  expect(engageIn(transitions)).toMatchObject({
    check: "server-errors",
    status: "fail",
    reason: "12 of 80 requests got a server error in the hour to 14:15 UTC on 23 Dec",
  });
  expect(transitions.filter(({ status }) => status === "fail")).toHaveLength(1);
  await raiseFor(env, transitions);
  await raiseFor(env, await watchServerErrors(counts(95, 20), LATER));
  expect(await alertTexts()).toEqual([
    "engage: Server error check failed: 12 of 80 requests got a server error in the hour to 14:15 UTC on 23 Dec.",
  ]);
});

test("it says when the errors have stopped", async () => {
  await raiseFor(env, await watchServerErrors(counts(80, 12), NOW));
  await raiseFor(env, await watchServerErrors(counts(80, 0), LATER));
  expect((await alertTexts()).at(-1)).toBe("engage: Server error check resolved.");
});

test.each([
  ["no traffic", 0, 0, "pass"],
  ["every request failing, but only four", 4, 4, "pass"],
  ["five of five", 5, 5, "fail"],
  ["exactly 5%", 100, 5, "fail"],
  ["just under 5%", 101, 5, "pass"],
])("%s", async (_name, requests, errors, status) => {
  expect(engageIn(await watchServerErrors(counts(requests, errors), NOW))?.status).toBe(status);
});

test("it asks each product's dataset for the last hour of production requests, health checks left out", async () => {
  const { asked, config } = answering(() => ({ requests: 1, errors: 0 }));
  await watchServerErrors(config, NOW);
  expect(asked.map(({ query }) => /analyticsEngine\.(\w+)/.exec(query)?.[1]).sort()).toEqual(
    Object.values(REQUEST_DATASETS).sort(),
  );
  for (const { query, params } of asked) {
    expect(query).toContain(
      "index1 = 'production' AND blob1 NOT IN ('/api/health', '/-/api/health', '/-/api/health/ready')",
    );
    expect(params).toEqual({ since: "2026-12-23T13:15:00.000Z" });
  }
});

test.each([
  [
    "a refused query",
    () => {
      throw new Error("secret detail");
    },
  ],
  ["an answer without the counts", () => ({})],
  ["no answer in time", () => new Promise(() => {})],
])("%s is unknown for that product and doesn't affect the others", async (_name, engage) => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const transitions = await watchServerErrors(answering(engage).config, NOW, 20);
  expect(engageIn(transitions)).toMatchObject({
    status: "unknown",
    reason: "Couldn't read its request figures from Cloudflare",
  });
  expect(transitions.filter(({ status }) => status === "pass")).toHaveLength(Object.keys(REQUEST_DATASETS).length - 1);
  expect(JSON.stringify(log.mock.calls)).not.toContain("secret detail");
});

test("without the binding every product is unknown, never a pass", async () => {
  const transitions = await watchServerErrors(env, NOW);
  expect(new Set(transitions.map(({ status }) => status))).toEqual(new Set(["unknown"]));
});

const unreadable = answering(() => {
  throw new Error("down");
}).config;

test("a failure survives a read that fails, so it alerts once and still says when it's over", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  for (const config of [counts(80, 12), unreadable, counts(95, 20), unreadable, counts(80, 0)])
    await raiseFor(env, await watchServerErrors(config, NOW));
  expect(await alertTexts()).toEqual([
    "engage: Server error check failed: 12 of 80 requests got a server error in the hour to 14:15 UTC on 23 Dec.",
    "engage: Server error check resolved.",
  ]);
});

test("an exception skips the check for its product only", async () => {
  await env.DB.prepare(
    "INSERT INTO exceptions (target, check_id, reason) VALUES ('engage', 'server-errors', 'Load test')",
  ).run();
  const transitions = await watchServerErrors(counts(80, 12), NOW);
  expect(engageIn(transitions)).toMatchObject({ status: "skipped", reason: "Load test" });
  expect(transitions.filter(({ status }) => status === "pass")).toHaveLength(Object.keys(REQUEST_DATASETS).length - 1);
});
