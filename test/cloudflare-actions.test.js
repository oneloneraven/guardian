import { expect, test } from "vitest";
import { classify } from "../src/cloudflare/actions.js";

/** @param {Partial<import("../src/cloudflare/audit.js").AuditEntry>} over */
const entry = over => ({
  id: "e1",
  time: "2026-11-28T12:00:00.000Z",
  actorType: "user",
  actorContext: "dashboard",
  tokenId: "",
  tokenName: "",
  actionType: "update",
  actionResult: "success",
  description: "A change",
  product: "",
  resourceType: "",
  resourceId: "res-1",
  resourceScope: "accounts",
  ...over,
});

const known = [
  { tokenId: "t-deploy", name: "guardian deploy", purpose: "Deploy Guardian", repository: "guardian" },
  { tokenId: "t-infra", name: "infra", purpose: "Guardian infra apply", repository: null, changesDns: true },
  { tokenId: "t-acme", name: "acme", purpose: "DNS-01 challenges", repository: null, changesDns: true },
  { tokenId: "t-worded", name: "worded", purpose: "Zone infra apply", repository: null, changesDns: false },
  { tokenId: "t-coraxia", name: "coraxia", purpose: "Coraxia infra apply", repository: null },
];
const mint = (/** @type {string} */ repo, /** @type {string} */ environment, /** @type {string} */ tokenId) => ({
  tokenId,
  name: "mint 1",
  purpose: environment,
  repository: repo.split("/")[1],
  mint: { repo, environment },
});
const mints = [
  mint("oneloneraven/coraxia", "infra", "m-coraxia-infra"),
  mint("oneloneraven/coraxia", "production", "m-coraxia-production"),
  mint("oneloneraven/guardian", "infra", "m-guardian-infra"),
  mint("oneloneraven/engage", "preview", "m-engage-preview"),
];
const run = (/** @type {any} */ over) => classify(entry(over), [...mints, ...known]);

test("API token changes alert", () => {
  for (const actionType of ["create", "update", "delete"]) {
    const result = run({ product: "api_tokens", resourceType: "token", actionType });
    expect(result.level).toBe("alert");
    expect(result.text).toMatch(/^`a dashboard user` /);
  }
  expect(run({ product: "api_tokens", resourceType: "token", actionType: "create" }).text).toBe(
    "`a dashboard user` created API token `res-1`",
  );
});

test("Access changes alert, whatever the resource", () => {
  for (const resourceType of ["application", "policy", "identity_provider", "organization", "service_token", "group"]) {
    expect(run({ product: "Zero Trust Access", resourceType }).level, resourceType).toBe("alert");
  }
  expect(run({ product: "access", resourceType: "application" }).level).toBe("alert");
});

test("Turnstile widget changes alert", () => {
  for (const actionType of ["create", "delete", "update"]) {
    expect(run({ product: "turnstile", resourceType: "widget", actionType }).level).toBe("alert");
  }
});

test("members, roles and invites alert", () => {
  for (const [product, resourceType] of [
    ["members", "member"],
    ["members", "role"],
    ["account", "invite"],
  ]) {
    expect(run({ product, resourceType }).level, `${product}/${resourceType}`).toBe("alert");
  }
});

test("account settings alert", () => {
  expect(run({ product: "account", resourceType: "settings" }).level).toBe("alert");
});

test("a D1 database delete alerts", () => {
  const result = run({ product: "d1", resourceType: "database", actionType: "delete" });
  expect(result).toEqual({ level: "alert", text: "`a dashboard user` deleted D1 database `res-1`" });
});

test("a D1 Time Travel restore alerts", () => {
  const result = run({
    product: "d1",
    resourceType: "time_travel",
    actionType: "update",
    description: "Restore database",
  });
  expect(result.level).toBe("alert");
  expect(result.text).toContain("restore");
});

test("D1 queries are routine", () => {
  expect(run({ product: "d1", resourceType: "query", actionType: "create", tokenId: "t-deploy" }).level).toBe("record");
});

