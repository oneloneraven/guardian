import { afterEach, expect, test, vi } from "vitest";
import { createLogger, describeError, withErrorBoundary } from "../../src/lib/log.js";

const env = { APP_ENV: "test", RELEASE_VERSION: "v1.2.3" };

/** @param {"log" | "warn" | "error"} sink */
const capture = sink => vi.spyOn(console, sink).mockImplementation(() => {});

/** @param {import("vitest").MockInstance} spy */
const lines = spy => spy.mock.calls.map(([line]) => JSON.parse(line));

afterEach(() => vi.restoreAllMocks());

test("a request is logged with its route template, status, duration, release and environment", async () => {
  const spy = capture("log");
  const handler = withErrorBoundary(
    async () => new Response("ok"),
    () => "/items/:id",
  );
  await handler(
    new Request("https://example.test/items/42?email=a%40b.test", { headers: { "cf-ray": "abc123" } }),
    env,
  );
  const [line] = lines(spy);
  expect(Object.keys(line).sort()).toEqual(
    ["durationMs", "environment", "event", "level", "method", "ray", "route", "status", "version"].sort(),
  );
  expect(line).toMatchObject({
    event: "request",
    level: "info",
    route: "/items/:id",
    method: "GET",
    ray: "abc123",
    status: 200,
    version: "v1.2.3",
    environment: "test",
  });
  expect(JSON.stringify(line)).not.toMatch(/42|email/);
});

test("a field outside the allowlist is dropped", () => {
  const spy = capture("warn");
  createLogger({ env }).warn("signed_in", { status: 200, email: "person@example.test", userId: "u1", body: "x" });
  const [line] = lines(spy);
  expect(line).toEqual({ event: "signed_in", level: "warn", status: 200, version: "v1.2.3", environment: "test" });
});

test("an uncaught error is logged with a reference id and answered with it, without its message", async () => {
  const spy = capture("error");
  const handler = withErrorBoundary(
    async () => {
      throw new TypeError("could not load person@example.test\nsecond line of the message");
    },
    () => "/api/items",
  );
  const response = await handler(new Request("https://example.test/api/items"), env);
  expect(response.status).toBe(500);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  const { ref } = await response.json();
  const [line] = lines(spy);
  expect(line).toMatchObject({ event: "request", level: "error", status: 500, ref, route: "/api/items" });
  expect(line.error.name).toBe("TypeError");
  expect(line.error.stack).toMatch(/^TypeError\n\s+at /);
  expect(JSON.stringify(line)).not.toMatch(/person@example|second line/);
});

test("an error outside the API is answered in plain text with its reference id", async () => {
  capture("error");
  const handler = withErrorBoundary(
    async () => {
      throw new Error("boom");
    },
    () => "assets",
  );
  const response = await handler(new Request("https://example.test/page"), env);
  expect(response.headers.get("Content-Type")).toMatch(/^text\/plain/);
  expect(await response.text()).toMatch(/[0-9a-f-]{36}/);
});

test("something thrown that isn't an Error is logged by kind only", () => {
  expect(describeError("person@example.test")).toEqual({ name: "NonError" });
});

test("the handler receives the Worker's execution context", async () => {
  capture("log");
  const ctx = { waitUntil: vi.fn() };
  const handler = withErrorBoundary(
    async (_request, _env, context) => {
      context.waitUntil(Promise.resolve());
      return new Response("ok");
    },
    () => "assets",
  );
  await handler(new Request("https://example.test/"), env, ctx);
  expect(ctx.waitUntil).toHaveBeenCalledTimes(1);
});
