/**
 * Pourwright — main-thread wrapper for the geometry Web Worker.
 *
 * Lazily creates the worker once via
 * `new Worker(new URL("./geometryWorker.ts", import.meta.url), { type: "module" })`
 * (Vite handles this natively in dev and build), tags every request with an
 * id, drops responses for superseded ids, and reports progress phases
 * through a callback.
 *
 * A failed request rejects with a MeshLoadError carrying the failure reason
 * so the UI can show the right message. If the worker errors or becomes
 * unresponsive, the pending request rejects with a generic error and the
 * worker is recreated on the next request, so the app recovers.
 *
 * Two request channels share the one worker but have separate pending slots:
 * `requestMesh` (loads) and `requestMold` (mold builds). Starting a load
 * rejects a pending mold with SupersededError (the mesh changed, so the mold
 * is stale); starting a mold replaces any earlier pending mold the same way.
 * Stale responses are dropped by id.
 */

import type { DoneEvent, MoldDoneEvent, WorkerEvent, WorkerRequest } from "./messages";
import type { MoldParams } from "../geometry/mold";

// Inlined in the Worker constructor on purpose: Vite's worker plugin only
// bundles a separate worker chunk when `new URL(..., import.meta.url)` is
// passed directly to `new Worker(...)`. Assigning it to a variable first
// makes rolldown inline the worker file as a data URL instead.

const GENERIC_ERROR = "Something went wrong while processing the model. Please try again.";

export type ProgressHandler = (phase: string) => void;

export type MeshLoadErrorReason =
  | "broken"
  | "invalid-stl"
  | "internal"
  | "keys-dont-fit"
  | "no-cross-section"
  | "broken-mesh"
  | "superseded";

export interface MeshLoadErrorInit {
  reason: MeshLoadErrorReason;
  message: string;
}

/**
 * Thrown when a request fails. `reason` tells the UI which message to show:
 * "broken" / "broken-mesh" → the exact broken-mesh message,
 * "invalid-stl" → the parser's plain message, "no-cross-section" → the
 * parting-plane-misses warning, "keys-dont-fit" → mold.ts's explanation
 * verbatim, "internal" / "superseded" → generic or no-op respectively.
 */
export class MeshLoadError extends Error {
  declare readonly reason: MeshLoadErrorReason;
  constructor(readonly init: MeshLoadErrorInit) {
    super(init.message);
    this.name = "MeshLoadError";
    this.reason = init.reason;
  }
}

/**
 * Thrown when a newer request supersedes this one. The App treats it as a
 * no-op (not an error banner): a newer request already owns the state.
 */
export class SupersededError extends MeshLoadError {
  constructor(message = "This request was superseded by a newer one.") {
    super({ reason: "superseded", message });
    this.name = "SupersededError";
  }
}

let worker: Worker | null = null;
let pending: {
  id: number;
  resolve: (value: DoneEvent) => void;
  reject: (error: Error) => void;
  onProgress: ProgressHandler;
} | null = null;
let pendingMold: {
  id: number;
  resolve: (value: MoldDoneEvent) => void;
  reject: (error: Error) => void;
  onProgress: ProgressHandler;
} | null = null;
let nextId = 0;
let nextMoldId = 0;

function failPending(error: Error): void {
  if (pending) {
    pending.reject(error);
    pending = null;
  }
  // A worker crash also abandons any pending mold build — reject it too so
  // its promise (and the UI's "Building the mold…" state) cannot hang.
  if (pendingMold) {
    pendingMold.reject(error);
    pendingMold = null;
  }
  worker = null; // recreate on the next request so the app recovers
}

function createWorker(): Worker {
  const w = new Worker(
    new URL("./geometryWorker.ts", import.meta.url),
    { type: "module" },
  );
  const kill = (): void =>
    failPending(new MeshLoadError({ reason: "internal", message: GENERIC_ERROR }));
  w.onerror = kill;
  w.onmessageerror = kill;
  w.onmessage = (event: MessageEvent<WorkerEvent>) => {
    const data = event.data;

    if (data.kind === "progress") {
      const slot =
        pending?.id === data.id ? pending : pendingMold?.id === data.id ? pendingMold : null;
      slot?.onProgress(data.phase);
      return;
    }
    if (data.kind === "done" && pending?.id === data.id) {
      pending.resolve(data);
      pending = null;
      return;
    }
    if (data.kind === "failed" && pending?.id === data.id) {
      pending.reject(
        new MeshLoadError({
          reason: data.reason,
          message: data.message ?? GENERIC_ERROR,
        }),
      );
      pending = null;
      worker = null;
      return;
    }
    if (data.kind === "mold-done" && pendingMold?.id === data.id) {
      pendingMold.resolve(data);
      pendingMold = null;
      return;
    }
    if (data.kind === "mold-failed" && pendingMold?.id === data.id) {
      pendingMold.reject(
        new MeshLoadError({
          reason: data.reason,
          message: data.message ?? GENERIC_ERROR,
        }),
      );
      pendingMold = null;
      return;
    }
    // Stale response: a newer request has superseded this one — drop it.
  };
  return w;
}

function ensureWorker(): Worker {
  if (!worker) worker = createWorker();
  return worker;
}

/**
 * Posts a geometry load request to the worker. A request with an
 * `ArrayBuffer` transfers it into the worker. Returns a promise that resolves
 * with the done event or rejects with MeshLoadError.
 *
 * Calling this while a request is pending supersedes the older one: its
 * promise is abandoned and any late response is dropped by id, so
 * double-submits are harmless. Starting a load also rejects any pending mold
 * build with SupersededError, since the mesh changed.
 */
export function requestMesh(
  request: Omit<WorkerRequest, "id">,
  { onProgress: handler }: { onProgress: ProgressHandler },
): Promise<DoneEvent> {
  const id = ++nextId;

  // A load supersedes a pending mold build: the mesh is about to change.
  if (pendingMold) {
    const old = pendingMold;
    pendingMold = null;
    old.reject(new SupersededError());
  }
  pending = null; // supersede any earlier, still-pending load request
  return new Promise((resolve, reject) => {
    pending = { id, resolve, reject, onProgress: handler };
    const w = ensureWorker();
    if ("buffer" in request && request.buffer instanceof ArrayBuffer) {
      w.postMessage({ ...request, id }, [request.buffer]);
    } else {
      w.postMessage({ ...request, id });
    }
  });
}

/**
 * Posts a mold-build request to the worker carrying `MoldParams`. Resolves
 * with the `mold-done` event (plain transferable data) or rejects with
 * MeshLoadError.
 *
 * Starting a mold replaces any earlier pending mold build (supersede by id),
 * so overlapping rebuilds from rapid input changes are safe.
 */
export function requestMold(
  params: MoldParams,
  { onProgress: handler }: { onProgress: ProgressHandler },
): Promise<MoldDoneEvent> {
  const id = ++nextMoldId;

  if (pendingMold) {
    const old = pendingMold;
    pendingMold = null;
    old.reject(new SupersededError());
  }
  return new Promise((resolve, reject) => {
    pendingMold = { id, resolve, reject, onProgress: handler };
    const w = ensureWorker();
    w.postMessage({ kind: "make-mold", id, params });
  });
}
