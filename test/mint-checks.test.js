import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { runMintChecks } from "../src/coraxia/checks.js";
import { watchAudit } from "../src/cloudflare/watch.js";

const NOW = Date.UTC(2026, 10, 28, 12, 0);
const MINUTE = 60_000;
const iso = (/** @type {number} */ offset) => new Date(NOW + offset * MINUTE).toISOString();
const config = {
  ...env,
  CLOUDFLARE_ACCOUNT_ID: "acct",
  CLOUDFLARE_AUDIT_TOKEN: "t",
  ENGAGE_URL: "https://engage.example.test",
  ENGAGE_RELEASES_CLIENT_ID: "engage.access",
  ENGAGE_RELEASES_CLIENT_SECRET: "engage-secret",
};

afterEach(() => vi.unstubAllGlobals());

beforeEach(async () => {
  await env.DB.batch(
    [
      "alerts",
      "security_events",
      "cursors",
      "results",
      "known_tokens",
      "settings",
      "mints",
      "pending_joins",
      "broker_creations",
    ].map(table => env.DB.prepare(`DELETE FROM ${table}`)),
  );
  await env.DB.prepare(
    "INSERT INTO known_tokens (token_id, name, purpose) VALUES ('broker', 'Coraxia broker', 'coraxia broker')",
  ).run();
  await env.DB.prepare("INSERT INTO cursors (name, position, updated_at) VALUES ('cloudflare-audit', ?1, ?1)")
    .bind(iso(0))
    .run();
});

/** @param {boolean} on */
const alertingOn = on =>
  env.DB.prepare("INSERT INTO settings (key, value) VALUES ('mint_checks_alerting', ?1)")
    .bind(JSON.stringify(on ? "on" : "off"))
    .run();

/** @param {string} tokenId @param {Record<string, any>} [over] */
const addMint = (tokenId, over = {}) => {
  const mint = {
    sequence: 1,
    environment: "production",
    approval_id: "ap",
    expires_at: iso(-150),
    ...over,
  };
  return env.DB.prepare(
    `INSERT INTO mints (sequence, token_id, repo, environment, run_id, run_attempt, approval_id, created_at, expires_at, first_seen_at)
     VALUES (?1, ?2, 'oneloneraven/guardian', ?3, 7, 1, ?4, ?5, ?6, ?5)`,
  )
    .bind(mint.sequence, tokenId, mint.environment, mint.approval_id, iso(-180), mint.expires_at)
    .run();
};

/** @param {string} id @param {string} resource @param {string} tokenId @param {number} at */
const creation = (id, resource, tokenId, at) => ({
  id,
  action: { type: "create", result: "success", description: "Create token", time: iso(at) },
  actor: { type: "account", context: "api", token_id: tokenId, token_name: "broker" },
  resource: { id: resource, type: "token", product: "api_tokens", scope: "accounts" },
});

/** @param {string} id @param {string} resource @param {string} tokenId @param {number} at */
const deletion = (id, resource, tokenId, at) => ({
  id,
  action: { type: "delete", result: "success", description: "Delete token", time: iso(at) },
  actor: { type: "account", context: "api", token_id: tokenId, token_name: "broker" },
  resource: { id: resource, type: "token", product: "api_tokens", scope: "accounts" },
});

/** @param {string} id @param {string} tokenId @param {number} at */
const action = (id, tokenId, at) => ({
  id,
  action: { type: "update", result: "success", description: "Deploy", time: iso(at) },
  actor: { type: "account", context: "api", token_id: tokenId, token_name: "minted" },
  resource: { id: "guardian-production", type: "script", product: "workers", scope: "accounts" },
});

/** @param {any[]} result */
function cloudflare(result) {
  vi.stubGlobal(
    "fetch",
    async () => new Response(JSON.stringify({ success: true, result, result_info: { cursor: "" } })),
  );
}

/** @param {{ approved?: boolean, status?: number }} [options] */
function engage({ approved = true, status = 200 } = {}) {
  /** @type {string[]} */
  const urls = [];
  /** @type {typeof fetch} */
  const fetchImpl = async input => {
    urls.push(String(input));
    return status === 200
      ? Response.json({ approved, releaseId: approved ? "r1" : null })
      : new Response("{}", { status });
  };
  return { fetchImpl, urls };
}

