import * as api from "./api.js";
import { checkOptions, repositoryOptions, targetOptions } from "./choices.js";
import { emptyState, panel, table } from "./components.js";
import { h } from "./dom.js";
import { eventsView, resultsView } from "./results-page.js";
import { readLink } from "./link.js";
import { failingCount, sweepLine } from "./shell.js";
import { goTo, renderTabs } from "./tabs.js";
import { checkException, checkPin, checkToken, describeChange, diffRecords, parseNames } from "./validate.js";
import { when } from "./when.js";

/** @typedef {import("./api.js").Settings} Settings */
/** @typedef {{ settings: Settings, results: import("./api.js").Result[] | null, events: import("./api.js").SecurityEvent[] | null, reload: (section: string, message: string) => Promise<void> }} Page */
/** @typedef {{ name: string, label: string, hint?: string, type?: "input" | "textarea" | "select", options?: string[][], value?: string, autocomplete?: string }} FieldSpec */

/**
 * @param {string} formId
 * @param {FieldSpec} spec
 */
function field(formId, { name, label, hint, type = "input", options = [], value = "", autocomplete = "off" }) {
  const id = `${formId}-${name}`;
  const errorId = `${id}-error`;
  const hintId = hint ? `${id}-hint` : null;
  const control =
    type === "select"
      ? h(
          "select",
          { id, name, class: "cs-input" },
          ...options.map(([v, text]) => h("option", { value: v, selected: v === value }, text)),
        )
      : type === "textarea"
        ? h("textarea", { id, name, class: "cs-input", rows: 2, autocomplete, spellcheck: "false" }, value)
        : h("input", { id, name, class: "cs-input", type: "text", value, autocomplete, spellcheck: "false" });
  if (hintId) control.setAttribute("aria-describedby", hintId);
  return h(
    "div",
    { class: "cs-field" },
    h("label", { class: "cs-label", for: id }, label),
    control,
    hint ? h("p", { id: hintId, class: "cs-hint" }, hint) : null,
    h("p", { id: errorId, class: "cs-error", hidden: true }),
  );
}

/**
 * @param {HTMLFormElement} form
 * @param {Record<string, string | undefined>} errors
 */
function showErrors(form, errors) {
  /** @type {HTMLElement | null} */
  let first = null;
  for (const control of form.querySelectorAll("input, select, textarea")) {
    const input = /** @type {HTMLInputElement} */ (control);
    const message = errors[input.name];
    const error = /** @type {HTMLElement} */ (form.querySelector(`#${input.id}-error`));
    const hint = form.querySelector(`#${input.id}-hint`);
    error.textContent = message ?? "";
    error.hidden = !message;
    const describedBy = [hint ? hint.id : null, message ? error.id : null].filter(Boolean).join(" ");
    if (describedBy) input.setAttribute("aria-describedby", describedBy);
    else input.removeAttribute("aria-describedby");
    if (message) {
      input.setAttribute("aria-invalid", "true");
      first ??= input;
    } else {
      input.removeAttribute("aria-invalid");
    }
  }
  first?.focus();
  return first === null;
}

/**
 * A form that checks its fields, sends them, and reloads the page's settings when the change is saved.
 * @param {Page} page
 * @param {{ id: string, section: string, fields: FieldSpec[], submit: string, check: (values: Record<string, string>) => Record<string, string | undefined>, send: (values: Record<string, string>) => Promise<unknown>, saved: string }} options
 */
