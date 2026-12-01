import { expect, test } from "vitest";
import { tabAfterKey, tabFromHash } from "../src/ui/tabs.js";

const IDS = ["overview", "repositories", "tokens", "settings", "audit"];

test("the selected tab is read from the hash", () => {
  expect(tabFromHash("#tab=tokens", IDS, "overview")).toBe("tokens");
});

test("a missing or unknown tab in the hash falls back to the first", () => {
  expect(tabFromHash("", IDS, "overview")).toBe("overview");
  expect(tabFromHash("#tab=nope", IDS, "overview")).toBe("overview");
  expect(tabFromHash("#tokens", IDS, "overview")).toBe("overview");
});

test("arrow keys move between tabs and wrap round the ends", () => {
  expect(tabAfterKey(IDS, "overview", "ArrowRight")).toBe("repositories");
  expect(tabAfterKey(IDS, "audit", "ArrowRight")).toBe("overview");
  expect(tabAfterKey(IDS, "tokens", "ArrowLeft")).toBe("repositories");
  expect(tabAfterKey(IDS, "overview", "ArrowLeft")).toBe("audit");
});

test("Home and End jump to the first and last tab", () => {
  expect(tabAfterKey(IDS, "tokens", "Home")).toBe("overview");
  expect(tabAfterKey(IDS, "tokens", "End")).toBe("audit");
});

test("other keys don't move between tabs", () => {
  expect(tabAfterKey(IDS, "tokens", "Enter")).toBeNull();
  expect(tabAfterKey(IDS, "tokens", "ArrowDown")).toBeNull();
});
