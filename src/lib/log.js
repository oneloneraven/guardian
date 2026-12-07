import { recordRequest } from "./metrics.js";

// An allowlist, not a denylist: a field nobody has checked against docs/privacy.md never reaches the logs.
const ALLOWED_FIELDS = new Set([
  "event",
  "level",
  "version",
  "environment",
  "ray",
  "method",
  "country",
  "route",
  "status",
  "durationMs",
  "ref",
  "error",
]);

const SINKS = /** @type {const} */ ({ info: "log", warn: "warn", error: "error" });

/**
 * @typedef {{ APP_ENV?: string, RELEASE_VERSION?: string, REQUESTS?: import("./metrics.js").AnalyticsEngineDataset }} LogEnv
 * @typedef {(event: string, fields?: Record<string, unknown>) => void} LogMethod
 * @typedef {{ info: LogMethod, warn: LogMethod, error: LogMethod }} Logger
 */

/**
 * An error's class and stack frames, without its message: a message can carry whatever the code was handling.
 * @param {unknown} error
 */
export function describeError(error) {
  if (!(error instanceof Error)) return { name: "NonError" };
  const frames = (error.stack ?? "").split("\n").filter(line => /^\s+at /.test(line));
  return { name: error.name, stack: [error.name, ...frames].join("\n") };
}

/**
 * @param {Record<string, unknown>} fields
 * @returns {Record<string, unknown>}
 */
export function allowed(fields) {
  return Object.fromEntries(
    Object.entries(fields)
      .filter(([key, value]) => ALLOWED_FIELDS.has(key) && value !== undefined)
      .map(([key, value]) => [key, key === "error" ? describeError(value) : value]),
  );
}

/**
 * One JSON line per event, tagged with the release and environment, and with the request's ray id, method and
 * country when there is a request.
 * @param {{ env: LogEnv, request?: Request, route?: string }} options
 * @returns {Logger}
 */
export function createLogger({ env, request, route }) {
  const base = {
    version: env.RELEASE_VERSION ?? "unreleased",
    environment: env.APP_ENV,
    ray: request?.headers.get("cf-ray") ?? undefined,
    method: request?.method,
    country: /** @type {{ cf?: { country?: string } } | undefined} */ (request)?.cf?.country,
    route,
  };
  /** @param {keyof typeof SINKS} level @returns {LogMethod} */
  const emit =
    level =>
    (event, fields = {}) =>
      console[SINKS[level]](JSON.stringify(allowed({ ...base, ...fields, event, level })));
  return { info: emit("info"), warn: emit("warn"), error: emit("error") };
}

/**
 * @param {URL} url
 * @param {string} ref
 */
function errorResponse(url, ref) {
  const headers = { "Cache-Control": "no-store" };
  if (url.pathname.startsWith("/api/"))
    return Response.json({ error: "Something went wrong.", ref }, { status: 500, headers });
  return new Response(`Something went wrong. If it keeps happening, quote this reference: ${ref}\n`, {
    status: 500,
    headers: { ...headers, "Content-Type": "text/plain; charset=utf-8" },
  });
}

/**
 * Logs and measures every request with its route template, status and duration, and answers an uncaught error with a reference
 * id that finds its log line, so nobody has to log who the person was.
 * @template {LogEnv} Env
 * @template Ctx
 * @param {(request: Request, env: Env, ctx: Ctx, log: Logger) => Promise<Response>} handler
 * @param {(url: URL, env: Env) => string} routeOf a route template such as `/items/:id`, never the raw path
 * @returns {(request: Request, env: Env, ctx?: Ctx) => Promise<Response>}
 */
export function withErrorBoundary(handler, routeOf) {
  return async (request, env, ctx) => {
    const started = Date.now();
    const url = new URL(request.url);
    const route = routeOf(url, env);
    const log = createLogger({ env, request, route });
    /** @param {number} status */
    const measure = status => {
      const durationMs = Date.now() - started;
      recordRequest(env, {
        route,
        method: request.method,
        environment: env.APP_ENV ?? "unknown",
        version: env.RELEASE_VERSION ?? "unreleased",
        status,
        durationMs,
      });
      return durationMs;
    };
    try {
      const response = await handler(request, env, /** @type {Ctx} */ (ctx), log);
      log.info("request", { status: response.status, durationMs: measure(response.status) });
      return response;
    } catch (error) {
      const ref = crypto.randomUUID();
      log.error("request", { status: 500, durationMs: measure(500), ref, error });
      return errorResponse(url, ref);
    }
  };
}

/**
 * For code outside a request, such as cron triggers and the email handler.
 * @param {LogEnv} env
 * @param {"info" | "warn" | "error"} level
 * @param {string} event
 * @param {Record<string, unknown>} [fields]
 */
export function log(env, level, event, fields = {}) {
  createLogger({ env })[level](event, fields);
}
