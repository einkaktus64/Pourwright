import { describe, expect, it } from "vitest";
import { exportBinaryStl, parseStl } from "../src/stl";
import { createEgg } from "../src/geometry/egg";
import { type NormalizedMesh, normalizeMesh } from "../src/geometry/mesh";

type Vec3 = readonly [number, number, number];
type Tri = readonly [Vec3, Vec3, Vec3, Vec3];

/** Unit normal used for the stored (ignored) normals in fixtures. */
const N: [number, number, number] = [0, 0, 1];

/** A closed 20 mm cube with corners at the origin: 12 triangles, 8 corners. */
function cubeTriangles(): Tri[] {
  const s = 20;
  const v = {
    a: [0, 0, 0],
    b: [s, 0, 0],
    c: [s, s, 0],
    d: [0, s, 0],
    e: [0, 0, s],
    f: [s, 0, s],
    g: [s, s, s],
    h: [0, s, s],
  } as const;
  // Outward-facing winding for a closed cube.
  const quads = [
    [v.a, v.d, v.c, v.b], // bottom, -Z
    [v.e, v.f, v.g, v.h], // top, +Z
    [v.a, v.b, v.f, v.e], // front, -Y
    [v.d, v.h, v.g, v.c], // back, +Y
    [v.a, v.e, v.h, v.d], // left, -X
    [v.b, v.c, v.g, v.f], // right, +X
  ];
  const tris: Tri[] = [];
  for (const [p, q, r, t] of quads) {
    tris.push([N, p, q, r]);
    tris.push([N, p, r, t]);
  }
  return tris;
}

/** Test-only binary STL writer, duplicated from tests/mesh.test.ts on purpose. */
function buildBinaryStl(triangles: ReadonlyArray<Tri>): ArrayBuffer {
  const buffer = new ArrayBuffer(84 + triangles.length * 50);
  const view = new DataView(buffer);
  view.setUint32(80, triangles.length, true);
  let offset = 84;
  for (const [normal, a, b, c] of triangles) {
    for (const vec of [normal, a, b, c]) {
      for (const comp of vec) {
        view.setFloat32(offset, comp, true);
        offset += 4;
      }
    }
    view.setUint16(offset, 0, true);
    offset += 2;
  }
  return buffer;
}

/** Builds a `NormalizedMesh` fixture directly, without `normalizeMesh`. */
function normalMesh(
  vertices: ReadonlyArray<number>,
  triangles: ReadonlyArray<number>,
  normals: ReadonlyArray<number>,
): NormalizedMesh {
  return {
    vertices: Float64Array.from(vertices),
    triangles: Uint32Array.from(triangles),
    normals: Float64Array.from(normals),
    triangleCount: triangles.length / 3,
    degenerateCount: 0,
    bbox: { min: [0, 0, 0], max: [0, 0, 0] },
    dims: { width: 0, depth: 0, height: 0 },
  };
}

function within(actual: number, expected: number, tolerance: number): void {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(tolerance);
}

// Binary STL stores float32, so coordinates round-trip only approximately.
// The spec asks for agreement within 1e-3 mm; never use exact equality.
const TOL = 1e-3;

describe("exportBinaryStl — byte layout", () => {
  it("writes exactly 84 + 50 × triangleCount bytes with a 'Pourwright' header", () => {
    const mesh = normalMesh(
      [-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0],
      [0, 1, 2, 0, 2, 3],
      [0, 0, 1, 0, 0, 1],
    );
    const buffer = exportBinaryStl(mesh);

    expect(buffer.byteLength).toBe(84 + 2 * 50);

    const view = new DataView(buffer);
    const header = new TextDecoder("latin1").decode(
      new Uint8Array(buffer, 0, 80),
    );
    expect(header.startsWith("Pourwright")).toBe(true);
    // Our own output must never be mistaken for ASCII STL.
    expect(header.startsWith("solid")).toBe(false);

    expect(view.getUint32(80, true)).toBe(2);

    // Record 0: normal (0, 0, 1), then vertices (-1,-1,0),(1,-1,0),(1,1,0).
    expect(view.getFloat32(84, true)).toBe(0);
    expect(view.getFloat32(88, true)).toBe(0);
    expect(view.getFloat32(92, true)).toBe(1);
    expect(view.getFloat32(96, true)).toBe(-1);
    expect(view.getFloat32(100, true)).toBe(-1);
    expect(view.getFloat32(104, true)).toBe(0);
    // Record 1, middle vertex: (1, 1, 0).
    expect(view.getFloat32(158, true)).toBe(1);
    expect(view.getFloat32(162, true)).toBe(1);
    expect(view.getFloat32(166, true)).toBe(0);

    // Attribute byte count is zero at the end of every 50-byte record.
    expect(view.getUint16(84 + 0 * 50 + 48, true)).toBe(0);
    expect(view.getUint16(84 + 1 * 50 + 48, true)).toBe(0);
  });
});