function settingsForm(page, { id, section, fields, submit, check, send, saved }) {
  const failure = h("p", { class: "cs-error", role: "alert" });
  const button = h("button", { type: "submit", class: "cs-button cs-primary" }, submit);
  const form = h(
    "form",
    {
      id,
      class: "stack",
      novalidate: true,
      onsubmit: async (/** @type {SubmitEvent} */ event) => {
        event.preventDefault();
        failure.textContent = "";
        const data = new FormData(form);
        const values = Object.fromEntries(fields.map(f => [f.name, String(data.get(f.name) ?? "")]));
        if (!showErrors(form, check(values))) return;
        button.disabled = true;
        try {
          await send(values);
          await page.reload(section, saved);
        } catch (error) {
          failure.textContent = error instanceof Error ? error.message : String(error);
          button.disabled = false;
        }
      },
    },
    ...fields.map(spec => field(id, spec)),
    h("div", { class: "actions" }, button),
    failure,
  );
  return form;
}

/**
 * A remove button that asks inline before it removes anything.
 * @param {Page} page
 * @param {{ section: string, label: string, question: string, remove: () => Promise<unknown>, removed: string }} options
 */
function removeControl(page, { section, label, question, remove, removed }) {
  const wrapper = h("div", { class: "remove" });
  const failure = h("p", { class: "cs-error", role: "alert" });
  const ask = () => {
    const keep = h("button", { type: "button", class: "cs-button cs-small", onclick: () => reset(true) }, "Keep it");
    const confirm = h(
      "button",
      {
        type: "button",
        class: "cs-button cs-small cs-destructive",
        onclick: async () => {
          confirm.disabled = true;
          try {
            await remove();
            await page.reload(section, removed);
          } catch (error) {
            failure.textContent = error instanceof Error ? error.message : String(error);
            confirm.disabled = false;
          }
        },
      },
      "Remove for good",
    );
    wrapper.replaceChildren(h("p", null, question), h("div", { class: "actions" }, confirm, keep), failure);
    keep.focus();
  };
  const reset = (/** @type {boolean} */ focus) => {
    const button = h(
      "button",
      { type: "button", class: "cs-button cs-small cs-destructive", "aria-label": label, onclick: ask },
      "Remove",
    );
    wrapper.replaceChildren(button);
    if (focus) button.focus();
  };
  reset(false);
  return wrapper;
}

/** The line a panel's saved or failed change reports to. */
const saved = () => h("p", { class: "saved", role: "status" });

/**
 * A panel of forms, capped at a readable width.
 * @param {string} id
 * @param {string} title
 * @param {...(Node | string | null)} children
 */
const formPanel = (id, title, ...children) =>
  panel(id, title, [saved(), h("div", { class: "panel-body" }, ...children)], { narrow: true });

/**
 * A form below a panel's table.
 * @param {string} title
 * @param {HTMLFormElement} form
 */
const addForm = (title, form) => h("div", { class: "panel-body add" }, h("h3", { class: "cs-heading" }, title), form);

/**
 * A panel of rows with a form to add one.
 * @param {string} id
 * @param {string} title
 * @param {Node} list
 * @param {Node} add
 */
const listPanel = (id, title, list, add) => panel(id, title, [saved(), list, add]);

/** @param {Page} page */
function standardSection(page) {
  const { standard } = page.settings;
  const state = !standard
    ? h("p", { class: "state attention" }, "No standard pinned: every check that needs it is Unknown.")
    : standard.unknown
      ? h("p", { class: "state attention" }, `${standard.version ?? "The pin"} isn't in use: ${standard.unknown}.`)
      : h("p", { class: "state" }, `Pinned to ${standard.version}.`);
  return formPanel(
    "standard",
    "Standard",
    state,
    settingsForm(page, {
      id: "pin",
      section: "standard",
      fields: [
        { name: "version", label: "Bootstrap release", hint: "Its tag, such as v1.18.0." },
        { name: "sha256", label: "SHA-256 of its standard.json" },
      ],
      submit: "Pin this standard",
      check: values => checkPin({ version: values.version, sha256: values.sha256 }),
      send: values => api.pinStandard({ version: values.version.trim(), sha256: values.sha256.trim() }),
      saved: "Standard pinned.",
    }),
  );
}

