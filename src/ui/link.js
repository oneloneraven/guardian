import { checkOptions, targetOptions } from "./choices.js";

/**
 * @typedef {{ view: "overview", target: string, check: string } | { view: "repositories", record: string } | { view: "exceptions", target: string, check: string } | { view: "settings", apps: string[] }} Link
 */

/**
 * What an address asks to open, from `src/results/links.js`. Only targets, checks and Apps Guardian already knows count: anything else opens the normal page.
 * @param {string} search
 * @param {{ settings: import("./api.js").Settings, results: import("./api.js").Result[] | null }} page
 * @returns {Link | null}
 */
export function readLink(search, { settings, results }) {
  const params = new URLSearchParams(search);
  const target = params.get("target") ?? "";
  const check = params.get("check") ?? "";
  const knownTarget = target !== "" && targetOptions(settings, results).some(([value]) => value === target);
  const knownCheck = check !== "" && (checkOptions(results) ?? []).some(([value]) => value === check);
  switch (params.get("open")) {
    case "result":
      return results?.some(result => result.target === target && result.check === check)
        ? { view: "overview", target, check }
        : null;
    case "record":
      return settings.repositories.some(({ name }) => name === target)
        ? { view: "repositories", record: target }
        : null;
    case "exception":
      return knownTarget && knownCheck ? { view: "exceptions", target, check } : null;
    case "apps": {
      const reasons = (results ?? [])
        .filter(result => result.target === "organisation" && result.status === "fail")
        .map(result => result.reason ?? "");
      const apps = [...new Set(params.getAll("app"))].filter(
        app => app !== "" && reasons.some(reason => reason.includes(`App \`${app}\` is installed`)),
      );
      return apps.length > 0 ? { view: "settings", apps } : null;
    }
    default:
      return null;
  }
}
