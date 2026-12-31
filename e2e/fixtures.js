import { $, browser } from "@wdio/globals";

export const SETTINGS = {
  standard: { version: "v1.18.0" },
  owners: ["raven"],
  apps: ["engage", "guardian"],
  alerts: { enabled: false },
  links: { engage: "http://127.0.0.1:4178" },
  repositories: [
    { name: "engage", expectedVisibility: "public", acceptedRecordSha: null },
    { name: "new-thing", expectedVisibility: null, acceptedRecordSha: null },
  ],
  exceptions: [
    {
      id: 1,
      target: "engage",
      check: "secrets-known",
      match: "BETTER_STACK_TOKEN",
      reason: "Better Stack sends uptime pings",
      createdAt: "2026-11-27T10:00:00.000Z",
    },
  ],
  exceptionValues: { "deploy-keys": "Deploy key", "secrets-known": "Secret", webhooks: "Webhook's host" },
  tokens: [
    { tokenId: "abc123", name: "Engage Deploy", purpose: "Deploys Engage", repository: "engage", changesDns: false },
    { tokenId: "acme0", name: "ACME", purpose: "DNS-01 challenges", repository: null, changesDns: true },
  ],
  audit: [
    {
      id: 2,
      actor: "the owner",
      key: "exceptions",
      from: null,
      to: { reason: "x" },
      changedAt: "2026-11-27T10:00:00.000Z",
      notified: false,
    },
  ],
};

export const RESULTS = [
  {
    target: "engage",
    check: "deploy-keys",
    title: "Deploy keys",
    status: "fail",
    reason: "Deploy key `ci box` added",
    link: "https://github.com/oneloneraven/engage/settings/keys",
    checkedAt: "2026-11-27T10:15:00.000Z",
  },
  {
    target: "organisation",
    check: "org-2fa",
    title: "Organisation two-factor",
    status: "unknown",
    reason: "GitHub didn't show whether two-factor is required",
    link: null,
    checkedAt: "2026-11-27T10:15:00.000Z",
  },
  {
    target: "engage",
    check: "webhooks",
    title: "Webhooks",
    status: "skipped",
    reason: "Uptime pings",
    link: null,
    checkedAt: "2026-11-27T10:15:00.000Z",
  },
  {
    target: "engage",
    check: "visibility",
    title: "Visibility",
    status: "pass",
    reason: "The repository is public",
    link: "https://github.com/oneloneraven/engage/settings",
    checkedAt: "2026-11-27T10:15:00.000Z",
  },
  {
    target: "engage",
    check: "secrets-known",
    title: "Known secrets only",
    status: "pass",
    reason: "Every secret is expected",
    link: null,
    checkedAt: "2026-11-27T10:15:00.000Z",
  },
  {
    target: "guardian",
    check: "visibility",
    title: "Visibility",
    status: "pass",
    reason: "The repository is public",
    link: null,
    checkedAt: "2026-11-27T10:15:00.000Z",
  },
  {
    target: "guardian",
    check: "deploy-keys",
    title: "Deploy keys",
    status: "pass",
    reason: "No deploy keys",
    link: null,
    checkedAt: "2026-11-27T10:15:00.000Z",
  },
];

export const WIDE_REPOSITORIES = 16;
export const WIDE_CHECKS = 20;

export const wideResults = () =>
  Array.from({ length: WIDE_REPOSITORIES }, (_, r) =>
    Array.from({ length: WIDE_CHECKS }, (_, c) => ({
      target: `repository-${String(r + 1).padStart(2, "0")}`,
      check: `check-${String(c + 1).padStart(2, "0")}`,
      title: `A rather long title for check ${c + 1}`,
      status: r === 0 && c === 0 ? "fail" : "pass",
      reason: "Reason",
      link: null,
      checkedAt: "2026-11-27T10:15:00.000Z",
    })),
  ).flat();

export const EVENTS = [
  {
    target: "engage",
    action: "deploy_key.created",
    actor: "mallory",
    detail: "`mallory` added deploy key `ci box`",
    at: "2026-11-27T10:14:00.000Z",
  },
  {
    target: "organisation",
    action: "organization.member_invited",
    actor: "raven",
    detail: "`raven` invited an email address",
    at: "2026-11-27T09:00:00.000Z",
  },
];

export const RECORDS = {
  accepted: { sha: "a".repeat(40), modules: ["core", "web-app"], flags: { beta: false }, skipped: { old: "x" } },
  live: {
    sha: "b".repeat(40),
    modules: ["core", "js-toolchain"],
    flags: { beta: true },
    skipped: { production: "later" },
  },
};

/** A repository whose record changed, a check that may clear once it's accepted, and one Bootstrap set up. */
export const WAITING = [
  {
    target: "engage",
    check: "record-accepted",
    title: "Accepted record",
    status: "fail",
    reason: "`.bootstrap/record.json` changed: flags: uptime: false → true",
    link: "https://github.com/oneloneraven/engage/blob/HEAD/.bootstrap/record.json",
    checkedAt: "2026-12-02T20:00:00.000Z",
    fix: { kind: "accept-record" },
    waitingOnRecord: false,
  },
  {
    target: "engage",
    check: "secrets-known",
    title: "Known secrets only",
    status: "fail",
    reason: "Unexpected secret `BETTERSTACK_API_TOKEN` in `repository`",
    link: "https://github.com/oneloneraven/engage/settings/secrets/actions",
    checkedAt: "2026-12-02T20:00:00.000Z",
    fix: { kind: "github", link: "https://github.com/oneloneraven/engage/settings/secrets/actions" },
    waitingOnRecord: true,
  },
  {
    target: "new-thing",
    check: "ruleset",
    title: "Default branch ruleset",
    status: "fail",
    reason: "The ruleset doesn't match",
    link: "https://github.com/oneloneraven/new-thing/settings/rules",
    checkedAt: "2026-12-02T20:00:00.000Z",
    fix: { kind: "bootstrap", step: "github:core:4", link: "https://github.com/oneloneraven/new-thing/settings/rules" },
    waitingOnRecord: false,
  },
];

export const browserName = () => String(browser.capabilities.browserName);
// Chrome does not match a "**/" glob against the path, so mocks name the full URL.
export const api = path => new URL(path, browser.options.baseUrl).href;

const JSON_HEADERS = { "Content-Type": "application/json" };

/**
 * Mocks every read the page makes on load.
 * @param {{ settings?: object, results?: object[], events?: object[] }} [options]
 */
export async function mockPage({ settings = SETTINGS, results = RESULTS, events = EVENTS } = {}) {
  for (const [path, body] of [
    ["/api/settings", settings],
    ["/api/results", { results }],
    ["/api/events", { events }],
  ]) {
    const mock = await browser.mock(api(path), { method: "get" });
    await mock.respond(body, { statusCode: 200, headers: JSON_HEADERS });
  }
}

/** @param {"overview" | "events" | "repositories" | "exceptions" | "tokens" | "settings" | "audit"} id */
export async function openTab(id) {
  const menu = $(".cs-menu");
  if ((await menu.isDisplayed()) && (await menu.getAttribute("aria-expanded")) !== "true") await menu.click();
  await $(`#nav-${id}`).click();
  await $(`#panel-${id}`).waitForDisplayed();
}
