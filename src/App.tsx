import { useCallback, useEffect, useRef, useState } from "react";
import { exportBinaryStl } from "./stl";
import { moldHalfFilename } from "./filename";
import type { NormalizedMesh } from "./geometry/mesh";
import type { MoldParams } from "./geometry/mold";
import { MOLD_DEFAULTS } from "./geometry/mold";
import { orientHalfForPrint } from "./geometry/mold-export";
import type { MoldDisplay } from "./viewer/Scene";
import Viewer from "./viewer/Viewer";
import {
  requestMesh,
  requestMold,
  MeshLoadError,
  SupersededError,
} from "./worker/client";
import type { WorkerRequest, MoldDoneEvent } from "./worker/messages";
import { BROKEN_MESH_MESSAGE } from "./worker/messages";
import Banner from "./ui/Banner";
import Button from "./ui/Button";
import Field from "./ui/Field";
import Readout from "./ui/Readout";
import Section from "./ui/Section";
import Slider from "./ui/Slider";

/** Above this triangle count the view may get slow — plain, non-blocking warning. */
const MAX_TRIANGLES_WARNING = 500_000;
const WARNING_OVER_LIMIT =
  "This model has more than 500,000 triangles — the view may be slow.";

const GENERIC_ERROR = "Something went wrong while processing the model. Please try again.";
const NO_CROSS_SECTION_ERROR =
  "The parting plane misses the model. Move it back towards the middle.";

/** Plain-language labels for the worker's progress phases. */
function phaseLabel(phase: string): string {
  switch (phase) {
    case "preparing":
      return "Preparing…";
    case "parsing":
      return "Parsing…";
    case "normalising":
      return "Normalising…";
    case "checking":
      return "Checking the mesh…";
    case "molding":
      return "Building the mold…";
    default:
      return phase;
  }
}