/** @param {Page} page */
function alertsSection(page) {
  const { enabled } = page.settings.alerts;
  const failure = h("p", { class: "cs-error", role: "alert" });
  const wrapper = h("div", { class: "remove" });
  /**
   * @param {boolean} next
   * @param {HTMLButtonElement} button
   */
  const change = async (next, button) => {
    button.disabled = true;
    failure.textContent = "";
    try {
      await api.putAlerts(next);
      await page.reload("alerts", next ? "Check alerts turned on." : "Check alerts turned off.");
    } catch (error) {
      failure.textContent = error instanceof Error ? error.message : String(error);
      button.disabled = false;
    }
  };
  const ask = () => {
    const keep = h("button", { type: "button", class: "cs-button", onclick: () => reset(true) }, "Keep them on");
    const confirm = h(
      "button",
      { type: "button", class: "cs-button cs-destructive", onclick: () => change(false, confirm) },
      "Turn them off",
    );
    wrapper.replaceChildren(
      h("p", null, "Turn check alerts off? Failures will still be recorded, but nothing will post to Discord."),
      h("div", { class: "actions" }, confirm, keep),
      failure,
    );
    keep.focus();
  };
  const reset = (/** @type {boolean} */ focus) => {
    const button = enabled
      ? h("button", { type: "button", class: "cs-button cs-destructive", onclick: ask }, "Turn check alerts off")
      : h(
          "button",
          { type: "button", class: "cs-button cs-primary", onclick: () => change(true, button) },
          "Turn check alerts on",
        );
    wrapper.replaceChildren(button, failure);
    if (focus) button.focus();
  };
  reset(false);
  return formPanel(
    "alerts",
    "Alerts",
    h(
      "p",
      { class: enabled ? "state" : "state attention" },
      enabled
        ? "Check alerts are on: failures, resolutions and things Guardian can't verify post to Discord."
        : "Check alerts are off. Results are still recorded, and settings changes are always announced.",
    ),
    wrapper,
  );
}

/**
 * @param {Page} page
 * @param {"owners" | "apps"} key
 */
function namesForm(page, key) {
  const label = key === "owners" ? "Owners" : "Apps";
  return settingsForm(page, {
    id: key,
    section: "owners-and-apps",
    fields: [
      {
        name: "values",
        label: key === "owners" ? "Owners' GitHub logins" : "App slugs",
        hint: "Separate them with commas or new lines.",
        type: "textarea",
        value: page.settings[key].join(", "),
      },
    ],
    submit: key === "owners" ? "Save owners" : "Save Apps",
    check: values => {
      const parsed = parseNames(values.values);
      return "error" in parsed ? { values: parsed.error } : {};
    },
    send: values => {
      const parsed = parseNames(values.values);
      return api.putNames(key, "values" in parsed ? parsed.values : []);
    },
    saved: `${label} saved.`,
  });
}

const VISIBILITY = [
  ["public", "Public"],
  ["private", "Private"],
];

const DNS_CHOICES = [
  ["no", "Alert on its DNS changes"],
  ["yes", "Its DNS changes are routine"],
];

/**
 * Loads the live record's changes on demand, and accepts it after an inline confirmation.
 * @param {Page} page
 * @param {string} name
 */
