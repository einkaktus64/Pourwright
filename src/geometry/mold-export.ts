/**
 * Pourwright — mold half export orientation.
 *
 * Pure vertex math: no DOM, no React, no three.js, no manifold-3d. Safe to
 * import from the main thread, the Web Worker and vitest's Node environment.
 */

/** One mold half as plain indexed geometry, in MOLD space (same coords as the model). */
export interface MoldHalfData {
  /** Indexed positions, [x, y, z, ...]. */
  readonly vertices: Float64Array;
  /** Indices into {@link MoldHalfData.vertices}, 3 per triangle. */
  readonly triangles: Uint32Array;
  /** Per-face unit normals, 3 per triangle (zero vector if degenerate). */
  readonly normals: Float64Array;
  readonly triangleCount: number;
}

/** Which half: "a" (the -N half) or "b" (the +N half). */
export type HalfId = "a" | "b";

/**
 * Unit vector helpers used by {@link orientHalfForPrint}.
 */
function cross(ax: number, ay: number, az: number, bx: number, by: number, bz: number): [number, number, number] {
  return [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx];
}

function length(x: number, y: number, z: number): number {
  return Math.sqrt(x * x + y * y + z * z);
}

/**
 * Recomputes per-face unit normals from the winding: for each triangle
 * (i0, i1, i2) with positions a, b, c, n = normalize((b - a) x (c - a)),
 * zero vector if the cross length is 0. Same convention as normalizeMesh.
 */
export function computeFaceNormals(vertices: Float64Array, triangles: Uint32Array): Float64Array {
  const normals = new Float64Array(triangles.length);
  for (let t = 0; t < triangles.length; t += 3) {
    const i0 = triangles[t];
    const i1 = triangles[t + 1];
    const i2 = triangles[t + 2];
    const a = i0 * 3;
    const b = i1 * 3;
    const c = i2 * 3;
    const [nx, ny, nz] = cross(
      vertices[b] - vertices[a], vertices[b + 1] - vertices[a + 1], vertices[b + 2] - vertices[a + 2],
      vertices[c] - vertices[a], vertices[c + 1] - vertices[a + 1], vertices[c + 2] - vertices[a + 2],
    );
    const len = length(nx, ny, nz);
    if (!Number.isFinite(len) || len <= 0) {
      normals[t] = 0;
      normals[t + 1] = 0;
      normals[t + 2] = 0;
      continue;
    }
    const inv = 1 / len;
    normals[t] = nx * inv;
    normals[t + 1] = ny * inv;
    normals[t + 2] = nz * inv;
  }
  return normals;
}

/**
 * Rotate a half so its parting face points up (+Z) and it rests at Z = 0,
 * ready for printing. Returns a NEW MoldHalfData; the input is untouched.
 *
 * Orientation math (right-handed rotations):
 *  - Half "a" (parting-face outward normal +N) rotated to +Z:
 *      axis "x" (+X -> +Z): rotate about Y by -90°  (x, y, z) -> (-z, y, x)
 *      axis "y" (+Y -> +Z): rotate about X by +90°  (x, y, z) -> (x, -z, y)
 *  - Half "b" (parting-face outward normal -N) rotated to +Z:
 *      axis "x" (-X -> +Z): rotate about Y by +90°  (x, y, z) -> (z, y, -x)
 *      axis "y" (-Y -> +Z): rotate about X by -90°  (x, y, z) -> (x, z, -y)
 *
 * After rotating, all vertices are translated by -minZ so the lowest point
 * rests at Z = 0. Normals are recomputed from the rotated winding.
 */
export function orientHalfForPrint(
  half: MoldHalfData,
  partingAxis: "x" | "y",
  which: HalfId,
): MoldHalfData {
  const { vertices, triangles } = half;
  const count = vertices.length;
  const out = new Float64Array(count);
  const isX = partingAxis === "x";
  const flip = which === "b";

  for (let i = 0; i < count; i += 3) {
    const x = vertices[i];
    const y = vertices[i + 1];
    const z = vertices[i + 2];
    let nx: number;
    let ny: number;
    let nz: number;
    if (isX) {
      // rotY: half a -> -90° (s = -1): (-z, y, x); half b -> +90° (s = +1): (z, y, -x)
      const s = flip ? 1 : -1;
      nx = s * z;
      ny = y;
      nz = -s * x;
    } else {
      // rotX: half a -> +90°: (x, -z, y); half b -> -90°: (x, z, -y)
      nx = x;
      ny = flip ? z : -z;
      nz = flip ? -y : y;
    }
    out[i] = nx;
    out[i + 1] = ny;
    out[i + 2] = nz;
  }

  // Translate so the lowest point rests at Z = 0.
  let minZ = Infinity;
  for (let i = 2; i < count; i += 3) {
    if (out[i] < minZ) minZ = out[i];
  }
  const shift = minZ === Infinity ? 0 : -minZ;
  if (shift !== 0) {
    for (let i = 2; i < count; i += 3) {
      out[i] += shift;
    }
  }

  const normals = computeFaceNormals(out, triangles);
  return {
    vertices: out,
    triangles: new Uint32Array(triangles),
    normals,
    triangleCount: half.triangleCount,
  };
}
