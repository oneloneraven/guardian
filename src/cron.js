import { deliverPending, pruneAlerts, reportAlerting } from "./alerts/outbox.js";
import { raiseFor } from "./alerts/raise-for.js";
import { sweep } from "./checks/run.js";
import { watchAudit } from "./cloudflare/watch.js";
import { runMintChecks } from "./coraxia/checks.js";
import { watchMints } from "./coraxia/mints.js";
import { pingHeartbeat } from "./heartbeat.js";
import { pruneEvents } from "./results/store.js";
import { retryUnnotified } from "./settings/store.js";

/**
 * @typedef {Parameters<typeof sweep>[0] & Parameters<typeof retryUnnotified>[0] & Parameters<typeof watchAudit>[0] & Parameters<typeof watchMints>[0] & Parameters<typeof runMintChecks>[0] & Parameters<typeof pingHeartbeat>[0]} CronEnv
 * @typedef {{
 *   retryUnnotified: typeof retryUnnotified,
 *   watchMints: typeof watchMints,
 *   watchAudit: typeof watchAudit,
 *   runMintChecks: typeof runMintChecks,
 *   sweep: typeof sweep,
 *   raiseFor: typeof raiseFor,
 *   pruneEvents: typeof pruneEvents,
 *   pruneAlerts: typeof pruneAlerts,
 *   deliverPending: typeof deliverPending,
 *   reportAlerting: typeof reportAlerting,
 *   pingHeartbeat: typeof pingHeartbeat,
 * }} Deps
 */

const EVERY_FIVE_MINUTES = "*/5 * * * *";
const DAILY = "41 3 * * *";
const SWEEP_MINUTES = new Set([0, 15, 30, 45]);

/** @type {Deps} */
const REAL = {
  retryUnnotified,
  watchMints,
  watchAudit,
  runMintChecks,
  sweep,
  raiseFor,
  pruneEvents,
  pruneAlerts,
  deliverPending,
  reportAlerting,
  pingHeartbeat,
};

/**
 * @template T
 * @param {string} step
 * @param {() => Promise<T>} run
 * @returns {Promise<T | undefined>}
 */
async function attempt(step, run) {
  try {
    return await run();
  } catch (error) {
    console.error(`${step} failed`, error instanceof Error ? error.message : error);
    return undefined;
  }
}

/**
 * @param {CronEnv} env
 * @param {{ cron: string, scheduledTime: number }} controller
 * @param {{ waitUntil: (promise: Promise<unknown>) => void }} _ctx
 * @param {Partial<Deps>} [overrides]
 * @returns {Promise<void>}
 */
export async function runScheduled(env, { cron, scheduledTime }, _ctx, overrides = {}) {
  const deps = { ...REAL, ...overrides };
  const now = new Date(scheduledTime);
  const daily = cron === DAILY;
  const sweeping = daily || (cron === EVERY_FIVE_MINUTES && SWEEP_MINUTES.has(now.getUTCMinutes()));

  await attempt("Retrying settings announcements", () => deps.retryUnnotified(env));
  const mints = await attempt("Reading Coraxia's mints", () => deps.watchMints(env, now));
  const mintsRead = mints?.status === "pass" && mints.complete === true;
  const mintsConfigured = mints?.reason !== "not-configured";
  await attempt("Reading the Cloudflare audit log", () => deps.watchAudit(env, now, {}, mintsRead, mintsConfigured));
  if (mintsConfigured) await attempt("Checking Coraxia's mints", () => deps.runMintChecks(env, now, { mintsRead }));
  if (sweeping) {
    const outcome = await attempt("Sweep", () => deps.sweep(env, daily ? "daily" : "sweep"));
    if (outcome) await attempt("Raising alerts", () => deps.raiseFor(env, outcome.transitions));
    const alerting = await attempt("Reporting check alerts", () => deps.reportAlerting(env, now.toISOString()));
    if (alerting) await attempt("Raising alerts", () => deps.raiseFor(env, [alerting]));
  }
  if (daily) {
    await attempt("Pruning events", () => deps.pruneEvents(env, now));
    await attempt("Pruning alerts", () => deps.pruneAlerts(env, now));
  }
  await attempt("Delivering alerts", () => deps.deliverPending(env));
  await attempt("Pinging the heartbeat", () => deps.pingHeartbeat(env));
}