function recordControl(page, name, { open = false } = {}) {
  const wrapper = h("div", { class: "record" });
  const detail = h("div", { class: "record-detail", "aria-live": "polite" });
  const failure = h("p", { class: "cs-error", role: "alert" });
  const show = h(
    "button",
    {
      type: "button",
      class: "cs-button cs-small",
      "aria-label": `Show changes to ${name}'s record`,
      onclick: async () => {
        show.disabled = true;
        failure.textContent = "";
        try {
          const { accepted, live } = await api.getRecord(name);
          present(accepted, live);
        } catch (error) {
          failure.textContent = error instanceof Error ? error.message : String(error);
        }
        show.disabled = false;
      },
    },
    "Show changes",
  );
  /**
   * @param {import("./api.js").RecordView | null} accepted
   * @param {import("./api.js").RecordView | null} live
   */
  const present = (accepted, live) => {
    if (!live) {
      detail.replaceChildren(h("p", null, "There's no record in the repository."));
      return;
    }
    if (accepted && accepted.sha === live.sha) {
      detail.replaceChildren(h("p", null, "The accepted record is up to date."));
      return;
    }
    const diff = diffRecords(accepted, live);
    const accept = h(
      "button",
      { type: "button", class: "cs-button cs-small cs-primary", onclick: () => ask(accepted, live) },
      "Accept this record",
    );
    detail.replaceChildren(
      ...(accepted ? [] : [h("p", { class: "muted" }, "Nothing is accepted yet, so Guardian expects no modules.")]),
      h("p", null, diff.modules),
      h("p", null, diff.flags),
      h("p", null, diff.skipped),
      accept,
    );
  };
  /**
   * @param {import("./api.js").RecordView | null} accepted
   * @param {import("./api.js").RecordView} live
   */
  const ask = (accepted, live) => {
    const confirm = h(
      "button",
      {
        type: "button",
        class: "cs-button cs-small cs-primary",
        onclick: async () => {
          confirm.disabled = true;
          failure.textContent = "";
          try {
            await api.acceptRecord(name, live.sha);
            await page.reload("repositories", `Record accepted for ${name}.`);
          } catch (error) {
            failure.textContent = error instanceof Error ? error.message : String(error);
            confirm.disabled = false;
          }
        },
      },
      "Accept record",
    );
    const cancel = h(
      "button",
      { type: "button", class: "cs-button cs-small", onclick: () => present(accepted, live) },
      "Not yet",
    );
    detail.replaceChildren(
      h("p", null, `Accept this record for ${name}? Guardian will expect the modules and flags it lists.`),
      h("div", { class: "actions" }, confirm, cancel),
    );
    confirm.focus();
  };
  wrapper.replaceChildren(show, detail, failure);
  if (open) queueMicrotask(() => show.click());
  return wrapper;
}

/**
 * Repositories whose record changed in a way that changes what Guardian expects, so the owner must accept it.
 * @param {Page} page
 * @returns {Map<string, string>} each one's reason
 */
export function waitingRecords(page) {
  return new Map(
    (page.results ?? [])
      .filter(result => result.check === "record-accepted" && result.fix?.kind === "accept-record")
      .map(result => [result.target, result.reason ?? ""]),
  );
}

/**
 * Opens a repository's row on Repositories with its record's changes shown, ready to accept.
 * @param {string} name
 */
export function reviewRecord(name) {
  goTo("repositories");
  showRecord(name);
}

/** @param {string} name */
function showRecord(name) {
  const row = document.querySelector(`tr[data-repository="${CSS.escape(name)}"]`);
  if (!row) return;
  row.scrollIntoView({ block: "center" });
  const show = /** @type {HTMLButtonElement | null} */ (row.querySelector(".record > button"));
  if (show && !row.querySelector(".record-detail")?.hasChildNodes()) show.click();
  show?.focus();
}

