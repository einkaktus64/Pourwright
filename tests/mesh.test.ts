import { describe, expect, it } from "vitest";
import { MERGE_TOLERANCE_MM, normalizeMesh } from "../src/geometry/mesh";
import { parseStl } from "../src/stl";

/** A 3D point and one triangle as [normal, v0, v1, v2]. */
type Vec3 = readonly [number, number, number];
type Tri = readonly [Vec3, Vec3, Vec3, Vec3];

/**
 * Test-only helper: builds a binary STL ArrayBuffer from raw triangle data.
 * Duplicated with tests/stl.test.ts on purpose — the two files must stay
 * independently runnable and no shared test-utility file is in scope.
 */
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

/** Unit normal helper for the stored (ignored) normals in fixtures. */
const N: [number, number, number] = [0, 0, 1];

/** A closed 20 mm cube with corners at the origin: 12 triangles, 8 corners. */
function cubeTriangles(): Array<
  [
    [number, number, number],
    [number, number, number],
    [number, number, number],
    [number, number, number],
  ]
> {
  const s = 20;
  const v = {
    a: [0, 0, 0] as [number, number, number],
    b: [s, 0, 0] as [number, number, number],
    c: [s, s, 0] as [number, number, number],
    d: [0, s, 0] as [number, number, number],
    e: [0, 0, s] as [number, number, number],
    f: [s, 0, s] as [number, number, number],
    g: [s, s, s] as [number, number, number],
    h: [0, s, s] as [number, number, number],
  };
  // Outward-facing winding for a closed cube.
  const quads = [
    [v.a, v.d, v.c, v.b], // bottom, -Z
    [v.e, v.f, v.g, v.h], // top, +Z
    [v.a, v.b, v.f, v.e], // front, -Y
    [v.d, v.h, v.g, v.c], // back, +Y
    [v.a, v.e, v.h, v.d], // left, -X
    [v.b, v.c, v.g, v.f], // right, +X
  ];
  const tris: Array<
    [
      [number, number, number],
      [number, number, number],
      [number, number, number],
      [number, number, number],
    ]
  > = [];
  for (const [p, q, r, t] of quads) {
    tris.push([N, p, q, r]);
    tris.push([N, p, r, t]);
  }
  return tris;
}

describe("MERGE_TOLERANCE_MM", () => {
  it("is the documented 1e-4 mm (0.1 µm) weld tolerance", () => {
    expect(MERGE_TOLERANCE_MM).toBe(1e-4);
  });
});

describe("normalizeMesh — vertex merging", () => {
  it("welds a closed cube down to exactly 8 unique vertices", () => {
    const raw = parseStl(buildBinaryStl(cubeTriangles()));
    const mesh = normalizeMesh(raw);
    expect(raw.triangleCount).toBe(12);
    expect(mesh.triangleCount).toBe(12);
    // 12 triangles × 3 vertices = 36 raw positions, but a closed cube only
    // has 8 corners — welding must bring it exactly down to 8.
    expect(mesh.vertices.length / 3).toBe(8);
    expect(mesh.triangles.length).toBe(12 * 3);
    // Every index refers to a real vertex.
    for (const idx of mesh.triangles) {
      expect(idx).toBeLessThan(8);
    }
  });

  it("welds vertices that differ only by sub-tolerance noise at a large offset", () => {
    // Coordinates at ~100 mm from the origin, with a shared corner that
    // differs by 4e-5 mm — below the 1e-4 mm weld tolerance. (The perturbation
    // must stay above float32 resolution at this magnitude to survive the
    // binary STL round trip, hence 4e-5 rather than 1e-9.)
    const off = 100;
    const eps = 4e-5;
    const raw = parseStl(
      buildBinaryStl([
        [N, [off, off, 0], [off + 10, off, 0], [off + 10, off + 10, 0]],
        [N, [off, off, 0], [off + 10, off + 10, 0], [off, off + 10, 0]],
        // Same corner again, perturbed by eps in x and y.
        [N, [off + eps, off + eps, 0], [off, off + 10, 0], [off + 10, off + 10, 0]],
      ]),
    );
    const mesh = normalizeMesh(raw);
    // Three triangles sharing two corners each: 4 unique corners total
    // (the eps duplicates must weld away).
    expect(mesh.vertices.length / 3).toBe(4);
  });
});

