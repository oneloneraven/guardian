import { expect, test } from "vitest";
import { linksFor } from "../src/results/links.js";
import { readLink } from "../src/ui/link.js";
import { RESULTS, SETTINGS } from "./fixtures/admin-page.js";

/** @param {object} over */
const result = over =>
  /** @type {import("../src/results/read.js").ResultView} */ ({
    target: "engage",
    check: "deploy-keys",
    title: "Deploy keys",
    status: "fail",
    reason: "Deploy key added",
    link: null,
    checkedAt: "now",
    fix: { kind: "github", link: "https://github.com/x" },
    waitingOnRecord: false,
    ...over,
  });

const page = { settings: SETTINGS, results: RESULTS };
/** @param {string} path */
const open = path => readLink(new URL(path, "https://guardian.example.test").search, page);

test("a changed record, and a check that may clear with it, open the record", () => {
  for (const over of [{ check: "record-accepted", fix: { kind: "accept-record" } }, { waitingOnRecord: true }]) {
    const { fix } = linksFor(result(over));
    expect(fix).toEqual({ kind: "accept-record", path: "/?open=record&target=engage" });
    expect(open(fix?.path ?? "")).toEqual({ view: "repositories", record: "engage" });
  }
});

test("unexpected Apps open the allowed Apps form with each one filled in", () => {
  const { fix } = linksFor(result({ target: "organisation", check: "org-apps", reason: RESULTS[2].reason }));
  expect(fix).toEqual({ kind: "allow-app", path: "/?open=apps&app=new-app&app=other-app" });
  expect(open(fix?.path ?? "")).toEqual({ view: "settings", apps: ["new-app", "other-app"] });
});

test("anything else opens its result, never GitHub, and offers an exception", () => {
  const { fix, exceptionPath } = linksFor(result({}));
  expect(fix).toEqual({ kind: "github", path: "/?open=result&target=engage&check=deploy-keys" });
  expect(open(fix?.path ?? "")).toEqual({ view: "overview", target: "engage", check: "deploy-keys" });
  expect(open(exceptionPath ?? "")).toEqual({ view: "exceptions", target: "engage", check: "deploy-keys" });
});

test("a result with no fix can still be excepted, and a passing one has neither", () => {
  expect(linksFor(result({ status: "unknown", fix: null })).fix).toBeNull();
  expect(linksFor(result({ status: "unknown", fix: null })).exceptionPath).not.toBeNull();
  expect(linksFor(result({ status: "pass", fix: null }))).toEqual({ fix: null, exceptionPath: null });
});

test("an address naming something Guardian doesn't know opens the normal page", () => {
  for (const path of [
    "/",
    "/?open=nope",
    "/?open=result&target=engage&check=nope",
    "/?open=result&target=nope&check=deploy-keys",
    "/?open=record&target=nope",
    "/?open=record",
    "/?open=exception&target=engage&check=nope",
    "/?open=exception&target=%3Cb%3E&check=deploy-keys",
    "/?open=apps&app=evil-app",
    "/?open=apps",
  ]) {
    expect(open(path), path).toBeNull();
  }
});

test("only the Apps Guardian found are filled in", () => {
  expect(open("/?open=apps&app=evil-app&app=new-app")).toEqual({ view: "settings", apps: ["new-app"] });
});
