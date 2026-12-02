import { h } from "./dom.js";

/** @typedef {import("./dom.js").Child} Child */

/**
 * A titled panel. The heading takes focus when a form saves, so it is focusable by script.
 * @param {string} id the panel's id, which its heading names
 * @param {string} title
 * @param {Child | Child[]} body
 * @param {{ meta?: string | null, narrow?: boolean }} [options] `narrow` caps a panel of forms
 */
export const panel = (id, title, body, { meta = null, narrow = false } = {}) =>
  h(
    "section",
    { id, class: narrow ? "cs-panel narrow" : "cs-panel", "aria-labelledby": `${id}-title` },
    h(
      "div",
      { class: "cs-panel-header" },
      h("h2", { class: "cs-heading", id: `${id}-title`, tabindex: "-1" }, title),
      meta && h("span", { class: "cs-panel-meta" }, meta),
    ),
    body,
  );

/**
 * A table that scrolls inside its panel, which a keyboard can scroll too.
 * @param {string} label what the table lists
 * @param {{ text: string, class?: string }[]} columns
 * @param {Child | Child[]} rows
 */
export const table = (label, columns, rows) =>
  h(
    "div",
    { class: "cs-scroll", role: "region", tabindex: "0", "aria-label": label },
    h(
      "table",
      { class: "cs-table" },
      h(
        "thead",
        null,
        h(
          "tr",
          null,
          columns.map(column => h("th", { scope: "col", class: column.class }, column.text)),
        ),
      ),
      h("tbody", null, rows),
    ),
  );

/**
 * What a panel says when there's nothing to list.
 * @param {string} text
 */
export const emptyState = text => h("div", { class: "panel-body" }, h("p", { class: "empty" }, text));

/**
 * What a panel says when it couldn't load.
 * @param {string} text
 */
export const loadError = text => h("div", { class: "panel-body" }, h("p", { class: "cs-error" }, text));

/**
 * A term and its description for a `cs-kv` list.
 * @param {string} label
 * @param {...Child | Child[]} value
 */
export const fact = (label, ...value) => [h("dt", null, label), h("dd", null, ...value)];
