import { env } from "cloudflare:test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { runScheduled } from "../src/cron.js";
import { recordEvent } from "../src/results/store.js";

const DAY_MS = 86_400_000;
const at = (/** @type {number} */ minute) => Date.UTC(2026, 10, 27, 10, minute);
const EVERY_FIVE = "*/5 * * * *";
const DAILY = "41 3 * * *";
const ctx = { waitUntil() {} };

/** @param {Partial<Record<string, any>>} [overrides] */
function fakes(overrides = {}) {
  /** @type {string[]} */
  const calls = [];
  /** @type {any[]} */
  const raised = [];
  const transitions = [{ target: "engage", check: "deploy-keys", status: "fail" }];
  return {
    calls,
    raised,
    transitions,
    deps: {
      retryUnnotified: async () => void calls.push("retry"),
      watchMints: async () => void calls.push("mints"),
      watchAudit: async () => void calls.push("audit"),
      runMintChecks: async () => {},
      pingHeartbeat: async () => calls.push("ping") > 0,
      sweep: async (/** @type {unknown} */ _env, /** @type {string} */ by) => {
        calls.push(`sweep:${by}`);
        return { checked: 1, unknown: null, transitions };
      },
      watchServerErrors: async () => [],
      raiseFor: async (/** @type {unknown} */ _env, /** @type {any[]} */ list) => {
        if (list.length === 0) return 0;
        calls.push("raise");
        raised.push(...list);
        return list.length;
      },
      pruneEvents: async () => void calls.push("pruneEvents"),
      pruneAlerts: async () => void calls.push("pruneAlerts"),
      deliverPending: async () => void calls.push("deliver"),
      reportAlerting: async () => undefined,
      ...overrides,
    },
  };
}

beforeEach(async () => {
  await env.DB.batch(["alerts", "security_events", "settings"].map(table => env.DB.prepare(`DELETE FROM ${table}`)));
});
afterEach(() => vi.restoreAllMocks());

test("minute 15 sweeps and minute 20 doesn't", async () => {
  for (const minute of [0, 15, 30, 45]) {
    const { calls, deps } = fakes();
    await runScheduled(env, { cron: EVERY_FIVE, scheduledTime: at(minute) }, ctx, deps);
    expect(calls, `minute ${minute}`).toContain("sweep:sweep");
  }
  for (const minute of [5, 20, 55]) {
    const { calls, deps } = fakes();
    await runScheduled(env, { cron: EVERY_FIVE, scheduledTime: at(minute) }, ctx, deps);
    expect(calls, `minute ${minute}`).toEqual(["retry", "mints", "audit", "deliver", "ping"]);
  }
});

test("the daily run sweeps and prunes", async () => {
  const { calls, deps } = fakes();
  await runScheduled(env, { cron: DAILY, scheduledTime: Date.UTC(2026, 10, 27, 3, 41) }, ctx, deps);
  expect(calls).toEqual([
    "retry",
    "mints",
    "audit",
    "sweep:daily",
    "raise",
    "pruneEvents",
    "pruneAlerts",
    "deliver",
    "ping",
  ]);
});

test("every run retries unnotified settings changes", async () => {
  for (const [cron, scheduledTime] of [
    [EVERY_FIVE, at(20)],
    [EVERY_FIVE, at(15)],
    [DAILY, at(41)],
  ]) {
    const { calls, deps } = fakes();
    await runScheduled(env, { cron: String(cron), scheduledTime: Number(scheduledTime) }, ctx, deps);
    expect(calls[0]).toBe("retry");
    expect(calls.at(-1)).toBe("ping");
    expect(calls.at(-2)).toBe("deliver");
  }
});

/** @param {import("vitest").MockInstance} spy */
const errorLines = spy =>
  spy.mock.calls.map(([line]) => {
    const parsed = JSON.parse(line);
    return { event: parsed.event, name: parsed.error?.name };
  });

test("a sweep that throws still delivers pending alerts", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const { calls, deps } = fakes({
    sweep: async () => {
      calls.push("sweep:sweep");
      throw new Error("boom");
    },
  });
  await runScheduled(env, { cron: EVERY_FIVE, scheduledTime: at(15) }, ctx, deps);
  expect(calls).toEqual(["retry", "mints", "audit", "sweep:sweep", "deliver", "ping"]);
  expect(errorLines(log)).toEqual([{ event: "cron.sweep.failed", name: "Error" }]);
  expect(JSON.stringify(log.mock.calls)).not.toContain("boom");
});

