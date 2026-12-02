import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { $, browser, expect } from "@wdio/globals";
import { api, mockPage, openTab, RECORDS, WAITING, wideResults } from "./fixtures.js";

const WCAG_22_AA = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const PAGES = ["/"];
const TABS = ["overview", "events", "repositories", "exceptions", "tokens", "settings", "audit"];
const axeSource = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");

async function violations() {
  await browser.execute(axeSource);
  const result = await browser.execute(
    tags => window.axe.run(document, { runOnly: { type: "tag", values: tags } }),
    WCAG_22_AA,
  );
  return result.violations.map(v => `${v.id}: ${v.nodes.map(n => n.target.join(" ")).join(", ")}`);
}

const WIDTHS = [
  ["phone", 375, 812],
  ["desktop", 1280, 900],
];

for (const colorScheme of ["light", "dark"]) {
  for (const [width, w, height] of WIDTHS) {
    describe(`${colorScheme} theme at ${width} width @safari`, () => {
      before(async function () {
        if (!browser.isBidi) {
          // Safari speaks classic WebDriver only, which can't emulate a colour scheme or set the viewport.
          if (colorScheme === "dark") this.skip();
          await browser.setWindowSize(Number(w), Number(height));
          return;
        }
        await browser.setViewport({ width: Number(w), height: Number(height) });
        await browser.emulate("colorScheme", colorScheme);
      });

      for (const path of PAGES) {
        it(`${path} has no WCAG 2.2 AA violations`, async () => {
          await browser.url(path);
          await $("#standard").waitForExist();
          expect(await violations()).toEqual([]);
        });
      }

      it("/ with results, events and a record to accept has no WCAG 2.2 AA violations", async function () {
        // Safari's classic WebDriver can't mock requests, so this fixture-driven pass runs in Chrome and Firefox only.
        if (!browser.isBidi) this.skip();
        await mockPage();
        const record = await browser.mock(api("/api/repositories/engage/record"), { method: "get" });
        await record.respond(RECORDS, { statusCode: 200, headers: { "Content-Type": "application/json" } });
        await browser.url("/");
        await $("#results").waitForExist();
        await openTab("repositories");
        const row = $('tr[data-repository="engage"]');
        await row.waitForExist();
        await row.$("button=Show changes").click();
        await row.$("button=Accept this record").waitForClickable();
        await row.$("button=Accept this record").click();
        await expect(row.$(".record-detail")).toHaveText(expect.stringContaining("Accept this record for engage?"));
        expect(await violations()).toEqual([]);
        await browser.mockRestoreAll();
      });

      it("a record waiting for you, and a result whose fix is in Guardian, have no WCAG 2.2 AA violations", async function () {
        if (!browser.isBidi) this.skip();
        await mockPage({ results: WAITING });
        const record = await browser.mock(api("/api/repositories/engage/record"), { method: "get" });
        await record.respond(RECORDS, { statusCode: 200, headers: { "Content-Type": "application/json" } });
        await browser.url("/");
        await $("#results").waitForExist();
        await $('#results button[aria-label="engage, Known secrets only: Fail"]').click();
        await $("#panel-overview .cs-side").$("button=Review and accept").waitForExist();
        expect(await violations()).toEqual([]);
        await openTab("repositories");
        await $('tr[data-repository="engage"] .record-detail').$("button=Accept this record").waitForExist();
        expect(await violations()).toEqual([]);
        await browser.mockRestoreAll();
      });

      it("a wide results grid with a failing result selected has no WCAG 2.2 AA violations", async function () {
        if (!browser.isBidi) this.skip();
        await mockPage({ results: wideResults() });
        await browser.url("/");
        await $("#results").waitForExist();
        await $("#panel-overview .cs-segmented").$("button=All").click();
        expect(await violations()).toEqual([]);
        await browser.mockRestoreAll();
      });

      it("the open menu has no WCAG 2.2 AA violations", async function () {
        if (!browser.isBidi || Number(w) >= 768) this.skip();
        await mockPage();
        await browser.url("/");
        await $("#results").waitForExist();
        await $(".cs-menu").click();
        await $("#nav-audit").waitForDisplayed();
        expect(await violations()).toEqual([]);
        await browser.mockRestoreAll();
      });

      it("every tab, with its dropdowns, has no WCAG 2.2 AA violations", async function () {
        if (!browser.isBidi) this.skip();
        await mockPage();
        await browser.url("/");
        await $("#results").waitForExist();
        for (const tab of TABS) {
          await openTab(tab);
          expect({ tab, violations: await violations() }).toEqual({ tab, violations: [] });
        }
        await browser.mockRestoreAll();
      });
    });
  }
}
