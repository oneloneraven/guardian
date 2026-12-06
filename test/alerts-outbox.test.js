import { env } from "cloudflare:test";
import { beforeEach, expect, test } from "vitest";
import { deliverPending, pruneAlerts, raise, reportAlerting } from "../src/alerts/outbox.js";

const base = { DB: env.DB, DISCORD_WEBHOOK_URL: "https://discord.example.test/api/webhooks/1/t" };

/** @param {number} [status] */
function discord(status = 204) {
  /** @type {string[]} */
  const posted = [];
  /** @type {typeof fetch} */
  const fetchImpl = async (_url, init) => {
    posted.push(JSON.parse(String(init?.body)).content);
    return new Response(null, { status });
  };
  return { posted, fetchImpl };
}

/** @param {"on" | "off"} state */
const setSwitch = state =>
  env.DB.prepare(
    "INSERT INTO settings (key, value) VALUES ('check-alerts', ?1) ON CONFLICT (key) DO UPDATE SET value = ?1",
  )
    .bind(JSON.stringify(state))
    .run();

/** @param {string} target @param {string} check @param {string} status @param {string} reason */
const setResult = (target, check, status, reason) =>
  env.DB.prepare(
    `INSERT INTO results (target, check_id, status, reason, checked_at, changed_at, changed_by)
     VALUES (?1, ?2, ?3, ?4, 'now', 'now', 'sweep')
     ON CONFLICT (target, check_id) DO UPDATE SET status = ?3, reason = ?4`,
  )
    .bind(target, check, status, reason)
    .run();

/** @param {string} reason */
const failAlert = reason => ({
  kind: /** @type {const} */ ("fail"),
  target: "engage",
  subject: "deploy-keys",
  text: `engage: Deploy keys failed: ${reason}.`,
});
const resolvedAlert = {
  kind: /** @type {const} */ ("resolved"),
  target: "engage",
  subject: "deploy-keys",
  text: "engage: Deploy keys resolved.",
};

const rows = async () => (await env.DB.prepare("SELECT kind, reason, notified FROM alerts ORDER BY id").all()).results;

beforeEach(async () => {
  await env.DB.batch(
    ["alerts", "settings", "settings_audit", "results", "repositories"].map(table =>
      env.DB.prepare(`DELETE FROM ${table}`),
    ),
  );
});

test("a reason change on a Fail raises again; the same reason doesn't", async () => {
  await raise(env, failAlert("Deploy key `a` added"));
  await raise(env, failAlert("Deploy key `a` added"));
  expect(await rows()).toHaveLength(1);
  await raise(env, failAlert("Deploy key `b` added"));
  expect(await rows()).toHaveLength(2);
});

test("a Fail that comes back after it resolved raises again", async () => {
  await raise(env, failAlert("Deploy key `a` added"));
  await raise(env, resolvedAlert);
  await env.DB.prepare("UPDATE alerts SET notified = 1").run();
  await raise(env, failAlert("Deploy key `a` added"));
  expect((await rows()).map(row => row.kind)).toEqual(["fail", "resolved", "fail"]);
});

test("a new repository is announced once, ever", async () => {
  const alert = {
    kind: /** @type {const} */ ("new-repository"),
    target: "newcomer",
    subject: "visibility",
    text: "New repository newcomer: set its expected visibility.",
  };
  await raise(env, alert);
  await env.DB.prepare("UPDATE alerts SET notified = 1").run();
  await raise(env, alert);
  expect(await rows()).toHaveLength(1);
});

test("deliverPending posts nothing while check alerts are off, and posts pending Fails once switched on", async () => {
  await setResult("engage", "deploy-keys", "fail", "Deploy key `a` added");
  await raise(env, failAlert("Deploy key `a` added"));
  const out = discord();
  expect(await deliverPending(base, out.fetchImpl)).toBe(0);
  await setSwitch("off");
  expect(await deliverPending(base, out.fetchImpl)).toBe(0);
  expect(out.posted).toEqual([]);
  expect((await rows())[0].notified).toBe(0);

  await setSwitch("on");
  expect(await deliverPending(base, out.fetchImpl)).toBe(1);
  expect(out.posted).toEqual(["engage: Deploy keys failed: Deploy key `a` added."]);
  expect((await rows())[0].notified).toBe(1);
  expect(await deliverPending(base, out.fetchImpl)).toBe(0);
  expect(out.posted).toHaveLength(1);
});

