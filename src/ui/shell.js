import { h, icon, mark } from "./dom.js";
import { flock } from "./flock.js";
import { when, whenShort } from "./when.js";

const AWAY_ICON = ["M8 16 16.5 7.5", "M9 7h8v8"];
const MENU_ICON = ["M4 7h16", "M4 12h16", "M4 17h16"];

/** @typedef {{ engage: string | null }} Links */

/**
 * @param {{ status: string }[] | null} results
 * @returns {number}
 */
export const failingCount = results => (results ?? []).filter(result => result.status === "fail").length;

/**
 * When Guardian last swept, and the standard it checked.
 * @param {{ checkedAt: string }[] | null} results
 * @param {import("./api.js").StandardState} standard
 * @returns {{ at: string | null, standard: string | null }}
 */
export function sweepLine(results, standard) {
  const times = (results ?? []).map(result => result.checkedAt);
  const at = times.reduce(
    /** @type {(latest: string | null, time: string) => string | null} */
    (latest, time) => (latest === null || Date.parse(time) > Date.parse(latest) ? time : latest),
    null,
  );
  return { at, standard: standard && !standard.unknown ? standard.version : null };
}

/**
 * Builds the Core Suite shell: the top bar over the left navigation and the main area views render into.
 * @returns {{ root: HTMLElement, nav: HTMLElement, main: HTMLElement, closeMenu: () => void, update: (state: { links: Links, sweep: { at: string | null, standard: string | null } }) => void }}
 */
export function renderShell() {
  const brand = h("span", { class: "cs-brand" }, mark("g"), "Guardian");
  const end = h("div", { class: "cs-topbar-end" });
  const nav = h("nav", { class: "cs-nav", id: "main-nav", "aria-label": "Main" });
  const main = h("main", { class: "cs-main", id: "main", tabindex: "-1" });
  const body = h("div", { class: "cs-body" }, nav, main);

  /** @param {boolean} open */
  const setOpen = open => {
    menu.setAttribute("aria-expanded", String(open));
    body.toggleAttribute("data-nav-open", open);
  };
  const menu = h(
    "button",
    {
      class: "cs-menu",
      type: "button",
      "aria-label": "Menu",
      "aria-expanded": "false",
      "aria-controls": "main-nav",
      onclick: () => setOpen(menu.getAttribute("aria-expanded") !== "true"),
    },
    icon(...MENU_ICON),
  );
  const root = h("div", { class: "cs-app" }, h("header", { class: "cs-topbar" }, flock(), menu, brand, end), body);

  return {
    root,
    nav,
    main,
    closeMenu() {
      if (menu.getAttribute("aria-expanded") !== "true") return;
      setOpen(false);
      menu.focus();
    },
    update({ links, sweep }) {
      const engage =
        links.engage && h("a", { class: "cs-nav-item nav-tool", href: links.engage }, "Engage", icon(...AWAY_ICON));
      nav.replaceChildren(...nav.querySelectorAll(".cs-nav-item:not(.nav-tool)"), ...(engage ? [engage] : []));
      const swept = sweep.at ? `Swept ${when(sweep.at)}` : "Not swept yet";
      end.replaceChildren(
        h(
          "span",
          { class: "cs-topbar-status" },
          h(
            "span",
            { class: "cs-topbar-status-text" },
            sweep.at ? ["Swept ", h("time", { datetime: sweep.at }, when(sweep.at))] : swept,
            ` · ${sweep.standard ? `Standard ${sweep.standard}` : "No standard in use"}`,
          ),
          h(
            "span",
            { class: "cs-topbar-status-short", "aria-hidden": "true" },
            sweep.at ? [h("span", null, "Last sweep:"), h("span", null, whenShort(sweep.at))] : swept,
          ),
        ),
      );
    },
  };
}
