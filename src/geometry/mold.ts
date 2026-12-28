/**
 * Pure mold geometry for Pourwright.
 *
 * Builds a two-part mold around a validated model:
 *
 *  - a box that is the model's bounding box grown by the wall thickness on
 *    all six sides; the mold material is this box minus the model (the
 *    cavity is exactly the model's negative),
 *  - a vertical parting plane (unit normal N along X or Y) at a signed
 *    distance from the model centre; half A is the mold material on the
 *    -N side, half B on the +N side,
 *  - a vertical pour-channel cylinder whose axis lies in the parting plane
 *    at the model centre in the other horizontal axis, running from the box
 *    top down to 1 mm below the highest point of the model's
 *    cross-section on that plane, so it connects to the cavity,
 *  - optional alignment keys: four frustums near the corners of the parting
 *    face, pegs on half A and matching oversized sockets on half B (keys
 *    default off because they change the half volumes),
 *  - an undercut check: the model is split at the parting plane and every
 *    original face whose outward normal points back across the pull
 *    direction (dot < -0.01) is flagged with its area,
 *  - a material estimate: total wax volume = cavity ∪ pour channel via
 *    inclusion–exclusion, in millilitres.
 *
 * All geometry is exact CSG via manifold-3d. No DOM, no React, no
 * three.js: the initialized module is passed in at runtime and
 * manifold-3d is imported for types only.
 *
 * The one value import from the sibling `src/worker/messages.ts` is
 * `BROKEN_MESH_MESSAGE`. That module is deliberately pure — a single string
 * constant plus type imports, no DOM and no Vite `?url` imports — so
 * importing it here keeps this geometry module free of UI code while
 * guaranteeing the broken-mesh rejection uses the exact user-facing text.
 */

import type { Manifold, Mesh } from "manifold-3d";

import { BROKEN_MESH_MESSAGE } from "../worker/messages";
import {
  checkMesh,
  meshToManifold,
  type ManifoldModule,
} from "./manifold";
import type { NormalizedMesh } from "./mesh";

/** Default mold parameters in millimetres. */
export const MOLD_DEFAULTS: MoldParams = {
  wall: 8,
  partingAxis: "x",
  partingOffset: 0,
  pourDiameter: 10,
  // Keys default OFF: pegs add volume to half A and sockets subtract volume
  // from half B, so the half volumes no longer add up to box − model −
  // channel. Keeping them off here leaves M3's key-off volume test (test 5)
  // green; M5's UI switches them on.
  keys: false,
  keyDiameter: 6,
  keyHeight: 3,
  clearance: 0.25,
};

/** Parting-plane normal: X ("x") or Y ("y"). */
export type PartingAxis = "x" | "y";

/** Input parameters for {@link makeMold}, all in millimetres. */
export interface MoldParams {
  /** Wall thickness on every side of the box. Default 8. */
  readonly wall: number;
  /** Normal axis of the vertical parting plane. Default "x". */
  readonly partingAxis: PartingAxis;
  /**
   * Signed distance of the parting plane from the model centre along N.
   * Default 0 (middle).
   */
  readonly partingOffset: number;
  /** Pour channel diameter. Default 10. */
  readonly pourDiameter: number;
  /** Build alignment keys (pegs on A, sockets on B). Default false. */
  readonly keys: boolean;
  /** Key (peg) diameter in millimetres. Default 6. */
  readonly keyDiameter: number;
  /** Key (peg) height in millimetres. Default 3. */
  readonly keyHeight: number;
  /** Peg/socket clearance in millimetres, radius and depth. Default 0.25. */
  readonly clearance: number;
}

