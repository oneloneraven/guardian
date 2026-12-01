import { h } from "./dom.js";

const PREFIX = "#tab=";

/** @typedef {{ id: string, label: string, content: Node[] }} Tab */

/**
 * @param {string} hash
 * @param {string[]} ids
 * @param {string} fallback
 */
export function tabFromHash(hash, ids, fallback) {
  const id = hash.startsWith(PREFIX) ? hash.slice(PREFIX.length) : "";
  return ids.includes(id) ? id : fallback;
}

/**
 * The tab a key moves to, or null when the key doesn't move between tabs.
 * @param {string[]} ids
 * @param {string} current
 * @param {string} key
 */
export function tabAfterKey(ids, current, key) {
  const index = ids.indexOf(current);
  if (key === "ArrowRight") return ids[(index + 1) % ids.length];
  if (key === "ArrowLeft") return ids[(index - 1 + ids.length) % ids.length];
  if (key === "Home") return ids[0];
  if (key === "End") return ids[ids.length - 1];
  return null;
}

/** @type {AbortController | null} */
let listening = null;

/**
 * A tab list and its panels. The selected tab lives in the URL hash, so reload and the back button keep it.
 * @param {Tab[]} tabs
 * @returns {Node[]}
 */
export function renderTabs(tabs) {
  const ids = tabs.map(tab => tab.id);
  const first = ids[0];
  /** @type {Map<string, { button: HTMLButtonElement, panel: HTMLElement }>} */
  const parts = new Map();
  const select = (/** @type {string} */ id) => {
    for (const [key, { button, panel }] of parts) {
      const selected = key === id;
      button.setAttribute("aria-selected", String(selected));
      button.tabIndex = selected ? 0 : -1;
      panel.hidden = !selected;
    }
  };
  const choose = (/** @type {string} */ id) => {
    select(id);
    if (location.hash !== `${PREFIX}${id}`) location.hash = `${PREFIX}${id}`;
  };
  for (const tab of tabs) {
    const button = h(
      "button",
      {
        type: "button",
        role: "tab",
        id: `tab-${tab.id}`,
        class: "tab",
        "aria-controls": `panel-${tab.id}`,
        onclick: () => choose(tab.id),
        onkeydown: (/** @type {KeyboardEvent} */ event) => {
          const next = tabAfterKey(ids, tab.id, event.key);
          if (next === null) return;
          event.preventDefault();
          choose(next);
          parts.get(next)?.button.focus();
        },
      },
      tab.label,
    );
    const panel = h(
      "div",
      { role: "tabpanel", id: `panel-${tab.id}`, class: "panel", "aria-labelledby": button.id },
      ...tab.content,
    );
    parts.set(tab.id, { button, panel });
  }
  select(tabFromHash(location.hash, ids, first));
  listening?.abort();
  listening = new AbortController();
  window.addEventListener("hashchange", () => select(tabFromHash(location.hash, ids, first)), {
    signal: listening.signal,
  });
  const all = [...parts.values()];
  return [
    h("div", { role: "tablist", class: "tabs", "aria-label": "Guardian" }, ...all.map(part => part.button)),
    ...all.map(part => part.panel),
  ];
}
