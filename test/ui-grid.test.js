import { expect, test } from "vitest";
import {
  buildGrid,
  cellName,
  cellWord,
  defaultFilter,
  filterRows,
  firstProblem,
  shortTitle,
  summarise,
} from "../src/ui/grid.js";

const result = (target, check, status, title = check) => ({
  target,
  check,
  title,
  status,
  reason: null,
  link: null,
  checkedAt: "2026-11-27T10:15:00.000Z",
});

const RESULTS = [
  result("engage", "visibility", "pass", "Visibility"),
  result("engage", "deploy-keys", "fail", "Deploy keys"),
  result("engage", "webhooks", "skipped", "Webhooks"),
  result("guardian", "visibility", "pass", "Visibility"),
  result("guardian", "deploy-keys", "unknown", "Deploy keys"),
  result("organisation", "org-2fa", "pass", "Organisation two-factor"),
];

test("the grid has a row per target, the organisation first, and a column per check, repository checks before organisation ones", () => {
  const { rows, checks } = buildGrid(RESULTS);
  expect(rows.map(row => row.target)).toEqual(["organisation", "engage", "guardian"]);
  expect(checks.map(check => check.id)).toEqual(["deploy-keys", "visibility", "webhooks", "org-2fa"]);
});

test("a row has its result for each check it ran, and none where the check doesn't apply", () => {
  const { rows } = buildGrid(RESULTS);
  const engage = rows.find(row => row.target === "engage");
  expect(engage?.cells.get("deploy-keys")?.status).toBe("fail");
  expect(engage?.cells.has("org-2fa")).toBe(false);
});

test("a row needs attention when any of its results fails or is unknown", () => {
  const { rows } = buildGrid(RESULTS);
  expect(rows.map(row => [row.target, row.needsAttention])).toEqual([
    ["organisation", false],
    ["engage", true],
    ["guardian", true],
  ]);
});

test("the filters keep every row, the rows that need attention, or the rows that don't", () => {
  const { rows } = buildGrid(RESULTS);
  const targets = filter => filterRows(rows, filter).map(row => row.target);
  expect(targets("all")).toEqual(["organisation", "engage", "guardian"]);
  expect(targets("attention")).toEqual(["engage", "guardian"]);
  expect(targets("passing")).toEqual(["organisation"]);
});

test("the default filter is Needs attention when anything fails or is unknown, otherwise All", () => {
  expect(defaultFilter(RESULTS)).toBe("attention");
  expect(defaultFilter([result("engage", "visibility", "unknown")])).toBe("attention");
  expect(defaultFilter([result("engage", "visibility", "pass"), result("engage", "webhooks", "skipped")])).toBe("all");
  expect(defaultFilter([])).toBe("all");
});

test("the summary counts repositories, failing results and unknown results, leaving the organisation out of the repositories", () => {
  expect(summarise(RESULTS)).toEqual({ repositories: 2, failing: 1, unknown: 1 });
  expect(summarise([])).toEqual({ repositories: 0, failing: 0, unknown: 0 });
});

test("the first problem is the first failure, then the first unknown", () => {
  expect(firstProblem(RESULTS)?.check).toBe("deploy-keys");
  expect(firstProblem(RESULTS)?.status).toBe("fail");
  expect(firstProblem([result("a", "b", "unknown"), result("a", "c", "pass")])?.check).toBe("b");
  expect(firstProblem([result("a", "b", "pass")])).toBeNull();
});

test("each state has a word, a skipped result is excepted, and no result doesn't apply", () => {
  expect(cellWord("pass")).toBe("Pass");
  expect(cellWord("fail")).toBe("Fail");
  expect(cellWord("unknown")).toBe("Unknown");
  expect(cellWord("skipped")).toBe("Excepted");
  expect(cellWord(undefined)).toBe("Doesn't apply");
});

test("a cell's name carries the target, the full title and the state", () => {
  expect(cellName("engage", "Deploy keys", "fail")).toBe("engage, Deploy keys: Fail");
  expect(cellName("engage", "Organisation two-factor", undefined)).toBe(
    "engage, Organisation two-factor: Doesn't apply",
  );
});

test("a known check has a short column title, and an unknown one keeps a short title or shortens a long one", () => {
  expect(shortTitle("tag-ruleset-enforced", "Release tag ruleset enforced")).toBe("Tags");
  expect(shortTitle("brand-new", "Gate")).toBe("Gate");
  expect(shortTitle("brand-new", "A very long title indeed")).toBe("A very long…");
});
