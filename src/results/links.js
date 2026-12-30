/** @typedef {import("./read.js").ResultView} ResultView */

const INSTALLED_APP = /App `([A-Za-z0-9-]{1,39})` is installed/g;

/**
 * An address on the admin page. `src/ui/link.js` reads it.
 * @param {"result" | "record" | "exception" | "apps"} open
 * @param {string[][]} values
 */
const address = (open, values) => `/?${new URLSearchParams([["open", open], ...values])}`;

/**
 * Where in Guardian a failing or unknown result is fixed, and where an exception for it is added. Neither saves anything.
 * @param {ResultView} result
 * @returns {{ fix: { kind: "accept-record" | "allow-app" | "bootstrap" | "github", path: string } | null, exceptionPath: string | null }}
 */
export function linksFor({ target, check, status, reason, fix, waitingOnRecord }) {
  if (status !== "fail" && status !== "unknown") return { fix: null, exceptionPath: null };
  const both = [
    ["target", target],
    ["check", check],
  ];
  const exceptionPath = address("exception", both);
  if (fix?.kind === "accept-record" || waitingOnRecord) {
    return { fix: { kind: "accept-record", path: address("record", [["target", target]]) }, exceptionPath };
  }
  const apps = target === "organisation" ? [...reason.matchAll(INSTALLED_APP)].map(match => ["app", match[1]]) : [];
  if (apps.length > 0) return { fix: { kind: "allow-app", path: address("apps", apps) }, exceptionPath };
  return { fix: fix ? { kind: fix.kind, path: address("result", both) } : null, exceptionPath };
}
