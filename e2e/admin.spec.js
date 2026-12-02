import { $, $$, browser, expect } from "@wdio/globals";
import { api, browserName, mockPage, openTab, RECORDS, RESULTS, SETTINGS } from "./fixtures.js";

afterEach(async () => {
  await browser.mockRestoreAll();
  await browser.url("about:blank");
});

const VIEWS = [
  ["overview", "Results"],
  ["events", "Events"],
  ["repositories", "Repositories"],
  ["exceptions", "Exceptions"],
  ["tokens", "Tokens"],
  ["settings", "Settings"],
  ["audit", "Audit"],
];

describe("the shell", () => {
  it("loads the Core Suite styles and favicon", async () => {
    await mockPage();
    await browser.url("/");
    await $("#results").waitForExist();
    await expect(await browser.execute(() => getComputedStyle(document.body).fontFamily)).toContain(
      "Atkinson Hyperlegible Next",
    );
    const icon = await browser.execute(() => document.querySelector('link[rel="icon"]')?.href ?? "");
    await expect(icon.endsWith("/marks/g-32.png")).toBe(true);
    const status = await browser.execute(async url => (await fetch(url)).status, icon);
    await expect(status).toBe(200);
  });

  it("keeps the mark sprite rendered so its fire gradient paints", async () => {
    await mockPage();
    await browser.url("/");
    await $(".cs-brand .cs-mark").waitForExist();
    const display = await browser.execute(() => {
      const sprite = document.querySelector("#mark-g")?.closest("svg");
      return sprite ? getComputedStyle(sprite).display : "missing";
    });
    await expect(display).not.toBe("none");
    await expect(display).not.toBe("missing");
  });

  it("has the G mark, links to Engage and Coraxia, and when Guardian last swept and which standard it checked", async () => {
    await mockPage();
    await browser.url("/");
    await $("#results").waitForExist();
    await expect($(".cs-brand")).toHaveText("Guardian");
    await expect($$(".cs-suite-link .cs-mark-small")).toBeElementsArrayOfSize(2);
    const links = await $$(".cs-suite-link").map(async link => [await link.getText(), await link.getAttribute("href")]);
    expect(links).toEqual([
      ["Engage", SETTINGS.links.engage],
      ["Coraxia", SETTINGS.links.coraxia],
    ]);
    await expect($(".cs-topbar-end")).toHaveText(
      expect.stringMatching(/^Swept 27 Nov 2026, 10:15 · Standard v1\.18\.0$/),
    );
  });

  it("leaves out the tool links the server doesn't give", async () => {
    await mockPage({ settings: { ...SETTINGS, links: { engage: null, coraxia: null } } });
    await browser.url("/");
    await $("#results").waitForExist();
    await expect($$(".cs-suite-link")).toBeElementsArrayOfSize(0);
  });

  it("says so when nothing has swept and no standard is pinned", async () => {
    await mockPage({ settings: { ...SETTINGS, standard: null }, results: [] });
    await browser.url("/");
    await $("#results").waitForExist();
    await expect($(".cs-topbar-end")).toHaveText("Not swept yet · No standard in use");
  });

  it("puts the failure count on Results", async () => {
    await mockPage();
    await browser.url("/");
    await $("#results").waitForExist();
    await expect($("#nav-overview .cs-nav-count")).toHaveElementClass("cs-danger");
    await expect($("#nav-overview .cs-nav-count")).toHaveText(expect.stringContaining("1"));
    await expect($("#nav-overview .cs-nav-count")).toHaveText(expect.stringContaining("failing"));
    await expect($("#nav-events .cs-nav-count")).not.toExist();
  });

  it("leaves the failure count off when nothing is failing", async () => {
    await mockPage({ results: RESULTS.filter(result => result.status !== "fail") });
    await browser.url("/");
    await $("#results").waitForExist();
    await expect($("#nav-overview .cs-nav-count")).not.toExist();
  });
});

