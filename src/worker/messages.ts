/**
 * Pourwright — typed message contract between the main thread and the
 * geometry Web Worker.
 *
 * Pure: no DOM, no Vite-specific imports (no `?url`), no side effects on
 * import. Safe to import from the main thread, the worker, and vitest's
 * Node environment.
 */

import type { NormalizedMesh } from "../geometry/mesh";
import type { MoldParams } from "../geometry/mold";
import type { HalfId, MoldHalfData } from "../geometry/mold-export";

/**
 * Exact user-facing text shown when manifold rejects a mesh. The worker
 * sends this for reason "broken" and the UI always displays it verbatim —
 * manifold's internal status is never surfaced to the user.
 */
export const BROKEN_MESH_MESSAGE =
  "This model has holes or overlapping surfaces. Repair it in your slicer or a mesh tool, then load it again.";

/** Tag stamped on every request so a newer load can supersede an older one. */
export type RequestId = number;

/** A request the main thread sends to the worker. */
export interface LoadFileRequest {
  readonly kind: "load-file";
  readonly id: RequestId;
  /** The file's ArrayBuffer, transferred into the worker. */
  readonly buffer: ArrayBuffer;
  readonly name: string;
}

export interface LoadExampleRequest {
  readonly kind: "load-example";
  readonly id: RequestId;
}

export type WorkerRequest = LoadFileRequest | LoadExampleRequest | MakeMoldRequest;

export interface MakeMoldRequest {
  readonly kind: "make-mold";
  readonly id: RequestId;
  readonly params: MoldParams;
}

/** A progress event the worker posts while a request is in flight. */
export interface ProgressEvent {
  readonly kind: "progress";
  readonly id: RequestId;
  readonly phase: "preparing" | "parsing" | "normalising" | "checking" | "molding";
}

/** Success: the validated mesh. Never posted for a broken mesh. */
export interface DoneEvent {
  readonly kind: "done";
  readonly id: RequestId;
  readonly mesh: NormalizedMesh;
  readonly triangleCount: number;
  readonly name: string;
}

/** Failure: reason "broken" carries BROKEN_MESH_MESSAGE verbatim. */
export interface FailedEvent {
  readonly kind: "failed";
  readonly id: RequestId;
  readonly reason: "broken" | "invalid-stl" | "internal";
  readonly message?: string;
}

/** Success: the two mold halves plus derived data, as plain transferable data. */
export interface MoldDoneEvent {
  readonly kind: "mold-done";
  readonly id: RequestId;
  readonly halfA: MoldHalfData;
  readonly halfB: MoldHalfData;
  /** Flat positions of undercut-flagged triangles, 9 per triangle, model space. */
  readonly undercutTriangles: Float64Array;
  readonly undercutAreaMm2: number;
  readonly undercutTriangleCount: number;
  readonly materialEstimateMl: number;
  readonly trappedAirWarning: boolean;
  readonly boxBBox: {
    readonly min: readonly [number, number, number];
    readonly max: readonly [number, number, number];
  };
  readonly crossSectionTopZ: number;
}

/** Failure: reason "keys-dont-fit" carries mold.ts's explanation verbatim. */
export interface MoldFailedEvent {
  readonly kind: "mold-failed";
  readonly id: RequestId;
  readonly reason: "keys-dont-fit" | "no-cross-section" | "broken-mesh" | "internal";
  readonly message?: string;
}

export type WorkerEvent = ProgressEvent | DoneEvent | FailedEvent | MoldDoneEvent | MoldFailedEvent;
