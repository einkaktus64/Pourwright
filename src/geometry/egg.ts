/**
 * Example egg geometry for Pourwright.
 *
 * Generates a closed, watertight, egg-shaped triangle mesh entirely in code —
 * the app's "Try an example" shape and the fixture for the STL export
 * round-trip test. Units are millimetres, Z up.
 *
 * The surface is a surface of revolution over latitude θ ∈ [0, π] and
 * longitude φ ∈ [0, 2π). The radius profile r(θ) = sin θ · (1 + k·cos θ)
 * makes one end fuller than the other (a real egg, not a capsule): with the
 * default taper k = 0.15 the fat end sits at Z = 0 and the top tapers to a
 * point at Z = height.
 *
 * Each latitude/longitude quad is split into two triangles with consistent
 * outward winding. The poles are single vertices with triangle fans, so
 * there are no degenerate quads and no zero-area triangles — not at the
 * poles, anywhere. The mesh is closed by construction: every edge is shared
 * by exactly two triangles.
 *
 * Pure, deterministic, no imports with side effects. Safe inside an ES module
 * Web Worker. Returns a raw, unmerged triangle soup (9 floats per triangle)
 * matching `RawStlMesh`, ready for `normalizeMesh`.
 *
 * Defaults: 30 × 22 × 42 mm (width × depth × height), 33 latitude steps,
 * 32 longitude segments → 2,048 triangles and 1,026 unique vertices after
 * welding.
 */

import type { RawStlMesh } from "../stl";

/** Default dimensions in millimetres: width along X, depth along Y, height along Z. */
const DEFAULT_WIDTH = 30;
const DEFAULT_DEPTH = 22;
const DEFAULT_HEIGHT = 42;

/** Default tessellation: latitude steps (θ intervals) and longitude segments (φ divisions). */
const DEFAULT_LAT_STEPS = 33;
const DEFAULT_LON_STEPS = 32;

/** Default asymmetry of the radius profile: r(θ) = sin θ · (1 + k·cos θ). */
const DEFAULT_TAPER = 0.15;

/** Construction options for {@link createEgg}. All optional, all with sensible defaults. */
export interface EggOptions {
  /** Width along X, mm. Default 30. */
  readonly width?: number;
  /** Depth along Y, mm. Default 22. */
  readonly depth?: number;
  /** Height along Z, mm. Default 42. */
  readonly height?: number;
  /**
   * Number of latitude steps (θ intervals, ≥ 2). The poles are steps 0 and
   * `latSteps`; the rings in between carry `lonSteps` vertices each.
   * Default 33.
   */
  readonly latSteps?: number;
  /** Number of longitude segments (φ divisions, ≥ 3). Default 32. */
  readonly lonSteps?: number;
  /**
   * Asymmetry of the radius profile in (−1, 1). Positive makes the θ = 0
   * end (Z = 0) fuller and the θ = π end (Z = height) pointier.
   * Default 0.15.
   */
  readonly taper?: number;
}

/**
 * Builds a closed egg-shaped triangle soup.
 *
 * Deterministic: identical arguments always produce identical output.
 * Throws a plain `Error` on invalid options.
 */
