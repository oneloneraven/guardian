const ORGANISATION = "organisation";

/**
 * @typedef {string[][]} Options
 * @typedef {Pick<import("./api.js").Result, "target" | "check" | "title">} Seen
 */

/**
 * @param {string} a
 * @param {string} b
 */
const byName = (a, b) => a.localeCompare(b);

/**
 * @param {import("./api.js").Settings} settings
 * @param {Seen[] | null} results
 * @returns {string[]}
 */
function repositoryNames({ repositories }, results) {
  const seen = (results ?? []).map(result => result.target).filter(target => target !== ORGANISATION);
  return [...new Set([...repositories.map(repository => repository.name), ...seen])].sort(byName);
}

/**
 * @param {import("./api.js").Settings} settings
 * @param {Seen[] | null} results
 * @returns {Options}
 */
export function targetOptions(settings, results) {
  return [
    ["", "Choose a repository or the organisation"],
    [ORGANISATION, "The organisation"],
    ...repositoryNames(settings, results).map(name => [name, name]),
  ];
}

/**
 * @param {import("./api.js").Settings} settings
 * @param {Seen[] | null} results
 * @returns {Options}
 */
export function repositoryOptions(settings, results) {
  return [["", "None"], ...repositoryNames(settings, results).map(name => [name, name])];
}

/**
 * The checks the page has seen, or null when it hasn't seen any and the field has to stay free text.
 * @param {Seen[] | null} results
 * @returns {Options | null}
 */
export function checkOptions(results) {
  /** @type {Map<string, string>} */
  const titles = new Map();
  for (const result of results ?? []) if (!titles.has(result.check)) titles.set(result.check, result.title);
  if (titles.size === 0) return null;
  return [
    ["", "Choose a check"],
    ...[...titles].sort(([a], [b]) => byName(a, b)).map(([id, title]) => [id, `${title} (${id})`]),
  ];
}