const result = async (/** @type {string} */ check) =>
  (await env.DB.prepare("SELECT status, reason FROM results WHERE target = 'coraxia' AND check_id = ?1")
    .bind(check)
    .first()) ?? null;
const alerts = async () => (await env.DB.prepare("SELECT subject, reason FROM alerts").all()).results;
const mintRow = async () =>
  await env.DB.prepare("SELECT creation_seen_at, used_at, engage_approved FROM mints").first();

describe("mint checks", () => {
  test("a mint whose creation names it passes", async () => {
    await alertingOn(true);
    await addMint("m1");
    cloudflare([creation("c1", "m1", "broker", -170)]);
    await watchAudit(config, NOW, {}, true, true);
    expect((await mintRow())?.creation_seen_at).toBe(iso(-170));
    await runMintChecks(config, NOW, { mintsRead: true, fetchImpl: engage().fetchImpl });
    expect(await result("mint-creations")).toMatchObject({ status: "pass" });
    expect(await result("mint-use")).toMatchObject({ status: "pass" });
    expect(await alerts()).toEqual([]);
  });

  test("a creation with no resource id is evidenced by the token's first action", async () => {
    await alertingOn(true);
    await addMint("m1");
    cloudflare([creation("c1", "", "broker", -170), action("w1", "m1", -160)]);
    await watchAudit(config, NOW, {}, true, true);
    expect((await mintRow())?.creation_seen_at).toBeNull();
    expect((await mintRow())?.used_at).toBe(iso(-160));
    await runMintChecks(config, NOW, { mintsRead: true, fetchImpl: engage().fetchImpl });
    expect(await result("mint-use")).toMatchObject({ status: "pass" });
    expect(await alerts()).toEqual([]);
  });

  test("a broker creation with no mint alerts", async () => {
    await alertingOn(true);
    cloudflare([creation("c1", "ghost", "broker", -90)]);
    await watchAudit(config, NOW, {}, true, true);
    expect(await alerts()).toEqual([]);
    await runMintChecks(config, NOW, { mintsRead: true, fetchImpl: engage().fetchImpl });
    expect(await result("mint-creations")).toMatchObject({ status: "fail" });
    expect(await alerts()).toEqual([
      { subject: "mint-creations:c1", reason: "Coraxia's broker created token `ghost` but no mint matches it" },
    ]);
  });

  test("an unmatched broker creation alerts even with mint alerting off", async () => {
    await alertingOn(false);
    cloudflare([creation("c1", "ghost", "broker", -90)]);
    await watchAudit(config, NOW, {}, true, true);
    await runMintChecks(config, NOW, { mintsRead: true, fetchImpl: engage().fetchImpl });
    expect((await alerts()).map(row => row.subject)).toEqual(["mint-creations:c1"]);
  });

  test("a production mint without Engage's approval alerts once alerting is on", async () => {
    await addMint("m1", { approval_id: "ap" });
    await addMint("m2", { sequence: 2, approval_id: null });
    const { fetchImpl, urls } = engage({ approved: false });
    await runMintChecks(config, NOW, { mintsRead: true, fetchImpl });
    expect(await alerts()).toEqual([]);
    await alertingOn(true);
    await runMintChecks(config, NOW + MINUTE, { mintsRead: true, fetchImpl });
    expect(await result("mint-approvals")).toMatchObject({ status: "fail" });
    expect(
      (await alerts()).map(row => String(row.subject)).filter(subject => subject.startsWith("mint-approvals")),
    ).toEqual(["mint-approvals:1", "mint-approvals:2"]);
    expect(urls).toHaveLength(1);
    expect(new URL(urls[0]).searchParams.get("run_id")).toBe("7");
    expect((await mintRow())?.engage_approved).toBe(0);
  });

  test("a preview mint needs no approval", async () => {
    await alertingOn(true);
    await addMint("m1", { environment: "preview", approval_id: null });
    await env.DB.prepare("UPDATE mints SET used_at = ?1").bind(iso(-160)).run();
    const { fetchImpl, urls } = engage({ approved: false });
    await runMintChecks(config, NOW, { mintsRead: true, fetchImpl });
    expect(urls).toEqual([]);
    expect(await result("mint-approvals")).toMatchObject({ status: "pass" });
    expect(await alerts()).toEqual([]);
  });

  test("with alerting off nothing is raised", async () => {
    await alertingOn(false);
    await addMint("m1", { approval_id: null });
    await addMint("m2", { sequence: 2 });
    await env.DB.prepare("INSERT INTO broker_creations (entry_id, resource_id, audit_time) VALUES ('c', 'ghost', ?1)")
      .bind(iso(-90))
      .run();
    await runMintChecks(config, NOW, { mintsRead: true, fetchImpl: engage({ approved: false }).fetchImpl });
    await runMintChecks(config, NOW + 5 * MINUTE, {
      mintsRead: true,
      fetchImpl: engage({ approved: false }).fetchImpl,
    });
    expect(
      (await alerts()).map(row => String(row.subject)).filter(subject => !subject.startsWith("mint-creations")),
    ).toEqual([]);
    for (const check of ["mint-creations", "mint-use", "mint-approvals"]) {
      expect(await result(check), check).toMatchObject({ status: "fail" });
    }
  });

  test("an unreadable Engage is unknown, never a failure, and is asked again later", async () => {
    await alertingOn(true);
    await addMint("m1");
    await runMintChecks({ ...config, ENGAGE_RELEASES_CLIENT_SECRET: undefined }, NOW, { mintsRead: true });
    expect(await result("mint-approvals")).toMatchObject({ status: "unknown", reason: "engage-not-configured" });
    await runMintChecks(config, NOW, { mintsRead: true, fetchImpl: engage({ status: 503 }).fetchImpl });
    expect(await result("mint-approvals")).toMatchObject({ status: "unknown", reason: "engage-503" });
    await runMintChecks(config, NOW, { mintsRead: true, fetchImpl: engage().fetchImpl });
    expect(await result("mint-approvals")).toMatchObject({ status: "pass" });
    expect((await mintRow())?.engage_approved).toBe(1);
    expect((await alerts()).map(row => row.subject)).not.toContain("mint-approvals:1");
  });

  test("an unused mint waits for the audit cursor to pass its expiry", async () => {
    await alertingOn(true);
    await addMint("m1", { expires_at: iso(5) });
    await runMintChecks(config, NOW, { mintsRead: true, fetchImpl: engage().fetchImpl });
    expect(await result("mint-use")).toMatchObject({ status: "pass" });
    await env.DB.prepare("UPDATE cursors SET position = ?1").bind(iso(20)).run();
    await runMintChecks(config, NOW + 20 * MINUTE, { mintsRead: true, fetchImpl: engage().fetchImpl });
    expect(await result("mint-use")).toMatchObject({ status: "fail" });
    expect((await alerts())[0].reason).toBe(
      "Coraxia minted `m1` for `oneloneraven/guardian` `production` run 7 but Cloudflare shows no sign of it",
    );
  });
});