test("KV, R2 and Cache reads are routine, and their changes alert", () => {
  for (const product of ["workers_kv", "r2", "cache"]) {
    expect(run({ product, resourceType: "x", actionType: "view" }).level, product).toBe("record");
    expect(run({ product, resourceType: "x", actionType: "delete" }).level, product).toBe("alert");
  }
});

test("a Worker deploy by its own repository's token is routine", () => {
  for (const script of ["guardian", "guardian-production"]) {
    const result = run({ product: "workers", resourceType: "script", tokenId: "t-deploy", resourceId: script });
    expect(result.level, script).toBe("record");
  }
});

test("a deploy token deploying another repository's Worker alerts", () => {
  const result = run({
    product: "workers",
    resourceType: "script",
    tokenId: "t-deploy",
    resourceId: "guardianship-prod",
    tokenName: "guardian deploy",
  });
  expect(result).toEqual({ level: "alert", text: "`guardian deploy` deployed Worker `guardianship-prod`" });
  expect(
    run({ product: "workers", resourceType: "script", tokenId: "t-deploy", resourceId: "coraxia-prod" }).level,
  ).toBe("alert");
});

test("a Worker deploy by an unknown token or a dashboard user alerts", () => {
  expect(run({ product: "workers", resourceType: "script", tokenId: "t-other", resourceId: "guardian" }).level).toBe(
    "alert",
  );
  expect(run({ product: "workers", resourceType: "script", resourceId: "guardian" }).text).toBe(
    "`a dashboard user` deployed Worker `guardian`",
  );
});

test("Worker secrets and settings follow the same rule", () => {
  const own = { tokenId: "t-deploy", resourceId: "guardian-production" };
  expect(run({ product: "workers", resourceType: "secret", ...own }).level).toBe("record");
  expect(run({ product: "workers", resourceType: "setting", ...own }).level).toBe("record");
  expect(run({ product: "workers", resourceType: "secret", resourceId: "guardian" }).text).toBe(
    "`a dashboard user` changed secrets of Worker `guardian`",
  );
  expect(run({ product: "workers", resourceType: "settings", resourceId: "guardian" }).text).toBe(
    "`a dashboard user` changed settings of Worker `guardian`",
  );
});

test("Worker routes by a repository's token are routine, and by anyone else alert", () => {
  expect(run({ product: "workers", resourceType: "route", tokenId: "t-deploy" }).level).toBe("record");
  expect(run({ product: "workers", resourceType: "route" }).level).toBe("alert");
});

test("DNS changes by a token allowed to change DNS records are routine, and by anyone else alert", () => {
  expect(run({ product: "dns", resourceType: "record", tokenId: "t-infra" }).level).toBe("record");
  expect(run({ product: "dns", resourceType: "record", tokenId: "t-deploy" }).level).toBe("alert");
  expect(run({ product: "dns", resourceType: "record" }).level).toBe("alert");
});

test("an unrecognised action alerts naming it", () => {
  expect(run({ product: "magic_transit", resourceType: "tunnel", actionType: "create" })).toEqual({
    level: "alert",
    text: "Unrecognised Cloudflare action `create` on `magic_transit`/`tunnel` by `a dashboard user`: A change",
  });
  expect(run({ product: "magic_transit", resourceType: "tunnel", description: "", actorType: "system" }).text).toBe(
    "Unrecognised Cloudflare action `update` on `magic_transit`/`tunnel` by `Cloudflare`",
  );
});

test("Cloudflare's own certificate issuance is routine", () => {
  for (const [actionType, description] of [
    ["create", "Certificate pack created"],
    ["update", "Certificates ordered from the Certificate Authority"],
    ["update", "Certificate pack deployed"],
    ["update", "Backup pack issued for certificate pack"],
  ]) {
    const result = run({
      product: "certificates",
      resourceType: "certificate_pack",
      actorType: "system",
      actionType,
      description,
    });
    expect(result, description).toEqual({
      level: "record",
      text: `\`Cloudflare\` ${actionType === "create" ? "created" : "changed"} certificates certificate_pack \`res-1\` (${description})`,
    });
  }
});

