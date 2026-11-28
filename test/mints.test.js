import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { readMints, watchMints } from "../src/coraxia/mints.js";

const SECRET = "mints-client-secret-91ac";
const config = {
  ...env,
  CORAXIA_URL: "https://coraxia.example.test",
  MINTS_CLIENT_ID: "client.access",
  MINTS_CLIENT_SECRET: SECRET,
};

/** @param {number} sequence @param {Record<string, unknown>} [over] */
const mint = (sequence, over = {}) => ({
  sequence,
  tokenId: `token-${sequence}`,
  repo: "oneloneraven/guardian",
  environment: "production",
  runId: 1000 + sequence,
  runAttempt: 1,
  approvalId: `approval-${sequence}`,
  createdAt: "2026-11-28T10:00:00.000Z",
  expiresAt: "2026-11-28T10:30:00.000Z",
  ...over,
});

/**
 * A stand-in for Coraxia that serves the given mints in sequence order, honouring `after` and `limit`.
 * @param {any[]} all
 */
function coraxia(all, { status = 200, throwing = false, malformed } = {}) {
  /** @type {string[]} */
  const urls = [];
  /** @type {any[]} */
  const inits = [];
  /** @type {typeof fetch} */
  const fetchImpl = async (input, init) => {
    urls.push(String(input));
    inits.push(init);
    if (throwing) throw new TypeError("network down");
    if (status !== 200) return new Response("{}", { status });
    const url = new URL(String(input));
    const after = Number(url.searchParams.get("after"));
    const limit = Number(url.searchParams.get("limit"));
    const page = all.filter(item => item.sequence > after).slice(0, limit);
    const body = malformed ? malformed(page, after) : { mints: page, next: page.length ? page.at(-1).sequence : after };
    return Response.json(body);
  };
  return { fetchImpl, urls, inits };
}

const stored = async () => (await env.DB.prepare("SELECT * FROM mints ORDER BY sequence").all()).results;
const cursor = async () =>
  (await env.DB.prepare("SELECT position FROM cursors WHERE name = 'coraxia-mints'").first())?.position ?? null;

beforeEach(async () => {
  await env.DB.batch(
    ["mints", "cursors", "results", "alerts", "settings"].map(table => env.DB.prepare(`DELETE FROM ${table}`)),
  );
});
afterEach(() => vi.restoreAllMocks());