/** The result of {@link makeMold}: the two mold halves and derived data. */
export interface MoldGeometry {
  /** Mold material on the -N side of the parting plane. */
  readonly halfA: Manifold;
  /** Mold material on the +N side of the parting plane. */
  readonly halfB: Manifold;
  /** The outer box (model's bbox grown by wall on all six sides). */
  readonly box: Manifold;
  /** The validated model as a Manifold. */
  readonly model: Manifold;
  /** The pour-channel cylinder solid (for inspection / volume accounting). */
  readonly channel: Manifold;
  /** Highest Z of the model's cross-section on the parting plane (zHigh). */
  readonly crossSectionTopZ: number;
  /** `crossSectionTopZ - 1`, the pour channel's bottom Z. */
  readonly channelBottomZ: number;
  /** True when part of the model sits above `crossSectionTopZ` (trapped air). */
  readonly trappedAirWarning: boolean;
  /** Axis-aligned bounding box of the outer box. */
  readonly boxBBox: {
    readonly min: readonly [number, number, number];
    readonly max: readonly [number, number, number];
  };
  /**
   * Undercut check on the model: area (mm²), number of triangles and the
   * flat vertex positions of the original model faces whose outward normal
   * points back across the pull direction (dot < -0.01). New faces on the
   * parting plane are ignored. Computed for both halves (pull -N for half A,
   * pull +N for half B). `triangles` holds 9 numbers per flagged triangle
   * (ax,ay,az,bx,by,bz,cx,cy,cz) in model space; it is empty when none are
   * flagged.
   */
  readonly undercut: {
    readonly areaMm2: number;
    readonly triangleCount: number;
    readonly triangles: Float64Array;
  };
  /**
   * Total wax volume in millilitres: cavity ∪ pour channel via
   * inclusion–exclusion. The channel's bottom ~1 mm overlaps the cavity, so
   * a plain sum would double-count that overlap; the intersection is
   * subtracted once. 1 ml = 1000 mm³.
   */
  readonly materialEstimateMl: number;
}

/**
 * Result of {@link makeMold}: either a successful mold geometry, a
 * broken-mesh rejection, or a parting plane that misses the model.
 */
export type MoldResult =
  | { ok: true; mold: MoldGeometry }
  | { ok: false; error: "broken-mesh"; message: string }
  | { ok: false; error: "no-cross-section" }
  | {
      ok: false;
      error: "keys-dont-fit";
      /** Human-readable explanation with the actual wall/key/clearance numbers. */
      message: string;
    };

/** Vertices this close to the parting plane count as lying on it (mm).
 * Float32 cut vertices land on the plane within ~1e-5, and a real vertex
 * within 0.001 mm of the plane is effectively on it. */
const PLANE_TOLERANCE_MM = 1e-3;

/**
 * Builds the mold geometry for a normalised mesh.
 *
 * OWNERSHIP RULE: `makeMold` deletes every intermediate it creates
 * (the cross-section split halves and the `box - model` shell). The caller
 * owns `box`, `model`, `channel`, `halfA` and `halfB` of the returned
 * geometry and must free them with `deleteMoldGeometry` (or delete them
 * individually). On a failure result nothing is allocated outside, so
 * nothing needs freeing.
 *
 * Never throws: invalid parameters fall back to defaults, and a parting
 * plane that misses the model yields the "no-cross-section" result.
 */