describe("normalizeMesh — centring and dimensions", () => {
  it("centres an off-centre mesh on X/Y with its base at Z = 0, keeping dimensions", () => {
    // A 20 mm cube whose corner sits at (10, 20, 30): off-centre and floating.
    const base: [number, number, number] = [10, 20, 30];
    const s = 20;
    const v = (
      dx: number,
      dy: number,
      dz: number,
    ): [number, number, number] => [base[0] + dx, base[1] + dy, base[2] + dz];
    const a = v(0, 0, 0);
    const b = v(s, 0, 0);
    const c = v(s, s, 0);
    const d = v(0, s, 0);
    const e = v(0, 0, s);
    const f = v(s, 0, s);
    const g = v(s, s, s);
    const h = v(0, s, s);
    const quads = [
      [a, d, c, b],
      [e, f, g, h],
      [a, b, f, e],
      [d, h, g, c],
      [a, e, h, d],
      [b, c, g, f],
    ];
    const tris: Array<
      [
        [number, number, number],
        [number, number, number],
        [number, number, number],
        [number, number, number],
      ]
    > = [];
    for (const [p, q, r, t] of quads) {
      tris.push([N, p, q, r]);
      tris.push([N, p, r, t]);
    }
    const raw = parseStl(buildBinaryStl(tris));
    const mesh = normalizeMesh(raw);

    // Dimensions unchanged: 20 × 20 × 20 mm.
    expect(mesh.dims.width).toBeCloseTo(s, 9);
    expect(mesh.dims.depth).toBeCloseTo(s, 9);
    expect(mesh.dims.height).toBeCloseTo(s, 9);

    // Bounding box centred on X/Y, base at Z = 0.
    expect(mesh.bbox.min[0]).toBeCloseTo(-s / 2, 9);
    expect(mesh.bbox.max[0]).toBeCloseTo(s / 2, 9);
    expect(mesh.bbox.min[1]).toBeCloseTo(-s / 2, 9);
    expect(mesh.bbox.max[1]).toBeCloseTo(s / 2, 9);
    expect(mesh.bbox.min[2]).toBeCloseTo(0, 9);
    expect(mesh.bbox.max[2]).toBeCloseTo(s, 9);
  });

  it("preserves triangle order", () => {
    const raw = parseStl(buildBinaryStl(cubeTriangles()));
    const mesh = normalizeMesh(raw);
    // The first input triangle is the cube's bottom face at z = 0; after
    // normalisation its three vertices must all still lie at z = 0.
    const [i0, i1, i2] = [
      mesh.triangles[0],
      mesh.triangles[1],
      mesh.triangles[2],
    ];
    expect(mesh.vertices[i0 * 3 + 2]).toBeCloseTo(0, 9);
    expect(mesh.vertices[i1 * 3 + 2]).toBeCloseTo(0, 9);
    expect(mesh.vertices[i2 * 3 + 2]).toBeCloseTo(0, 9);
  });
});

describe("normalizeMesh — normals", () => {
  it("recomputes unit face normals from geometry, ignoring stored normals", () => {
    // Fixture stores a garbage normal (0, 0, 1) on every triangle, including
    // the bottom face which geometrically faces -Z.
    const raw = parseStl(buildBinaryStl(cubeTriangles()));
    const mesh = normalizeMesh(raw);
    expect(mesh.normals.length).toBe(12 * 3);

    // Find the two bottom-face triangles (all vertices at z = 0) and check
    // their recomputed normals point along -Z.
    let bottomFound = 0;
    for (let t = 0; t < 12; t++) {
      const i0 = mesh.triangles[t * 3];
      const i1 = mesh.triangles[t * 3 + 1];
      const i2 = mesh.triangles[t * 3 + 2];
      const zs = [
        mesh.vertices[i0 * 3 + 2],
        mesh.vertices[i1 * 3 + 2],
        mesh.vertices[i2 * 3 + 2],
      ];
      if (zs.every((z) => Math.abs(z) < 1e-9)) {
        bottomFound++;
        expect(mesh.normals[t * 3 + 0]).toBeCloseTo(0, 9);
        expect(mesh.normals[t * 3 + 1]).toBeCloseTo(0, 9);
        expect(mesh.normals[t * 3 + 2]).toBeCloseTo(-1, 9);
      }
      // Every non-degenerate normal is a unit vector.
      const len = Math.hypot(
        mesh.normals[t * 3],
        mesh.normals[t * 3 + 1],
        mesh.normals[t * 3 + 2],
      );
      expect(len).toBeCloseTo(1, 9);
    }
    expect(bottomFound).toBe(2);
  });
});

describe("normalizeMesh — degenerate triangles", () => {
  it("keeps and counts degenerate triangles instead of dropping them", () => {
    const raw = parseStl(
      buildBinaryStl([
        // Repeated vertex.
        [N, [0, 0, 0], [10, 0, 0], [0, 0, 0]],
        // Collinear vertices: zero area.
        [N, [0, 0, 0], [10, 0, 0], [20, 0, 0]],
        // A healthy triangle.
        [N, [0, 0, 0], [10, 0, 0], [10, 10, 0]],
      ]),
    );
    const mesh = normalizeMesh(raw);
    expect(mesh.triangleCount).toBe(3);
    expect(mesh.degenerateCount).toBe(2);
    // Nothing dropped: still three indexed triangles.
    expect(mesh.triangles.length).toBe(9);
    // Degenerate faces get zero normals; the healthy one is unit length.
    expect(mesh.normals[0]).toBe(0);
    expect(mesh.normals[1]).toBe(0);
    expect(mesh.normals[2]).toBe(0);
    expect(mesh.normals[3]).toBe(0);
    expect(mesh.normals[4]).toBe(0);
    expect(mesh.normals[5]).toBe(0);
    expect(
      Math.hypot(mesh.normals[6], mesh.normals[7], mesh.normals[8]),
    ).toBeCloseTo(1, 9);
  });
});