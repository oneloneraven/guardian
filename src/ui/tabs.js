import { h } from "./dom.js";

const PREFIX = "#tab=";

/** @typedef {{ id: string, label: string, badge?: { count: number, meaning: string, tone?: "danger" | "attention" }, header?: Node[], content: Node[] }} View */

/**
 * @param {string} hash
 * @param {string[]} ids
 * @param {string} fallback
 */
export function tabFromHash(hash, ids, fallback) {
  const id = hash.startsWith(PREFIX) ? hash.slice(PREFIX.length) : "";
  return ids.includes(id) ? id : fallback;
}

/** @type {AbortController | null} */
let listening = null;

/** @type {((id: string) => void) | null} */
let open = null;

/**
 * Opens a view and puts it in the URL, as choosing it from the navigation does.
 * @param {string} id
 */
export const goTo = id => open?.(id);

/**
 * The left navigation's items, and a panel for each view. The selected view lives in the URL hash, so reload and the back button keep it.
 * @param {View[]} views
 * @param {{ nav: HTMLElement, closeMenu: () => void }} shell
 * @param {string} [start] the view to open when the hash doesn't name one
 * @returns {HTMLElement[]} the panels, for the main area
 */
export function renderTabs(views, { nav, closeMenu }, start) {
  const ids = views.map(view => view.id);
  const first = start ?? ids[0];
  /** @type {Map<string, { link: HTMLAnchorElement, panel: HTMLElement }>} */
  const parts = new Map();
  const select = (/** @type {string} */ id) => {
    for (const [key, { link, panel }] of parts) {
      const selected = key === id;
      if (selected) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
      panel.hidden = !selected;
    }
    closeMenu();
  };
  const choose = (/** @type {string} */ id) => {
    select(id);
    if (location.hash !== `${PREFIX}${id}`) location.hash = `${PREFIX}${id}`;
  };
  open = choose;
  for (const view of views) {
    const link = h(
      "a",
      {
        id: `nav-${view.id}`,
        class: "cs-nav-item",
        href: `${PREFIX}${view.id}`,
        onclick: (/** @type {MouseEvent} */ event) => {
          event.preventDefault();
          choose(view.id);
        },
      },
      h("span", { class: "cs-nav-text" }, view.label),
      view.badge && view.badge.count > 0
        ? h(
            "span",
            { class: view.badge.tone === "attention" ? "cs-nav-count" : "cs-nav-count cs-danger" },
            String(view.badge.count),
            h("span", { class: "visually-hidden" }, ` ${view.badge.meaning}`),
          )
        : null,
    );
    const panel = h(
      "div",
      { id: `panel-${view.id}`, class: "view" },
      h("div", { class: "cs-page-header" }, h("h1", { class: "cs-title" }, view.label), ...(view.header ?? [])),
      ...view.content,
    );
    parts.set(view.id, { link, panel });
  }
  select(tabFromHash(location.hash, ids, first));
  listening?.abort();
  listening = new AbortController();
  window.addEventListener("hashchange", () => select(tabFromHash(location.hash, ids, first)), {
    signal: listening.signal,
  });
  const all = [...parts.values()];
  nav.replaceChildren(...all.map(part => part.link), ...nav.querySelectorAll(".nav-tool"));
  return all.map(part => part.panel);
}