test("a Fail that resolved while alerts were off is never posted", async () => {
  await setSwitch("off");
  await setResult("engage", "deploy-keys", "fail", "Deploy key `a` added");
  await raise(env, failAlert("Deploy key `a` added"));
  await setResult("engage", "deploy-keys", "pass", "No deploy keys");
  await raise(env, resolvedAlert);
  await setSwitch("on");
  const out = discord();
  expect(await deliverPending(base, out.fetchImpl)).toBe(0);
  expect(out.posted).toEqual([]);
  expect((await rows()).map(row => row.notified)).toEqual([1, 1]);
});

test("a Fail whose reason has since changed is not posted, but the newer one is", async () => {
  await setSwitch("on");
  await setResult("engage", "deploy-keys", "fail", "Deploy key `b` added");
  await raise(env, failAlert("Deploy key `a` added"));
  await raise(env, failAlert("Deploy key `b` added"));
  const out = discord();
  expect(await deliverPending(base, out.fetchImpl)).toBe(1);
  expect(out.posted).toEqual(["engage: Deploy keys failed: Deploy key `b` added."]);
});

test("a resolved alert is posted when its Fail was posted", async () => {
  await setSwitch("on");
  await setResult("engage", "deploy-keys", "fail", "Deploy key `a` added");
  await raise(env, failAlert("Deploy key `a` added"));
  const out = discord();
  await deliverPending(base, out.fetchImpl);
  await setResult("engage", "deploy-keys", "pass", "No deploy keys");
  await raise(env, resolvedAlert);
  expect(await deliverPending(base, out.fetchImpl)).toBe(1);
  expect(out.posted).toEqual(["engage: Deploy keys failed: Deploy key `a` added.", "engage: Deploy keys resolved."]);
});

test("a new-repository alert is dropped once its visibility is set", async () => {
  await setSwitch("on");
  await env.DB.prepare("INSERT INTO repositories (name, expected_visibility) VALUES ('newcomer', 'public')").run();
  await raise(env, {
    kind: "new-repository",
    target: "newcomer",
    subject: "visibility",
    text: "New repository newcomer.",
  });
  const out = discord();
  expect(await deliverPending(base, out.fetchImpl)).toBe(0);
  expect(out.posted).toEqual([]);
});

test("deliverPending stops at the first Discord failure and leaves the rest pending", async () => {
  await setSwitch("on");
  await setResult("engage", "deploy-keys", "fail", "Deploy key `a` added");
  await setResult("engage", "webhooks", "fail", "Webhook to `x.example.test` added");
  await raise(env, failAlert("Deploy key `a` added"));
  await raise(env, {
    kind: "fail",
    target: "engage",
    subject: "webhooks",
    text: "engage: Webhooks failed: Webhook to `x.example.test` added.",
  });
  const out = discord(500);
  expect(await deliverPending(base, out.fetchImpl)).toBe(0);
  expect(out.posted).toHaveLength(1);
  expect((await rows()).map(row => row.notified)).toEqual([0, 0]);
  const retry = discord();
  expect(await deliverPending(base, retry.fetchImpl)).toBe(2);
});

test("pruneAlerts keeps 89 days, and drops 91 days only when notified", async () => {
  const now = new Date("2026-11-27T12:00:00.000Z");
  const ago = (/** @type {number} */ days) => new Date(now.getTime() - days * 86_400_000).toISOString();
  const insert = (/** @type {string} */ reason, /** @type {number} */ days, /** @type {number} */ notified) =>
    env.DB.prepare(
      "INSERT INTO alerts (kind, target, subject, reason, posted_at, notified) VALUES ('fail', 't', 's', ?1, ?2, ?3)",
    )
      .bind(reason, ago(days), notified)
      .run();
  await insert("fresh-notified", 89, 1);
  await insert("old-notified", 91, 1);
  await insert("old-pending", 91, 0);
  expect(await pruneAlerts(env, now)).toBe(1);
  expect((await env.DB.prepare("SELECT reason FROM alerts ORDER BY id").all()).results).toEqual([
    { reason: "fresh-notified" },
    { reason: "old-pending" },
  ]);
});

