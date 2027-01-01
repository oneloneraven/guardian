import { expect, test } from "vitest";
import { whenShort } from "../src/ui/when.js";

test("the short time is in London's time, in winter and summer", () => {
  expect(whenShort("2026-11-27T10:15:00.000Z")).toBe("2026-11-27 10:15");
  expect(whenShort("2026-07-01T23:05:00")).toBe("2026-07-02 00:05");
});
