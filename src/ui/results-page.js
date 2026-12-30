import { emptyState, fact, loadError, panel, table } from "./components.js";
import { h } from "./dom.js";
import { buildGrid, cellName, cellWord, defaultFilter, filterRows, firstProblem, summarise } from "./grid.js";
import { when } from "./when.js";

const MARKS = { pass: "✓", fail: "✕", unknown: "?", skipped: "E" };
const NONE = "–";
const STATE_CLASS = { fail: " cs-fail", unknown: " cs-unknown", skipped: " cs-excepted" };
const FILTERS = /** @type {const} */ ([
  ["all", "All"],
  ["attention", "Needs attention"],
  ["passing", "Passing"],
]);
const EMPTY = { attention: "Nothing is failing or unknown.", passing: "Every repository needs attention." };
const LEGEND = [
  [MARKS.pass, "Pass"],
  [MARKS.fail, "Fail"],
  [MARKS.unknown, "Unknown"],
  [NONE, "Doesn't apply"],
  [MARKS.skipped, "Excepted"],
];
const CHOOSE = "Choose a result to see why it has that state.";

/**
 * @typedef {import("./api.js").Result} Result
 * @typedef {import("./grid.js").Filter} Filter
 * @typedef {{ header: Node[], content: Node[] }} View
 */

/** @param {string | undefined} status */
const markOf = status => MARKS[/** @type {keyof typeof MARKS} */ (status)] ?? NONE;

/** @param {string | undefined} status */
const stateClass = status => STATE_CLASS[/** @type {keyof typeof STATE_CLASS} */ (status)] ?? " cs-na";

/**
 * The Results view: every target against every check, with the chosen result's detail beside it.
 * @param {{ results: Result[] | null }} page
 * @param {{ addException: (target: string, check: string) => void, reviewRecord: (target: string) => void }} actions
 * @param {{ target: string, check: string } | null} [wanted] the result to open on, instead of the first problem
 * @returns {View}
 */
