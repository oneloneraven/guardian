import { expect, test } from "vitest";
import { checkOptions, repositoryOptions, targetOptions } from "../src/ui/choices.js";

const settings = /** @type {any} */ ({
  repositories: [{ name: "guardian" }, { name: "engage" }],
});
const results = [
  { target: "organisation", check: "org-2fa", title: "Organisation two-factor" },
  { target: "engage", check: "visibility", title: "Visibility" },
  { target: "coraxia", check: "visibility", title: "Visibility" },
  { target: "engage", check: "deploy-keys", title: "Deploy keys" },
];

test("an exception's target is the organisation or a repository the page knows, with a prompt first", () => {
  expect(targetOptions(settings, results)).toEqual([
    ["", "Choose a repository or the organisation"],
    ["organisation", "The organisation"],
    ["coraxia", "coraxia"],
    ["engage", "engage"],
    ["guardian", "guardian"],
  ]);
});

test("the targets still list the repositories when the results didn't load", () => {
  expect(targetOptions(settings, null).map(([value]) => value)).toEqual(["", "organisation", "engage", "guardian"]);
});

test("a token's repository is optional, so its first option is none", () => {
  expect(repositoryOptions(settings, results)).toEqual([
    ["", "None"],
    ["coraxia", "coraxia"],
    ["engage", "engage"],
    ["guardian", "guardian"],
  ]);
});

test("the checks are the ids in the results, each once, labelled with its title", () => {
  expect(checkOptions(results)).toEqual([
    ["", "Choose a check"],
    ["deploy-keys", "Deploy keys (deploy-keys)"],
    ["org-2fa", "Organisation two-factor (org-2fa)"],
    ["visibility", "Visibility (visibility)"],
  ]);
});

test("with no results there are no check options, so the field stays free text", () => {
  expect(checkOptions(null)).toBeNull();
  expect(checkOptions([])).toBeNull();
});