describe("admin page", () => {
  it("has a left nav of the views and opens on Results", async () => {
    await mockPage();
    await browser.url("/");
    await $("#results").waitForExist();
    const items = await $$(".cs-nav-item .cs-nav-text").map(item => item.getText());
    expect(items).toEqual(VIEWS.map(([, label]) => label));
    await expect($("#nav-overview")).toHaveAttribute("aria-current", "page");
    await expect($("#nav-tokens")).not.toHaveAttribute("aria-current");
    await expect($("#panel-overview")).toBeDisplayed();
    await expect($("#panel-tokens")).not.toBeDisplayed();
    const titles = panel =>
      browser.execute(id => [...document.querySelectorAll(`#panel-${id} section h2`)].map(h2 => h2.textContent), panel);
    expect(await titles("overview")).toEqual(["Results"]);
    expect(await titles("events")).toEqual(["Security events"]);
    expect(await titles("repositories")).toEqual(["Repositories"]);
    expect(await titles("exceptions")).toEqual(["Exceptions"]);
    expect(await titles("tokens")).toEqual(["Known tokens"]);
    expect(await titles("settings")).toEqual(["Standard", "Alerts", "Owners and Apps"]);
    expect(await titles("audit")).toEqual(["Settings audit"]);
  });

  it("renders every section from the settings, each reachable through its nav item", async () => {
    await mockPage();
    await browser.url("/");
    await $("#results").waitForExist();
    await expect($('li[data-result="engage/deploy-keys"]')).toHaveText(
      expect.stringContaining("Deploy key `ci box` added"),
    );
    await openTab("events");
    await expect($("#events .rows")).toHaveText(expect.stringContaining("`mallory` added deploy key `ci box`"));
    await openTab("settings");
    await expect($("#standard .state")).toHaveText("Pinned to v1.18.0.");
    await expect($("#owners-values")).toHaveValue("raven");
    await expect($("#apps-values")).toHaveValue("engage, guardian");
    await openTab("repositories");
    await expect($('li[data-repository="new-thing"]')).toHaveText(
      expect.stringContaining(
        "Expected visibility not set, so its visibility check is Unknown. Set it with Set visibility below.",
      ),
    );
    await openTab("exceptions");
    await expect($('li[data-exception="1"]')).toHaveText(expect.stringContaining("Better Stack sends uptime pings"));
    await openTab("tokens");
    await expect($('li[data-token="abc123"]')).toHaveText(expect.stringContaining("Deploys Engage"));
    await openTab("audit");
    await expect($('li[data-audit="2"]')).toHaveText(expect.stringContaining("The owner added an exception"));
    await expect($('li[data-audit="2"]')).toHaveText(expect.stringContaining("Not announced on Discord yet"));
  });

  it("every #tab= link opens its view on first load, with its nav item marked current", async () => {
    await mockPage();
    for (const [id, label] of VIEWS) {
      await browser.url("about:blank");
      await browser.url(`/#tab=${id}`);
      await $("#results").waitForExist();
      await expect($(`#nav-${id}`)).toHaveAttribute("aria-current", "page");
      await expect($(`#panel-${id}`)).toBeDisplayed();
      await expect($(`#panel-${id} h1`)).toHaveText(label);
      for (const [other] of VIEWS.filter(([key]) => key !== id)) {
        await expect($(`#nav-${other}`)).not.toHaveAttribute("aria-current");
        await expect($(`#panel-${other}`)).not.toBeDisplayed();
      }
    }
  });

  it("the selected view is in the URL, so reload and back keep it", async () => {
    await mockPage();
    await browser.url("/#tab=tokens");
    await $("#results").waitForExist();
    await expect($("#nav-tokens")).toHaveAttribute("aria-current", "page");
    await expect($("#panel-tokens")).toBeDisplayed();
    await openTab("audit");
    expect(await browser.getUrl()).toContain("#tab=audit");
    await browser.refresh();
    await $("#results").waitForExist();
    await expect($("#nav-audit")).toHaveAttribute("aria-current", "page");
    await browser.back();
    await expect($("#nav-tokens")).toHaveAttribute("aria-current", "page");
    await expect($("#panel-tokens")).toBeDisplayed();
  });

  it("an unknown view in the URL opens Results", async () => {
    await mockPage();
    await browser.url("/#tab=nope");
    await $("#results").waitForExist();
    await expect($("#nav-overview")).toHaveAttribute("aria-current", "page");
  });

  it("the nav items are links, so Tab reaches each and Enter opens one", async () => {
    await mockPage();
    await browser.url("/");
    await $("#results").waitForExist();
    await $("#nav-overview").click();
    await browser.keys("Tab");
    await expect($("#nav-events")).toBeFocused();
    await browser.keys("Enter");
    await expect($("#nav-events")).toHaveAttribute("aria-current", "page");
    await expect($("#panel-events")).toBeDisplayed();
  });

  it("collapses the nav to a menu button on a phone, without scrolling the page sideways", async function () {
    if (!browser.isBidi) this.skip();
    await mockPage();
    await browser.setViewport({ width: 375, height: 812 });
    await browser.url("/");
    await $("#results").waitForExist();
    const overflow = await browser.execute(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    await expect($(".cs-menu")).toBeDisplayed();
    await expect($(".cs-menu")).toHaveAttribute("aria-expanded", "false");
    await expect($("#nav-audit")).not.toBeDisplayed();
    await $(".cs-menu").click();
    await expect($(".cs-menu")).toHaveAttribute("aria-expanded", "true");
    await expect($("#nav-audit")).toBeDisplayedInViewport();
    await $("#nav-audit").click();
    await expect($("#panel-audit")).toBeDisplayed();
    await expect($(".cs-menu")).toHaveAttribute("aria-expanded", "false");
    await expect($("#nav-audit")).not.toBeDisplayed();
    await expect($(".cs-menu")).toBeFocused();
  });

  it("doesn't scroll the page sideways at desktop width either", async function () {
    if (!browser.isBidi) this.skip();
    await mockPage();
    await browser.setViewport({ width: 1280, height: 900 });
    await browser.url("/");
    await $("#results").waitForExist();
    await expect($(".cs-menu")).not.toBeDisplayed();
    await expect($("#nav-audit")).toBeDisplayed();
    const overflow = await browser.execute(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });

  it("the alerts switch shows its state and saves", async () => {
    await mockPage();
    await browser.url("/#tab=settings");
    await $("#alerts").waitForExist();
    await expect($("#alerts .state")).toHaveText(
      "Check alerts are off. Results are still recorded, and settings changes are always announced.",
    );
    const put = await browser.mock(api("/api/alerts"), { method: "put" });
    await put.respond({ ok: true }, { statusCode: 200 });
    await mockPage({ settings: { ...SETTINGS, alerts: { enabled: true } } });
    await $("button=Turn check alerts on").click();
    await expect($("#alerts .saved")).toHaveText("Check alerts turned on.");
    await expect($("#alerts .state")).toHaveText(
      "Check alerts are on: failures, resolutions and things Guardian can't verify post to Discord.",
    );
    await expect($("#nav-settings")).toHaveAttribute("aria-current", "page");
    expect(put.calls).toHaveLength(1);
    expect(put.calls[0].postData).toBe(JSON.stringify({ enabled: true }));

    await $("button=Turn check alerts off").click();
    await expect($("button=Turn them off")).toBeExisting();
    await $("button=Keep them on").click();
    await expect($("button=Turn check alerts off")).toBeExisting();
    expect(put.calls).toHaveLength(1);
  });

  it("says why the pinned standard isn't in use", async () => {
    await mockPage({ settings: { ...SETTINGS, standard: { version: "v1.18.0", unknown: "Pinned standard missing" } } });
    await browser.url("/#tab=settings");
    await $("#standard").waitForExist();
    await expect($("#standard .state")).toHaveText("v1.18.0 isn't in use: Pinned standard missing.");
  });

  it("offers the organisation and the known repositories as an exception's target, and the checks seen as its check", async () => {
    await mockPage();
    await browser.url("/#tab=exceptions");
    await $("#exception-target").waitForExist();
    const options = async id => $$(`#${id} option`).map(option => option.getAttribute("value"));
    expect(await options("exception-target")).toEqual(["", "organisation", "engage", "new-thing"]);
    expect(await options("exception-check")).toEqual([
      "",
      "deploy-keys",
      "org-2fa",
      "secrets-known",
      "visibility",
      "webhooks",
    ]);
    await expect($("#exception-target")).toHaveValue("");
    await expect($("#exception-check")).toHaveValue("");
  });

  it("sends the chosen target and check as the same ids as before", async () => {
    await mockPage();
    const post = await browser.mock(api("/api/exceptions"), { method: "post" });
    await post.respond({ ok: true }, { statusCode: 201 });
    await browser.url("/#tab=exceptions");
    await $("#exception-target").waitForExist();
    await $("#exception-target").selectByAttribute("value", "organisation");
    await $("#exception-check").selectByAttribute("value", "org-2fa");
    await $("#exception-reason").setValue("Checked by hand");
    await $("button=Add exception").click();
    await expect($("#exceptions .saved")).toHaveText("Exception added.");
    expect(post.calls).toHaveLength(1);
    expect(post.calls[0].postData).toBe(
      JSON.stringify({ target: "organisation", check: "org-2fa", reason: "Checked by hand" }),
    );
  });

  it("asks for a target and a check when none is chosen, and sends nothing", async () => {
    await mockPage();
    const post = await browser.mock(api("/api/exceptions"), { method: "post" });
    await post.respond({ ok: true }, { statusCode: 201 });
    await browser.url("/#tab=exceptions");
    await $("#exception-target").waitForExist();
    await $("#exception-reason").setValue("Because");
    await $("button=Add exception").click();
    await expect($("#exception-target-error")).toHaveText("Name the repository, or organisation.");
    await expect($("#exception-check-error")).toHaveText("Name the check, such as visibility.");
    expect(post.calls).toHaveLength(0);
  });

  it("a token's repository is a dropdown that starts on none, and none sends no repository", async () => {
    await mockPage();
    const post = await browser.mock(api("/api/tokens"), { method: "post" });
    await post.respond({ ok: true }, { statusCode: 201 });
    await browser.url("/#tab=tokens");
    await $("#token-repository").waitForExist();
    const values = await $$("#token-repository option").map(option => option.getAttribute("value"));
    expect(values).toEqual(["", "engage", "new-thing"]);
    await expect($("#token-repository")).toHaveValue("");
    await $("#token-tokenId").setValue("def456");
    await $("#token-name").setValue("Guardian Deploy");
    await $("#token-purpose").setValue("Deploys Guardian");
    await $("button=Add token").click();
    await expect($("#tokens .saved")).toHaveText("Token added.");
    expect(post.calls[0].postData).toBe(
      JSON.stringify({ tokenId: "def456", name: "Guardian Deploy", purpose: "Deploys Guardian" }),
    );

    await $("#token-repository").selectByAttribute("value", "engage");
    await $("#token-tokenId").setValue("def456");
    await $("#token-name").setValue("Guardian Deploy");
    await $("#token-purpose").setValue("Deploys Guardian");
    await $("button=Add token").click();
    await browser.waitUntil(async () => post.calls.length === 2);
    expect(post.calls[1].postData).toBe(
      JSON.stringify({ tokenId: "def456", name: "Guardian Deploy", purpose: "Deploys Guardian", repository: "engage" }),
    );
  });

  it("shows the field error for an exception with no reason, and sends nothing", async () => {
    await mockPage();
    const post = await browser.mock(api("/api/exceptions"), { method: "post" });
    await post.respond({ ok: true }, { statusCode: 201 });
    await browser.url("/#tab=exceptions");
    await $("#exception-target").waitForExist();
    await $("#exception-target").selectByAttribute("value", "engage");
    await $("#exception-check").selectByAttribute("value", "visibility");
    await $("button=Add exception").click();
    await expect($("#exception-reason-error")).toHaveText("Give a reason: every exception needs one.");
    await expect($("#exception-reason")).toHaveAttribute("aria-invalid", "true");
    await expect($("#exception-reason")).toBeFocused();
    expect(post.calls).toHaveLength(0);
  });

  it("shows the refusal reason when re-pinning is refused", async () => {
    await mockPage();
    const reason = `Checksum mismatch: expected ${"0".repeat(64)}, got ${"1".repeat(64)}`;
    const post = await browser.mock(api("/api/standard"), { method: "post" });
    await post.respond({ error: reason }, { statusCode: 422 });
    await browser.url("/#tab=settings");
    await $("#pin-version").waitForExist();
    await $("#pin-version").setValue("v1.18.0");
    await $("#pin-sha256").setValue("0".repeat(64));
    await $("button=Pin this standard").click();
    await expect($("#pin .form-error")).toHaveText(reason);
  });

  it("adds and removes an exception against the real API, auditing both", async () => {
    const match = `e2e-${browserName()}`;
    await browser.url("/#tab=exceptions");
    await $("#exception-target").waitForExist();
    await browser.execute(async leftover => {
      const { exceptions } = await (await fetch("/api/settings")).json();
      for (const exception of exceptions.filter(e => e.match === leftover)) {
        await fetch(`/api/exceptions/${exception.id}`, { method: "DELETE" });
      }
    }, match);
    await browser.refresh();
    await $("#exception-target").waitForExist();
    await $("#exception-target").selectByAttribute("value", "organisation");
    const check = $("#exception-check");
    if ((await check.getTagName()) === "select") await check.selectByIndex(1);
    else await check.setValue("visibility");
    await $("#exception-match").setValue(match);
    await $("#exception-reason").setValue("Checked by the e2e suite");
    await $("button=Add exception").click();
    await expect($("#exceptions .saved")).toHaveText("Exception added.");
    const row = $(`li[data-exception]*=${match}`);
    await expect(row).toBeExisting();

    await row.$("button=Remove").click();
    await row.$("button=Remove for good").click();
    await expect($("#exceptions .saved")).toHaveText("Exception removed.");
    await expect($(`li[data-exception]*=${match}`)).not.toBeExisting();
    await openTab("audit");
    await expect($("#audit .rows")).toHaveText(expect.stringContaining("The owner removed an exception"));
  });

  it("results show failures first, then unknowns, then a count of passes per target", async () => {
    await mockPage();
    await browser.url("/");
    await $("#results").waitForExist();
    const rows = await $$("#results li[data-result]").map(row => row.getAttribute("data-result"));
    expect(rows).toEqual(["engage/deploy-keys", "organisation/org-2fa"]);
    await expect($('li[data-result="engage/deploy-keys"]')).toHaveText(expect.stringContaining("Failed"));
    await expect($('li[data-result="organisation/org-2fa"]')).toHaveText(expect.stringContaining("Unknown"));
    await expect($('li[data-result="engage/deploy-keys"] a')).toHaveAttribute(
      "href",
      "https://github.com/oneloneraven/engage/settings/keys",
    );
    await expect($('#results li[data-target="engage"]')).toHaveText("engage: 2 checks pass, 1 skipped");
  });

  it("shows the empty states for results and events", async () => {
    await mockPage({ results: [], events: [] });
    await browser.url("/");
    await $("#results").waitForExist();
    await expect($("#results .empty")).toHaveText("No results yet. The first sweep runs within 15 minutes.");
    await openTab("events");
    await expect($("#events .empty")).toHaveText("No security events yet.");
  });

  it("keeps the check as free text when there are no results to pick from", async () => {
    await mockPage({ results: [] });
    await browser.url("/#tab=exceptions");
    await $("#exception-check").waitForExist();
    expect(await $("#exception-check").getTagName()).toBe("input");
  });

  it("the record diff shows modules added and removed, and Accept saves", async () => {
    await mockPage();
    const get = await browser.mock(api("/api/repositories/engage/record"), { method: "get" });
    await get.respond(RECORDS, { statusCode: 200, headers: { "Content-Type": "application/json" } });
    await browser.url("/#tab=repositories");
    const row = $('li[data-repository="engage"]');
    await row.waitForExist();
    await row.$("button=Show changes").click();
    await expect(row.$(".record-detail")).toHaveText(expect.stringContaining("Modules: +js-toolchain −web-app"));
    await expect(row.$(".record-detail")).toHaveText(expect.stringContaining("Flags: beta: false → true"));
    await expect(row.$(".record-detail")).toHaveText(expect.stringContaining("Skipped steps: +production −old"));
    const put = await browser.mock(api("/api/repositories/engage/record"), { method: "put" });
    await put.respond({ ok: true }, { statusCode: 200 });
    await row.$("button=Accept this record").click();
    await expect(row.$(".record-detail")).toHaveText(expect.stringContaining("Accept this record for engage?"));
    expect(put.calls).toHaveLength(0);
    await row.$("button=Accept record").click();
    await expect($("#repositories .saved")).toHaveText("Record accepted for engage.");
    expect(put.calls).toHaveLength(1);
    expect(put.calls[0].postData).toBe(JSON.stringify({ sha: RECORDS.live.sha }));
  });

  it("says why the record can't be shown when GitHub can't be read", async () => {
    await mockPage();
    const get = await browser.mock(api("/api/repositories/engage/record"), { method: "get" });
    await get.respond(
      { error: "Couldn't read the record from GitHub: try again in a minute." },
      { statusCode: 502, headers: { "Content-Type": "application/json" } },
    );
    await browser.url("/#tab=repositories");
    const row = $('li[data-repository="engage"]');
    await row.waitForExist();
    await row.$("button=Show changes").click();
    await expect(row.$(".form-error")).toHaveText("Couldn't read the record from GitHub: try again in a minute.");
  });
});
