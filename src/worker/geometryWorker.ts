/// <reference lib="webworker" />

/**
 * Pourwright — geometry Web Worker.
 *
 * All geometry runs here: parse → normalise → manifold-3d validate, with a
 * progress event at each phase. The manifold WASM is loaded through a Vite
 * `?url` import passed as `locateFile`, so the worker is fully
 * client-side with no remote assets.
 *
 * Posts `{ kind: "progress" }`, `{ kind: "done" }` or `{ kind: "failed" }`
 * back to the main thread. A broken mesh is rejected verbatim with
 * BROKEN_MESH_MESSAGE and never posted.
 */

import { checkMesh, initManifold } from "../geometry/manifold";
import {
  DoneEvent,
  FailedEvent,
  MakeMoldRequest,
  MoldDoneEvent,
  MoldFailedEvent,
  ProgressEvent,
  WorkerRequest,
} from "./messages";
import { BROKEN_MESH_MESSAGE } from "./messages";
import { deleteMoldGeometry, makeMold, type MoldGeometry } from "../geometry/mold";
import { computeFaceNormals, type MoldHalfData } from "../geometry/mold-export";
import { normalizeMesh, type NormalizedMesh } from "../geometry/mesh";
import { parseStl, type RawStlMesh } from "../stl";
import { createEgg } from "../geometry/egg";
import type { Manifold } from "manifold-3d";
import wasmUrl from "manifold-3d/manifold.wasm?url";

const GENERIC_ERROR = "Something went wrong while processing the model. Please try again.";

/** The mesh most recently loaded and validated, owned by this worker. */
let currentMesh: NormalizedMesh | null = null;

function postProgress(id: number, phase: ProgressEvent["phase"]): void {
  postMessage({ kind: "progress", id, phase } satisfies ProgressEvent);
}

/**
 * Extracts plain, transferable typed arrays from a manifold `Mesh`.
 * (Worker-side: it has the Manifold, so it can call getMesh().)
 */
function manifoldToHalfData(m: Manifold): MoldHalfData {
  const g = m.getMesh();
  const numProp = g.numProp;
  const vp = g.vertProperties;
  const vertices = new Float64Array(vp.length);
  for (let i = 0; i < vp.length; i++) {
    vertices[i] = vp[i];
  }
  const triangles = new Uint32Array(g.triVerts);
  const normals = computeFaceNormals(vertices, triangles);
  return { vertices, triangles, normals, triangleCount: g.numTri };
}

async function handleRequest(request: WorkerRequest): Promise<void> {
  const { id } = request;

  postProgress(id, "preparing");
  const mod = await initManifold({ locateFile: () => wasmUrl });

  // --- load path ----------------------------------------------------------
  if (request.kind === "load-example" || request.kind === "load-file") {
    let mesh: NormalizedMesh;
    if (request.kind === "load-example") {
      postProgress(id, "normalising");
      mesh = normalizeMesh(createEgg());
    } else {
      let raw: RawStlMesh;
      try {
        postProgress(id, "parsing");
        raw = parseStl(request.buffer);
      } catch (error) {
        postMessage({
          kind: "failed",
          id,
          reason: "invalid-stl",
          message: error instanceof Error ? error.message : String(error),
        } satisfies FailedEvent);
        return;
      }
      postProgress(id, "normalising");
      mesh = normalizeMesh(raw);
    }

    postProgress(id, "checking");
    const result = checkMesh(mod, mesh);
    if (!result.ok) {
      currentMesh = null;
      postMessage({
        kind: "failed",
        id,
        reason: "broken",
        message: BROKEN_MESH_MESSAGE,
      } satisfies FailedEvent);
      return;
    }
    // Cache an intact copy BEFORE posting: the done event transfers (and
    // thereby detaches) these buffers in this worker, which would leave a
    // cached reference to result.mesh with empty arrays — every later
    // make-mold would then build against nothing.
    currentMesh = {
      ...result.mesh,
      vertices: Float64Array.from(result.mesh.vertices),
      normals: Float64Array.from(result.mesh.normals),
      triangles: Uint32Array.from(result.mesh.triangles),
    };
    const { vertices, normals, triangles } = result.mesh;
    postMessage(
      {
        kind: "done",
        id,
        mesh: result.mesh,
        triangleCount: result.mesh.triangleCount,
        name: request.kind === "load-file" ? request.name : "example egg",
      } satisfies DoneEvent,
      [vertices.buffer, normals.buffer, triangles.buffer],
    );
    return;
  }

  // --- mold path ----------------------------------------------------------
  if (request.kind === "make-mold") {
    if (!currentMesh) {
      postMessage({
        kind: "mold-failed",
        id,
        reason: "internal",
        message: GENERIC_ERROR,
      } satisfies MoldFailedEvent);
      return;
    }
    postProgress(id, "molding");
    let mold: MoldGeometry | null = null;
    try {
      const result = makeMold(mod, currentMesh, request.params);
      if (!result.ok) {
        postMessage({
          kind: "mold-failed",
          id,
          reason: result.error,
          ...(result.error === "keys-dont-fit" ? { message: result.message } : {}),
        } satisfies MoldFailedEvent);
        return;
      }
      mold = result.mold;
      const halfA = manifoldToHalfData(mold.halfA);
      const halfB = manifoldToHalfData(mold.halfB);
      const undercutTriangles = Float64Array.from(mold.undercut.triangles);
      postMessage(
        {
          kind: "mold-done",
          id,
          halfA,
          halfB,
          undercutTriangles,
          undercutAreaMm2: mold.undercut.areaMm2,
          undercutTriangleCount: mold.undercut.triangleCount,
          materialEstimateMl: mold.materialEstimateMl,
          trappedAirWarning: mold.trappedAirWarning,
          boxBBox: mold.boxBBox,
          crossSectionTopZ: mold.crossSectionTopZ,
        } satisfies MoldDoneEvent,
        // Transfer every typed-array buffer out to the main thread.
        [
          halfA.vertices.buffer,
          halfA.triangles.buffer,
          halfA.normals.buffer,
          halfB.vertices.buffer,
          halfB.triangles.buffer,
          halfB.normals.buffer,
          undercutTriangles.buffer,
        ],
      );
    } finally {
      if (mold) deleteMoldGeometry(mold); // the worker owns and frees the Manifold
    }
    return;
  }
}

self.onmessage = async (event: MessageEvent<WorkerRequest>): Promise<void> => {
  try {
    await handleRequest(event.data);
  } catch (error) {
    // Never leave a request hanging: report the failure on the same channel
    // the request arrived on (load → "failed", mold → "mold-failed").
    if (event.data.kind === "make-mold") {
      postMessage({
        kind: "mold-failed",
        id: event.data.id,
        reason: "internal",
        message: GENERIC_ERROR,
      } satisfies MoldFailedEvent);
    } else {
      postMessage({
        kind: "failed",
        id: event.data.id,
        reason: "internal",
        message: GENERIC_ERROR,
      } satisfies FailedEvent);
    }
  }
};