export function createEgg(options: Readonly<EggOptions> = {}): RawStlMesh {
  const width = options.width ?? DEFAULT_WIDTH;
  const depth = options.depth ?? DEFAULT_DEPTH;
  const height = options.height ?? DEFAULT_HEIGHT;
  const latSteps = options.latSteps ?? DEFAULT_LAT_STEPS;
  const lonSteps = options.lonSteps ?? DEFAULT_LON_STEPS;
  const taper = options.taper ?? DEFAULT_TAPER;

  if (!Number.isFinite(width) || width <= 0) {
    throw new Error(`createEgg: width must be a positive number, got ${width}.`);
  }
  if (!Number.isFinite(depth) || depth <= 0) {
    throw new Error(`createEgg: depth must be a positive number, got ${depth}.`);
  }
  if (!Number.isFinite(height) || height <= 0) {
    throw new Error(`createEgg: height must be a positive number, got ${height}.`);
  }
  if (!Number.isInteger(latSteps) || latSteps < 2) {
    throw new Error(
      `createEgg: latSteps must be an integer ≥ 2, got ${latSteps}.`,
    );
  }
  if (!Number.isInteger(lonSteps) || lonSteps < 3) {
    throw new Error(
      `createEgg: lonSteps must be an integer ≥ 3, got ${lonSteps}.`,
    );
  }
  if (!Number.isFinite(taper) || taper <= -1 || taper >= 1) {
    throw new Error(
      `createEgg: taper must be in (−1, 1), got ${taper}.`,
    );
  }

  // 1. Unit meridian profile: radius r(θ) and height z(θ) per latitude ring.
  const radius = new Array<number>(latSteps + 1);
  const z = new Array<number>(latSteps + 1);
  let maxRadius = 0;
  for (let i = 0; i <= latSteps; i++) {
    const theta = (Math.PI * i) / latSteps;
    const r = Math.sin(theta) * (1 + taper * Math.cos(theta));
    radius[i] = r;
    z[i] = (height * (1 - Math.cos(theta))) / 2; // 0 at θ = 0, height at θ = π
    if (r > maxRadius) maxRadius = r;
  }

  // Scale X and Y independently so the egg hits its stated width and depth
  // exactly (cross-sections are circular in profile space).
  const scaleX = (width / 2) / maxRadius;
  const scaleY = (depth / 2) / maxRadius;

  // 2. Unique vertex positions: bottom pole (index 0), one ring per latitude
  //    step 1..latSteps-1, top pole (last index). Poles are single vertices
  //    — no duplicated pole corners, so no degenerate cap triangles.
  const positions: number[] = [];
  positions.push(0, 0, z[0]); // bottom pole

  const ringIndex = (i: number, j: number): number =>
    1 + (i - 1) * lonSteps + j;

  for (let i = 1; i < latSteps; i++) {
    const r = radius[i];
    const zi = z[i];
    for (let j = 0; j < lonSteps; j++) {
      const phi = (2 * Math.PI * j) / lonSteps;
      positions.push(scaleX * r * Math.cos(phi));
      positions.push(scaleY * r * Math.sin(phi));
      positions.push(zi);
    }
  }

  const bottomPole = 0;
  const topPole = positions.length / 3;
  positions.push(0, 0, z[latSteps]); // top pole

  const vertex = (index: number): [number, number, number] => {
    const base = index * 3;
    return [positions[base], positions[base + 1], positions[base + 2]];
  };

  // 3. Unmerged triangle soup (9 floats per triangle) with consistent
  //    outward winding.
  const soup: number[] = [];
  const emit = (a: number, b: number, c: number): void => {
    const [ax, ay, az] = vertex(a);
    const [bx, by, bz] = vertex(b);
    const [cx, cy, cz] = vertex(c);
    soup.push(ax, ay, az, bx, by, bz, cx, cy, cz);
  };

  // Bottom cap (fan around the bottom pole at Z = 0): outward normal points -Z.
  for (let j = 0; j < lonSteps; j++) {
    const jNext = (j + 1) % lonSteps;
    emit(bottomPole, ringIndex(1, jNext), ringIndex(1, j));
  }

  // Middle: one strip of quads between ring i and ring i+1, each split into
  // two triangles. (a, c, b) and (a, d, c) wind outward for X/Y increasing.
  for (let i = 1; i < latSteps - 1; i++) {
    for (let j = 0; j < lonSteps; j++) {
      const jNext = (j + 1) % lonSteps;
      const a = ringIndex(i, j);
      const b = ringIndex(i + 1, j);
      const c = ringIndex(i + 1, jNext);
      const d = ringIndex(i, jNext);
      emit(a, c, b);
      emit(a, d, c);
    }
  }

  // Top cap (fan around the top pole at Z = height): outward normal points +Z.
  for (let j = 0; j < lonSteps; j++) {
    const jNext = (j + 1) % lonSteps;
    emit(topPole, ringIndex(latSteps - 1, j), ringIndex(latSteps - 1, jNext));
  }

  const triangleCount = soup.length / 9;
  return {
    format: "ascii",
    vertices: Float64Array.from(soup),
    triangleCount,
    declaredTriangleCount: triangleCount,
  };
}
