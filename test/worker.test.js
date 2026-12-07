import { afterEach, expect, test, vi } from "vitest";
import worker from "../src/worker.js";

const env = { APP_ENV: "test", RELEASE_VERSION: "v1.2.3", ASSETS: { fetch: async () => new Response("asset") } };
afterEach(() => vi.restoreAllMocks());

const admin = { ...env, APP_ENV: "e2e", ADMIN_ACCESS_CHECK: "off", ADMIN_HOST: "admin.example.test" };

test("health reports the environment and release", async () => {
  const response = await worker.fetch(new Request("https://example.test/api/health"), env);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(await response.json()).toEqual({ ok: true, environment: "test", version: "v1.2.3" });
});

test("the API host doesn't serve the admin page", async () => {
  const response = await worker.fetch(new Request("https://example.test/"), env);
  expect(response.status).toBe(404);
});

test("the admin host answers 404 to anyone the owner check refuses", async () => {
  const refused = { ...admin, APP_ENV: "production", ACCESS_TEAM_DOMAIN: "", ACCESS_AUD: "" };
  const response = await worker.fetch(new Request("https://admin.example.test/"), refused);
  expect(response.status).toBe(404);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
});

test("the admin host serves the page to a request the owner check accepts", async () => {
  const response = await worker.fetch(new Request("https://admin.example.test/"), admin);
  expect(response.status).toBe(200);
  expect(await response.text()).toBe("asset");
});

test("without an admin host configured, no request is treated as admin", async () => {
  const response = await worker.fetch(new Request("https://admin.example.test/"), {
    ...env,
    ADMIN_ACCESS_CHECK: "off",
  });
  expect(response.status).toBe(404);
});

test("the API host never serves /api, other than health", async () => {
  const response = await worker.fetch(new Request("https://example.test/api/settings"), admin);
  expect(response.status).toBe(404);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
});

test("the admin host refuses /api to anyone the owner check refuses", async () => {
  const refused = { ...admin, APP_ENV: "production", ACCESS_TEAM_DOMAIN: "", ACCESS_AUD: "" };
  const response = await worker.fetch(new Request("https://admin.example.test/api/settings"), refused);
  expect(response.status).toBe(404);
});

test("the API host hands POST /v1/github/webhook to the webhook, which refuses an unsigned body", async () => {
  const webhook = { ...env, GITHUB_WEBHOOK_SECRET: "secret", ADMIN_HOST: "admin.example.test" };
  const request = () => new Request("https://example.test/v1/github/webhook", { method: "POST", body: "{}" });
  expect((await worker.fetch(request(), webhook, { waitUntil() {} })).status).toBe(401);
  const get = await worker.fetch(new Request("https://example.test/v1/github/webhook"), webhook, { waitUntil() {} });
  expect(get.status).toBe(404);
});

test("the admin host doesn't serve the webhook", async () => {
  const webhook = { ...admin, GITHUB_WEBHOOK_SECRET: "secret" };
  const request = () => new Request("https://admin.example.test/v1/github/webhook", { method: "POST", body: "{}" });
  const accepted = await worker.fetch(request(), webhook, { waitUntil() {} });
  expect(await accepted.text()).toBe("asset");
  const refused = { ...webhook, APP_ENV: "production", ACCESS_TEAM_DOMAIN: "", ACCESS_AUD: "" };
  expect((await worker.fetch(request(), refused, { waitUntil() {} })).status).toBe(404);
});

test("the admin page and its assets carry a self-only content security policy", async () => {
  const response = await worker.fetch(new Request("https://admin.example.test/"), admin);
  expect(await response.text()).toBe("asset");
  const policy = response.headers.get("Content-Security-Policy") ?? "";
  for (const directive of [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "font-src 'self'",
    "connect-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ]) {
    expect(policy).toContain(directive);
  }
  expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
  expect(response.headers.get("Referrer-Policy")).toBe("no-referrer");
});

test("each request is logged and measured by its route template, never its path", async () => {
  const logged = vi.spyOn(console, "log").mockImplementation(() => {});
  const REQUESTS = { writeDataPoint: vi.fn() };
  await worker.fetch(new Request("https://example.test/api/health"), { ...env, REQUESTS });
  await worker.fetch(new Request("https://admin.example.test/"), { ...admin, REQUESTS });
  await worker.fetch(new Request("https://example.test/v1/results/oneloneraven-secret-repo"), { ...env, REQUESTS });
  await worker.fetch(new Request("https://example.test/somewhere/else"), { ...env, REQUESTS });
  const routes = ["/api/health", "admin page", "/v1/results/:param", "other"];
  const lines = logged.mock.calls.map(([line]) => JSON.parse(line));
  expect(lines.map(line => line.route)).toEqual(routes);
  const points = REQUESTS.writeDataPoint.mock.calls.map(([point]) => point);
  expect(points.map(point => point.blobs[0])).toEqual(routes);
  expect(JSON.stringify([lines, points])).not.toMatch(/secret-repo|somewhere/);
});