export function resultsView({ results }, { addException, reviewRecord }, wanted = null) {
  if (!results) {
    return {
      header: [],
      content: [panel("results", "Checks", loadError("Couldn't load the results: reload the page to try again."))],
    };
  }
  if (results.length === 0) {
    return {
      header: [],
      content: [panel("results", "Checks", emptyState("No results yet. The first sweep runs within 15 minutes."))],
    };
  }
  const { checks, rows } = buildGrid(results);
  const { repositories, failing, unknown } = summarise(results);
  const side = h("aside", { class: "cs-side", "aria-label": "Selected result", "aria-live": "polite" });
  /** @type {{ button: HTMLButtonElement, row: HTMLElement } | null} */
  let selected = null;

  const placeholder = () => side.replaceChildren(h("p", { class: "muted" }, CHOOSE));

  /**
   * @param {string} target
   * @param {{ id: string, title: string }} check
   * @param {Result | undefined} result
   */
  function describe(target, check, result) {
    const status = result?.status;
    const canExcept = status === "fail" || status === "unknown";
    side.replaceChildren(
      h("h2", { class: "cs-heading" }, `${target}: ${check.title}`),
      h(
        "p",
        null,
        result ? (result.reason ?? "") : `${target} isn't checked for ${check.title}: the check doesn't apply.`,
      ),
      h(
        "dl",
        { class: "cs-kv" },
        fact("State", `${markOf(status)} ${cellWord(status)}`),
        result && fact("Checked", h("time", { datetime: result.checkedAt }, when(result.checkedAt))),
      ),
      ...(result?.waitingOnRecord
        ? [h("p", { class: "attention" }, `This may clear once you accept ${target}'s new record.`)]
        : []),
      ...(result?.fix?.kind === "bootstrap"
        ? [
            h(
              "p",
              null,
              "Bootstrap set this up: re-run its step ",
              h("code", null, result.fix.step),
              ` for ${target} to put it back.`,
            ),
          ]
        : []),
      ...fixActions(target, check.id, result, canExcept),
    );
  }

  /**
   * The buttons for fixing a result through Guardian's own process, with GitHub only as a way out.
   * @param {string} target
   * @param {string} checkId
   * @param {Result | undefined} result
   * @param {boolean} canExcept
   */
  function fixActions(target, checkId, result, canExcept) {
    /** @type {import("./api.js").Fix | null | undefined} */
    const fix = result?.fix === undefined && result?.link ? { kind: "github", link: result.link } : result?.fix;
    const review =
      fix?.kind === "accept-record" || result?.waitingOnRecord
        ? h(
            "button",
            { class: "cs-button cs-small cs-primary", type: "button", onclick: () => reviewRecord(target) },
            "Review and accept",
          )
        : null;
    const link = fix && "link" in fix ? fix.link : null;
    const github = link
      ? h(
          "a",
          { class: "cs-button cs-small", href: link, target: "_blank", rel: "noopener noreferrer" },
          "Open in GitHub",
        )
      : null;
    const except = canExcept
      ? h(
          "button",
          { class: "cs-button cs-small", type: "button", onclick: () => addException(target, checkId) },
          "Add exception",
        )
      : null;
    return review || github || except ? [h("div", { class: "actions" }, review, github, except)] : [];
  }

  /**
   * @param {HTMLButtonElement} button
   * @param {HTMLElement} row
   * @param {string} target
   * @param {{ id: string, title: string }} check
   * @param {Result | undefined} result
   */
  function select(button, row, target, check, result) {
    selected?.button.setAttribute("aria-pressed", "false");
    button.setAttribute("aria-pressed", "true");
    selected = { button, row };
    describe(target, check, result);
  }

  /** @type {Map<string, HTMLElement>} */
  const trs = new Map();
  /** @type {Map<string, HTMLButtonElement>} */
  const buttons = new Map();
  const body = h(
    "tbody",
    null,
    rows.map(row => {
      const tr = h(
        "tr",
        { "data-target": row.target },
        h("th", { scope: "row", class: "cs-truncate", title: row.target }, row.target),
        checks.map(check => {
          const result = row.cells.get(check.id);
          const button = h(
            "button",
            {
              type: "button",
              class: `cs-check${stateClass(result?.status)}`,
              "data-status": result?.status ?? "none",
              "aria-label": cellName(row.target, check.title, result?.status),
              "aria-pressed": "false",
              onclick: () => select(button, tr, row.target, check, result),
            },
            markOf(result?.status),
          );
          buttons.set(`${row.target}/${check.id}`, button);
          return h("td", null, button);
        }),
      );
      trs.set(row.target, tr);
      return tr;
    }),
  );
  const grid = h(
    "table",
    { class: "cs-table check-grid" },
    h(
      "thead",
      null,
      h(
        "tr",
        null,
        h("th", { scope: "col" }, "Repository"),
        checks.map(check => h("th", { scope: "col", title: check.title }, check.short)),
      ),
    ),
    body,
  );
  const none = h("p", { class: "empty panel-body", hidden: true });

  /** @type {Map<Filter, HTMLButtonElement>} */
  const toggles = new Map();
  /** @param {Filter} filter */
  const apply = filter => {
    const shown = new Set(filterRows(rows, filter).map(row => row.target));
    for (const [target, tr] of trs) tr.hidden = !shown.has(target);
    for (const [key, toggle] of toggles) toggle.setAttribute("aria-pressed", String(key === filter));
    none.hidden = shown.size > 0;
    none.textContent = filter === "all" ? "" : EMPTY[filter];
    if (selected?.row.hidden) {
      selected.button.setAttribute("aria-pressed", "false");
      selected = null;
      placeholder();
    }
  };
  for (const [key, label] of FILTERS) {
    toggles.set(key, h("button", { type: "button", "aria-pressed": "false", onclick: () => apply(key) }, label));
  }

  const asked = wanted && results.find(({ target, check }) => target === wanted.target && check === wanted.check);
  const problem = asked || firstProblem(results);
  const initial = asked?.status === "pass" || asked?.status === "skipped" ? "all" : defaultFilter(results);
  apply(initial);
  const first = problem ? buttons.get(`${problem.target}/${problem.check}`) : undefined;
  const firstCheck = problem ? checks.find(check => check.id === problem.check) : undefined;
  if (problem && first && firstCheck)
    select(first, /** @type {HTMLElement} */ (trs.get(problem.target)), problem.target, firstCheck, problem);
  else placeholder();

  return {
    header: [
      h(
        "span",
        { class: "cs-context" },
        `${repositories} ${repositories === 1 ? "repository" : "repositories"} · ${failing} failing · ${unknown} unknown`,
      ),
      h(
        "div",
        { class: "cs-page-actions" },
        h("div", { class: "cs-segmented", role: "group", "aria-label": "Show" }, ...toggles.values()),
      ),
    ],
    content: [
      h("p", { class: "muted" }, ABOUT),
      h(
        "div",
        { class: "cs-split" },
        panel("results", "Checks", [
          h("div", { class: "cs-scroll" }, grid),
          none,
          h(
            "ul",
            { class: "cs-legend", "aria-label": "Key" },
            LEGEND.map(([mark, word]) => h("li", { class: word === "Fail" ? "cs-fail" : null }, `${mark} ${word}`)),
          ),
        ]),
        side,
      ),
    ],
  };
}

const ABOUT =
  "A read-only watch over One Lone Raven's repositories and Cloudflare account. Settings change only here, and every change is announced.";

/**
 * @param {{ events: import("./api.js").SecurityEvent[] | null }} page
 * @returns {Node[]}
 */
export function eventsView({ events }) {
  if (!events) {
    return [panel("events", "Security events", loadError("Couldn't load the events: reload the page to try again."))];
  }
  if (events.length === 0) return [panel("events", "Security events", emptyState("No security events yet."))];
  return [
    panel(
      "events",
      "Security events",
      table(
        "Security events",
        [{ text: "When" }, { text: "Target" }, { text: "Event" }],
        events.map(event =>
          h(
            "tr",
            { "data-event": `${event.target}/${event.at}` },
            h("td", null, h("time", { datetime: event.at }, when(event.at))),
            h("td", null, event.target),
            h("td", { class: "wrap" }, event.detail ?? event.action),
          ),
        ),
      ),
    ),
  ];
}
