const ORGANISATION = "organisation";
const WORDS = { pass: "Pass", fail: "Fail", unknown: "Unknown", skipped: "Excepted" };
const DOES_NOT_APPLY = "Doesn't apply";
const SHORT = {
  "actions-permissions-match": "Actions",
  "actions-settings": "Actions",
  "audit-log": "Audit log",
  "bootstrap-record": "Record",
  "collaborators-owners-only": "Owners",
  collaborators: "Owners",
  "deploy-keys-none": "Keys",
  "deploy-keys": "Keys",
  "environments-match": "Envs",
  environments: "Envs",
  "mints-read": "Mints",
  "org-2fa": "2FA",
  "org-apps": "Apps",
  "org-members": "Members",
  "org-secrets-known": "Secrets",
  "org-secrets": "Secrets",
  "org-settings-match": "Settings",
  "org-settings": "Settings",
  "org-webhooks-none": "Hooks",
  "org-webhooks": "Hooks",
  "record-accepted": "Record",
  "ruleset-enforced": "Ruleset",
  ruleset: "Ruleset",
  "secrets-known": "Secrets",
  "security-features": "Security",
  "server-errors": "Errors",
  "tag-ruleset-enforced": "Tags",
  visibility: "Visibility",
  "webhooks-none": "Hooks",
  webhooks: "Hooks",
};
const LONGEST = 12;

/**
 * @typedef {import("./api.js").Result} Result
 * @typedef {"all" | "attention" | "passing"} Filter
 * @typedef {{ id: string, title: string, short: string }} Column
 * @typedef {{ target: string, cells: Map<string, Result>, needsAttention: boolean }} Row
 */

/** @param {string | undefined} status */
export const cellWord = status => WORDS[/** @type {keyof typeof WORDS} */ (status)] ?? DOES_NOT_APPLY;

/**
 * @param {string} target
 * @param {string} title
 * @param {string | undefined} status
 */
export const cellName = (target, title, status) => `${target}, ${title}: ${cellWord(status)}`;

/**
 * A column heading short enough for a grid: a chosen one for a known check, or the title cut down.
 * @param {string} id
 * @param {string} title
 */
export function shortTitle(id, title) {
  if (Object.hasOwn(SHORT, id)) return SHORT[/** @type {keyof typeof SHORT} */ (id)];
  return title.length <= LONGEST ? title : `${title.slice(0, LONGEST - 1).trimEnd()}…`;
}

/** @param {string} status */
const needsAttention = status => status === "fail" || status === "unknown";

/**
 * Every target against every check. The organisation comes first, and the checks only repositories run come before the organisation's.
 * @param {Result[]} results
 * @returns {{ checks: Column[], rows: Row[] }}
 */
export function buildGrid(results) {
  /** @type {Map<string, Row>} */
  const rows = new Map();
  /** @type {Map<string, { title: string, repository: boolean }>} */
  const checks = new Map();
  for (const result of results) {
    const row = rows.get(result.target) ?? { target: result.target, cells: new Map(), needsAttention: false };
    row.cells.set(result.check, result);
    row.needsAttention ||= needsAttention(result.status);
    rows.set(result.target, row);
    const check = checks.get(result.check) ?? { title: result.title, repository: false };
    check.repository ||= result.target !== ORGANISATION;
    checks.set(result.check, check);
  }
  return {
    checks: [...checks]
      .sort(([a, x], [b, y]) => Number(y.repository) - Number(x.repository) || a.localeCompare(b))
      .map(([id, { title }]) => ({ id, title, short: shortTitle(id, title) })),
    rows: [...rows.values()].sort(
      (a, b) =>
        Number(b.target === ORGANISATION) - Number(a.target === ORGANISATION) || a.target.localeCompare(b.target),
    ),
  };
}

/**
 * @param {Row[]} rows
 * @param {Filter} filter
 */
export const filterRows = (rows, filter) =>
  filter === "all" ? rows : rows.filter(row => row.needsAttention === (filter === "attention"));

/**
 * @param {Result[]} results
 * @returns {Filter}
 */
export const defaultFilter = results => (results.some(result => needsAttention(result.status)) ? "attention" : "all");

/**
 * @param {Result[]} results
 * @returns {{ repositories: number, failing: number, unknown: number }}
 */
export function summarise(results) {
  return {
    repositories: new Set(results.map(result => result.target).filter(target => target !== ORGANISATION)).size,
    failing: results.filter(result => result.status === "fail").length,
    unknown: results.filter(result => result.status === "unknown").length,
  };
}

/**
 * @param {Result[]} results
 * @returns {Result | null}
 */
export const firstProblem = results =>
  results.find(result => result.status === "fail") ?? results.find(result => result.status === "unknown") ?? null;