describe("mirroring", () => {
  test("mints are mirrored in sequence and the cursor moves", async () => {
    const { fetchImpl, urls } = coraxia([mint(1), mint(2), mint(3, { approvalId: null, environment: "preview" })]);
    expect(await readMints(config, fetchImpl, "2026-11-28T12:00:00.000Z")).toEqual({ read: 3, complete: true });
    expect((await stored()).map(row => [row.sequence, row.token_id, row.environment, row.approval_id])).toEqual([
      [1, "token-1", "production", "approval-1"],
      [2, "token-2", "production", "approval-2"],
      [3, "token-3", "preview", null],
    ]);
    expect(await stored()).toMatchObject([
      {
        repo: "oneloneraven/guardian",
        run_id: 1001,
        run_attempt: 1,
        created_at: "2026-11-28T10:00:00.000Z",
        expires_at: "2026-11-28T10:30:00.000Z",
        first_seen_at: "2026-11-28T12:00:00.000Z",
        creation_seen_at: null,
        used_at: null,
      },
      {},
      {},
    ]);
    expect(await cursor()).toBe("3");
    expect(urls).toEqual(["https://coraxia.example.test/v1/mints?after=0&limit=500"]);
  });

  test("it pages until a page is under the limit, and the cursor stays in step with the inserts", async () => {
    const all = Array.from({ length: 1203 }, (_, index) => mint(index + 1));
    const { fetchImpl, urls } = coraxia(all);
    expect(await readMints(config, fetchImpl)).toEqual({ read: 1203, complete: true });
    expect((await stored()).length).toBe(1203);
    expect(await cursor()).toBe("1203");
    expect(urls.map(url => new URL(url).searchParams.get("after"))).toEqual(["0", "500", "1000"]);
  });

  test("a second read is exactly-once", async () => {
    const { fetchImpl, urls } = coraxia([mint(1), mint(2)]);
    await readMints(config, fetchImpl);
    const first = await stored();
    expect(await readMints(config, fetchImpl)).toEqual({ read: 0, complete: true });
    expect(await stored()).toEqual(first);
    expect(urls.at(-1)).toContain("after=2");
    const more = coraxia([mint(1), mint(2), mint(3)]);
    expect(await readMints(config, more.fetchImpl)).toEqual({ read: 1, complete: true });
    expect((await stored()).length).toBe(3);
    expect(await cursor()).toBe("3");
  });

  test("a mint already stored by sequence is left alone and the cursor still moves", async () => {
    const { fetchImpl } = coraxia([mint(1), mint(2)]);
    await readMints(config, fetchImpl);
    await env.DB.prepare("UPDATE mints SET used_at = 'then' WHERE sequence = 1").run();
    await env.DB.prepare("DELETE FROM cursors").run();
    await readMints(config, fetchImpl);
    expect((await stored()).map(row => row.used_at)).toEqual(["then", null]);
    expect(await cursor()).toBe("2");
  });

  test("the cursor compares numerically, so it never moves back from 10 to 9", async () => {
    await env.DB.prepare("INSERT INTO cursors (name, position, updated_at) VALUES ('coraxia-mints', '10', 'x')").run();
    const { fetchImpl, urls } = coraxia([mint(11)]);
    await readMints(config, fetchImpl);
    expect(urls[0]).toContain("after=10");
    expect(await cursor()).toBe("11");
    await env.DB.prepare(
      `INSERT INTO cursors (name, position, updated_at) VALUES ('coraxia-mints', '9', 'y')
       ON CONFLICT (name) DO UPDATE SET position = excluded.position WHERE CAST(excluded.position AS INTEGER) > CAST(cursors.position AS INTEGER)`,
    ).run();
    expect(await cursor()).toBe("11");
  });

  test("a failure storing a page leaves no half-moved cursor", async () => {
    const { fetchImpl } = coraxia([mint(1), mint(2, { tokenId: "token-1" })]);
    expect(await readMints(config, fetchImpl)).toEqual({ unreadable: "coraxia-shape" });
    expect(await stored()).toEqual([]);
    expect(await cursor()).toBeNull();
  });
});

describe("what it asks, and of whom", () => {
  test("it sends the Access service token, follows no redirect and times out", async () => {
    const { fetchImpl, inits } = coraxia([]);
    await readMints(config, fetchImpl);
    expect(inits[0].headers).toEqual({ "CF-Access-Client-Id": "client.access", "CF-Access-Client-Secret": SECRET });
    expect(inits[0].redirect).toBe("manual");
    expect(inits[0].signal).toBeInstanceOf(AbortSignal);
  });

  test("missing configuration is not-configured, without a request", async () => {
    for (const missing of ["CORAXIA_URL", "MINTS_CLIENT_ID", "MINTS_CLIENT_SECRET"]) {
      const { fetchImpl, urls } = coraxia([mint(1)]);
      expect(await readMints({ ...config, [missing]: undefined }, fetchImpl)).toEqual({ unreadable: "not-configured" });
      expect(urls).toEqual([]);
    }
  });
});