export default function App() {
  const [mesh, setMesh] = useState<NormalizedMesh | null>(null);
  const [sourceName, setSourceName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  /** Visible progress line while geometry runs in the worker. */
  const [status, setStatus] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const meshRef = useRef<NormalizedMesh | null>(null);
  meshRef.current = mesh;

  /** Mold parameters; the UI switches keys on, MOLD_DEFAULTS itself stays off. */
  const [params, setParams] = useState<MoldParams>({ ...MOLD_DEFAULTS, keys: true });
  const [mold, setMold] = useState<MoldDisplay | null>(null);
  const [moldInfo, setMoldInfo] = useState<{
    readonly materialEstimateMl: number;
    readonly undercutAreaMm2: number;
    readonly undercutTriangleCount: number;
    readonly trappedAirWarning: boolean;
  } | null>(null);
  const [molding, setMolding] = useState(false);
  const [explode, setExplode] = useState(0);
  const [showModel, setShowModel] = useState(true);

  /** Debounces live rebuilds as the user tweaks parameters. */
  const rebuildTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Set by startLoad so the load-driven params reset doesn't schedule a redundant rebuild. */
  const suppressNextDebounce = useRef(false);
  const booted = useRef(false);

  const triangleWarning = (): string | null =>
    mesh && mesh.triangleCount > MAX_TRIANGLES_WARNING ? WARNING_OVER_LIMIT : null;

  const loadMesh = useCallback(
    (next: NormalizedMesh, name: string | null): void => {
      setMesh(next);
      setSourceName(name);
      // A new mesh means a new parting range: reset the offset to the middle.
      setParams((prev) => ({ ...prev, partingOffset: 0 }));
      setError(null);
      setWarning(triangleWarning());
    },
    [],
  );

  /**
   * Applies a successful `mold-done` event to UI state: stores the display
   * data, the readout and the single warning banner (undercut first, then
   * trapped air, else the triangle-count warning).
   */
  const applyMoldResult = useCallback(
    (event: MoldDoneEvent, p: MoldParams): void => {
      setError(null);
      setMold({
        halfA: event.halfA,
        halfB: event.halfB,
        undercutTriangles: event.undercutTriangles,
        partingAxis: p.partingAxis,
        boxBBox: event.boxBBox,
      });
      setMoldInfo({
        materialEstimateMl: event.materialEstimateMl,
        undercutAreaMm2: event.undercutAreaMm2,
        undercutTriangleCount: event.undercutTriangleCount,
        trappedAirWarning: event.trappedAirWarning,
      });
      const { undercutAreaMm2, undercutTriangleCount, trappedAirWarning } = event;
      let moldWarning: string | null = null;
      if (undercutTriangleCount > 0) {
        moldWarning = `Undercut surfaces detected: ${undercutAreaMm2.toFixed(1)} mm² across ${undercutTriangleCount} faces. These may trap the wax — consider a different parting axis.`;
        if (trappedAirWarning) {
          moldWarning += " Part of the model sits above the pour channel — trapped air may form. Consider a different parting offset.";
        }
      } else if (trappedAirWarning) {
        moldWarning = "Part of the model sits above the pour channel — trapped air may form. Consider a different parting offset.";
      }
      setWarning(moldWarning ?? triangleWarning());
    },
    [],
  );

  /**
   * Builds the mold for `p` in the worker and applies the result. Rejections
   * from a superseded request are no-ops; real failures show a plain banner
   * and disable export.
   */
  const buildMold = useCallback(
    async (p: MoldParams): Promise<void> => {
      setMolding(true);
      setStatus(null);
      try {
        const event = await requestMold(p, {
          onProgress: (phase) => setStatus(phaseLabel(phase)),
        });
        setMolding(false);
        setStatus(null);
        applyMoldResult(event, p);
      } catch (err) {
        setMolding(false);
        setStatus(null);
        if (err instanceof SupersededError) {
          return; // a newer request owns the state now — no-op
        }
        setMold(null);
        setMoldInfo(null);
        setWarning(triangleWarning());
        if (err instanceof MeshLoadError) {
          switch (err.reason) {
            case "keys-dont-fit":
              setError(err.message);
              break;
            case "no-cross-section":
              setError(NO_CROSS_SECTION_ERROR);
              break;
            case "broken-mesh":
              setError(BROKEN_MESH_MESSAGE);
              break;
            default:
              setError(GENERIC_ERROR);
          }
        } else {
          setError(GENERIC_ERROR);
        }
      }
    },
    [applyMoldResult],
  );

  /**
   * Starts a load: clears state first (so a failure never leaves a stale
   * mesh or mold behind), posts the request to the worker, shows progress,
   * then applies the result or shows the failure message. On success the
   * mold is built immediately so the user sees a preview at once.
   */
  const startLoad = useCallback(
    async (request: Omit<WorkerRequest, "id">): Promise<void> => {
      if (loading) return;
      setMesh(null);
      setSourceName(null);
      setError(null);
      setWarning(null);
      setMold(null);
      setMoldInfo(null);
      setLoading(true);
      setStatus(null);
      // Cancel any pending debounced rebuild: the new mesh owns the state now.
      if (rebuildTimer.current !== null) {
        clearTimeout(rebuildTimer.current);
        rebuildTimer.current = null;
      }
      // The load-driven parting-offset reset must not schedule a redundant
      // rebuild — we build immediately below.
      suppressNextDebounce.current = true;
      try {
        const done = await requestMesh(request, {
          onProgress: (phase) => setStatus(phaseLabel(phase)),
        });
        setLoading(false);
        setStatus(null);
        loadMesh(done.mesh, done.name);
        // Any debounce timer the loadMesh params reset just scheduled is
        // stale; build immediately with the middle offset instead.
        if (rebuildTimer.current !== null) {
          clearTimeout(rebuildTimer.current);
          rebuildTimer.current = null;
        }
        void buildMold({ ...params, partingOffset: 0 });
      } catch (err) {
        setLoading(false);
        setStatus(null);
        setError(err instanceof MeshLoadError ? err.message : GENERIC_ERROR);
      }
    },
    [loading, loadMesh, buildMold, params],
  );

  // Show the example egg on first load through the same worker pipeline as
  // any file load (parse → normalise → manifold check).
  const loadExample = useCallback((): void => {
    void startLoad({ kind: "load-example" });
  }, [startLoad]);

  const bootedRef = booted;
  useEffect(() => {
    if (bootedRef.current) return;
    bootedRef.current = true;
    void loadExample();
  }, [loadExample]);

  const loadFile = useCallback(
    async (file: File): Promise<void> => {
      if (loading) return;
      const arrayBuffer = await file.arrayBuffer();
      void startLoad(
        { kind: "load-file", buffer: arrayBuffer, name: file.name } as Omit<
          WorkerRequest,
          "id"
        >,
      );
    },
    [loading, startLoad],
  );

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>): void => {
    const file = e.target.files?.[0];
    if (!file) return;
    void loadFile(file);
  };

  /**
   * Rebuilds the mold whenever parameters change, debounced at 350 ms so a
   * slider drag or rapid typing doesn't flood the worker. The client drops
   * stale responses, so overlapping requests are safe.
   */
  useEffect(() => {
    // A load just reset the offset and builds immediately; skip this debounce.
    if (suppressNextDebounce.current) {
      suppressNextDebounce.current = false;
      if (rebuildTimer.current !== null) {
        clearTimeout(rebuildTimer.current);
        rebuildTimer.current = null;
      }
      return;
    }
    if (rebuildTimer.current !== null) {
      clearTimeout(rebuildTimer.current);
    }
    rebuildTimer.current = setTimeout(() => {
      rebuildTimer.current = null;
      if (!meshRef.current) return;
      void buildMold(params);
    }, 350);
    return () => {
      if (rebuildTimer.current !== null) {
        clearTimeout(rebuildTimer.current);
        rebuildTimer.current = null;
      }
    };
  }, [params, buildMold]);

  /**
   * Downloads one mold half, oriented so its parting face points up and it
   * rests at Z = 0, ready for printing.
   */
  const downloadHalf = useCallback(
    (which: "a" | "b"): void => {
      if (!mold) return;
      try {
        const half = which === "a" ? mold.halfA : mold.halfB;
        // Orient with the axis the mold was BUILT with (stored on the mold),
        // not the live UI params: a debounced rebuild may already be pending
        // with a different parting axis.
        const oriented = orientHalfForPrint(half, mold.partingAxis, which);
        const buf = exportBinaryStl(oriented);
        const blob = new Blob([buf], { type: "application/octet-stream" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.download = moldHalfFilename(sourceName ?? "", which);
        a.href = url;
        a.style.display = "none";
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 0);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    },
    [mold, sourceName],
  );

  // Parting offset slider range, centred on the model's extent along the axis.
  const axisIndex = params.partingAxis === "x" ? 0 : 1;
  const extent = mesh ? mesh.bbox.max[axisIndex] - mesh.bbox.min[axisIndex] : 0;
  const offsetMin = -extent / 2;
  const offsetMax = extent / 2;
  const offsetStep = extent / 200;

  return (
    <main className="app">
      <header>
        <h1>Pourwright</h1>
        <p>Split it. Pour it. Keep it.</p>
      </header>
      <div className="view">
        <Viewer mesh={mesh} mold={mold} explode={explode} showModel={showModel} />
        <aside className="panel">
          {error && <Banner type="error">{error}</Banner>}
          {warning && <Banner type="warning">{warning}</Banner>}
          {status && <p className="status" role="status">{status}</p>}

          {/* Actions: Load STL + Try an example (inline, tab order unchanged). */}
          <div className="actions">
            <label className="button button--primary" htmlFor="stl-file">
              <span>Load STL…</span>
              <input
                id="stl-file"
                type="file"
                accept=".stl"
                className="visually-hidden-input"
                onChange={handleFileChange}
              />
            </label>
            <Button variant="secondary" disabled={loading} onClick={loadExample}>
              Try an example
            </Button>
          </div>

          {mesh && (
            <>
              <p className="meta">
                Source: <strong>{sourceName ?? ""}</strong>
              </p>
              <Readout
                items={[
                  {
                    label: "Size (assumed mm)",
                    value: `${mesh.dims.width.toFixed(1)} × ${mesh.dims.depth.toFixed(
                      1,
                    )} × ${mesh.dims.height.toFixed(1)} mm`,
                  },
                  {
                    label: "Triangles",
                    value: mesh.triangleCount.toLocaleString("en-US"),
                  },
                  ...(moldInfo
                    ? [
                        {
                          label: "Wax estimate",
                          value: `${moldInfo.materialEstimateMl.toFixed(1)} ml`,
                        },
                        { label: "Keys", value: params.keys ? "on" : "off" },
                      ]
                    : []),
                ]}
              />
            </>
          )}
          <Section label="Mold" disabled={!mesh}>
            <div className="field">
              <span className="group-label" id="parting-axis-label">
                Parting axis
              </span>
              <div
                className="radio-group"
                role="radiogroup"
                aria-labelledby="parting-axis-label"
              >
                <label>
                  <input
                    type="radio"
                    name="partingAxis"
                    value="x"
                    checked={params.partingAxis === "x"}
                    onChange={(e) =>
                      setParams((prev) => ({
                        ...prev,
                        partingAxis: e.target.value as "x" | "y",
                        partingOffset: 0,
                      }))
                    }
                  />
                  X
                </label>
                <label>
                  <input
                    type="radio"
                    name="partingAxis"
                    value="y"
                    checked={params.partingAxis === "y"}
                    onChange={(e) =>
                      setParams((prev) => ({
                        ...prev,
                        partingAxis: e.target.value as "x" | "y",
                        partingOffset: 0,
                      }))
                    }
                  />
                  Y
                </label>
              </div>
            </div>
            <Slider
              htmlFor="parting-offset"
              label="Parting offset"
              valueLabel={`${params.partingOffset.toFixed(2)} mm`}
              min={offsetMin}
              max={offsetMax}
              step={offsetStep}
              value={params.partingOffset}
              onChange={(e) =>
                setParams((prev) => ({
                  ...prev,
                  partingOffset: Number(e.target.value),
                }))
              }
            />
            <Field label="Wall thickness" htmlFor="wall">
              <input
                id="wall"
                type="number"
                min="1"
                step="0.5"
                value={params.wall}
                onChange={(e) =>
                  setParams((prev) => ({ ...prev, wall: Number(e.target.value) }))
                }
              />
            </Field>
            <Field label="Pour channel Ø" htmlFor="pour-diameter">
              <input
                id="pour-diameter"
                type="number"
                min="1"
                step="0.5"
                value={params.pourDiameter}
                onChange={(e) =>
                  setParams((prev) => ({
                    ...prev,
                    pourDiameter: Number(e.target.value),
                  }))
                }
              />
            </Field>
            <div className="field">
              <label>
                <input
                  type="checkbox"
                  checked={params.keys}
                  onChange={(e) =>
                    setParams((prev) => ({ ...prev, keys: e.target.checked }))
                  }
                />
                Keys
              </label>
            </div>
            <Field
              label="Key Ø"
              htmlFor="key-diameter"
              disabled={!params.keys}
            >
              <input
                id="key-diameter"
                type="number"
                min="1"
                step="0.5"
                value={params.keyDiameter}
                disabled={!params.keys}
                onChange={(e) =>
                  setParams((prev) => ({
                    ...prev,
                    keyDiameter: Number(e.target.value),
                  }))
                }
              />
            </Field>
            <Field
              label="Key height"
              htmlFor="key-height"
              disabled={!params.keys}
            >
              <input
                id="key-height"
                type="number"
                min="0.5"
                step="0.5"
                value={params.keyHeight}
                disabled={!params.keys}
                onChange={(e) =>
                  setParams((prev) => ({
                    ...prev,
                    keyHeight: Number(e.target.value),
                  }))
                }
              />
            </Field>
            <Field label="Clearance" htmlFor="clearance">
              <input
                id="clearance"
                type="number"
                min="0"
                max="2"
                step="0.05"
                value={params.clearance}
                onChange={(e) =>
                  setParams((prev) => ({
                    ...prev,
                    clearance: Number(e.target.value),
                  }))
                }
              />
            </Field>
          </Section>
          <Section label="Preview" disabled={!mesh}>
            <Slider
              htmlFor="explode"
              label="Explode"
              valueLabel={`${Math.round(explode * 100)}%`}
              min="0"
              max="100"
              step="1"
              value={explode * 100}
              onChange={(e) => setExplode(Number(e.target.value) / 100)}
            />
            <div className="field">
              <label>
                <input
                  type="checkbox"
                  checked={showModel}
                  onChange={(e) => setShowModel(e.target.checked)}
                />
                Show model
              </label>
            </div>
          </Section>
          <div className="export-buttons">
            <Button
              type="button"
              variant="primary"
              disabled={!mold}
              onClick={() => downloadHalf("a")}
            >
              Download half A
            </Button>
            <Button
              type="button"
              variant="primary"
              disabled={!mold}
              onClick={() => downloadHalf("b")}
            >
              Download half B
            </Button>
          </div>
        </aside>
      </div>
      <footer>Your model never leaves your browser.</footer>
    </main>
  );
}
