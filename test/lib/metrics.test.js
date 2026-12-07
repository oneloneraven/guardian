import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { withErrorBoundary } from "../../src/lib/log.js";
import { recordRequest, requestPoint } from "../../src/lib/metrics.js";

const metric = {
  route: "/items/:id",
  method: "POST",
  environment: "production",
  version: "v1.2.3",
  status: 201,
  durationMs: 12,
};

/** @returns {{ writeDataPoint: import("vitest").Mock }} */
const dataset = () => ({ writeDataPoint: vi.fn() });

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

test("a request's data point has exactly the agreed fields, indexed by environment", () => {
  expect(requestPoint(metric)).toEqual({
    indexes: ["production"],
    blobs: ["/items/:id", "POST", "production", "v1.2.3"],
    doubles: [201, 12],
  });
});

test("every request through the error boundary writes one data point with its route template", async () => {
  const REQUESTS = dataset();
  const handler = withErrorBoundary(
    async () => new Response("ok"),
    () => "/items/:id",
  );
  await handler(new Request("https://example.test/items/42?email=a%40b.test"), {
    APP_ENV: "production",
    RELEASE_VERSION: "v1.2.3",
    REQUESTS,
  });
  expect(REQUESTS.writeDataPoint).toHaveBeenCalledTimes(1);
  const [point] = REQUESTS.writeDataPoint.mock.calls[0];
  expect(point.blobs).toEqual(["/items/:id", "GET", "production", "v1.2.3"]);
  expect(point.doubles[0]).toBe(200);
  expect(JSON.stringify(point)).not.toMatch(/42|email/);
});

test("an uncaught error is measured as a 500", async () => {
  const REQUESTS = dataset();
  const handler = withErrorBoundary(
    async () => {
      throw new Error("boom");
    },
    () => "assets",
  );
  await handler(new Request("https://example.test/"), { APP_ENV: "production", REQUESTS });
  expect(REQUESTS.writeDataPoint.mock.calls[0][0].doubles[0]).toBe(500);
});

test("without the binding, or when a write fails, the request still succeeds", async () => {
  expect(recordRequest({}, metric)).toBe(false);
  const failing = {
    writeDataPoint: vi.fn(() => {
      throw new Error("limit");
    }),
  };
  expect(recordRequest({ REQUESTS: failing }, metric)).toBe(false);
  const handler = withErrorBoundary(
    async () => new Response("ok"),
    () => "assets",
  );
  const response = await handler(new Request("https://example.test/"), { APP_ENV: "production", REQUESTS: failing });
  expect(response.status).toBe(200);
});
