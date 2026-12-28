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

/** The closed cube with its top face removed: 10 triangles, an open mesh. */
function openCubeTriangles(): Tri[] {
  return cubeTriangles().slice(0, 10);
}

/** Test-only binary STL writer, duplicated from tests/manifold.test.ts on purpose. */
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

/** The hardcoded broken-mesh message, verified independently of the constant. */
const BROKEN_MESSAGE =
  "This model has holes or overlapping surfaces. Repair it in your slicer or a mesh tool, then load it again.";

function cubeMesh(): NormalizedMesh {
  return normalizeMesh(parseStl(buildBinaryStl(cubeTriangles())));
}

function openMesh(): NormalizedMesh {
  return normalizeMesh(parseStl(buildBinaryStl(openCubeTriangles())));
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

describe("makeMold — core geometry", () => {
  beforeAll(async () => {
    mod = await initManifold();
  });

  it("test 1: a cube produces two non-empty halves", () => {
    const mold = moldOf(cubeMesh());
    try {
      expect(mold.halfA.volume()).toBeGreaterThan(0);
      expect(mold.halfB.volume()).toBeGreaterThan(0);
      expect(mold.halfA.getMesh().numTri).toBeGreaterThan(0);
      expect(mold.halfB.getMesh().numTri).toBeGreaterThan(0);
    } finally {
      deleteMoldGeometry(mold);
    }
  });

  it("test 1: a sphere produces two non-empty halves", () => {
    const mold = moldOf(sphereMesh());
    try {
      expect(mold.halfA.volume()).toBeGreaterThan(0);
      expect(mold.halfB.volume()).toBeGreaterThan(0);
      expect(mold.halfA.getMesh().numTri).toBeGreaterThan(0);
      expect(mold.halfB.getMesh().numTri).toBeGreaterThan(0);
    } finally {
      deleteMoldGeometry(mold);
    }
  });

  it("test 2: neither half overlaps the model", () => {
    for (const mesh of [cubeMesh(), sphereMesh(), eggMesh()]) {
      const mold = moldOf(mesh);
      try {
        expect(intersectionVolume(mold.halfA, mold.model)).toBeLessThan(1);
        expect(intersectionVolume(mold.halfB, mold.model)).toBeLessThan(1);
      } finally {
        deleteMoldGeometry(mold);
      }
    }
  });

  it("test 3: the assembled halves do not overlap each other", () => {
    for (const mesh of [cubeMesh(), sphereMesh()]) {
      const mold = moldOf(mesh);
      try {
        expect(intersectionVolume(mold.halfA, mold.halfB)).toBeLessThan(1);
      } finally {
        deleteMoldGeometry(mold);
      }
    }
  });

  it("test 5: half volumes add up to box − model − channel (+ model∩channel)", () => {
    // Inclusion–exclusion: vol(mold) = vol(box) − vol(model) − vol(channel)
    // + vol(model ∩ channel), because the channel cuts through the model.
    // Recomputing box.sub(model).sub(channel).volume() here would be
    // circular, so the expected value is assembled from independent queries.
    for (const mesh of [eggMesh(), sphereMesh()]) {
      const mold = moldOf(mesh);
      try {
        const { box, model, channel, halfA, halfB } = mold;
        const modelChannel = model.intersect(channel);
        try {
          const expected =
            box.volume() - model.volume() - channel.volume() + modelChannel.volume();
          const actual = halfA.volume() + halfB.volume();
          const relativeError = Math.abs(actual - expected) / expected;
          expect(relativeError).toBeLessThan(0.001);
        } finally {
          modelChannel.delete();
        }
      } finally {
        deleteMoldGeometry(mold);
      }
    }
  });

  it("test 7: an open mesh returns broken-mesh with the exact message", () => {
    const result = makeMold(mod, openMesh());
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("unreachable: an open mesh is not manifold");
    expect(result.error).toBe("broken-mesh");
    if (result.error !== "broken-mesh") throw new Error("unreachable");
    expect(result.message).toBe(BROKEN_MESSAGE);
  });
});

describe("makeMold — extra checks", () => {
  beforeAll(async () => {
    mod = await initManifold();
  });

  it("trapped-air flag is false for a sphere cut through its centre", () => {
    const mold = moldOf(sphereMesh(), { partingOffset: 0 });
    try {
      expect(mold.trappedAirWarning).toBe(false);
    } finally {
      deleteMoldGeometry(mold);
    }
  });

  it("trapped-air flag is true for an off-centre sphere cut", () => {
    // Cross-section radius is sqrt(15^2 - 5^2) ≈ 14.14 < 15, so the pole at
    // Z = 30 sits above the parting plane's highest point.
    const mold = moldOf(sphereMesh(), { partingOffset: 5 });
    try {
      expect(mold.trappedAirWarning).toBe(true);
    } finally {
      deleteMoldGeometry(mold);
    }
  });

  it("a parting plane that misses the model returns no-cross-section", () => {
    const result = makeMold(mod, cubeMesh(), { partingOffset: 100 });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("unreachable");
    expect(result.error).toBe("no-cross-section");
  });

  it("box dimensions for the 20 mm cube with wall 8", () => {
    // The cube is centred on X/Y with base at Z = 0, so its bbox is
    // [-10, -10, 0] to [10, 10, 20]; grown by wall 8 on all six sides the
    // box is [-18, -18, -8] to [18, 18, 28].
    //
    // NOTE: PROMPT.md's "Extra" lists "-28..28 on X and Y", but that is
    // inconsistent with "grown 8 all sides" on the centred 20 mm cube
    // (half-extent 10 + wall 8 = 18, not 28). The Z range it gives
    // (-8..28) matches the spec's own rule, so "-28" is treated as an
    // arithmetic slip and the geometrically correct [-18, 18] is asserted.
    const mold = moldOf(cubeMesh());
    try {
      expect(mold.boxBBox.min[0]).toBeCloseTo(-18, 6);
      expect(mold.boxBBox.min[1]).toBeCloseTo(-18, 6);
      expect(mold.boxBBox.min[2]).toBeCloseTo(-8, 6);
      expect(mold.boxBBox.max[0]).toBeCloseTo(18, 6);
      expect(mold.boxBBox.max[1]).toBeCloseTo(18, 6);
      expect(mold.boxBBox.max[2]).toBeCloseTo(28, 6);
    } finally {
      deleteMoldGeometry(mold);
    }
  });

  it("channel geometry for the egg: bottom at zHigh − 1, top at the box top", () => {
    const mold = moldOf(eggMesh());
    try {
      expect(mold.channelBottomZ).toBeCloseTo(mold.crossSectionTopZ - 1, 6);
      // The centred egg's top pole sits on the parting plane, so zHigh is
      // the egg's full height (42 mm) and the channel bottom is 41 mm.
      expect(mold.crossSectionTopZ).toBeCloseTo(42, 6);
      expect(mold.channelBottomZ).toBeCloseTo(41, 6);
      const channelTop = mold.channel.boundingBox().max[2];
      const boxTop = mold.box.boundingBox().max[2];
      expect(channelTop).toBeCloseTo(boxTop, 6);
    } finally {
      deleteMoldGeometry(mold);
    }
  });
});
