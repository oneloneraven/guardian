import { log } from "./lib/log.js";
import { deliverPending, pruneAlerts, reportAlerting } from "./alerts/outbox.js";
import { raiseFor } from "./alerts/raise-for.js";
import { sweep } from "./checks/run.js";
import { watchServerErrors } from "./cloudflare/server-errors.js";
import { watchAudit } from "./cloudflare/watch.js";
import { runMintChecks } from "./coraxia/checks.js";
import { watchMints } from "./coraxia/mints.js";
import { pingHeartbeat } from "./heartbeat.js";
import { pruneEvents } from "./results/store.js";
import { retryUnnotified } from "./settings/store.js";

/**
 * @typedef {Parameters<typeof sweep>[0] & Parameters<typeof retryUnnotified>[0] & Parameters<typeof watchAudit>[0] & Parameters<typeof watchMints>[0] & Parameters<typeof runMintChecks>[0] & Parameters<typeof watchServerErrors>[0] & Parameters<typeof pingHeartbeat>[0]} CronEnv
 * @typedef {{
 *   retryUnnotified: typeof retryUnnotified,
 *   watchMints: typeof watchMints,
 *   watchAudit: typeof watchAudit,
 *   runMintChecks: typeof runMintChecks,
 *   sweep: typeof sweep,
 *   watchServerErrors: typeof watchServerErrors,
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
  watchServerErrors,
  raiseFor,
  pruneEvents,
  pruneAlerts,
  deliverPending,
  reportAlerting,
  pingHeartbeat,
};

/**
 * @template T
 * @param {import("./lib/log.js").LogEnv} env
 * @param {string} step
 * @param {() => Promise<T>} run
 * @returns {Promise<T | undefined>}
 */
async function attempt(env, step, run) {
  try {
    return await run();
  } catch (error) {
    log(env, "error", `cron.${step}.failed`, { error });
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

  await attempt(env, "settings_retry", () => deps.retryUnnotified(env));
  const mints = await attempt(env, "mints_read", () => deps.watchMints(env, now));
  const mintsRead = mints?.status === "pass" && mints.complete === true;
  const mintsConfigured = mints?.reason !== "not-configured";
  await attempt(env, "audit_read", () => deps.watchAudit(env, now, {}, mintsRead, mintsConfigured));
  if (mintsConfigured) await attempt(env, "mint_checks", () => deps.runMintChecks(env, now, { mintsRead }));
  if (sweeping) {
    const outcome = await attempt(env, "sweep", () => deps.sweep(env, daily ? "daily" : "sweep"));
    if (outcome) {
      await attempt(env, "alerts_raise", () => deps.raiseFor(env, outcome.transitions));
      // Engage tells that the sweep has stopped from its repositories' newest result, so this one stops with it.
      const errors = await attempt(env, "server_errors", () => deps.watchServerErrors(env, now));
      if (errors) await attempt(env, "alerts_raise", () => deps.raiseFor(env, errors));
    }
    const alerting = await attempt(env, "alerting_report", () => deps.reportAlerting(env, now.toISOString()));
    if (alerting) await attempt(env, "alerts_raise", () => deps.raiseFor(env, [alerting]));
  }
  if (daily) {
    await attempt(env, "events_prune", () => deps.pruneEvents(env, now));
    await attempt(env, "alerts_prune", () => deps.pruneAlerts(env, now));
  }
  await attempt(env, "alerts_deliver", () => deps.deliverPending(env));
  await attempt(env, "heartbeat", () => deps.pingHeartbeat(env));
}