test("a failing step doesn't stop the daily steps after it", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const { calls, deps } = fakes({
    retryUnnotified: async () => {
      throw new Error("discord down");
    },
    pruneEvents: async () => {
      throw new Error("db");
    },
  });
  await runScheduled(env, { cron: DAILY, scheduledTime: at(41) }, ctx, deps);
  expect(calls).toEqual(["mints", "audit", "sweep:daily", "raise", "pruneAlerts", "deliver", "ping"]);
});

test("a sweep's failing transitions are raised before delivery", async () => {
  const { calls, raised, transitions, deps } = fakes();
  await runScheduled(env, { cron: EVERY_FIVE, scheduledTime: at(30) }, ctx, deps);
  expect(calls).toEqual(["retry", "mints", "audit", "sweep:sweep", "raise", "deliver", "ping"]);
  expect(raised).toEqual(transitions);
});

test("the daily run prunes notified alerts", async () => {
  const now = Date.UTC(2026, 10, 27, 3, 41);
  const ago = (/** @type {number} */ days) => new Date(now - days * DAY_MS).toISOString();
  await recordEvent(env, {
    delivery: "old",
    source: "github",
    target: "engage",
    action: "x",
    actor: null,
    detail: null,
    at: ago(91),
  });
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO alerts (kind, target, subject, reason, posted_at, notified) VALUES ('fail', 'a', 's', 'old', ?1, 1)",
    ).bind(ago(91)),
    env.DB.prepare(
      "INSERT INTO alerts (kind, target, subject, reason, posted_at, notified) VALUES ('fail', 'b', 's', 'new', ?1, 1)",
    ).bind(ago(89)),
  ]);
  const real = Object.fromEntries(Object.entries(fakes().deps).filter(([name]) => !name.startsWith("prune")));
  await runScheduled(env, { cron: DAILY, scheduledTime: now }, ctx, real);
  const alerts = (await env.DB.prepare("SELECT reason FROM alerts").all()).results;
  expect(alerts).toEqual([{ reason: "new" }]);
  expect((await env.DB.prepare("SELECT count(*) AS n FROM security_events").first())?.n).toBe(0);
});

test("the audit-log step's failure doesn't stop the sweep or delivery", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const { calls, deps } = fakes({
    watchAudit: async () => {
      throw new Error("cloudflare down");
    },
  });
  await runScheduled(env, { cron: EVERY_FIVE, scheduledTime: at(15) }, ctx, deps);
  expect(calls).toEqual(["retry", "mints", "sweep:sweep", "raise", "deliver", "ping"]);
  expect(errorLines(log)).toEqual([{ event: "cron.audit_read.failed", name: "Error" }]);
});

test("the heartbeat is pinged at the end of every run, even when every other step throws", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const boom = async () => {
    throw new Error("boom");
  };
  const { calls, deps } = fakes({
    retryUnnotified: boom,
    watchMints: boom,
    watchAudit: boom,
    sweep: boom,
    pruneEvents: boom,
    pruneAlerts: boom,
    deliverPending: boom,
  });
  await runScheduled(env, { cron: DAILY, scheduledTime: at(41) }, ctx, deps);
  expect(calls).toEqual(["ping"]);
});

test("a throwing heartbeat doesn't fail the run", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const { deps } = fakes({
    pingHeartbeat: async () => {
      throw new Error("better stack");
    },
  });
  await runScheduled(env, { cron: EVERY_FIVE, scheduledTime: at(20) }, ctx, deps);
  expect(errorLines(log)).toEqual([{ event: "cron.heartbeat.failed", name: "Error" }]);
});

test("the mints are read before the audit log on every run, and a failed read doesn't stop the rest", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  for (const cron of [EVERY_FIVE, DAILY]) {
    const { calls, deps } = fakes({
      watchMints: async () => {
        calls.push("mints");
        throw new Error("coraxia down");
      },
    });
    await runScheduled(env, { cron, scheduledTime: at(20) }, ctx, deps);
    expect(calls.indexOf("mints")).toBeGreaterThan(-1);
    expect(calls.indexOf("mints")).toBeLessThan(calls.indexOf("audit"));
    expect(calls).toContain("deliver");
  }
});

