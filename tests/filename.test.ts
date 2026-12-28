import { describe, expect, it } from "vitest";
import { stlFilename } from "../src/filename";

describe("stlFilename", () => {
  it("slugs the example egg name", () => {
    expect(stlFilename("example egg")).toBe("pourwright-example-egg.stl");
  });

  it("strips a trailing .stl extension case-insensitively", () => {
    expect(stlFilename("My Cube (2).STL")).toBe("pourwright-my-cube-2.stl");
    expect(stlFilename("my cube.stl")).toBe("pourwright-my-cube.stl");
    expect(stlFilename("foo.STL")).toBe("pourwright-foo.stl");
  });

  it("falls back to 'model' when the slug is empty", () => {
    expect(stlFilename("")).toBe("pourwright-model.stl");
    expect(stlFilename("!!!")).toBe("pourwright-model.stl");
    expect(stlFilename(".stl")).toBe("pourwright-model.stl");
  });

  it("lowercases and collapses every non-alphanumeric run to a single hyphen", () => {
    expect(stlFilename("Wax Seal v2")).toBe("pourwright-wax-seal-v2.stl");
    expect(stlFilename("Barn\nStar 42")).toBe("pourwright-barn-star-42.stl");
    expect(stlFilename("A__B--C  .  D")).toBe("pourwright-a-b-c-d.stl");
  });

  it("trims leading and trailing hyphens from the slug", () => {
    expect(stlFilename("  padded  ")).toBe("pourwright-padded.stl");
    expect(stlFilename("-dash-")).toBe("pourwright-dash.stl");
  });
});
