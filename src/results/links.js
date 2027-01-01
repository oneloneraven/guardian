/** @typedef {import("./read.js").ResultView} ResultView */

const INSTALLED_APP = /^App `([A-Za-z0-9-]{1,39})` is installed$/;

/**
 * The App each part of a result's reason names, or none when any part says something else.
 * @param {{ target: string, status: string, reason: string }} result
 */
function unexpectedApps({ target, status, reason }) {
  if (target !== "organisation" || status !== "fail") return [];
  const apps = reason.split("; ").map(part => INSTALLED_APP.exec(part)?.[1]);
  return apps.every(app => app !== undefined) ? apps : [];
}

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
  const apps = unexpectedApps({ target, status, reason });
  if (apps.length > 0) {
    return {
      fix: {
        kind: "allow-app",
        path: address(
          "apps",
          apps.map(app => ["app", app]),
        ),
      },
      exceptionPath,
    };
  }
  return { fix: fix ? { kind: fix.kind, path: address("result", both) } : null, exceptionPath };
}

/**
 * A result with its links, as one result for each App nobody expects, so each can be allowed by itself.
 * @param {ResultView} result
 * @returns {(Omit<ResultView, "fix"> & ReturnType<typeof linksFor>)[]}
 */
export function linkedResults(result) {
  const apps = unexpectedApps(result);
  if (apps.length === 0) return [{ ...result, ...linksFor(result) }];
  return apps.map(app => {
    const reason = `App \`${app}\` is installed`;
    return {
      ...result,
      ...linksFor({ ...result, reason }),
      check: `${result.check}:${app}`,
      title: `${result.title} (${app})`,
      reason,
    };
  });
}