/** @param {Page} page */
function repositoriesSection(page) {
  const waiting = waitingRecords(page);
  const repositories = [...page.settings.repositories].sort(
    (a, b) => Number(waiting.has(b.name)) - Number(waiting.has(a.name)),
  );
  const list = repositories.length
    ? table(
        "Repositories",
        [{ text: "Repository" }, { text: "Expected visibility" }, { text: "Record" }],
        repositories.map(repository =>
          h(
            "tr",
            { "data-repository": repository.name, class: waiting.has(repository.name) ? "needs-you" : null },
            h(
              "th",
              { scope: "row", class: "name" },
              repository.name,
              waiting.has(repository.name)
                ? h("span", { class: "cs-pill" }, h("span", { class: "cs-dot cs-dot-attention" }), "Needs you")
                : null,
            ),
            h(
              "td",
              { class: repository.expectedVisibility ? "wrap muted" : "wrap attention" },
              repository.expectedVisibility
                ? `Expected to be ${repository.expectedVisibility}.`
                : "Expected visibility not set, so its visibility check is Unknown. Set it with Set visibility below.",
            ),
            h(
              "td",
              { class: "wrap" },
              waiting.has(repository.name) ? h("p", { class: "attention" }, waiting.get(repository.name)) : null,
              recordControl(page, repository.name, { open: waiting.has(repository.name) }),
            ),
          ),
        ),
      )
    : emptyState("No repositories yet. Set one's expected visibility below.");
  return listPanel(
    "repositories",
    "Repositories",
    list,
    addForm(
      "Set visibility",
      settingsForm(page, {
        id: "repository",
        section: "repositories",
        fields: [
          { name: "name", label: "Repository" },
          { name: "visibility", label: "Expected visibility", type: "select", options: VISIBILITY, value: "public" },
        ],
        submit: "Set visibility",
        check: values =>
          /^[A-Za-z0-9._-]{1,100}$/.test(values.name.trim()) ? {} : { name: "Give the repository's name." },
        send: values => api.putRepository(values.name.trim(), /** @type {"public" | "private"} */ (values.visibility)),
        saved: "Expected visibility saved.",
      }),
    ),
  );
}

/** @param {Page} page */
function exceptionsSection(page) {
  const { exceptions } = page.settings;
  const checks = checkOptions(page.results);
  const values = page.settings.exceptionValues;
  const list = exceptions.length
    ? table(
        "Exceptions",
        [
          { text: "Check" },
          { text: "Target" },
          { text: "Allows" },
          { text: "Reason" },
          { text: "Action", class: "cs-actions" },
        ],
        exceptions.map(exception =>
          h(
            "tr",
            { "data-exception": String(exception.id) },
            h("td", null, exception.check),
            h("td", null, exception.target),
            h("td", { class: exception.match ? null : "muted" }, exception.match ?? "Everything: the check is off"),
            h("td", { class: "wrap" }, exception.reason),
            h(
              "td",
              { class: "cs-actions wrap" },
              removeControl(page, {
                section: "exceptions",
                label: `Remove the ${exception.check} exception on ${exception.target}`,
                question: `Remove the ${exception.check} exception on ${exception.target}? The check applies again.`,
                remove: () => api.removeException(exception.id),
                removed: "Exception removed.",
              }),
            ),
          ),
        ),
      )
    : emptyState("No exceptions: every check applies everywhere.");
  const form = settingsForm(page, {
    id: "exception",
    section: "exceptions",
    fields: [
      {
        name: "target",
        label: "Repository, or organisation",
        type: "select",
        options: targetOptions(page.settings, page.results),
      },
      checks
        ? { name: "check", label: "Check", type: "select", options: checks }
        : { name: "check", label: "Check", hint: "Its id, such as secrets-known." },
      { name: "match", label: "Name to allow", hint: "Leave it blank to turn the whole check off." },
      { name: "reason", label: "Reason", type: "textarea" },
    ],
    submit: "Add exception",
    check: values =>
      checkException({ target: values.target, check: values.check, match: values.match, reason: values.reason }),
    send: values =>
      api.addException({
        target: values.target.trim(),
        check: values.check.trim(),
        ...(values.match.trim() && { match: values.match.trim() }),
        reason: values.reason.trim(),
      }),
    saved: "Exception added.",
  });
  const check = /** @type {HTMLInputElement | HTMLSelectElement} */ (form.querySelector("[name=check]"));
  const match = /** @type {HTMLInputElement} */ (form.querySelector("[name=match]"));
  const holder = /** @type {HTMLElement} */ (match.closest(".cs-field"));
  const label = /** @type {HTMLElement} */ (holder.querySelector("label"));
  const whole = h("p", { class: "cs-hint", role: "status" });
  holder.after(whole);
  /** Asks for a name only when the chosen check can allow one, and says when the exception turns the check off. */
  const describe = () => {
    const chosen = check.value.trim();
    const named = values && Object.hasOwn(values, chosen) ? values[chosen] : null;
    const unnamed = chosen !== "" && values !== null && named === null;
    label.textContent = named ? `${named} to allow` : "Name to allow";
    holder.hidden = unnamed;
    if (unnamed) match.value = "";
    whole.textContent = unnamed ? "This turns the whole check off for the repository or organisation chosen." : "";
  };
  for (const event of ["input", "change"]) check.addEventListener(event, describe);
  describe();
  return listPanel("exceptions", "Exceptions", list, addForm("Add an exception", form));
}

