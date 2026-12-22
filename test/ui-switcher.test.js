import { describe, expect, test } from "vitest";
import { switcherKey } from "../src/ui/switcher.js";

describe("the switcher button, menu closed", () => {
  test("Arrow Down opens the menu on its first item", () => {
    expect(switcherKey("ArrowDown", { open: false, index: -1, count: 2 })).toEqual({ open: true, focus: 0 });
  });

  test.each(["Enter", " ", "Escape", "ArrowUp", "Tab", "a"])(
    "%j is left to the browser, whose click opens it for Enter and Space",
    key => {
      expect(switcherKey(key, { open: false, index: -1, count: 2 })).toBeNull();
    },
  );
});

describe("the switcher menu, open", () => {
  const at = (/** @type {number} */ index) => ({ open: true, index, count: 3 });

  test("the arrows move between items and wrap at each end", () => {
    expect(switcherKey("ArrowDown", at(0))).toEqual({ focus: 1 });
    expect(switcherKey("ArrowDown", at(2))).toEqual({ focus: 0 });
    expect(switcherKey("ArrowUp", at(1))).toEqual({ focus: 0 });
    expect(switcherKey("ArrowUp", at(0))).toEqual({ focus: 2 });
  });

  test("from the button, the arrows go to the first or last item", () => {
    expect(switcherKey("ArrowDown", at(-1))).toEqual({ focus: 0 });
    expect(switcherKey("ArrowUp", at(-1))).toEqual({ focus: 2 });
  });

  test("Escape closes it and returns focus to the button", () => {
    expect(switcherKey("Escape", at(1))).toEqual({ open: false, button: true });
  });

  test("Tab closes it and carries on from the button", () => {
    expect(switcherKey("Tab", at(1))).toEqual({ open: false, button: true, passThrough: true });
  });

  test("other keys do nothing", () => {
    expect(switcherKey("a", at(1))).toBeNull();
  });
});
