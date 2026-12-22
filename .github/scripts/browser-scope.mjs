import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { matches } from "./check-release-paths.mjs";

/** Files the app isn't built from. Anything not listed runs the browsers, so a new build input can't slip past. */
export const UNAFFECTED = ["docs/", "infra/", ".github/", ".claude/", ".bootstrap/", "*.md"];
export const ALWAYS = [
  ".github/workflows/test.yml",
  ".github/actions/",
  ".github/scripts/browser-scope.mjs",
  ".github/scripts/check-release-paths.mjs",
];
/** GitHub lists at most 3,000 of a pull request's files. */
const LIST_LIMIT = 3000;

export function needsBrowsers(changed) {
  if (changed.length === 0 || changed.length >= LIST_LIMIT) return true;
  const listed = (path, entries) => entries.some(entry => matches(path, entry));
  return changed.some(path => listed(path, ALWAYS) || !listed(path, UNAFFECTED));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const run = needsBrowsers(readFileSync(0, "utf8").split("\n").filter(Boolean));
  console.log(
    run
      ? "These changes can affect the app, so the browser tests run."
      : "Nothing the app is built from changed, so the browser tests are skipped.",
  );
  console.log(`run=${run}`);
}
