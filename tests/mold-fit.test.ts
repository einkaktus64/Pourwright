import { beforeAll, describe, expect, it } from "vitest";
import { createEgg } from "../src/geometry/egg";
import {
  deleteMoldGeometry,
  makeMold,
  type MoldGeometry,
  type MoldParams,
} from "../src/geometry/mold";
import { initManifold, type ManifoldModule } from "../src/geometry/manifold";
import type { Manifold } from "manifold-3d";
import { normalizeMesh, type NormalizedMesh } from "../src/geometry/mesh";
import { parseStl } from "../src/stl";

type Vec3 = readonly [number, number, number];
type Tri = readonly [Vec3, Vec3, Vec3, Vec3];

/** Unit normal used for the stored (ignored) normals in fixtures. */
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

/** Test-only binary STL writer, duplicated from tests/mold.test.ts on purpose. */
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

/** Builds a `NormalizedMesh` from a manifold-3d primitive's `getMesh()` output. */
function primitiveMesh(make: () => Manifold): NormalizedMesh {
  const m = make();
  try {
    const g = m.getMesh();
    const { numProp, triVerts, vertProperties } = g;
    const vertices = new Float64Array(triVerts.length * 3);
    for (let i = 0; i < triVerts.length; i++) {
      const base = triVerts[i] * numProp;
      vertices[i * 3] = vertProperties[base];
      vertices[i * 3 + 1] = vertProperties[base + 1];
      vertices[i * 3 + 2] = vertProperties[base + 2];
    }
    return normalizeMesh({
      format: "binary",
      vertices,
      triangleCount: triVerts.length / 3,
    });
  } finally {
    m.delete();
  }
}

let mod: ManifoldModule;

function sphereMesh(): NormalizedMesh {
  // Radius 15 mm geodesic sphere: a known-good closed solid for the pipeline.
  return primitiveMesh(() => mod.Manifold.sphere(15, 32));
}

function eggMesh(): NormalizedMesh {
  return normalizeMesh(createEgg());
}

/** Runs `makeMold`, asserting success and returning the owned geometry. */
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

/** Intersection volume of two manifolds; frees its temporary manifold. */
function intersectionVolume(b: Manifold, c: Manifold): number {
  const overlap = b.intersect(c);
  try {
    return overlap.volume();
  } finally {
    overlap.delete();
  }
}

describe("makeMold — fit and safety (milestone 4)", () => {
  beforeAll(async () => {
    mod = await initManifold();
  });

  it("test 4: shifting half A 0.15 mm in the parting plane stays inside the sockets", () => {
    // Default clearance is 0.25 mm: the sockets are 0.25 mm larger than the
    // pegs in radius and depth, so a 0.15 mm shift (< 0.25 mm) keeps every
    // peg inside its socket and the halves' mould material does not overlap.
    const mold = moldOf(cubeMesh(), { keys: true, partingAxis: "x" });
    try {
      // Shift within the parting plane (plane x = 0, so a Y shift is in-plane).
      const movedA = mold.halfA.translate([0, 0.15, 0]);
      try {
        expect(intersectionVolume(movedA, mold.halfB)).toBeLessThan(1);
      } finally {
        movedA.delete();
      }
    } finally {
      deleteMoldGeometry(mold);
    }
  });

  it("test 6: a cube split at the centre reports no undercut", () => {
    const mold = moldOf(cubeMesh(), { partingOffset: 0 });
    try {
      expect(mold.undercut.triangleCount).toBe(0);
      expect(mold.undercut.areaMm2).toBeLessThan(1e-6);
    } finally {
      deleteMoldGeometry(mold);
    }
  });

  it("test 6: a sphere split through its centre reports no undercut", () => {
    const mold = moldOf(sphereMesh(), { partingOffset: 0 });
    try {
      expect(mold.undercut.triangleCount).toBe(0);
      expect(mold.undercut.areaMm2).toBeLessThan(1e-6);
    } finally {
      deleteMoldGeometry(mold);
    }
  });

  it("test 6: a sphere split off-centre reports an undercut", () => {
    // Offset 5 on a radius-15 sphere leaves a band of surface whose outward
    // normal points back across the pull direction.
    const mold = moldOf(sphereMesh(), { partingOffset: 5 });
    try {
      expect(mold.undercut.areaMm2).toBeGreaterThan(0);
      expect(mold.undercut.triangleCount).toBeGreaterThan(0);
    } finally {
      deleteMoldGeometry(mold);
    }
  });

  it("wall too thin for the keys returns keys-dont-fit with the actual numbers", () => {
    // Needs at least 6 + 2 x 0.25 + 1 = 7.5 mm; wall 6 mm is not enough.
    const result = makeMold(mod, cubeMesh(), { keys: true, wall: 6 });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("unreachable: expected keys-dont-fit");
    expect(result.error).toBe("keys-dont-fit");
    if (result.error !== "keys-dont-fit") throw new Error("unreachable");
    expect(result.message).toContain("7.5");
    expect(result.message).toContain("6 mm");
  });

  it("keys with wall 8 succeed", () => {
    const mold = moldOf(cubeMesh(), { keys: true, wall: 8 });
    try {
      expect(mold.halfA.volume()).toBeGreaterThan(0);
      expect(mold.halfB.volume()).toBeGreaterThan(0);
    } finally {
      deleteMoldGeometry(mold);
    }
  });

  it("material estimate for the egg equals independent inclusion-exclusion", () => {
    const mold = moldOf(eggMesh(), { keys: true });
    try {
      expect(Number.isFinite(mold.materialEstimateMl)).toBe(true);
      expect(mold.materialEstimateMl).toBeGreaterThan(0);
      const { model, channel } = mold;
      const overlap = model.intersect(channel);
      try {
        const expectedMl =
          (model.volume() + channel.volume() - overlap.volume()) / 1000;
        const relativeError = Math.abs(mold.materialEstimateMl - expectedMl) / expectedMl;
        expect(relativeError).toBeLessThan(0.001);
      } finally {
        overlap.delete();
      }
    } finally {
      deleteMoldGeometry(mold);
    }
  });

  it("keys add material to half A and remove it from half B", () => {
    const off = moldOf(cubeMesh());
    try {
      const on = moldOf(cubeMesh(), { keys: true });
      try {
        expect(on.halfA.volume()).toBeGreaterThan(off.halfA.volume());
        expect(on.halfB.volume()).toBeLessThan(off.halfB.volume());
      } finally {
        deleteMoldGeometry(on);
      }
    } finally {
      deleteMoldGeometry(off);
    }
  });
});
