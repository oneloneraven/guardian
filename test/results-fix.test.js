import { env } from "cloudflare:test";
import { beforeEach, expect, test } from "vitest";
import { listResults, loadTitles, withFixes } from "../src/results/read.js";

beforeEach(async () => {
  await env.DB.batch(["results", "settings", "standard"].map(table => env.DB.prepare(`DELETE FROM ${table}`)));
  const body = JSON.stringify({
    checks: [
      { id: "ruleset", title: "Default branch ruleset", step: "github:core:4" },
      { id: "secrets-known", title: "Known secrets only" },
      { id: "deploy-keys", title: "Deploy keys" },
    ],
  });
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body));
  const sha256 = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
  await env.DB.batch([
    env.DB.prepare("INSERT INTO standard (version, sha256, body, verified_at) VALUES ('v1.30.0', ?1, ?2, 'now')").bind(
      sha256,
      body,
    ),
    env.DB.prepare("INSERT INTO settings (key, value) VALUES ('standard', ?1)").bind(
      JSON.stringify({ version: "v1.30.0", sha256 }),
    ),
  ]);
});

/** @param {string} target @param {string} check @param {string} status @param {string} reason @param {string | null} [link] */
const result = (target, check, status, reason, link = "https://github.com/oneloneraven/x/settings") =>
  env.DB.prepare(
    `INSERT INTO results (target, check_id, status, reason, link, checked_at, changed_at, changed_by)
     VALUES (?1, ?2, ?3, ?4, ?5, 'now', 'now', 'sweep')`,
  )
    .bind(target, check, status, reason, link)
    .run();

const fixes = async () => {
  const catalogue = await loadTitles(env);
  const results = withFixes(await listResults(env, catalogue.titles), catalogue.steps);
  return Object.fromEntries(
    results.map(r => [`${r.target}/${r.check}`, { fix: r.fix, waitingOnRecord: r.waitingOnRecord }]),
  );
};

test("a changed record is fixed by accepting it in Guardian, and other problems on that repository may clear with it", async () => {
  await result(
    "engage",
    "record-accepted",
    "fail",
    "`.bootstrap/record.json` changed: flags: uptime: false → true",
    "https://github.com/oneloneraven/engage/blob/HEAD/.bootstrap/record.json",
  );
  await result("engage", "secrets-known", "fail", "Unexpected secret `BETTERSTACK_API_TOKEN` in `repository`");
  await result("engage", "deploy-keys", "pass", "No deploy keys");
  const found = await fixes();
  expect(found["engage/record-accepted"]).toEqual({ fix: { kind: "accept-record" }, waitingOnRecord: false });
  expect(found["engage/secrets-known"].waitingOnRecord).toBe(true);
  expect(found["engage/deploy-keys"].waitingOnRecord).toBe(false);
});

test("a record that was never accepted is accepted in Guardian too", async () => {
  await result("coraxia", "record-accepted", "fail", "Not accepted yet");
  expect((await fixes())["coraxia/record-accepted"].fix).toEqual({ kind: "accept-record" });
});

test("a missing record can't be accepted, so it isn't offered", async () => {
  await result("guardian", "record-accepted", "fail", "`.bootstrap/record.json` is missing");
  await result("guardian", "secrets-known", "fail", "Unexpected secret `X` in `repository`");
  const found = await fixes();
  expect(found["guardian/record-accepted"].fix).toEqual({
    kind: "github",
    link: "https://github.com/oneloneraven/x/settings",
  });
  expect(found["guardian/secrets-known"].waitingOnRecord).toBe(false);
});

test("a check Bootstrap set up names its step, and still links to GitHub", async () => {
  await result("engage", "ruleset", "fail", "The ruleset doesn't match");
  expect((await fixes())["engage/ruleset"].fix).toEqual({
    kind: "bootstrap",
    step: "github:core:4",
    link: "https://github.com/oneloneraven/x/settings",
  });
});

test("anything else links to GitHub, and a result with no link and no step has no fix", async () => {
  await result("engage", "deploy-keys", "fail", "Deploy key added");
  await result("organisation", "org-2fa", "unknown", "Can't tell", null);
  const found = await fixes();
  expect(found["engage/deploy-keys"].fix).toEqual({
    kind: "github",
    link: "https://github.com/oneloneraven/x/settings",
  });
  expect(found["organisation/org-2fa"].fix).toBeNull();
});

test("a passing result needs no fix", async () => {
  await result("engage", "ruleset", "pass", "Matches");
  expect((await fixes())["engage/ruleset"].fix).toBeNull();
});
