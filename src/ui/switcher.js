import { h, icon, mark } from "./dom.js";

const CARET = "m6 9 6 6 6-6";

/**
 * @typedef {{ letter: "e" | "g", name: string, description: string, href: string }} App
 * @typedef {{ open?: boolean, focus?: number, button?: boolean, passThrough?: boolean }} KeyAction
 */

/**
 * What a key does to the switcher, or null to leave it to the browser: Enter and Space reach the button as a click.
 * `button` returns focus to the button, and `passThrough` then lets the browser act on the key from there.
 * @param {string} key
 * @param {{ open: boolean, index: number, count: number }} at `index` is the focused item, or -1 on the button
 * @returns {KeyAction | null}
 */
export function switcherKey(key, { open, index, count }) {
  if (!open) return key === "ArrowDown" ? { open: true, focus: 0 } : null;
  if (key === "ArrowDown") return { focus: (index + 1) % count };
  if (key === "ArrowUp") return { focus: index <= 0 ? count - 1 : index - 1 };
  if (key === "Escape") return { open: false, button: true };
  if (key === "Tab") return { open: false, button: true, passThrough: true };
  return null;
}

/** @param {App} app */
const itemOf = app =>
  h(
    "a",
    {
      class: "cs-switcher-item",
      role: "menuitem",
      tabindex: "-1",
      href: app.href,
    },
    mark(app.letter),
    h(
      "span",
      null,
      h("span", { class: "cs-switcher-name" }, app.name),
      h("span", { class: "cs-switcher-desc" }, app.description),
    ),
  );

/**
 * The top bar's product switcher: a button naming this tool, and a menu of the tools.
 * @param {{ letter: "e" | "g", name: string }} current
 * @returns {{ root: HTMLElement, update: (apps: App[]) => void }}
 */
export function renderSwitcher(current) {
  const caret = icon(CARET);
  caret.setAttribute("width", "12");
  caret.setAttribute("height", "12");
  const button = h(
    "button",
    {
      class: "cs-switcher-button",
      type: "button",
      id: "switcher-button",
      "aria-haspopup": "menu",
      "aria-expanded": "false",
      "aria-controls": "switcher-menu",
    },
    mark(current.letter),
    h("span", { class: "switcher-name" }, current.name),
    caret,
  );
  const menu = h("div", {
    class: "cs-switcher-menu",
    id: "switcher-menu",
    role: "menu",
    "aria-labelledby": button.id,
    hidden: true,
  });
  const root = h("div", { class: "cs-switcher" }, button, menu);
  const entries = () => /** @type {HTMLElement[]} */ ([...menu.querySelectorAll('[role="menuitem"]')]);

  /** @param {boolean} open */
  function setOpen(open) {
    menu.hidden = !open;
    button.setAttribute("aria-expanded", String(open));
  }

  button.addEventListener("click", () => {
    setOpen(Boolean(menu.hidden));
    if (!menu.hidden) entries()[0]?.focus();
  });
  root.addEventListener("keydown", event => {
    const list = entries();
    const action = switcherKey(event.key, {
      open: !menu.hidden,
      index: list.indexOf(/** @type {HTMLElement} */ (document.activeElement)),
      count: list.length,
    });
    if (!action) return;
    if (!action.passThrough) event.preventDefault();
    if (action.open !== undefined) setOpen(action.open);
    if (action.focus !== undefined) list[action.focus]?.focus();
    if (action.button) button.focus();
  });
  menu.addEventListener("click", event => {
    if (!(/** @type {Element} */ (event.target).closest('[role="menuitem"]'))) return;
    setOpen(false);
    button.focus();
  });
  // A null target is left to the outside click: Safari doesn't focus a clicked link, and closing then would lose the click.
  root.addEventListener("focusout", event => {
    const next = /** @type {Node | null} */ (event.relatedTarget);
    if (next && !root.contains(next)) setOpen(false);
  });
  document.addEventListener("pointerdown", event => {
    if (!root.contains(/** @type {Node} */ (event.target))) setOpen(false);
  });

  return { root, update: apps => menu.replaceChildren(...apps.map(itemOf)) };
}
