import { beforeAll, describe, expect, it } from "vitest";
import { CheckResult, checkMesh, initManifold, type ManifoldModule } from "../src/geometry/manifold";
import type { RawStlMesh } from "../src/stl";
import { createEgg } from "../src/geometry/egg";
import { normalizeMesh } from "../src/geometry/mesh";
import { parseStl } from "../src/stl";

/** Test-only helper: builds a binary STL ArrayBuffer from raw triangle data. */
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

/** A 3D point and one triangle as [normal, v0, v1, v2]. */
type Vec3 = readonly [number, number, number];
type Tri = readonly [Vec3, Vec3, Vec3, Vec3];

/** Unit normal helper for the stored (ignored) normals in fixtures. */
const N: [number, number, number] = [0, 0, 1];

/** A closed 20 mm cube with corners at the origin: 12 triangles, 8 corners. */
function cubeTriangles(): Array<[Vec3, Vec3, Vec3, Vec3]> {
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
  const tris: Array<[Vec3, Vec3, Vec3, Vec3]> = [];
  for (const [p, q, r, t] of quads) {
    tris.push([N, p, q, r]);
    tris.push([N, p, r, t]);
  }
  return tris;
}

/** The closed cube with its top face removed: 10 triangles, an open mesh. */
function openCubeTriangles(): Array<[Vec3, Vec3, Vec3, Vec3]> {
  return cubeTriangles().slice(0, 10);
}

/** Flat vertex soup of the closed cube (108 floats, corners repeated per triangle). */
function cubeSoup(): Float64Array {
  const soup: number[] = [];
  for (const [, a, b, c] of cubeTriangles()) {
    soup.push(...a, ...b, ...c);
  }
  return Float64Array.from(soup);
}

let mod: ManifoldModule;

describe("initManifold", () => {
  it("resolves in Node and exposes the manifold API", async () => {
    const mod = await initManifold();
    expect(typeof mod.Manifold).toBe("function");
    expect(typeof mod.Mesh).toBe("function");
    expect(typeof mod.ManifoldError).toBe("function");
  });

  it("is safe to call more than once", async () => {
    const first = await initManifold();
    const second = await initManifold();
    expect(first).toBeDefined();
    expect(second).toBeDefined();
  });
});

describe("checkMesh", () => {
  beforeAll(async () => {
    mod = await initManifold();
  });

  it("accepts a closed 20 mm cube and round-trips it", () => {
    const raw = parseStl(buildBinaryStl(cubeTriangles()));
    const mesh = normalizeMesh(raw);
    const result: CheckResult = checkMesh(mod, mesh);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("unreachable: a closed cube is manifold");
    expect(result.mesh.triangleCount).toBe(12);
    expect(Math.abs(result.mesh.dims.width - 20)).toBeLessThan(1e-3);
    expect(Math.abs(result.mesh.dims.depth - 20)).toBeLessThan(1e-3);
    expect(Math.abs(result.mesh.dims.height - 20)).toBeLessThan(1e-3);
  });

  it("accepts the example egg", () => {
    const mesh = normalizeMesh(createEgg());
    const result: CheckResult = checkMesh(mod, mesh);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("unreachable: the egg is manifold");
    expect(result.mesh.triangleCount).toBe(2048);
    expect(Math.abs(result.mesh.dims.width - 30)).toBeLessThan(1e-3);
    expect(Math.abs(result.mesh.dims.depth - 22)).toBeLessThan(1e-3);
    expect(Math.abs(result.mesh.dims.height - 42)).toBeLessThan(1e-3);
  });

  it("rejects an open mesh (cube with one face removed)", () => {
    const raw = parseStl(buildBinaryStl(openCubeTriangles()));
    const mesh = normalizeMesh(raw);
    // One face (2 triangles) removed from the 12-triangle cube -> 10 triangles.
    expect(mesh.triangleCount).toBe(10);
    const result: CheckResult = checkMesh(mod, mesh);
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("unreachable");
    expect(result.status).toBe("NotManifold");
  });
  // manifold-3d reports ErrorStatus 'NotManifold' for this open mesh,
  // stable across repeated suite runs.

  it("rejects a mesh with a non-finite vertex", () => {
    const vertices = Float64Array.from(cubeSoup());
    vertices[0] = NaN; // one corner of the otherwise closed cube
    const raw: RawStlMesh = { format: "binary", vertices, triangleCount: 12 };
    const mesh = normalizeMesh(raw);
    const result: CheckResult = checkMesh(mod, mesh);
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("unreachable");
    expect(result.status).toBe("NonFiniteVertex");
  });
  // manifold-3d reports ErrorStatus 'NonFiniteVertex' for this NaN case,
  // stable across repeated suite runs.

  it("keeps the cube's bbox centre at (0, 0) and min Z at 0 after the round trip", () => {
    const raw = parseStl(buildBinaryStl(cubeTriangles()));
    const mesh = normalizeMesh(raw);
    const result: CheckResult = checkMesh(mod, mesh);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("unreachable: a closed cube is manifold");
    const { bbox } = result.mesh;
    expect((bbox.min[0] + bbox.max[0]) / 2).toBeCloseTo(0, 3);
    expect((bbox.min[1] + bbox.max[1]) / 2).toBeCloseTo(0, 3);
    expect(bbox.min[2]).toBeCloseTo(0, 3);
  });
});