test("a backlog of Cloudflare alerts raised while alerts were off isn't posted when they're switched on", async () => {
  const { posted, fetchImpl } = discord();
  await setSwitch("off");
  const cloudflare = (/** @type {string} */ id) => ({
    kind: /** @type {const} */ ("cloudflare"),
    target: "cloudflare",
    subject: `cf:${id}`,
    text: `\`a dashboard user\` did ${id}`,
  });
  await raise(base, cloudflare("old"));
  await env.DB.prepare("UPDATE alerts SET posted_at = '2026-11-28T10:00:00.000Z'").run();
  await env.DB.prepare(
    "INSERT INTO settings_audit (actor, key, from_value, to_value, changed_at, notified) VALUES ('the owner', 'check-alerts', 'false', 'true', '2026-11-28T11:00:00.000Z', 1)",
  ).run();
  await setSwitch("on");
  await raise(base, cloudflare("new"));
  await env.DB.prepare("UPDATE alerts SET posted_at = '2026-11-28T11:30:00.000Z' WHERE subject = 'cf:new'").run();
  expect(await deliverPending(base, fetchImpl)).toBe(1);
  expect(posted).toEqual(["`a dashboard user` did new"]);
  const rows = (await env.DB.prepare("SELECT subject, notified FROM alerts ORDER BY id").all()).results;
  expect(rows).toEqual([
    { subject: "cf:old", notified: 1 },
    { subject: "cf:new", notified: 1 },
  ]);
});

test("no alert raised while alerts were off is posted when they're switched on, whatever its kind", async () => {
  const { posted, fetchImpl } = discord();
  await setSwitch("off");
  await setResult("engage", "deploy-keys", "pass", "");
  await setResult("guardian", "deploy-keys", "fail", "Deploy key `b` added");
  await raise(base, resolvedAlert);
  await raise(base, {
    ...failAlert("Deploy key `b` added"),
    target: "guardian",
    text: "guardian: Deploy keys failed: Deploy key `b` added.",
  });
  await env.DB.prepare("UPDATE alerts SET posted_at = '2026-11-28T10:00:00.000Z'").run();
  await env.DB.prepare(
    "INSERT INTO settings_audit (actor, key, from_value, to_value, changed_at, notified) VALUES ('the owner', 'check-alerts', 'false', 'true', '2026-11-28T11:00:00.000Z', 1)",
  ).run();
  await setSwitch("on");
  await setResult("engage", "deploy-keys", "fail", "Deploy key `c` added");
  await raise(base, failAlert("Deploy key `c` added"));
  await env.DB.prepare(
    "UPDATE alerts SET posted_at = '2026-11-28T11:30:00.000Z' WHERE notified = 0 AND posted_at > '2026-11-28T11:00:00.000Z'",
  ).run();
  expect(await deliverPending(base, fetchImpl)).toBe(1);
  expect(posted).toEqual(["engage: Deploy keys failed: Deploy key `c` added."]);
  expect((await rows()).every(row => row.notified === 1)).toBe(true);
});

test("Guardian reports its own check alerts as failing while they're off, and passing once they're on", async () => {
  const off = await reportAlerting(base, "2026-12-06T12:00:00.000Z");
  expect(off).toMatchObject({ target: "guardian", check: "check-alerts", previous: null, status: "fail" });
  expect(off.reason).toBe("Check alerts are off, so nothing posts to Discord. Turn them on in Guardian's settings");
  await setSwitch("off");
  expect((await reportAlerting(base, "2026-12-06T12:15:00.000Z")).status).toBe("fail");
  await setSwitch("on");
  expect(await reportAlerting(base, "2026-12-06T12:30:00.000Z")).toMatchObject({ previous: "fail", status: "pass" });
});
