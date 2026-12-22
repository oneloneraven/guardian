import { expect, test } from "vitest";
import { failingCount, sweepLine, switcherApps } from "../src/ui/shell.js";

const result = (status, checkedAt) => ({ status, checkedAt });

test("the failure count is the results that fail, not the unknown ones", () => {
  expect(failingCount([result("fail"), result("unknown"), result("pass"), result("fail")])).toBe(2);
});

test("no failure count when the results didn't load", () => {
  expect(failingCount(null)).toBe(0);
});

test("the sweep line gives the latest check time and the pinned standard", () => {
  const line = sweepLine([result("pass", "2026-11-27T10:15:00.000Z"), result("fail", "2026-11-27T10:20:00.000Z")], {
    version: "v1.18.0",
  });
  expect(line).toEqual({ at: "2026-11-27T10:20:00.000Z", standard: "v1.18.0" });
});

test("the sweep line says so when nothing has run or nothing is pinned", () => {
  expect(sweepLine([], null)).toEqual({ at: null, standard: null });
  expect(sweepLine(null, { version: null, unknown: "Pinned standard missing" })).toEqual({ at: null, standard: null });
});

test("the switcher offers Engage and Guardian, or Guardian alone when Engage's address isn't set", () => {
  const offered = (/** @type {string | null} */ engage) => switcherApps({ engage }).map(app => [app.name, app.href]);
  expect(offered("https://engage.example")).toEqual([
    ["Engage", "https://engage.example"],
    ["Guardian", "/"],
  ]);
  expect(offered(null)).toEqual([["Guardian", "/"]]);
});
