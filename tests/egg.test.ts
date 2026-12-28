import { describe, expect, it } from "vitest";
import { createEgg } from "../src/geometry/egg";
import { normalizeMesh } from "../src/geometry/mesh";

/** The egg this fixture is built to: 30 × 22 × 42 mm (width × depth × height). */
const EGG_WIDTH = 30;
const EGG_DEPTH = 22;
const EGG_HEIGHT = 42;

/** Designed triangle count for latSteps = 33, lonSteps = 32: 2 · 32 · 32 = 2048. */
const EXPECTED_TRIANGLES = 2048;
/** Unique vertices: 2 poles + (33 − 1) · 32 rings = 1026. */
const EXPECTED_VERTICES = 1026;
/** Undirected edges of a closed mesh: 3 · F / 2 = 3072. */
const EXPECTED_EDGES = (3 * EXPECTED_TRIANGLES) / 2;

function undirectedEdgeCounts(mesh: ReturnType<typeof normalizeMesh>) {
  const counts = new Map<string, number>();
  for (let t = 0; t < mesh.triangleCount; t++) {
    const a = mesh.triangles[t * 3];
    const b = mesh.triangles[t * 3 + 1];
    const c = mesh.triangles[t * 3 + 2];
    for (const [x, y] of [
      [a, b],
      [b, c],
      [c, a],
    ]) {
      const key = x < y ? `${x},${y}` : `${y},${x}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  return counts;
}

describe("createEgg — example egg mesh", () => {
  const egg = createEgg();

  it("is deterministic: two calls produce byte-identical output", () => {
    const again = createEgg();
    expect(again.format).toBe(egg.format);
    expect(again.triangleCount).toBe(egg.triangleCount);
    expect(again.vertices.length).toBe(egg.vertices.length);
    expect(Array.from(again.vertices)).toEqual(Array.from(egg.vertices));
  });

  it("has the designed triangle count, within 2,000–5,000", () => {
    expect(egg.triangleCount).toBe(EXPECTED_TRIANGLES);
    expect(egg.triangleCount).toBeGreaterThanOrEqual(2000);
    expect(egg.triangleCount).toBeLessThanOrEqual(5000);
  });
});

describe("createEgg — normalised mesh", () => {
  const mesh = normalizeMesh(createEgg());

  it("welds down to exactly the designed unique vertex count", () => {
    expect(mesh.vertices.length / 3).toBe(EXPECTED_VERTICES);
    for (const idx of mesh.triangles) {
      expect(idx).toBeLessThan(EXPECTED_VERTICES);
    }
  });

  it("is watertight: every undirected edge is shared by exactly 2 triangles", () => {
    const edges = undirectedEdgeCounts(mesh);
    expect(edges.size).toBe(EXPECTED_EDGES);
    for (const count of edges.values()) {
      expect(count).toBe(2);
    }
  });

  it("has consistent outward orientation: each directed edge once, normals point out", () => {
    const directed = new Map<string, number>();
    for (let t = 0; t < mesh.triangleCount; t++) {
      const a = mesh.triangles[t * 3];
      const b = mesh.triangles[t * 3 + 1];
      const c = mesh.triangles[t * 3 + 2];
      for (const [x, y] of [
        [a, b],
        [b, c],
        [c, a],
      ]) {
        const key = `${x},${y}`;
        directed.set(key, (directed.get(key) ?? 0) + 1);
      }
    }
    for (const count of directed.values()) {
      expect(count).toBe(1);
    }

    // Egg is convex and contains its bbox centre, so every outward face
    // normal must have a positive dot with (face centroid − mesh centre).
    const cx = (mesh.bbox.min[0] + mesh.bbox.max[0]) / 2;
    const cy = (mesh.bbox.min[1] + mesh.bbox.max[1]) / 2;
    const cz = (mesh.bbox.min[2] + mesh.bbox.max[2]) / 2;
    for (let t = 0; t < mesh.triangleCount; t++) {
      const i0 = mesh.triangles[t * 3];
      const i1 = mesh.triangles[t * 3 + 1];
      const i2 = mesh.triangles[t * 3 + 2];
      const nx = mesh.normals[t * 3];
      const ny = mesh.normals[t * 3 + 1];
      const nz = mesh.normals[t * 3 + 2];
      const gx =
        (mesh.vertices[i0 * 3] +
          mesh.vertices[i1 * 3] +
          mesh.vertices[i2 * 3]) /
        3;
      const gy =
        (mesh.vertices[i0 * 3 + 1] +
          mesh.vertices[i1 * 3 + 1] +
          mesh.vertices[i2 * 3 + 1]) /
        3;
      const gz =
        (mesh.vertices[i0 * 3 + 2] +
          mesh.vertices[i1 * 3 + 2] +
          mesh.vertices[i2 * 3 + 2]) /
        3;
      expect(nx * (gx - cx) + ny * (gy - cy) + nz * (gz - cz)).toBeGreaterThan(
        0,
      );
    }
  });

  it("has no degenerate (zero-area) triangles, including at the poles", () => {
    expect(mesh.degenerateCount).toBe(0);
    for (let t = 0; t < mesh.triangleCount; t++) {
      const len = Math.hypot(
        mesh.normals[t * 3],
        mesh.normals[t * 3 + 1],
        mesh.normals[t * 3 + 2],
      );
      expect(len).toBeGreaterThan(0);
    }
  });

  it("passes the Euler check: V − E + F = 2 (sphere topology)", () => {
    const v = mesh.vertices.length / 3;
    const e = undirectedEdgeCounts(mesh).size;
    const f = mesh.triangleCount;
    expect(v - e + f).toBe(2);
  });

  it("has dimensions 30 × 22 × 42 mm, centred on X/Y with base at Z = 0", () => {
    expect(mesh.bbox.min[0]).toBeCloseTo(-EGG_WIDTH / 2, 3);
    expect(mesh.bbox.max[0]).toBeCloseTo(EGG_WIDTH / 2, 3);
    expect(mesh.bbox.min[1]).toBeCloseTo(-EGG_DEPTH / 2, 3);
    expect(mesh.bbox.max[1]).toBeCloseTo(EGG_DEPTH / 2, 3);
    expect(mesh.bbox.min[2]).toBeCloseTo(0, 3);
    expect(mesh.bbox.max[2]).toBeCloseTo(EGG_HEIGHT, 3);
    expect(mesh.dims.width).toBeCloseTo(EGG_WIDTH, 3);
    expect(mesh.dims.depth).toBeCloseTo(EGG_DEPTH, 3);
    expect(mesh.dims.height).toBeCloseTo(EGG_HEIGHT, 3);
  });
});