test("the audit log learns whether the mint read was complete and passing", async () => {
  /** @type {boolean[]} */
  const seen = [];
  const audit = async (
    /** @type {unknown} */ _env,
    /** @type {unknown} */ _now,
    /** @type {unknown} */ _o,
    /** @type {boolean} */ read,
  ) => void seen.push(read);
  for (const mints of [
    { status: "pass", complete: true },
    { status: "pass", complete: false },
    { status: "unknown", complete: false },
  ]) {
    const { deps } = fakes({ watchMints: async () => /** @type {any} */ (mints), watchAudit: audit });
    await runScheduled(env, { cron: EVERY_FIVE, scheduledTime: at(20) }, ctx, deps);
  }
  expect(seen).toEqual([true, false, false]);
});

test("the audit log is told when the mints are not configured", async () => {
  /** @type {unknown[]} */
  const seen = [];
  const audit = async (
    /** @type {unknown} */ _e,
    /** @type {unknown} */ _n,
    /** @type {unknown} */ _o,
    /** @type {unknown} */ _r,
    /** @type {unknown} */ configured,
  ) => void seen.push(configured);
  for (const mints of [
    { status: "unknown", reason: "not-configured", complete: false },
    { status: "unknown", reason: "coraxia-503", complete: false },
  ]) {
    const { deps } = fakes({ watchMints: async () => /** @type {any} */ (mints), watchAudit: audit });
    await runScheduled(env, { cron: EVERY_FIVE, scheduledTime: at(20) }, ctx, deps);
  }
  expect(seen).toEqual([false, true]);
});

test("the mint checks run once mints are configured and not before", async () => {
  /** @type {unknown[]} */
  const ran = [];
  for (const mints of [
    { status: "unknown", reason: "not-configured", complete: false },
    { status: "pass", reason: "", complete: true },
  ]) {
    const { deps } = fakes({
      watchMints: async () => /** @type {any} */ (mints),
      runMintChecks: async (/** @type {unknown} */ _e, /** @type {unknown} */ _n, /** @type {unknown} */ options) =>
        void ran.push(options),
    });
    await runScheduled(env, { cron: EVERY_FIVE, scheduledTime: at(20) }, ctx, deps);
  }
  expect(ran).toEqual([{ mintsRead: true }]);
});

test("each sweep reports whether check alerts are on, and raises its change", async () => {
  const alerting = { target: "guardian", check: "check-alerts", previous: null, status: "fail" };
  const { calls, raised, deps } = fakes({
    reportAlerting: async () => {
      calls.push("alerting");
      return alerting;
    },
  });
  await runScheduled(env, { cron: EVERY_FIVE, scheduledTime: at(15) }, ctx, deps);
  expect(calls).toContain("alerting");
  expect(raised).toContainEqual(alerting);
  const quiet = fakes({ reportAlerting: async () => void quiet.calls.push("alerting") });
  await runScheduled(env, { cron: EVERY_FIVE, scheduledTime: at(20) }, ctx, quiet.deps);
  expect(quiet.calls).not.toContain("alerting");
});

test("a sweep checks for server errors and raises what it finds, and other runs don't", async () => {
  const found = { target: "engage", check: "server-errors", status: "fail" };
  let checked = 0;
  const watchServerErrors = async () => {
    checked++;
    return /** @type {any} */ ([found]);
  };
  const sweeping = fakes({ watchServerErrors });
  await runScheduled(env, { cron: EVERY_FIVE, scheduledTime: at(15) }, ctx, sweeping.deps);
  expect(checked).toBe(1);
  expect(sweeping.raised).toContainEqual(found);
  await runScheduled(env, { cron: EVERY_FIVE, scheduledTime: at(20) }, ctx, fakes({ watchServerErrors }).deps);
  expect(checked).toBe(1);
});

test("a sweep that throws leaves the server error results alone, so Engage can tell the sweep has stopped", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  let checked = 0;
  const { deps } = fakes({
    sweep: async () => {
      throw new Error("boom");
    },
    watchServerErrors: async () => {
      checked++;
      return [];
    },
  });
  await runScheduled(env, { cron: EVERY_FIVE, scheduledTime: at(15) }, ctx, deps);
  expect(checked).toBe(0);
});
