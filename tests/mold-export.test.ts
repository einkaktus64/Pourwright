import { beforeAll, describe, expect, it } from "vitest";
import {
  deleteMoldGeometry,
  makeMold,
  MOLD_DEFAULTS,
  type MoldGeometry,
  type MoldParams,
} from "../src/geometry/mold";
import { initManifold, type ManifoldModule } from "../src/geometry/manifold";
import type { Manifold } from "manifold-3d";
import { normalizeMesh, type NormalizedMesh } from "../src/geometry/mesh";
import { computeFaceNormals, orientHalfForPrint, type MoldHalfData } from "../src/geometry/mold-export";
import { exportBinaryStl } from "../src/stl";
import { parseStl } from "../src/stl";
import { moldHalfFilename, stlFilename } from "../src/filename";

type Vec3 = readonly [number, number, number];
type Tri = readonly [Vec3, Vec3, Vec3, Vec3];

const N: [number, number, number] = [0, 0, 1];

/** A closed 20 mm cube with corners at the origin: 12 triangles, 8 corners. */
function cubeTriangles(): Tri[] {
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

function cubeMesh(): NormalizedMesh {
  return normalizeMesh(parseStl(buildBinaryStl(cubeTriangles())));
}

/**
 * A rectangular slab half as plain indexed geometry, with outward-facing
 * winding. Useful as a hand-built MoldHalfData for orientHalfForPrint tests.
 */
function boxHalf(
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  z0: number,
  z1: number,
): MoldHalfData {
  const V: [number, number, number][] = [
    [x0, y0, z0], // 0
    [x1, y0, z0], // 1
    [x1, y1, z0], // 2
    [x0, y1, z0], // 3
    [x0, y0, z1], // 4
    [x1, y0, z1], // 5
    [x1, y1, z1], // 6
    [x0, y1, z1], // 7
  ];
  const tris: [number, number, number][] = [];
  // Emit quad (a,b,c,d) as two triangles with the given outward normal direction.
  const face = (a: number, b: number, c: number, d: number, dir: [number, number, number]): void => {
    const tri = (p: number, q: number, r: number): [number, number, number] => {
      const [ax, ay, az] = V[p];
      const [bx, by, bz] = V[q];
      const [cx, cy, cz] = V[r];
      const nx = (by - ay) * (cz - az) - (bz - az) * (cy - ay);
      const ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
      const nz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
      const len = Math.sqrt(nx * nx + ny * ny + nz * nz);
      return [nx / len, ny / len, nz / len];
    };
    if (tri(a, b, c).reduce((acc, v, i) => acc + v * dir[i], 0) > 0) {
      tris.push([a, b, c]);
      tris.push([a, c, d]);
    } else {
      tris.push([a, c, b]);
      tris.push([a, d, c]);
    }
  };
  face(0, 3, 7, 4, [-1, 0, 0]); // x0 face, outward -X
  face(1, 2, 6, 5, [1, 0, 0]); // x1 face, outward +X
  face(0, 1, 5, 4, [0, -1, 0]); // y0 face, outward -Y
  face(3, 2, 6, 7, [0, 1, 0]); // y1 face, outward +Y
  face(0, 1, 2, 3, [0, 0, -1]); // z0 face, outward -Z
  face(4, 5, 6, 7, [0, 0, 1]); // z1 face, outward +Z

  const vertices = new Float64Array(V.flat());
  const triangles = new Uint32Array(tris.flat());
  const normals = computeFaceNormals(vertices, triangles);
  return { vertices, triangles, normals, triangleCount: tris.length };
}

function zRange(half: MoldHalfData): { min: number; max: number } {
  let min = Infinity;
  let max = -Infinity;
  for (let i = 2; i < half.vertices.length; i += 3) {
    const z = half.vertices[i];
    if (z < min) min = z;
    if (z > max) max = z;
  }
  return { min, max };
}

let mod: ManifoldModule;

function moldOf(mesh: NormalizedMesh, params?: Partial<MoldParams>): MoldGeometry {
  const result = makeMold(mod, mesh, params);
  if (!result.ok) {
    throw new Error(
      `expected a mold, got "${result.error}"${
        result.error === "broken-mesh" ? `: ${result.message}` : ""
      }`,
    );
  }
  return result.mold;
}

describe("orientHalfForPrint (milestone 5)", () => {
  beforeAll(async () => {
    mod = await initManifold();
  });

  it("half a, axis x: parting face x=0 (outward +X) rotates to max Z, min Z 0", () => {
    const half = boxHalf(-10, 0, -5, 5, -20, 20);
    const copy: MoldHalfData = {
      vertices: Float64Array.from(half.vertices),
      triangles: new Uint32Array(half.triangles),
      normals: Float64Array.from(half.normals),
      triangleCount: half.triangleCount,
    };
    const oriented = orientHalfForPrint(half, "x", "a");

    const { min, max } = zRange(oriented);
    expect(min).toBe(0);
    expect(max).toBe(10);

    // The 4 vertices that were at x=0 are now at max Z.
    let onPlane = 0;
    for (let i = 0; i < half.vertices.length; i += 3) {
      if (half.vertices[i] === 0) {
        onPlane++;
        expect(oriented.vertices[i + 2]).toBeCloseTo(max, 9);
      }
    }
    expect(onPlane).toBe(4);

    // Input object untouched.
    expect(oriented.vertices).not.toBe(half.vertices);
    expect(oriented.triangles).not.toBe(half.triangles);
    expect(oriented.normals).not.toBe(half.normals);
    expect(oriented.triangleCount).toBe(half.triangleCount);
    expect(Array.from(oriented.triangles)).toEqual(Array.from(half.triangles));
    expect(half).toEqual(copy);
  });

  it("half b, axis x: parting face x=0 (outward -X) rotates to max Z, min Z 0", () => {
    const half = boxHalf(0, 10, -5, 5, -20, 20);
    const oriented = orientHalfForPrint(half, "x", "b");
    const { min, max } = zRange(oriented);
    expect(min).toBe(0);
    expect(max).toBe(10);
    for (let i = 0; i < half.vertices.length; i += 3) {
      if (half.vertices[i] === 0) {
        expect(oriented.vertices[i + 2]).toBeCloseTo(max, 9);
      }
    }
  });

  it("half a, axis y: parting face y=0 (outward +Y) rotates to max Z", () => {
    const half = boxHalf(-5, 5, -10, 0, -20, 20);
    const oriented = orientHalfForPrint(half, "y", "a");
    const { min, max } = zRange(oriented);
    expect(min).toBe(0);
    expect(max).toBe(10);
    for (let i = 0; i < half.vertices.length; i += 3) {
      if (half.vertices[i + 1] === 0) {
        expect(oriented.vertices[i + 2]).toBeCloseTo(max, 9);
      }
    }
  });

  it("half b, axis y: parting face y=0 (outward -Y) rotates to max Z", () => {
    const half = boxHalf(-5, 5, 0, 10, -20, 20);
    const oriented = orientHalfForPrint(half, "y", "b");
    const { min, max } = zRange(oriented);
    expect(min).toBe(0);
    expect(max).toBe(10);
    for (let i = 0; i < half.vertices.length; i += 3) {
      if (half.vertices[i + 1] === 0) {
        expect(oriented.vertices[i + 2]).toBeCloseTo(max, 9);
      }
    }
  });

  it("normals recomputed: +X face normal becomes +Z, all unit length or zero", () => {
    const half = boxHalf(-10, 0, -5, 5, -20, 20);
    const oriented = orientHalfForPrint(half, "x", "a");
    const { max } = zRange(oriented);

    // Parting-face triangles (all 3 vertices at max Z) now point +Z.
    let partingTris = 0;
    for (let t = 0; t < oriented.triangles.length; t += 3) {
      const i0 = oriented.triangles[t] * 3;
      const i1 = oriented.triangles[t + 1] * 3;
      const i2 = oriented.triangles[t + 2] * 3;
      const allTop =
        oriented.vertices[i0 + 2] === max &&
        oriented.vertices[i1 + 2] === max &&
        oriented.vertices[i2 + 2] === max;
      if (allTop) {
        partingTris++;
        expect(oriented.normals[t]).toBeCloseTo(0, 9);
        expect(oriented.normals[t + 1]).toBeCloseTo(0, 9);
        expect(oriented.normals[t + 2]).toBeCloseTo(1, 9);
      }
    }
    expect(partingTris).toBe(2);

    // Every normal is unit length or zero.
    for (let t = 0; t < oriented.triangles.length; t += 3) {
      const nx = oriented.normals[t];
      const ny = oriented.normals[t + 1];
      const nz = oriented.normals[t + 2];
      const len = Math.sqrt(nx * nx + ny * ny + nz * nz);
      expect(len <= 1 + 1e-9).toBe(true);
      expect(len === 0 || len >= 1 - 1e-9).toBe(true);
    }
  });

  it("exactness: 90° rotations match hand-computed coordinates", () => {
    const half = boxHalf(-10, 0, -5, 5, -20, 20);
    const oriented = orientHalfForPrint(half, "x", "a");
    // (x, y, z) -> rotY(-90) -> (-z, y, x), then shift Z by +10.
    const idx = (x: number, y: number, z: number) => {
      for (let i = 0; i < half.vertices.length; i += 3) {
        if (half.vertices[i] === x && half.vertices[i + 1] === y && half.vertices[i + 2] === z) {
          return i / 3;
        }
      }
      throw new Error("vertex not found");
    };
    // Corner [-10, -5, -20] -> (20, -5, 0).
    const v0 = idx(-10, -5, -20) * 3;
    expect(oriented.vertices[v0]).toBeCloseTo(20, 9);
    expect(oriented.vertices[v0 + 1]).toBeCloseTo(-5, 9);
    expect(oriented.vertices[v0 + 2]).toBeCloseTo(0, 9);
    // Corner [0, 5, 20] (on the parting plane) -> (-20, 5, 10).
    const v7 = idx(0, 5, 20) * 3;
    expect(oriented.vertices[v7]).toBeCloseTo(-20, 9);
    expect(oriented.vertices[v7 + 1]).toBeCloseTo(5, 9);
    expect(oriented.vertices[v7 + 2]).toBeCloseTo(10, 9);
  });

  it("end-to-end: cube mold half A exports as binary STL resting at Z = 0", () => {
    const mold = moldOf(cubeMesh(), { ...MOLD_DEFAULTS, keys: true });
    try {
      // Extract half A exactly as the worker does.
      const g = mold.halfA.getMesh();
      const { numProp, triVerts, vertProperties } = g;
      const vertices = new Float64Array(vertProperties.length);
      for (let i = 0; i < vertProperties.length; i++) {
        vertices[i] = vertProperties[i];
      }
      const triangles = new Uint32Array(triVerts);
      const normals = computeFaceNormals(vertices, triangles);
      const halfA: MoldHalfData = { vertices, triangles, normals, triangleCount: g.numTri };

      const oriented = orientHalfForPrint(halfA, "x", "a");
      const buf = exportBinaryStl(oriented);
      const parsed = parseStl(buf);
      expect(parsed.format).toBe("binary");
      expect(parsed.triangleCount).toBeGreaterThan(0);
      const { min, max } = zRange(oriented);
      expect(min).toBeCloseTo(0, 6);
      expect(max).toBeGreaterThan(0);
      // Some vertices sit at max Z (the parting face).
      let atTop = 0;
      for (let i = 2; i < oriented.vertices.length; i += 3) {
        if (oriented.vertices[i] === max) atTop++;
      }
      expect(atTop).toBeGreaterThan(0);
    } finally {
      deleteMoldGeometry(mold);
    }
  });
});

describe("moldHalfFilename (milestone 5)", () => {
  it("builds half filenames from the source name", () => {
    expect(moldHalfFilename("My Cube (2).STL", "a")).toBe("pourwright-my-cube-2-half-a.stl");
    expect(moldHalfFilename("", "b")).toBe("pourwright-model-half-b.stl");
    expect(moldHalfFilename("example egg", "a")).toBe("pourwright-example-egg-half-a.stl");
  });

  it("stlFilename is unchanged (regression)", () => {
    expect(stlFilename("example egg")).toBe("pourwright-example-egg.stl");
    expect(stlFilename("My Cube (2).STL")).toBe("pourwright-my-cube-2.stl");
    expect(stlFilename("")).toBe("pourwright-model.stl");
  });
});
