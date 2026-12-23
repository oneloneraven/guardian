import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

const config = JSON.parse(
  readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8").replace(/^\s*\/\/.*$/gm, ""),
);
const environments = { top: config, ...config.env };

test("every environment runs the Worker before static assets, so the admin check sees every request", () => {
  for (const [name, env] of Object.entries(environments)) {
    expect(env.assets?.run_worker_first, name).toBe(true);
  }
});

test("in e2e, the identity the skipped Access check gives is the owner", () => {
  expect(config.env.e2e.vars.ADMIN_ACCESS_CHECK).toBe("off");
  expect(config.env.e2e.vars.OWNER_EMAIL).toBe("dev@localhost");
});

test("only production has cron triggers: the five-minute tick and the daily run", () => {
  expect(config.env.production.triggers).toEqual({ crons: ["*/5 * * * *", "41 3 * * *"] });
  for (const [name, env] of Object.entries(environments)) {
    if (name !== "production") expect(env.triggers, name).toBeUndefined();
  }
});

test("production links to Engage's admin and Coraxia on their own hosts", () => {
  expect(config.env.production.vars.ENGAGE_ADMIN_URL).toBe("https://engage.oneloneraven.com");
  expect(new URL(config.env.production.vars.CORAXIA_URL).origin).toBe("https://coraxia.oneloneraven.com");
});

test("development and e2e link to the other tools on the local loopback", () => {
  for (const env of [config, config.env.e2e]) {
    for (const name of ["ENGAGE_ADMIN_URL", "CORAXIA_URL"]) {
      expect(new URL(env.vars[name]).hostname, name).toBe("127.0.0.1");
    }
  }
});

test("every environment, previews included, writes request metrics to guardian_requests", () => {
  const scopes = { ...environments, previews: config.env.preview.previews };
  for (const [name, env] of Object.entries(scopes)) {
    expect(env.analytics_engine_datasets, name).toEqual([{ binding: "REQUESTS", dataset: "guardian_requests" }]);
  }
});

test("only production can query the account's analytics", () => {
  expect(config.env.production.analytics).toEqual({ binding: "ANALYTICS_SQL" });
  for (const [name, env] of Object.entries({ ...environments, previews: config.env.preview.previews })) {
    if (name !== "production") expect(env.analytics, name).toBeUndefined();
  }
});