/** @param {Page} page */
function tokensSection(page) {
  const { tokens } = page.settings;
  const list = tokens.length
    ? table(
        "Known tokens",
        [
          { text: "Name" },
          { text: "Token id" },
          { text: "Repository" },
          { text: "Purpose" },
          { text: "DNS records" },
          { text: "Action", class: "cs-actions" },
        ],
        tokens.map(token =>
          h(
            "tr",
            { "data-token": token.tokenId },
            h("th", { scope: "row", class: "name" }, token.name),
            h("td", null, token.tokenId),
            h("td", { class: token.repository ? null : "muted" }, token.repository ?? "None"),
            h("td", { class: "wrap" }, token.purpose),
            h("td", { class: token.changesDns ? null : "muted" }, token.changesDns ? "Changes them" : "No"),
            h(
              "td",
              { class: "cs-actions wrap" },
              removeControl(page, {
                section: "tokens",
                label: `Remove the token ${token.name}`,
                question: `Remove ${token.name}? Its actions will alert as unknown.`,
                remove: () => api.removeToken(token.tokenId),
                removed: "Token removed.",
              }),
            ),
          ),
        ),
      )
    : emptyState("No known tokens. Add each one Bootstrap prints when it creates a token.");
  return listPanel(
    "tokens",
    "Known tokens",
    list,
    addForm(
      "Add a token",
      settingsForm(page, {
        id: "token",
        section: "tokens",
        fields: [
          { name: "tokenId", label: "Token id" },
          { name: "name", label: "Name" },
          {
            name: "purpose",
            label: "Purpose",
            type: "textarea",
            hint: "What the token is for, for example “Deploys Guardian”.",
          },
          {
            name: "repository",
            label: "Repository (optional)",
            type: "select",
            options: repositoryOptions(page.settings, page.results),
          },
          {
            name: "changesDns",
            label: "DNS records",
            type: "select",
            hint: "Routine for an infra apply token or an ACME client's DNS-01 challenges. Otherwise each DNS change alerts.",
            options: DNS_CHOICES,
            value: "no",
          },
        ],
        submit: "Add token",
        check: values =>
          checkToken({
            tokenId: values.tokenId,
            name: values.name,
            purpose: values.purpose,
            repository: values.repository,
          }),
        send: values =>
          api.addToken({
            tokenId: values.tokenId.trim(),
            name: values.name.trim(),
            purpose: values.purpose.trim(),
            ...(values.repository.trim() && { repository: values.repository.trim() }),
            changesDns: values.changesDns === "yes",
          }),
        saved: "Token added.",
      }),
    ),
  );
}

/** @param {Page} page */
function auditSection(page) {
  const { audit } = page.settings;
  return panel(
    "audit",
    "Settings audit",
    audit.length
      ? table(
          "Settings audit",
          [{ text: "When" }, { text: "Change" }, { text: "Discord" }],
          audit.map(entry =>
            h(
              "tr",
              { "data-audit": String(entry.id) },
              h("td", null, h("time", { datetime: entry.changedAt }, when(entry.changedAt))),
              h("td", { class: "wrap" }, describeChange(entry)),
              h(
                "td",
                { class: entry.notified ? null : "wrap attention" },
                entry.notified ? "Announced" : "Not announced on Discord yet",
              ),
            ),
          ),
        )
      : emptyState("No changes yet. Every change is listed here and announced on Discord."),
  );
}

