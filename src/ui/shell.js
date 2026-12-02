import { h, icon, mark } from "./dom.js";
import { when } from "./when.js";

const MENU_ICON = ["M4 7h16", "M4 12h16", "M4 17h16"];

/** @typedef {{ engage: string | null, coraxia: string | null }} Links */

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
  const suite = h("nav", { class: "cs-suite", "aria-label": "Core Suite", hidden: true });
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
  const root = h(
    "div",
    { class: "cs-app" },
    h(
      "header",
      { class: "cs-topbar" },
      menu,
      h("a", { class: "cs-brand", href: "/" }, mark("g", false), "Guardian"),
      suite,
      end,
    ),
    body,
  );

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
      suite.replaceChildren(
        ...(links.engage ? [h("a", { class: "cs-suite-link", href: links.engage }, mark("e", true), "Engage")] : []),
        ...(links.coraxia ? [h("a", { class: "cs-suite-link", href: links.coraxia }, mark("c", true), "Coraxia")] : []),
      );
      suite.hidden = !links.engage && !links.coraxia;
      end.replaceChildren(
        h(
          "span",
          { class: "cs-context" },
          sweep.at ? ["Swept ", h("time", { datetime: sweep.at }, when(sweep.at))] : "Not swept yet",
          ` · ${sweep.standard ? `Standard ${sweep.standard}` : "No standard in use"}`,
        ),
      );
    },
  };
}