describe("when Coraxia can't answer", () => {
  test("Coraxia down leaves the cursor and reports unknown", async () => {
    await readMints(config, coraxia([mint(1), mint(2)]).fetchImpl);
    for (const [options, reason] of [
      [{ throwing: true }, "unreachable"],
      [{ status: 403 }, "coraxia-403"],
      [{ status: 503 }, "coraxia-503"],
      [{ status: 302 }, "coraxia-302"],
    ]) {
      const result = await watchMints(
        config,
        "2026-11-28T12:00:00.000Z",
        coraxia([mint(1), mint(2), mint(3)], options).fetchImpl,
      );
      expect(result.status, reason).toBe("unknown");
      expect(result.reason, reason).toBe(reason);
      expect(await cursor()).toBe("2");
      expect((await stored()).length).toBe(2);
    }
    const row = await env.DB.prepare(
      "SELECT status, reason, link FROM results WHERE target = 'coraxia' AND check_id = 'mints-read'",
    ).first();
    expect(row).toMatchObject({ status: "unknown", reason: "coraxia-302" });
    const alerts = (await env.DB.prepare("SELECT kind, target, subject, reason FROM alerts").all()).results;
    for (const alert of alerts) expect(alert).toMatchObject({ target: "coraxia", subject: "mints-read" });
    expect(JSON.stringify(alerts)).not.toMatch(/missing|unapproved|no mint/i);
  });

  test("the first failure alerts nobody", async () => {
    await watchMints(config, "2026-11-28T12:00:00.000Z", coraxia([], { status: 503 }).fetchImpl);
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM alerts").first()).n).toBe(0);
  });

  test("a full read passes, and a recovery moves the result back", async () => {
    await watchMints(config, "2026-11-28T12:00:00.000Z", coraxia([], { status: 503 }).fetchImpl);
    const result = await watchMints(config, "2026-11-28T12:05:00.000Z", coraxia([mint(1)]).fetchImpl);
    expect(result).toMatchObject({ status: "pass" });
    expect(await cursor()).toBe("1");
  });

  test("a malformed record stops the read with coraxia-shape and the cursor stays", async () => {
    const bad = [
      mint(1, { sequence: "1" }),
      mint(1, { tokenId: "" }),
      mint(1, { repo: "not a repo" }),
      mint(1, { environment: 5 }),
      mint(1, { runId: 0 }),
      mint(1, { runAttempt: 1.5 }),
      mint(1, { approvalId: 7 }),
      mint(1, { createdAt: "yesterday-ish" }),
      mint(1, { expiresAt: null }),
      "not a record",
      null,
    ];
    for (const record of bad) {
      const { fetchImpl } = coraxia([], { malformed: () => ({ mints: [record], next: 1 }) });
      expect(await readMints(config, fetchImpl), JSON.stringify(record)).toEqual({ unreadable: "coraxia-shape" });
    }
    for (const body of [
      null,
      [],
      { mints: "no", next: 0 },
      { mints: [], next: "0" },
      { mints: [], next: -1 },
      { mints: [mint(2), mint(1)], next: 1 },
      { mints: [mint(1)], next: 5 },
      { mints: [mint(1), mint(1)], next: 1 },
      { mints: [], next: 3 },
    ]) {
      const { fetchImpl } = coraxia([], { malformed: () => body });
      expect(await readMints(config, fetchImpl), JSON.stringify(body)).toEqual({ unreadable: "coraxia-shape" });
    }
    expect(await stored()).toEqual([]);
    expect(await cursor()).toBeNull();
    const notJson = async () => new Response("<html>", { status: 200 });
    expect(await readMints(config, notJson)).toEqual({ unreadable: "coraxia-shape" });
  });

  test("a record at or before the cursor is a malformed page", async () => {
    await readMints(config, coraxia([mint(1), mint(2)]).fetchImpl);
    const { fetchImpl } = coraxia([], { malformed: () => ({ mints: [mint(2)], next: 2 }) });
    expect(await readMints(config, fetchImpl)).toEqual({ unreadable: "coraxia-shape" });
  });
});

describe("secrets", () => {
  test("no log line holds the client secret", async () => {
    const lines = /** @type {unknown[][]} */ ([]);
    for (const level of ["log", "info", "warn", "error", "debug"]) {
      vi.spyOn(console, /** @type {"log"} */ (level)).mockImplementation((...args) => {
        lines.push(args);
      });
    }
    const outcomes = [
      await watchMints(config, "2026-11-28T12:00:00.000Z", coraxia([mint(1)]).fetchImpl),
      await watchMints(config, "2026-11-28T12:05:00.000Z", coraxia([], { throwing: true }).fetchImpl),
      await watchMints(config, "2026-11-28T12:10:00.000Z", coraxia([], { status: 403 }).fetchImpl),
      await watchMints(
        config,
        "2026-11-28T12:15:00.000Z",
        coraxia([], { malformed: () => ({ mints: [{ sequence: SECRET }], next: 1 }) }).fetchImpl,
      ),
      await watchMints(
        { ...config, MINTS_CLIENT_SECRET: undefined },
        "2026-11-28T12:20:00.000Z",
        coraxia([]).fetchImpl,
      ),
    ];
    expect(JSON.stringify(lines)).not.toContain(SECRET);
    expect(JSON.stringify(outcomes)).not.toContain(SECRET);
    for (const table of ["mints", "results", "alerts", "cursors"]) {
      expect(JSON.stringify((await env.DB.prepare(`SELECT * FROM ${table}`).all()).results)).not.toContain(SECRET);
    }
  });
});