test("certificate changes by anyone but Cloudflare's systems, or that fail, alert", () => {
  const cert = { product: "certificates", resourceType: "certificate_pack" };
  expect(run({ ...cert, actorType: "cloudflare_admin" }).level).toBe("alert");
  expect(run({ ...cert, actionType: "delete" })).toEqual({
    level: "alert",
    text: "`a dashboard user` deleted certificates certificate_pack `res-1`",
  });
  expect(run({ ...cert, actorType: "account", tokenId: "t-infra" }).level).toBe("alert");
  expect(run({ ...cert, actorType: "system", actionResult: "failure" }).level).toBe("alert");
});

test("the DNS setting decides, whatever the token's purpose says", () => {
  expect(run({ product: "dns", resourceType: "record", tokenId: "t-acme", actionType: "create" }).level).toBe("record");
  expect(run({ product: "dns", resourceType: "record", tokenId: "t-acme", actionResult: "failure" }).level).toBe(
    "alert",
  );
  expect(run({ product: "dns", resourceType: "record", tokenId: "t-worded" }).level).toBe("alert");
});

test("DNS changes by an infra mint are routine, and by any other mint alert", () => {
  expect(run({ product: "dns", resourceType: "record", tokenId: "m-guardian-infra" }).level).toBe("record");
  expect(run({ product: "dns", resourceType: "record", tokenId: "m-engage-preview" }).level).toBe("alert");
});

test("DNS changes by Cloudflare's systems are routine, but not by Cloudflare staff", () => {
  expect(run({ product: "dns", resourceType: "record", actorType: "system", actionType: "create" }).level).toBe(
    "record",
  );
  expect(run({ product: "dns", resourceType: "record", actorType: "system", actionResult: "failure" }).level).toBe(
    "alert",
  );
  expect(run({ product: "dns", resourceType: "record", actorType: "cloudflare_admin" }).level).toBe("alert");
});

test("a dashboard login says so, and a failed one alerts", () => {
  expect(run({ resourceType: "user", description: "LOGIN" })).toEqual({
    level: "info",
    text: "`a dashboard user` logged in to Cloudflare",
  });
  expect(run({ resourceType: "user", description: "LOGIN", actionResult: "failure" })).toEqual({
    level: "alert",
    text: "`a dashboard user` failed to log in to Cloudflare",
  });
  expect(run({ resourceType: "user", description: "SSO_LOGIN" }).text).toBe(
    "`a dashboard user` logged in to Cloudflare",
  );
  expect(run({ resourceType: "user", actionType: "login", description: "User logged in" }).level).toBe("info");
});

test("a logout is routine, and a failed one alerts", () => {
  expect(run({ resourceType: "user", description: "LOGOUT" })).toEqual({
    level: "record",
    text: "`a dashboard user` logged out of Cloudflare",
  });
  expect(run({ resourceType: "user", description: "LOGOUT", actionResult: "failure" }).level).toBe("alert");
});

test("any other change to the Cloudflare user alerts naming it", () => {
  expect(run({ resourceType: "user", description: "Update two-factor authentication" })).toEqual({
    level: "alert",
    text: "`a dashboard user` changed the Cloudflare user `res-1` (Update two-factor authentication)",
  });
});

test('a dashboard change shows "a dashboard user"', () => {
  const result = run({ product: "members", resourceType: "member", actorType: "user", tokenId: "", tokenName: "" });
  expect(result.text.startsWith("`a dashboard user` ")).toBe(true);
  expect(result.text).not.toContain("@");
});

test("an infra mint of Coraxia changing Access is info", () => {
  const result = run({
    product: "access",
    resourceType: "application",
    tokenId: "m-coraxia-infra",
    description: "Update app",
  });
  expect(result).toEqual({ level: "info", text: "Coraxia changed access `res-1`: Update app" });
  expect(run({ product: "turnstile", resourceType: "widget", tokenId: "m-coraxia-infra" }).level).toBe("info");
});