/**
 * Chooses the exception's target and check, ready for a reason.
 * @param {string} target
 * @param {string} check
 */
function fillException(target, check) {
  for (const [id, value] of [
    ["exception-target", target],
    ["exception-check", check],
  ]) {
    const control = /** @type {HTMLInputElement | HTMLSelectElement} */ (document.getElementById(id));
    control.value = value;
    control.dispatchEvent(new Event("change"));
  }
}

const focusReason = () => document.getElementById("exception-reason")?.focus();

/**
 * Adds Apps to the list in the form, for the owner to save.
 * @param {string[]} apps
 */
function fillApps(apps) {
  const field = /** @type {HTMLTextAreaElement} */ (document.getElementById("apps-values"));
  const listed = field.value.split(/[\s,]+/).filter(Boolean);
  const added = apps.filter(app => !listed.includes(app));
  field.value = [...listed, ...added].join(", ");
  const status = document.querySelector("#owners-and-apps .saved");
  if (status && added.length > 0)
    status.textContent = `Added ${added.join(", ")} to the list below. Save Apps to allow ${added.length === 1 ? "it" : "them"}.`;
  field.scrollIntoView({ block: "center" });
  field.focus();
}

/** @param {import("./link.js").Link} link */
function followLink(link) {
  if (link.view === "overview") {
    const pressed = document.querySelector('#results .cs-check[aria-pressed="true"]');
    pressed?.scrollIntoView({ block: "center", inline: "center" });
    /** @type {HTMLElement | null} */ (pressed)?.focus();
  } else if (link.view === "repositories") showRecord(link.record);
  else if (link.view === "exceptions") {
    fillException(link.target, link.check);
    focusReason();
  } else fillApps(link.apps);
}

/**
 * @param {ReturnType<typeof import("./shell.js").renderShell>} shell
 * @param {Page} page
 * @param {{ follow?: boolean }} [options] whether to fill in what the address asks for, as on first load
 */
export function renderSettings(shell, page, { follow = false } = {}) {
  shell.update({ links: page.settings.links, sweep: sweepLine(page.results, page.settings.standard) });
  /**
   * Opens Exceptions with the result's target and check chosen, ready for a reason.
   * @param {string} target
   * @param {string} check
   */
  const addException = (target, check) => {
    fillException(target, check);
    goTo("exceptions");
    focusReason();
  };
  const link = readLink(location.search, page);
  const results = resultsView(page, { addException, reviewRecord }, link?.view === "overview" ? link : null);
  shell.main.replaceChildren(
    ...renderTabs(
      [
        {
          id: "overview",
          label: "Results",
          badge: { count: failingCount(page.results), meaning: "failing" },
          header: results.header,
          content: results.content,
        },
        { id: "events", label: "Events", content: eventsView(page) },
        {
          id: "repositories",
          label: "Repositories",
          badge: { count: waitingRecords(page).size, meaning: "waiting for you to accept a record", tone: "attention" },
          content: [repositoriesSection(page)],
        },
        { id: "exceptions", label: "Exceptions", content: [exceptionsSection(page)] },
        { id: "tokens", label: "Tokens", content: [tokensSection(page)] },
        {
          id: "settings",
          label: "Settings",
          content: [
            standardSection(page),
            alertsSection(page),
            formPanel(
              "owners-and-apps",
              "Owners and Apps",
              h("p", { class: "muted" }, "Who may own the organisation, and which Apps may be installed on it."),
              namesForm(page, "owners"),
              namesForm(page, "apps"),
            ),
          ],
        },
        { id: "audit", label: "Audit", content: [auditSection(page)] },
      ],
      shell,
      link?.view,
    ),
  );
  if (follow && link && !location.hash) followLink(link);
}
