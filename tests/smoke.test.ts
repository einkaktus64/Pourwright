import { describe, expect, it } from "vitest";
import { APP_NAME } from "../src/constants";

describe("smoke test", () => {
  it("exports the app name", () => {
    expect(APP_NAME).toBe("Pourwright");
  });
});