describe("broker token deletions", () => {
  test("the broker deleting a token it minted raises nothing", async () => {
    await addMint("m1");
    cloudflare([deletion("d1", "m1", "broker", -10)]);
    await watchAudit(config, NOW, {}, true, true);
    expect(await alerts()).toEqual([]);
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM pending_joins").first())?.n).toBe(0);
  });

  test("a deletion whose mint arrives later raises nothing", async () => {
    cloudflare([deletion("d1", "m1", "broker", -10)]);
    await watchAudit(config, NOW, {}, true, true);
    await addMint("m1");
    cloudflare([]);
    await watchAudit(config, NOW + 5 * MINUTE, {}, true, true);
    expect(await alerts()).toEqual([]);
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM pending_joins").first())?.n).toBe(0);
  });

  test("the broker deleting a token no mint names alerts as a token deletion", async () => {
    cloudflare([deletion("d1", "other", "broker", -10)]);
    await watchAudit(config, NOW, {}, true, true);
    expect(await alerts()).toEqual([]);
    cloudflare([]);
    await watchAudit(config, NOW + 61 * MINUTE, {}, true, true);
    const raised = await alerts();
    expect(raised).toHaveLength(1);
    expect(raised[0]).toMatchObject({ subject: "cf:d1" });
    expect(String(raised[0].reason)).toContain("API token `other`");
    expect(String(raised[0].reason)).not.toContain("unknown token");
  });
});