test("the same change by any other token alerts", () => {
  for (const tokenId of ["m-coraxia-production", "m-guardian-infra", "t-coraxia", "t-infra", ""]) {
    for (const [product, resourceType] of [
      ["access", "application"],
      ["turnstile", "widget"],
    ]) {
      expect(run({ product, resourceType, tokenId }).level, `${tokenId} ${product}`).toBe("alert");
    }
  }
  expect(run({ product: "api_tokens", resourceType: "token", tokenId: "m-coraxia-infra" }).level).toBe("alert");
  expect(
    run({ product: "access", resourceType: "policy", tokenId: "m-coraxia-infra", actionResult: "failure" }).level,
  ).toBe("alert");
});

test("a failure on an alerting row says it tried to", () => {
  const result = run({ product: "api_tokens", resourceType: "token", actionType: "create", actionResult: "failure" });
  expect(result).toEqual({ level: "alert", text: "`a dashboard user` tried to create API token `res-1`" });
  const deploy = run({
    product: "workers",
    resourceType: "script",
    tokenId: "t-deploy",
    resourceId: "guardian",
    actionResult: "failure",
  });
  expect(deploy).toEqual({ level: "alert", text: "`a user API token` tried to deploy Worker `guardian`" });
  expect(
    run({ product: "access", resourceType: "policy", tokenId: "m-coraxia-infra", actionResult: "failure" }).level,
  ).toBe("alert");
});

test("a tokens product alerts as an API token, even with no resource type", () => {
  const result = run({ product: "tokens", resourceType: "", actionType: "create", description: "Create Token" });
  expect(result).toEqual({ level: "alert", text: "`a dashboard user` created API token `res-1`" });
});

test("Cloudflare's own token entries on account settings are routine, because the tokens entry beside them decides", () => {
  const echo = { product: "account", resourceType: "settings" };
  expect(run({ ...echo, actionType: "create", description: "TOKEN_CREATE" })).toEqual({
    level: "record",
    text: "`a dashboard user` created account setting `settings` (TOKEN_CREATE)",
  });
  expect(run({ ...echo, actionType: "update", description: "TOKEN_REVOKE" }).level).toBe("record");
  expect(run({ ...echo, actionType: "update", description: "TOKEN_REVOKE", actionResult: "failure" }).level).toBe(
    "alert",
  );
  expect(run({ ...echo, actionType: "update", description: "A change" }).level).toBe("alert");
  expect(run({ product: "tokens", resourceType: "", actionType: "create", description: "Create Token" }).level).toBe(
    "alert",
  );
});

test("a Worker assets upload by its upload session is routine, because only a deployment serves what it uploads", () => {
  // Cloudflare records the upload's actor as the delegated service the deploy's upload session authorises.
  const upload = {
    product: "workers",
    resourceType: "assets.upload",
    resourceId: "",
    actorType: "delegated_service",
    actionType: "create",
  };
  expect(run({ ...upload, description: "Upload Worker Assets" })).toEqual({
    level: "record",
    text: "`a delegated service` uploaded assets for a Worker deployment",
  });
  expect(run({ ...upload, actorType: "" }).level).toBe("record");
  expect(run({ ...upload, actionResult: "failure" }).level).toBe("alert");
  expect(run({ ...upload, actorType: "user" }).level).toBe("alert");
  expect(run({ ...upload, actorType: "account" }).level).toBe("alert");
  expect(run({ ...upload, tokenId: "t-infra" }).level).toBe("alert");
});

test("a delegated service is named as one, never as an unknown actor", () => {
  const entry = { product: "workers", resourceType: "scripts", resourceId: "x", actorType: "delegated_service" };
  expect(run(entry).text).toContain("`a delegated service`");
});

test("an Analytics Engine SQL query is routine, and a failed one alerts", () => {
  const query = {
    product: "analytics_engine",
    resourceType: "sql",
    actionType: "create",
    description: "Execute an Analytics Engine SQL query via request body",
    tokenId: "t-deploy",
    resourceId: "",
  };
  expect(run(query).level).toBe("record");
  expect(run({ ...query, actionResult: "failure" }).level).toBe("alert");
  expect(run({ ...query, resourceType: "dataset", actionType: "delete" }).level).toBe("alert");
});

