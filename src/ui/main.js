import "@oneloneraven/core-suite-ui/index.css";
import "./style.css";
import { getEvents, getResults, getSettings } from "./api.js";
import { h } from "./dom.js";
import { markSprite } from "./mark.js";
import { renderSettings } from "./settings-page.js";
import { renderShell } from "./shell.js";

const shell = renderShell();
const root = shell.main;
shell.main.append(h("p", { class: "muted", role: "status" }, "Loading…"));
/** @type {HTMLElement} */ (document.getElementById("app")).append(
  h(
    "a",
    {
      class: "skip",
      href: "#main",
      onclick: (/** @type {Event} */ event) => {
        event.preventDefault();
        shell.main.focus();
      },
    },
    "Skip to content",
  ),
  markSprite(),
  shell.root,
);

/**
 * @param {string} [section]
 * @param {string} [message]
 */
async function load(section, message) {
  try {
    const [settings, results, events] = await Promise.all([
      getSettings(),
      getResults().catch(() => null),
      getEvents().catch(() => null),
    ]);
    renderSettings(shell, { settings, results, events, reload: load }, { follow: !section });
    if (section && message) {
      const target = root.querySelector(`#${section}`);
      const status = target?.querySelector(".saved");
      if (status) status.textContent = message;
      /** @type {HTMLElement | null | undefined} */ (target?.querySelector("h2"))?.focus();
    }
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error);
    const status = section ? root.querySelector(`#${section} .saved`) : null;
    if (status) status.textContent = `${message} The page couldn't refresh: ${text}`;
    else root.replaceChildren(h("p", { class: "form-error", role: "alert" }, text));
  }
}

load();
