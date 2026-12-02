import { expect, test } from "vitest";
import { tabFromHash } from "../src/ui/tabs.js";

const IDS = ["overview", "events", "repositories", "exceptions", "tokens", "settings", "audit"];

test("every view's id in the hash opens that view", () => {
  for (const id of IDS) expect(tabFromHash(`#tab=${id}`, IDS, "overview")).toBe(id);
});

test("a missing or unknown view in the hash falls back to the first", () => {
  expect(tabFromHash("", IDS, "overview")).toBe("overview");
  expect(tabFromHash("#tab=nope", IDS, "overview")).toBe("overview");
  expect(tabFromHash("#tokens", IDS, "overview")).toBe("overview");
});
