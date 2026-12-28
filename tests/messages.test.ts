import { describe, expect, it } from "vitest";
import { BROKEN_MESH_MESSAGE } from "../src/worker/messages";

describe("worker messages", () => {
  it("exports the exact broken-mesh message verbatim", () => {
    expect(BROKEN_MESH_MESSAGE).toBe(
      "This model has holes or overlapping surfaces. Repair it in your slicer or a mesh tool, then load it again.",
    );
  });
});