describe("exportBinaryStl — cube round trip", () => {
  it("survives export → reparse → normalise: 12 triangles, 8 welded vertices, 20 × 20 × 20 mm", () => {
    const raw = parseStl(buildBinaryStl(cubeTriangles()));
    const mesh = normalizeMesh(raw);
    expect(mesh.triangleCount).toBe(12);
    expect(mesh.vertices.length / 3).toBe(8);

    const exported = exportBinaryStl(mesh);
    const reparsed = parseStl(exported);
    expect(reparsed.format).toBe("binary");
    expect(reparsed.triangleCount).toBe(12);
    expect(reparsed.declaredTriangleCount).toBe(12);

    const again = normalizeMesh(reparsed);
    expect(again.triangleCount).toBe(12);
    expect(again.vertices.length / 3).toBe(8);
    within(again.dims.width, 20, TOL);
    within(again.dims.depth, 20, TOL);
    within(again.dims.height, 20, TOL);
    within(again.bbox.min[0], -10, TOL);
    within(again.bbox.max[0], 10, TOL);
    within(again.bbox.min[1], -10, TOL);
    within(again.bbox.max[1], 10, TOL);
    within(again.bbox.min[2], 0, TOL);
    within(again.bbox.max[2], 20, TOL);
  });
});

describe("exportBinaryStl — egg round trip (M1 exit criterion)", () => {
  it("survives export → reparse → normalise: 2048 triangles, 30 × 22 × 42 mm, centred on X/Y, base at Z = 0", () => {
    const mesh = normalizeMesh(createEgg());
    expect(mesh.triangleCount).toBe(2048);

    const exported = exportBinaryStl(mesh);
    const reparsed = parseStl(exported);
    expect(reparsed.format).toBe("binary");
    expect(reparsed.triangleCount).toBe(2048);

    const again = normalizeMesh(reparsed);
    expect(again.triangleCount).toBe(2048);
    within(again.dims.width, 30, TOL);
    within(again.dims.depth, 22, TOL);
    within(again.dims.height, 42, TOL);
    within(again.bbox.min[0], -30 / 2, TOL);
    within(again.bbox.max[0], 30 / 2, TOL);
    within(again.bbox.min[1], -22 / 2, TOL);
    within(again.bbox.max[1], 22 / 2, TOL);
    within(again.bbox.min[2], 0, TOL);
    within(again.bbox.max[2], 42, TOL);
  });
});

describe("exportBinaryStl — invalid input", () => {
  it("throws a plain Error on a zero-triangle mesh", () => {
    const empty: NormalizedMesh = {
      vertices: new Float64Array(0),
      triangles: new Uint32Array(0),
      normals: new Float64Array(0),
      triangleCount: 0,
      degenerateCount: 0,
      bbox: { min: [0, 0, 0], max: [0, 0, 0] },
      dims: { width: 0, depth: 0, height: 0 },
    };
    expect(() => exportBinaryStl(empty)).toThrow(Error);
    expect(() => exportBinaryStl(empty)).toThrow(/nothing to export/i);
  });

  it("throws a plain Error on a non-finite coordinate and never emits NaN bytes", () => {
    const badVertex: NormalizedMesh = normalMesh(
      [0, 0, 0, 10, 0, 0, 10, Number.NaN, 0, 0, 10, 0],
      [0, 1, 2, 0, 2, 3],
      [0, 0, 1, 0, 0, 1],
    );
    expect(() => exportBinaryStl(badVertex)).toThrow(Error);
    expect(() => exportBinaryStl(badVertex)).toThrow(/non.finite/i);

    const badNormal: NormalizedMesh = normalMesh(
      [0, 0, 0, 10, 0, 0, 10, 10, 0, 0, 10, 0],
      [0, 1, 2, 0, 2, 3],
      [0, 0, Number.POSITIVE_INFINITY, 0, 0, 1],
    );
    expect(() => exportBinaryStl(badNormal)).toThrow(Error);
  });
});