test("D1 queries are routine whatever the actor, however they are logged", () => {
  const shape = {
    product: "d1",
    resourceType: "database.query",
    actionType: "create",
    description: "Query D1 Database",
  };
  expect(run({ ...shape, actorType: "account", tokenId: "t-other" }).level).toBe("record");
  expect(run(shape).level).toBe("record");
  expect(run({ ...shape, resourceType: "database", resourceId: "db" }).level).toBe("record");
  expect(run({ ...shape, actionResult: "failure" }).level).toBe("alert");
  expect(
    run({ product: "d1", resourceType: "database", actionType: "create", description: "Create D1 Database" }).level,
  ).toBe("alert");
});

test("a Worker's preview, assets upload and subdomain work is routine for its own repository's token only", () => {
  const types = [
    ["scripts.subdomain", "guardian-production", "Update Worker Script Subdomain"],
    ["workers.previews.deployments", "guardian-preview", "Create Preview Deployment"],
    ["scripts.assets-upload-session", "guardian-production", "Create Worker Assets Upload Session"],
    ["workers.previews", "guardian-preview", "Edit Preview"],
  ];
  for (const [resourceType, resourceId, description] of types) {
    const shape = { product: "workers", resourceType, resourceId, description, actionType: "create" };
    expect(run({ ...shape, tokenId: "t-deploy" }).level, resourceType).toBe("record");
    expect(run({ ...shape, tokenId: "t-infra" }).level, resourceType).toBe("alert");
    expect(run({ ...shape, tokenId: "t-deploy", resourceId: "coraxia-preview" }).level, resourceType).toBe("alert");
    expect(run(shape).level, resourceType).toBe("alert");
  }
});

test("a preview mint creating or deleting its D1 database is recorded", () => {
  const preview = { product: "d1", resourceType: "database", actorType: "account", tokenId: "m-engage-preview" };
  expect(run({ ...preview, actionType: "create", resourceId: "" })).toEqual({
    level: "record",
    text: "`an account token` created a D1 database for the `oneloneraven/engage` preview",
  });
  expect(run({ ...preview, actionType: "delete", resourceId: "db-1" })).toEqual({
    level: "record",
    text: "`an account token` deleted D1 database `db-1` for the `oneloneraven/engage` preview",
  });
});

test("other D1 database changes by a mint still alert", () => {
  const database = { product: "d1", resourceType: "database", actionType: "delete", actorType: "account" };
  expect(run({ ...database, tokenId: "m-engage-preview", actionResult: "failure" }).level).toBe("alert");
  expect(run({ ...database, tokenId: "m-coraxia-production" }).level).toBe("alert");
  expect(run({ ...database, tokenId: "m-engage-preview", actionType: "update" }).level).toBe("alert");
  expect(run({ ...database, tokenId: "t-unknown" }).level).toBe("alert");
});

test("Workers Observability queries are recorded, not taken for Worker deploys", () => {
  const read = { product: "workers observability", actionType: "create", resourceId: "" };
  for (const resourceType of ["telemetry.query", "telemetry.values", "telemetry.keys"]) {
    expect(run({ ...read, resourceType, description: "Run a query" })).toEqual({
      level: "record",
      text: "`a dashboard user` ran a Workers Observability query",
    });
  }
  expect(run({ ...read, resourceType: "queries", resourceId: "q-1" })).toEqual({
    level: "record",
    text: "`a dashboard user` created Workers Observability saved query `q-1`",
  });
});

test("other Workers Observability changes, and failures, still alert as what they are", () => {
  const observability = { product: "workers observability", actionType: "create", resourceId: "logs-out" };
  expect(run({ ...observability, resourceType: "destinations" })).toEqual({
    level: "alert",
    text: "`a dashboard user` created Workers Observability destinations `logs-out`",
  });
  expect(run({ ...observability, resourceType: "telemetry.query", actionResult: "failure" }).level).toBe("alert");
});
