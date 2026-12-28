/**
 * Manifold validation for Pourwright.
 *
 * Pure wrapper around manifold-3d that validates a normalised mesh through a
 * manifold round trip: the mesh is ingested into manifold-3d, checked for
 * oriented 2-manifoldness, and extracted back out. The Web Worker (T9/T10)
 * uses this to reject broken meshes and to hand the viewer a verified mesh.
 *
 * Importing "manifold-3d" at module top level is intentional and side-effect
 * free: the WASM module is only instantiated inside initManifold().
 */

import Module, {
  type ErrorStatus,
  type Manifold,
  type ManifoldToplevel,
  type Mesh,
} from "manifold-3d";
import { normalizeMesh, type NormalizedMesh } from "./mesh";
import type { RawStlMesh } from "../stl";

/** The initialized manifold-3d module: Mesh, Manifold, ManifoldError, … */
export type ManifoldModule = ManifoldToplevel;

/** The result of checking a mesh through manifold-3d. */
export type CheckResult =
  | { ok: true; mesh: NormalizedMesh }
  | { ok: false; status: ErrorStatus };

/**
 * The initialized manifold-3d module, cached so repeated calls reuse the same
 * WASM instance instead of re-instantiating it.
 */
let initialized: Promise<ManifoldModule> | null = null;

/**
 * Initializes the manifold-3d WASM module and returns its toplevel API
 * (`Mesh`, `Manifold`, `ManifoldError`, …).
 *
 * In Node (vitest) call with no config; the Web Worker (T9/T10) passes a
 * `locateFile` for the browser/WASM URL. Safe to call more than once: the
 * same module instance is returned.
 */
export async function initManifold(opts?: { locateFile?: () => string }): Promise<ManifoldModule> {
  if (!initialized) {
    initialized = (async () => {
      // `Module`'s config requires `locateFile` to be present when given at
      // all, so only pass it through when the caller provided one.
      const config =
        opts?.locateFile === undefined ? undefined : { locateFile: opts.locateFile };
      const mod = await Module(config);
      mod.setup();
      return mod;
    })();
  }
  return initialized;
}

/**
 * Converts a normalised mesh into a manifold-3d `Manifold`.
 *
 * manifold-3d reads positions as float32 while the normalised mesh is
 * float64, so the vertex properties are narrowed here. The `Manifold`
 * constructor evaluates the mesh eagerly and throws `mod.ManifoldError`
 * (carrying the `ErrorStatus` as its `code`) for invalid input — a
 * non-manifold or non-finite mesh never produces a `Manifold` object.
 *
 * The caller owns the returned `Manifold` and must call `delete()` on it.
 */
export function meshToManifold(mod: ManifoldModule, mesh: NormalizedMesh): Manifold {
  const { vertices, triangles } = mesh;

  // manifold-3d reads positions as float32; the normalised mesh is float64.
  const vertProperties = new Float32Array(vertices.length);
  for (let i = 0; i < vertices.length; i++) {
    vertProperties[i] = vertices[i];
  }

  return new mod.Manifold(new mod.Mesh({ numProp: 3, vertProperties, triVerts: triangles }));
}

/**
 * Validates a normalised mesh through manifold-3d and returns it back (the
 * round trip).
 *
 * Returns `{ ok: true, mesh }` with the viewer-ready, re-normalised mesh
 * when the input is an oriented 2-manifold with finite vertices, or
 * `{ ok: false, status }` with the manifold-3d `ErrorStatus` otherwise.
 *
 * Pure: no DOM, no React, no three.js, no Vite-specific imports.
 */
export function checkMesh(mod: ManifoldModule, mesh: NormalizedMesh): CheckResult {
  let manifold: Manifold;
  try {
    manifold = meshToManifold(mod, mesh);
  } catch (error) {
    if (error instanceof mod.ManifoldError) {
      return { ok: false, status: error.code };
    }
    throw error;
  }

  const status = manifold.status();
  if (status !== "NoError") {
    manifold.delete();
    return { ok: false, status };
  }

  // Extract the validated mesh back out: positions and triangle corners.
  const out = manifold.getMesh();
  const numTri = out.numTri;
  const numProp = out.numProp;
  const triVerts = out.triVerts;
  const vertProps = out.vertProperties;
  const soup = new Float64Array(numTri * 9);
  for (let t = 0; t < numTri; t++) {
    const base = t * 9;
    const a = numProp * triVerts[t * 3];
    const b = numProp * triVerts[t * 3 + 1];
    const c = numProp * triVerts[t * 3 + 2];
    soup[base] = vertProps[a];
    soup[base + 1] = vertProps[a + 1];
    soup[base + 2] = vertProps[a + 2];
    soup[base + 3] = vertProps[b];
    soup[base + 4] = vertProps[b + 1];
    soup[base + 5] = vertProps[b + 2];
    soup[base + 6] = vertProps[c];
    soup[base + 7] = vertProps[c + 1];
    soup[base + 8] = vertProps[c + 2];
  }
  manifold.delete();

  const raw: RawStlMesh = { format: "binary", vertices: soup, triangleCount: numTri };
  return { ok: true, mesh: normalizeMesh(raw) };
}
