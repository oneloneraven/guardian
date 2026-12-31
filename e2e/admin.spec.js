import { $, $$, browser, expect } from "@wdio/globals";
import {
  api,
  browserName,
  mockPage,
  openTab,
  RECORDS,
  WAITING,
  RESULTS,
  SETTINGS,
  WIDE_CHECKS,
  wideResults,
} from "./fixtures.js";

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
    await $(".cs-switcher-button .cs-mark").waitForExist();
    const display = await browser.execute(() => {
      const sprite = document.querySelector("#mark-g")?.closest("svg");
      return sprite ? getComputedStyle(sprite).display : "missing";
    });
    await expect(display).not.toBe("none");
    await expect(display).not.toBe("missing");
  });

  const switcher = () => $(".cs-switcher-button");
  const menu = () => $('.cs-switcher [role="menu"]');
  const focused = () =>
    browser.execute(
      () =>
        document.activeElement?.querySelector(".cs-switcher-name")?.textContent ?? document.activeElement?.className,
    );

  it("has the G mark, a switcher to Engage, and when Guardian last swept and which standard it checked", async () => {
    await mockPage();
    await browser.url("/");
    await $("#results").waitForExist();
    await expect(switcher()).toHaveText("Guardian");
    await expect(menu()).not.toBeDisplayed();
    await switcher().click();
    const links = await $$('.cs-switcher [role="menuitem"]').map(async link => [
      await link.$(".cs-switcher-name").getText(),
      await link.getAttribute("href"),
    ]);
    expect(links).toEqual([
      ["Engage", SETTINGS.links.engage],
      ["Guardian", "/"],
    ]);
    await expect($(".cs-topbar-status-text")).toHaveText("Swept 27 Nov 2026, 10:15 · Standard v1.18.0");
    await expect($(".cs-topbar-status-short")).not.toBeDisplayed();
  });

  it("opens the switcher from the keyboard, moves with the arrows, and closes on Escape, Tab and an outside click", async () => {
    await mockPage();
    await browser.url("/");
    await $("#results").waitForExist();
    for (const key of ["Enter", "Space", "ArrowDown"]) {
      await browser.execute(el => el.focus(), await switcher());
      await browser.keys(key);
      await expect(menu()).toBeDisplayed();
      await expect(switcher()).toHaveAttribute("aria-expanded", "true");
      expect(await focused()).toBe("Engage");
      await browser.keys("ArrowDown");
      expect(await focused()).toBe("Guardian");
      await browser.keys("ArrowDown");
      expect(await focused()).toBe("Engage");
      await browser.keys("ArrowUp");
      expect(await focused()).toBe("Guardian");
      await browser.keys("Escape");
      await expect(menu()).not.toBeDisplayed();
      await expect(switcher()).toHaveAttribute("aria-expanded", "false");
      expect(await focused()).toBe("cs-switcher-button");
    }
    await switcher().click();
    await browser.keys("Tab");
    await expect(menu()).not.toBeDisplayed();
    await switcher().click();
    await $("#results").click();
    await expect(menu()).not.toBeDisplayed();
  });

  for (const width of [375, 360])
    it(`at ${width}px fits the switcher and the last sweep in the top bar`, async () => {
      await browser.setViewport({ width, height: 812 });
      try {
        await mockPage();
        await browser.url("/");
        await $("#results").waitForExist();
        const short = $(".cs-topbar-status-short");
        await expect(short).toHaveText("Swept 27 Nov 2026, 10:15");
        expect(await browser.execute(el => el.scrollWidth > el.clientWidth, await short)).toBe(false);
        await expect(switcher()).toHaveComputedLabel("Guardian");
        await switcher().click();
        await expect(menu()).toBeDisplayed();
        expect(
          await browser.execute(() => document.documentElement.scrollWidth - document.documentElement.clientWidth),
        ).toBeLessThanOrEqual(0);
      } finally {
        await browser.setViewport({ width: 1280, height: 900 });
      }
    });

  it("leaves Engage out of the switcher when the server doesn't give its address", async () => {
    await mockPage({ settings: { ...SETTINGS, links: { engage: null } } });
    await browser.url("/");
    await $("#results").waitForExist();
    await switcher().click();
    await expect($$('.cs-switcher [role="menuitem"]')).toBeElementsArrayOfSize(1);
  });

  it("says so when nothing has swept and no standard is pinned", async () => {
    await mockPage({ settings: { ...SETTINGS, standard: null }, results: [] });
    await browser.url("/");
    await $("#results").waitForExist();
    await expect($(".cs-topbar-status-text")).toHaveText("Not swept yet · No standard in use");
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
    expect(await titles("overview")).toEqual(["Checks"]);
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
    await expect($("#panel-overview .cs-side")).toHaveText(expect.stringContaining("Deploy key `ci box` added"));
    await openTab("events");
    await expect($("#events table")).toHaveText(expect.stringContaining("`mallory` added deploy key `ci box`"));
    await expect($("#events table")).toHaveText(expect.stringContaining("organisation"));
    await openTab("settings");
    await expect($("#standard .state")).toHaveText("Pinned to v1.18.0.");
    await expect($("#owners-values")).toHaveValue("raven");
    await expect($("#apps-values")).toHaveValue("engage, guardian");
    await openTab("repositories");
    await expect($('tr[data-repository="new-thing"]')).toHaveText(
      expect.stringContaining(
        "Expected visibility not set, so its visibility check is Unknown. Set it with Set visibility below.",
      ),
    );
    await openTab("exceptions");
    await expect($('tr[data-exception="1"]')).toHaveText(expect.stringContaining("Better Stack sends uptime pings"));
    await expect($('tr[data-exception="1"]')).toHaveText(expect.stringContaining("BETTER_STACK_TOKEN"));
    await openTab("tokens");
    await expect($('tr[data-token="abc123"]')).toHaveText(expect.stringContaining("Deploys Engage"));
    await expect($('tr[data-token="abc123"]')).toHaveText(expect.stringContaining("Engage Deploy"));
    await openTab("audit");
    await expect($('tr[data-audit="2"]')).toHaveText(expect.stringContaining("The owner added an exception"));
    await expect($('tr[data-audit="2"]')).toHaveText(expect.stringContaining("Not announced on Discord yet"));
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

  it("collapses the nav to a menu button on a phone, without scrolling the page sideways", async () => {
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

  it("doesn't scroll the page sideways at desktop width either", async () => {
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
    expect(await options("exception-target")).toEqual(["", "organisation", "engage", "guardian", "new-thing"]);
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
    await $("#exception").$("button=Add exception").click();
    await expect($("#exceptions .saved")).toHaveText("Exception added.");
    expect(post.calls).toHaveLength(1);
    expect(post.calls[0].postData).toBe(
      JSON.stringify({ target: "organisation", check: "org-2fa", reason: "Checked by hand" }),
    );
  });

  it("asks for the name a check can allow, and says when an exception turns the whole check off", async () => {
    await mockPage();
    const post = await browser.mock(api("/api/exceptions"), { method: "post" });
    await post.respond({ ok: true }, { statusCode: 201 });
    await browser.url("/#tab=exceptions");
    await $("#exception-target").waitForExist();
    const check = $("#exception-check");
    const match = $("#exception-match");
    const label = $('label[for="exception-match"]');
    await check.selectByAttribute("value", "secrets-known");
    await expect(label).toHaveText("Secret to allow");
    await expect($("#exception-match-hint")).toHaveText("Leave it blank to turn the whole check off.");
    await match.setValue("OLD_TOKEN");
    await check.selectByAttribute("value", "visibility");
    await expect(match).not.toBeDisplayed();
    await expect($("#exception [role=status]")).toHaveText(expect.stringContaining("turns the whole check off"));
    await $("#exception-target").selectByAttribute("value", "engage");
    await $("#exception-reason").setValue("Not needed");
    await $("#exception").$("button=Add exception").click();
    await expect($("#exceptions .saved")).toHaveText("Exception added.");
    expect(post.calls[0].postData).toBe(
      JSON.stringify({ target: "engage", check: "visibility", reason: "Not needed" }),
    );
  });

  it("asks for a target and a check when none is chosen, and sends nothing", async () => {
    await mockPage();
    const post = await browser.mock(api("/api/exceptions"), { method: "post" });
    await post.respond({ ok: true }, { statusCode: 201 });
    await browser.url("/#tab=exceptions");
    await $("#exception-target").waitForExist();
    await $("#exception-reason").setValue("Because");
    await $("#exception").$("button=Add exception").click();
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
    expect(values).toEqual(["", "engage", "guardian", "new-thing"]);
    await expect($("#token-repository")).toHaveValue("");
    await $("#token-tokenId").setValue("def456");
    await $("#token-name").setValue("Guardian Deploy");
    await $("#token-purpose").setValue("Deploys Guardian");
    await $("button=Add token").click();
    await expect($("#tokens .saved")).toHaveText("Token added.");
    expect(post.calls[0].postData).toBe(
      JSON.stringify({ tokenId: "def456", name: "Guardian Deploy", purpose: "Deploys Guardian", changesDns: false }),
    );

    await $("#token-repository").selectByAttribute("value", "engage");
    await $("#token-tokenId").setValue("def456");
    await $("#token-name").setValue("Guardian Deploy");
    await $("#token-purpose").setValue("Deploys Guardian");
    await $("button=Add token").click();
    await browser.waitUntil(async () => post.calls.length === 2);
    expect(post.calls[1].postData).toBe(
      JSON.stringify({
        tokenId: "def456",
        name: "Guardian Deploy",
        purpose: "Deploys Guardian",
        repository: "engage",
        changesDns: false,
      }),
    );
  });

  it("a token can be allowed to change DNS records, and the table says which tokens can", async () => {
    await mockPage();
    const post = await browser.mock(api("/api/tokens"), { method: "post" });
    await post.respond({ ok: true }, { statusCode: 201 });
    await browser.url("/#tab=tokens");
    await expect($('tr[data-token="abc123"] td:nth-of-type(4)')).toHaveText("No");
    await expect($('tr[data-token="acme0"] td:nth-of-type(4)')).toHaveText("Changes them");
    await expect($("#token-changesDns")).toHaveValue("no");
    await $("#token-changesDns").selectByAttribute("value", "yes");
    await $("#token-tokenId").setValue("acme1");
    await $("#token-name").setValue("ACME");
    await $("#token-purpose").setValue("DNS-01 challenges");
    await $("button=Add token").click();
    await expect($("#tokens .saved")).toHaveText("Token added.");
    expect(post.calls[0].postData).toBe(
      JSON.stringify({ tokenId: "acme1", name: "ACME", purpose: "DNS-01 challenges", changesDns: true }),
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
    await $("#exception").$("button=Add exception").click();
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
    await expect($("#pin .cs-error[role=alert]")).toHaveText(reason);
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
    await $("#exception").$("button=Add exception").click();
    await expect($("#exceptions .saved")).toHaveText("Exception added.");
    const row = $(`tr[data-exception]*=${match}`);
    await expect(row).toBeExisting();

    await row.$("button=Remove").click();
    await row.$("button=Remove for good").click();
    await expect($("#exceptions .saved")).toHaveText("Exception removed.");
    await expect($(`tr[data-exception]*=${match}`)).not.toBeExisting();
    await openTab("audit");
    await expect($("#audit table")).toHaveText(expect.stringContaining("The owner removed an exception"));
  });

  it("lists every target against every check, the organisation first, with the repository checks before its own", async () => {
    await mockPage();
    await browser.url("/");
    await $("#results").waitForExist();
    await $("#panel-overview .cs-segmented").$("button=All").click();
    const rows = await $$("#results tbody tr").map(row => row.getAttribute("data-target"));
    expect(rows).toEqual(["organisation", "engage", "guardian"]);
    const heads = await $$("#results thead th").map(head => head.getText());
    expect(heads).toEqual(["Repository", "Keys", "Secrets", "Visibility", "Hooks", "2FA"]);
    const titles = await $$("#results thead th[title]").map(head => head.getAttribute("title"));
    expect(titles).toEqual(["Deploy keys", "Known secrets only", "Visibility", "Webhooks", "Organisation two-factor"]);
  });

  it("names each cell by its target, the full check title and its state", async () => {
    await mockPage();
    await browser.url("/");
    await $("#results").waitForExist();
    await $("#panel-overview .cs-segmented").$("button=All").click();
    for (const name of [
      "engage, Deploy keys: Fail",
      "engage, Visibility: Pass",
      "engage, Webhooks: Excepted",
      "engage, Known secrets only: Pass",
      "organisation, Organisation two-factor: Unknown",
      "guardian, Webhooks: Doesn't apply",
    ]) {
      await expect($(`#results button[aria-label="${name}"]`)).toExist();
    }
    await expect($('#results button[aria-label="engage, Deploy keys: Fail"]')).toHaveElementClass("cs-fail");
    await expect($('#results button[aria-label="organisation, Organisation two-factor: Unknown"]')).toHaveElementClass(
      "cs-unknown",
    );
    await expect($('#results button[aria-label="engage, Webhooks: Excepted"]')).toHaveElementClass("cs-excepted");
    await expect($(`#results button[aria-label="guardian, Webhooks: Doesn't apply"]`)).toHaveElementClass("cs-na");
  });

  it("opens on Needs attention when anything is failing or unknown, and the filters change the rows", async () => {
    await mockPage();
    await browser.url("/");
    await $("#results").waitForExist();
    const shown = () =>
      browser.execute(() =>
        [...document.querySelectorAll("#results tbody tr")].filter(row => !row.hidden).map(row => row.dataset.target),
      );
    await expect($("#panel-overview .cs-segmented").$("button=Needs attention")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(await shown()).toEqual(["organisation", "engage"]);
    await $("#panel-overview .cs-segmented").$("button=Passing").click();
    await expect($("#panel-overview .cs-segmented").$("button=Passing")).toHaveAttribute("aria-pressed", "true");
    await expect($("#panel-overview .cs-segmented").$("button=Needs attention")).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(await shown()).toEqual(["guardian"]);
    await $("#panel-overview .cs-segmented").$("button=All").click();
    expect(await shown()).toEqual(["organisation", "engage", "guardian"]);
    await expect($("#panel-overview .cs-context")).toHaveText("2 repositories · 1 failing · 1 unknown");
  });

  it("opens on All when nothing is failing or unknown", async () => {
    await mockPage({ results: RESULTS.filter(result => result.status === "pass" || result.status === "skipped") });
    await browser.url("/");
    await $("#results").waitForExist();
    await expect($("#panel-overview .cs-segmented").$("button=All")).toHaveAttribute("aria-pressed", "true");
    await expect($("#panel-overview .cs-context")).toHaveText("2 repositories · 0 failing · 0 unknown");
    await expect($("#panel-overview .cs-side")).toHaveText(expect.stringContaining("Choose a result"));
  });

  it("says so when no repository matches the filter", async () => {
    await mockPage({ results: RESULTS.filter(result => result.target === "engage") });
    await browser.url("/");
    await $("#results").waitForExist();
    await $("#panel-overview .cs-segmented").$("button=Passing").click();
    await expect($("#results p.empty")).toHaveText("Every repository needs attention.");
  });

  it("selects the first failing result, and shows its reason, when and the way to fix it", async () => {
    await mockPage();
    await browser.url("/");
    await $("#results").waitForExist();
    const cell = $('#results button[aria-label="engage, Deploy keys: Fail"]');
    await expect(cell).toHaveAttribute("aria-pressed", "true");
    const side = $("#panel-overview .cs-side");
    await expect(side.$("h2")).toHaveText("engage: Deploy keys");
    await expect(side).toHaveText(expect.stringContaining("Deploy key `ci box` added"));
    await expect(side).toHaveText(expect.stringContaining("Fail"));
    await expect(side).toHaveText(expect.stringContaining("27 Nov 2026, 10:15"));
    await expect(side.$("a=Open in GitHub")).toHaveAttribute(
      "href",
      "https://github.com/oneloneraven/engage/settings/keys",
    );
    await expect(side.$("button=Add exception")).toExist();
  });

  it("choosing another result updates the side panel, and a result with no link has no fix link", async () => {
    await mockPage();
    await browser.url("/");
    await $("#results").waitForExist();
    await $('#results button[aria-label="organisation, Organisation two-factor: Unknown"]').click();
    const side = $("#panel-overview .cs-side");
    await expect(side.$("h2")).toHaveText("organisation: Organisation two-factor");
    await expect(side).toHaveText(expect.stringContaining("GitHub didn't show whether two-factor is required"));
    await expect(side).toHaveText(expect.stringContaining("Unknown"));
    await expect(side.$("a=Open in GitHub")).not.toExist();
    await expect($('#results button[aria-label="engage, Deploy keys: Fail"]')).toHaveAttribute("aria-pressed", "false");
    await $("#panel-overview .cs-segmented").$("button=All").click();
    await $('#results button[aria-label="engage, Visibility: Pass"]').click();
    await expect(side).toHaveText(expect.stringContaining("The repository is public"));
    await expect(side.$("button=Add exception")).not.toExist();
    await $(`#results button[aria-label="guardian, Webhooks: Doesn't apply"]`).click();
    await expect(side).toHaveText(expect.stringContaining("doesn't apply"));
  });

  it("Add exception opens Exceptions with the target and check filled in, ready for the reason", async () => {
    await mockPage();
    await browser.url("/");
    await $("#results").waitForExist();
    await $("#panel-overview .cs-side").$("button=Add exception").click();
    await expect($("#nav-exceptions")).toHaveAttribute("aria-current", "page");
    await expect($("#panel-exceptions")).toBeDisplayed();
    await expect($("#exception-target")).toHaveValue("engage");
    await expect($("#exception-check")).toHaveValue("deploy-keys");
    await expect($("#exception-reason")).toBeFocused();
    expect(await browser.getUrl()).toContain("#tab=exceptions");
  });

  it("a 16 by 20 grid scrolls inside its panel, not the page, at desktop width", async () => {
    await mockPage({ results: wideResults() });
    await browser.setViewport({ width: 1280, height: 900 });
    await browser.url("/");
    await $("#results").waitForExist();
    await $("#panel-overview .cs-segmented").$("button=All").click();
    const sizes = await browser.execute(() => {
      const scroller = document.querySelector("#results .cs-scroll");
      return {
        columns: document.querySelectorAll("#results thead th").length,
        rows: document.querySelectorAll("#results tbody tr").length,
        inner: scroller.scrollWidth - scroller.clientWidth,
        page: document.documentElement.scrollWidth - window.innerWidth,
      };
    });
    expect(sizes.columns).toBe(WIDE_CHECKS + 1);
    expect(sizes.rows).toBe(16);
    expect(sizes.inner).toBeGreaterThan(0);
    expect(sizes.page).toBeLessThanOrEqual(0);
  });

  it("shows security events as a table, newest first, with their target and time", async () => {
    await mockPage();
    await browser.url("/#tab=events");
    await $("#events table").waitForExist();
    const rows = await $$("#events tbody tr").map(row => row.getAttribute("data-event"));
    expect(rows).toEqual(["engage/2026-11-27T10:14:00.000Z", "organisation/2026-11-27T09:00:00.000Z"]);
    await expect($(`tr[data-event="engage/2026-11-27T10:14:00.000Z"]`)).toHaveText(
      expect.stringContaining("27 Nov 2026, 10:14"),
    );
  });

  it("keeps every form in a single column no wider than 640px", async () => {
    await mockPage();
    await browser.setViewport({ width: 1280, height: 900 });
    await browser.url("/");
    await $("#results").waitForExist();
    for (const [tab, forms] of [
      ["repositories", ["repository"]],
      ["exceptions", ["exception"]],
      ["tokens", ["token"]],
      ["settings", ["pin", "owners", "apps"]],
    ]) {
      await openTab(tab);
      for (const id of forms) {
        const width = await browser.execute(form => document.getElementById(form).getBoundingClientRect().width, id);
        expect({ id, fits: width > 0 && width <= 640 }).toEqual({ id, fits: true });
      }
    }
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
    const row = $('tr[data-repository="engage"]');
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

  it("a record waiting to be accepted is counted in the navigation, listed first as Needs you, and can be accepted from its row", async () => {
    await mockPage({ results: WAITING });
    const get = await browser.mock(api("/api/repositories/engage/record"), { method: "get" });
    await get.respond(RECORDS, { statusCode: 200, headers: { "Content-Type": "application/json" } });
    await browser.url("/");
    await $("#results").waitForExist();
    await expect($("#nav-repositories .cs-nav-count")).toHaveText(expect.stringContaining("1"));
    await expect($("#nav-repositories .cs-nav-count")).not.toHaveElementClass("cs-danger");
    await openTab("repositories");
    const first = $$("#repositories tbody tr")[0];
    await expect(first).toHaveAttribute("data-repository", "engage");
    await expect(first).toHaveText(expect.stringContaining("Needs you"));
    await expect(first).toHaveText(expect.stringContaining("flags: uptime: false → true"));
    await expect(first.$(".record-detail")).toHaveText(expect.stringContaining("Flags: beta: false → true"));
    const put = await browser.mock(api("/api/repositories/engage/record"), { method: "put" });
    await put.respond({ ok: true }, { statusCode: 200 });
    await first.$("button=Accept this record").click();
    await first.$("button=Accept record").click();
    await expect($("#repositories .saved")).toHaveText("Record accepted for engage.");
    expect(put.calls).toHaveLength(1);
  });

  it("with nothing waiting, Repositories has no count and no row says Needs you", async () => {
    await mockPage();
    await browser.url("/#tab=repositories");
    await $("#repositories").waitForExist();
    await expect($("#nav-repositories .cs-nav-count")).not.toExist();
    await expect($("#repositories")).not.toHaveText(expect.stringContaining("Needs you"));
  });

  it("the record result's fix is Review and accept, which opens its row with the changes shown", async () => {
    await mockPage({ results: WAITING });
    const get = await browser.mock(api("/api/repositories/engage/record"), { method: "get" });
    await get.respond(RECORDS, { statusCode: 200, headers: { "Content-Type": "application/json" } });
    await browser.url("/");
    await $("#results").waitForExist();
    await $('#results button[aria-label="engage, Accepted record: Fail"]').click();
    const side = $("#panel-overview .cs-side");
    await expect(side.$("a=Open in GitHub")).not.toExist();
    await side.$("button=Review and accept").click();
    await $("#panel-repositories").waitForDisplayed();
    await expect($('tr[data-repository="engage"] .record-detail')).toHaveText(
      expect.stringContaining("Flags: beta: false → true"),
    );
  });

  it("a check that may clear once the record is accepted says so, and offers the review", async () => {
    await mockPage({ results: WAITING });
    await browser.url("/");
    await $("#results").waitForExist();
    await $('#results button[aria-label="engage, Known secrets only: Fail"]').click();
    const side = $("#panel-overview .cs-side");
    await expect(side).toHaveText(expect.stringContaining("This may clear once you accept engage's new record."));
    await expect(side.$("button=Review and accept")).toExist();
    await expect(side.$("a=Open in GitHub")).toExist();
  });

  it("a check Bootstrap set up names the step to re-run", async () => {
    await mockPage({ results: WAITING });
    await browser.url("/");
    await $("#results").waitForExist();
    await $('#results button[aria-label="new-thing, Default branch ruleset: Fail"]').click();
    const side = $("#panel-overview .cs-side");
    await expect(side).toHaveText(expect.stringContaining("re-run its step github:core:4 for new-thing"));
    await expect(side.$("button=Review and accept")).not.toExist();
  });

  it("says why the record can't be shown when GitHub can't be read", async () => {
    await mockPage();
    const get = await browser.mock(api("/api/repositories/engage/record"), { method: "get" });
    await get.respond(
      { error: "Couldn't read the record from GitHub: try again in a minute." },
      { statusCode: 502, headers: { "Content-Type": "application/json" } },
    );
    await browser.url("/#tab=repositories");
    const row = $('tr[data-repository="engage"]');
    await row.waitForExist();
    await row.$("button=Show changes").click();
    await expect(row.$(".cs-error")).toHaveText("Couldn't read the record from GitHub: try again in a minute.");
  });
});

describe("an address from Engage", () => {
  const saving = async (path, method) => {
    const mock = await browser.mock(api(path), { method });
    await mock.respond({}, { statusCode: 200, headers: { "Content-Type": "application/json" } });
    return mock;
  };

  it("opens a result, and still does after a reload", async () => {
    await mockPage();
    await browser.url("/?open=result&target=organisation&check=org-2fa");
    for (let load = 0; load < 2; load += 1) {
      const side = $("#panel-overview .cs-side");
      await expect(side).toHaveText(expect.stringContaining("GitHub didn't show whether two-factor is required"));
      await browser.refresh();
    }
  });

  it("opens a new exception with its target and check chosen, and saves nothing", async () => {
    const save = await saving("/api/exceptions", "post");
    await mockPage();
    await browser.url("/?open=exception&target=engage&check=deploy-keys");
    await $("#panel-exceptions").waitForDisplayed();
    await expect($("#exception-target")).toHaveValue("engage");
    await expect($("#exception-check")).toHaveValue("deploy-keys");
    await expect($('label[for="exception-match"]')).toHaveText("Deploy key to allow");
    await expect($("#exception-reason")).toBeFocused();
    expect(save.calls).toHaveLength(0);
  });

  it("opens a record with its changes shown, and accepts nothing", async () => {
    const save = await saving("/api/repositories/engage/record", "put");
    await mockPage({ results: WAITING });
    const get = await browser.mock(api("/api/repositories/engage/record"), { method: "get" });
    await get.respond(RECORDS, { statusCode: 200, headers: { "Content-Type": "application/json" } });
    await browser.url("/?open=record&target=engage");
    await $("#panel-repositories").waitForDisplayed();
    await expect($('tr[data-repository="engage"] .record-detail')).toHaveText(
      expect.stringContaining("Flags: beta: false → true"),
    );
    expect(save.calls).toHaveLength(0);
  });

  it("adds an App to the allowed list for the owner to save, and saves nothing", async () => {
    const save = await saving("/api/apps", "put");
    const found = { ...RESULTS[0], target: "organisation", check: "org-apps", reason: "App `new-app` is installed" };
    await mockPage({ results: [...RESULTS, found] });
    await browser.url("/?open=apps&app=new-app&app=not-installed");
    await $("#panel-settings").waitForDisplayed();
    await expect($("#apps-values")).toHaveValue("engage, guardian, new-app");
    await expect($("#owners-and-apps .saved")).toHaveText(expect.stringContaining("Save Apps to allow it"));
    expect(save.calls).toHaveLength(0);
  });

  it("naming something unknown opens the normal page", async () => {
    await mockPage();
    await browser.url("/?open=exception&target=nope&check=nope");
    await $("#panel-overview").waitForDisplayed();
    await expect($("#nav-overview")).toHaveAttribute("aria-current", "page");
  });

  it("leaves the navigation working", async () => {
    await mockPage();
    await browser.url("/?open=exception&target=engage&check=deploy-keys");
    await $("#panel-exceptions").waitForDisplayed();
    await openTab("audit");
    await browser.refresh();
    await expect($("#panel-audit")).toBeDisplayed();
  });
});