export function makeMold(
  mod: ManifoldModule,
  mesh: NormalizedMesh,
  params?: Partial<MoldParams>,
): MoldResult {
  // Defensive parameter validation: never throw. Non-finite or out of range
  // values fall back to the defaults; a parting plane that misses the model
  // is handled by the "no-cross-section" result below.
  const wall =
    typeof params?.wall === "number" && Number.isFinite(params.wall) && params.wall > 0
      ? params.wall
      : MOLD_DEFAULTS.wall;
  const partingAxis =
    params?.partingAxis === "x" || params?.partingAxis === "y"
      ? params.partingAxis
      : MOLD_DEFAULTS.partingAxis;
  const partingOffset =
    typeof params?.partingOffset === "number" && Number.isFinite(params.partingOffset)
      ? params.partingOffset
      : MOLD_DEFAULTS.partingOffset;
  const pourDiameter =
    typeof params?.pourDiameter === "number" &&
    Number.isFinite(params.pourDiameter) &&
    params.pourDiameter > 0
      ? params.pourDiameter
      : MOLD_DEFAULTS.pourDiameter;
  const keys = typeof params?.keys === "boolean" ? params.keys : MOLD_DEFAULTS.keys;
  const keyDiameter =
    typeof params?.keyDiameter === "number" &&
    Number.isFinite(params.keyDiameter) &&
    params.keyDiameter > 0
      ? params.keyDiameter
      : MOLD_DEFAULTS.keyDiameter;
  const keyHeight =
    typeof params?.keyHeight === "number" &&
    Number.isFinite(params.keyHeight) &&
    params.keyHeight > 0
      ? params.keyHeight
      : MOLD_DEFAULTS.keyHeight;
  const clearance =
    typeof params?.clearance === "number" &&
    Number.isFinite(params.clearance) &&
    params.clearance >= 0
      ? params.clearance
      : MOLD_DEFAULTS.clearance;

  // Keys change the half volumes (pegs add to A, sockets subtract from B),
  // so the wall must be thick enough to hold a peg and its socket plus a
  // 1 mm margin. Checked here, before any manifold is built, so a failure
  // allocates nothing.
  if (keys && wall < keyDiameter + 2 * clearance + 1) {
    const minWall = keyDiameter + 2 * clearance + 1;
    return {
      ok: false,
      error: "keys-dont-fit",
      message: `Wall thickness ${wall} mm is too thin for the alignment keys: needs at least ${minWall} mm (key diameter ${keyDiameter} + 2 x clearance ${clearance} + 1 mm margin).`,
    };
  }

  // 1. Validate the mesh through manifold-3d. Broken input is rejected with
  //    the exact user-facing message and never propagates further.
  const checked = checkMesh(mod, mesh);
  if (!checked.ok) {
    return { ok: false, error: "broken-mesh", message: BROKEN_MESH_MESSAGE };
  }
  const validatedMesh = checked.mesh;

  // 2. The validated model as a Manifold (checkMesh already rejected broken
  //    input, so this construction cannot throw). Owned by the caller.
  const model = meshToManifold(mod, validatedMesh);

  // 3. Box: the model's bounding box grown by `wall` on all six sides. The
  //    model's base is at Z = 0, so the box floor sits at -wall.
  const bb = model.boundingBox();
  const boxMin: [number, number, number] = [
    bb.min[0] - wall,
    bb.min[1] - wall,
    bb.min[2] - wall,
  ];
  const boxSize: [number, number, number] = [
    bb.max[0] - bb.min[0] + 2 * wall,
    bb.max[1] - bb.min[1] + 2 * wall,
    bb.max[2] - bb.min[2] + 2 * wall,
  ];
  const boxTopZ = bb.max[2] + wall;
  const box = mod.Manifold.cube(boxSize).translate(boxMin);

  // 4. Parting plane: unit normal N along X or Y, at signed distance
  //    `partingOffset` from the origin along N.
  const normal: Readonly<[number, number, number]> =
    partingAxis === "x" ? [1, 0, 0] : [0, 1, 0];
  const offset = partingOffset;

  // 5. Split the model at the parting plane and scan both halves:
  //    - vertices on the plane give zHigh (the pour channel's bottom is
  //      zHigh - 1),
  //    - original faces are checked for undercuts against the pull
  //      direction (-N for the -N half, +N for the +N half); new faces on
  //      the plane are ignored.
  // `plus` (+N side) and `minus` (-N side) are intermediates and are
  // deleted here.
  const [plus, minus] = model.splitByPlane(normal, offset);

  let zHigh: number | null = null;
  let modelMaxZ = -Infinity;
  let undercutAreaMm2 = 0;
  let undercutTriangleCount = 0;
  const undercutTris: number[] = [];

  const modelMesh: Mesh = model.getMesh();
  for (let i = 0; i < modelMesh.vertProperties.length; i += modelMesh.numProp) {
    const z = modelMesh.vertProperties[i + 2];
    if (z > modelMaxZ) modelMaxZ = z;
  }

  const nX = normal[0];
  const nY = normal[1];
  const nZ = normal[2];

  const scanSide = (m: Manifold, pullDir: Readonly<[number, number, number]>): void => {
    const g: Mesh = m.getMesh();
    const numProp = g.numProp;
    const vp = g.vertProperties;
    const tv = g.triVerts;
    for (let t = 0; t < g.numTri; t++) {
      const base = t * 3;
      const i0 = tv[base];
      const i1 = tv[base + 1];
      const i2 = tv[base + 2];
      const p0 = i0 * numProp;
      const p1 = i1 * numProp;
      const p2 = i2 * numProp;
      const ax = vp[p0];
      const ay = vp[p0 + 1];
      const az = vp[p0 + 2];
      const bx = vp[p1];
      const by = vp[p1 + 1];
      const bz = vp[p1 + 2];
      const cx = vp[p2];
      const cy = vp[p2 + 1];
      const cz = vp[p2 + 2];

      // dot(v, N) is the coordinate along N; on the plane it equals offset.
      const da = ax * nX + ay * nY + az * nZ - offset;
      const db = bx * nX + by * nY + bz * nZ - offset;
      const dc = cx * nX + cy * nY + cz * nZ - offset;

      // zHigh: highest vertex lying on the parting plane.
      if (Math.abs(da) <= PLANE_TOLERANCE_MM && (zHigh === null || az > zHigh)) {
        zHigh = az;
      }
      if (Math.abs(db) <= PLANE_TOLERANCE_MM && (zHigh === null || bz > zHigh)) {
        zHigh = bz;
      }
      if (Math.abs(dc) <= PLANE_TOLERANCE_MM && (zHigh === null || cz > zHigh)) {
        zHigh = cz;
      }

      // Cut faces lie entirely on the plane: they are new, not real model
      // faces, so skip them.
      if (
        Math.abs(da) <= PLANE_TOLERANCE_MM &&
        Math.abs(db) <= PLANE_TOLERANCE_MM &&
        Math.abs(dc) <= PLANE_TOLERANCE_MM
      ) {
        continue;
      }

      // Outward normal from the cross product: manifold-3d winds triangles
      // outward in getMesh(), so (b-a) x (c-a) points outward.
      const crx = (by - ay) * (cz - az) - (bz - az) * (cy - ay);
      const cry = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
      const crz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
      const len = Math.sqrt(crx * crx + cry * cry + crz * crz);
      if (!Number.isFinite(len) || len <= 0) {
        continue;
      }

      // dot(outward normal, pull direction) < -0.01 means the face is
      // dragged back into the mould when the half is pulled out: an
      // undercut. Report its area.
      const d = (crx / len) * pullDir[0] + (cry / len) * pullDir[1] + (crz / len) * pullDir[2];
      if (d < -0.01) {
        undercutAreaMm2 += len / 2;
        undercutTriangleCount += 1;
        undercutTris.push(ax, ay, az, bx, by, bz, cx, cy, cz);
      }
    }
  };

  scanSide(plus, [nX, nY, nZ]);         // +N side pulls toward +N
  scanSide(minus, [-nX, -nY, -nZ]);    // -N side pulls toward -N
  plus.delete();
  minus.delete();

  const undercutTriangles = new Float64Array(undercutTris);

  if (zHigh === null) {
    // The parting plane misses the model entirely: nothing was cut.
    model.delete();
    box.delete();
    return { ok: false, error: "no-cross-section" };
  }
  const channelBottomZ = zHigh - 1;

  // 6. Pour channel: vertical cylinder whose axis lies in the parting plane
  //    at the model centre in the other horizontal axis (0, because the
  //    model is centred on X/Y by normalisation). The brief says the channel
  //    is "centred on the parting plane"; this lateral placement is exact for
  //    centred models, and the UI will clamp offsets in M5. Bottom at
  //    zHigh - 1, top at the box top.
  const channelX = partingAxis === "x" ? offset : 0;
  const channelY = partingAxis === "x" ? 0 : offset;
  const channel = mod.Manifold.cylinder(
    boxTopZ - channelBottomZ,
    pourDiameter / 2,
  ).translate([channelX, channelY, channelBottomZ]);

  // Material estimate: total wax volume = cavity ∪ pour channel. The
  // channel's bottom ~1 mm overlaps the cavity, so a plain sum would
  // double-count that overlap; inclusion–exclusion subtracts it once.
  // `modelChannel` is a temporary and is deleted below.
  const modelChannel = model.intersect(channel);
  let materialEstimateMl = 0;
  try {
    materialEstimateMl =
      (model.volume() + channel.volume() - modelChannel.volume()) / 1000;
  } finally {
    modelChannel.delete();
  }

  // 7. Mold: box minus the model, minus the pour channel. `shell` is an
  //    intermediate and is deleted here; the split halves are returned to
  //    the caller. splitByPlane's first result is on the +N side (half B),
  //    second on the -N side (half A).
  // manifold-3d 4.0.0 names boolean difference `subtract` (not `sub`).
  const shell = box.subtract(model);
  const mold = shell.subtract(channel);
  shell.delete();
  const [moldPlus, moldMinus] = mold.splitByPlane(normal, offset);
  mold.delete();
  let halfB = moldPlus;
  let halfA = moldMinus;

  // 8. Alignment keys (off by default — see MOLD_DEFAULTS). Four frustums
  //    near the corners of the parting face, centred half a wall thickness
  //    from each edge. Pegs on A protrude from the parting plane toward B;
  //    sockets on B are the same shape larger by the clearance, subtracted
  //    so the peg slides in with slack. The wall check above guarantees the
  //    wall is thick enough. Every peg/socket frustum is an intermediate
  //    and is deleted after use.
  if (keys) {
    const rBase = keyDiameter / 2;
    // 1 mm radial draft so the key inserts easily: a fixed design constant,
    // not a spec parameter.
    const rTip = Math.max(0.5, rBase - 1);
    const hw = wall / 2;
    const boxMax = [
      boxMin[0] + boxSize[0],
      boxMin[1] + boxSize[1],
      boxMin[2] + boxSize[2],
    ];
    const keyZLow = boxMin[2] + hw;
    const keyZHigh = boxMax[2] - hw;

    // Key centres: inset wall/2 from each edge of the parting-face rectangle.
    const centres: [number, number, number][] =
      partingAxis === "x"
        ? [
            [offset, boxMin[1] + hw, keyZLow],
            [offset, boxMin[1] + hw, keyZHigh],
            [offset, boxMax[1] - hw, keyZLow],
            [offset, boxMax[1] - hw, keyZHigh],
          ]
        : [
            [boxMin[0] + hw, offset, keyZLow],
            [boxMin[0] + hw, offset, keyZHigh],
            [boxMax[0] - hw, offset, keyZLow],
            [boxMax[0] - hw, offset, keyZHigh],
          ];

    // manifold-3d's cylinder is +Z only, with its base centre at the origin;
    // rotate maps +Z to the parting normal N (+X: [0, 90, 0], +Y:
    // [-90, 0, 0]), then translate puts the base centre on the parting plane
    // at the key position, extending keyHeight in +N.
    const rotation: [number, number, number] =
      partingAxis === "x" ? [0, 90, 0] : [-90, 0, 0];

    for (const centre of centres) {
      // Peg on A: fuse the frustum into the -N half.
      const pegBlank = mod.Manifold.cylinder(keyHeight, rBase, rTip);
      const pegOriented = pegBlank.rotate(rotation);
      pegBlank.delete();
      const peg = pegOriented.translate(centre);
      pegOriented.delete();

      const nextA = halfA.add(peg);
      peg.delete();
      halfA.delete();
      halfA = nextA;

      // Socket on B: larger by the clearance in radius and depth, cut out
      // of the +N half so the peg sits inside with slack.
      const socketBlank = mod.Manifold.cylinder(
        keyHeight + clearance,
        rBase + clearance,
        rTip + clearance,
      );
      const socketOriented = socketBlank.rotate(rotation);
      socketBlank.delete();
      const socket = socketOriented.translate(centre);
      socketOriented.delete();

      const nextB = halfB.subtract(socket);
      socket.delete();
      halfB.delete();
      halfB = nextB;
    }
  }

  // 9. Trapped air: any part of the model higher than the cross-section top
  //    cannot vent through the pour channel.
  const trappedAirWarning = modelMaxZ > zHigh + PLANE_TOLERANCE_MM;

  // 10. Hand off to the caller: box, model, channel, halfA, halfB are owned
  //    by the caller and must be freed with deleteMoldGeometry.
  return {
    ok: true,
    mold: {
      halfA,
      halfB,
      box,
      model,
      channel,
      crossSectionTopZ: zHigh,
      channelBottomZ,
      trappedAirWarning,
      undercut: { areaMm2: undercutAreaMm2, triangleCount: undercutTriangleCount, triangles: undercutTriangles },
      materialEstimateMl,
      boxBBox: {
        min: boxMin,
        max: [bb.max[0] + wall, bb.max[1] + wall, bb.max[2] + wall] as const,
      },
    },
  };
}

/**
 * Frees the WASM memory of a mold geometry produced by `makeMold`:
 * halfA, halfB, box, model and channel. Call this for every successful
 * result to avoid leaking manifold-3d WASM memory.
 */
export function deleteMoldGeometry(mold: MoldGeometry): void {
  mold.halfA.delete();
  mold.halfB.delete();
  mold.box.delete();
  mold.model.delete();
  mold.channel.delete();
}
