/**
 * Mesh normalisation for Pourwright.
 *
 * Turns the raw triangle soup from `src/stl.ts` into an indexed, welded,
 * centred mesh ready for display and for downstream manifold-3d work:
 *
 *  - duplicate vertices are merged (welded) at a fixed tolerance,
 *  - the bounding box is centred on X/Y and the base is placed at Z = 0,
 *  - face normals are recomputed from geometry (stored STL normals are
 *    never trusted),
 *  - degenerate triangles are kept for display fidelity but counted.
 *
 * Pure functions only: no DOM, no React, no three.js, no side effects on
 * import. Usable inside an ES module Web Worker. Units are millimetres
 * (STL declares no units; the UI shows the dimensions for the user to
 * confirm).
 */

import type { RawStlMesh } from "../stl";

/**
 * Coordinate quantisation step (in millimetres) used to weld duplicate
 * vertices: two corners hash to the same vertex when their coordinates
 * round to the same integer multiple of this tolerance. 1e-4 mm = 0.1 µm,
 * far below printer resolution but tight enough that genuinely distinct
 * corners of printed geometry never merge.
 *
 * The key is computed after translating the mesh next to the origin, so
 * floating-point precision stays comfortable even for models whose raw
 * coordinates are far from zero (e.g. a model sitting at 1e5 mm).
 */
export const MERGE_TOLERANCE_MM = 1e-4;

/** Axis-aligned bounding box with `min` and `max` corners as [x, y, z]. */
export interface BBox {
  readonly min: readonly [number, number, number];
  readonly max: readonly [number, number, number];
}

/** Outer dimensions in millimetres: width along X, depth along Y, height along Z. */
export interface Dims {
  readonly width: number;
  readonly depth: number;
  readonly height: number;
}

/** A normalised, indexed triangle mesh. */
export interface NormalizedMesh {
  /**
   * Unique vertices as flat [x, y, z] triples, centred on X/Y with the
   * base at Z = 0.
   */
  readonly vertices: Float64Array;
  /** Triangle indices into {@link NormalizedMesh.vertices}, 3 per triangle, in original file order. */
  readonly triangles: Uint32Array;
  /**
   * Unit face normals, 3 per triangle, recomputed from the merged vertex
   * positions. Degenerate (zero-area) triangles get a zero normal.
   */
  readonly normals: Float64Array;
  /** Bounding box of the normalised mesh. */
  readonly bbox: BBox;
  /** Outer dimensions in millimetres. */
  readonly dims: Dims;
  /** Number of triangles (unchanged from the input file). */
  readonly triangleCount: number;
  /**
   * Number of triangles kept but flagged as degenerate: repeated vertices,
   * or a face whose cross-product length is at or below
   * {@link MERGE_TOLERANCE_MM} (area ≤ 5×10⁻⁵ mm²). They are never silently
   * dropped.
   */
  readonly degenerateCount: number;
}

/**
 * Normalises a raw STL triangle soup: welds duplicate vertices, centres the
 * bounding box on X/Y, puts the base at Z = 0, recomputes face normals and
 * counts degenerate triangles. Triangle order is preserved. Does not mutate
 * the input.
 */
export function normalizeMesh(raw: RawStlMesh): NormalizedMesh {
  if (raw.triangleCount <= 0 || raw.vertices.length !== raw.triangleCount * 9) {
    throw new Error("This mesh has no usable triangles.");
  }

  const triangleCount = raw.triangleCount;
  const src = raw.vertices;

  // 1. Bounding box of the raw soup.
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (let k = 0; k < src.length; k += 3) {
    const x = src[k];
    const y = src[k + 1];
    const z = src[k + 2];
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }

  // 2. Translation: bbox centre at (0, 0) in X/Y, base at Z = 0. Applied
  //    while welding so quantisation keys stay small and precise.
  const tx = -(minX + maxX) / 2;
  const ty = -(minY + maxY) / 2;
  const tz = -minZ;

  // 3. Weld duplicates by quantised key.
  const mergedVertices: number[] = [];
  const indexByKey = new Map<string, number>();
  const triangles = new Uint32Array(triangleCount * 3);
  const normals = new Float64Array(triangleCount * 3);
  let degenerateCount = 0;

  const vertexIndex = (x: number, y: number, z: number): number => {
    const key = `${Math.round(x / MERGE_TOLERANCE_MM)},${Math.round(
      y / MERGE_TOLERANCE_MM,
    )},${Math.round(z / MERGE_TOLERANCE_MM)}`;
    const existing = indexByKey.get(key);
    if (existing !== undefined) return existing;
    const index = mergedVertices.length / 3;
    mergedVertices.push(x, y, z);
    indexByKey.set(key, index);
    return index;
  };

  for (let t = 0; t < triangleCount; t++) {
    const base = t * 9;
    const ax = src[base] + tx;
    const ay = src[base + 1] + ty;
    const az = src[base + 2] + tz;
    const bx = src[base + 3] + tx;
    const by = src[base + 4] + ty;
    const bz = src[base + 5] + tz;
    const cx = src[base + 6] + tx;
    const cy = src[base + 7] + ty;
    const cz = src[base + 8] + tz;

    const ia = vertexIndex(ax, ay, az);
    const ib = vertexIndex(bx, by, bz);
    const ic = vertexIndex(cx, cy, cz);
    triangles[t * 3] = ia;
    triangles[t * 3 + 1] = ib;
    triangles[t * 3 + 2] = ic;

    // 4. Face normal from merged positions; stored STL normals ignored.
    const e1x = bx - ax;
    const e1y = by - ay;
    const e1z = bz - az;
    const e2x = cx - ax;
    const e2y = cy - ay;
    const e2z = cz - az;
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    const lengthSq = nx * nx + ny * ny + nz * nz;

    const repeatedVertex = ia === ib || ib === ic || ia === ic;
    const zeroArea = lengthSq <= MERGE_TOLERANCE_MM * MERGE_TOLERANCE_MM;
    if (repeatedVertex || zeroArea) {
      // Keep the triangle for display fidelity, but flag it and give it a
      // zero normal (there is no well-defined face direction).
      degenerateCount++;
      continue;
    }

    const invLength = 1 / Math.sqrt(lengthSq);
    normals[t * 3] = nx * invLength;
    normals[t * 3 + 1] = ny * invLength;
    normals[t * 3 + 2] = nz * invLength;
  }

  const vertices = Float64Array.from(mergedVertices);

  // 5. Bounding box and dimensions of the normalised result.
  let bMinX = Infinity;
  let bMinY = Infinity;
  let bMinZ = Infinity;
  let bMaxX = -Infinity;
  let bMaxY = -Infinity;
  let bMaxZ = -Infinity;
  for (let k = 0; k < vertices.length; k += 3) {
    const x = vertices[k];
    const y = vertices[k + 1];
    const z = vertices[k + 2];
    if (x < bMinX) bMinX = x;
    if (y < bMinY) bMinY = y;
    if (z < bMinZ) bMinZ = z;
    if (x > bMaxX) bMaxX = x;
    if (y > bMaxY) bMaxY = y;
    if (z > bMaxZ) bMaxZ = z;
  }

  return {
    vertices,
    triangles,
    normals,
    bbox: {
      min: [bMinX, bMinY, bMinZ],
      max: [bMaxX, bMaxY, bMaxZ],
    },
    dims: {
      width: bMaxX - bMinX,
      depth: bMaxY - bMinY,
      height: bMaxZ - bMinZ,
    },
    triangleCount,
    degenerateCount,
  };
}