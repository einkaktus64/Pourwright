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
import Section from "./ui/Section";
import Slider from "./ui/Slider";

/** Above this triangle count the view may get slow — plain, non-blocking warning. */
const MAX_TRIANGLES_WARNING = 500_000;
const WARNING_OVER_LIMIT =
  "This model has more than 500,000 triangles — the view may be slow.";

const GENERIC_ERROR =
  "Something went wrong while processing the model. Please try again.";
const NO_CROSS_SECTION_ERROR =
  "The parting plane misses the model. Move it back towards the middle.";

/** A visible failure: plain text plus the tone used for its dot and banner. */
interface ErrorState {
  readonly text: string;
  readonly tone: "bad" | "warn";
}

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
  const [error, setError] = useState<ErrorState | null>(null);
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
  const [explode, setExplode] = useState(0);
  const [showModel, setShowModel] = useState(true);

  /** Debounces live rebuilds as the user tweaks parameters. */
  const rebuildTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Set by startLoad so the load-driven params reset doesn't schedule a redundant rebuild. */
  const suppressNextDebounce = useRef(false);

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
          moldWarning +=
            " Part of the model sits above the pour channel — trapped air may form. Consider a different parting offset.";
        }
      } else if (trappedAirWarning) {
        moldWarning =
          "Part of the model sits above the pour channel — trapped air may form. Consider a different parting offset.";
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
      setStatus(null);
      try {
        const event = await requestMold(p, {
          onProgress: (phase) => setStatus(phaseLabel(phase)),
        });
        setStatus(null);
        applyMoldResult(event, p);
      } catch (err) {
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
              // Advisory: the mold cannot build until wall/keys are fixed,
              // but the numbers are actionable — warn tone, alert role.
              setError({ text: err.message, tone: "warn" });
              break;
            case "no-cross-section":
              setError({ text: NO_CROSS_SECTION_ERROR, tone: "bad" });
              break;
            case "broken-mesh":
              setError({ text: BROKEN_MESH_MESSAGE, tone: "bad" });
              break;
            default:
              setError({ text: GENERIC_ERROR, tone: "bad" });
          }
        } else {
          setError({ text: GENERIC_ERROR, tone: "bad" });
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
        setError(
          err instanceof MeshLoadError
            ? { text: err.message, tone: "bad" }
            : { text: GENERIC_ERROR, tone: "bad" },
        );
      }
    },
    [loading, loadMesh, buildMold, params],
  );

  /** Loads the example egg through the same worker pipeline as any file load. */
  const loadExample = useCallback((): void => {
    void startLoad({ kind: "load-example" });
  }, [startLoad]);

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
        setError({
          text: err instanceof Error ? err.message : String(err),
          tone: "bad",
        });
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

  /** The workspace replaces the hero once a load starts, lands or fails. */
  const inWorkspace = mesh !== null || loading || error !== null;
  const hasUndercuts = moldInfo !== null && moldInfo.undercutTriangleCount > 0;

  /** Renders the hero — only while the app has not entered the workspace. */
  const renderHero = (): React.ReactElement | null => {
    if (inWorkspace) return null;
    return (
      <section className="hero">
        <div className="hero-left">
          <div className="eyebrow">STL → two-part mold</div>
          <h1 className="hero-headline">
            Split it. Pour it.
            <br />
            <span className="accent">Keep it.</span>
          </h1>
          <p className="hero-subhead">
            Upload an STL file or try an example to split your model into a
            two-part mold for wax or soap.
          </p>
          <div className="hero-actions">
            <Button
              variant="primary"
              onClick={() => document.getElementById("stl-file")?.click()}
            >
              Choose STL
            </Button>
            <Button variant="secondary" onClick={loadExample}>
              Try an example
            </Button>
          </div>
        </div>
        <div className="hero-card" aria-hidden="true">
          <div className="hero-illo">
            <span className="illo-egg" />
            <svg
              className="illo-arrow"
              viewBox="0 0 22 28"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
            >
              <path
                d="M11 2 V 20 M 4 14 L 11 21 L 18 14"
                stroke="currentColor"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            <div className="illo-halves">
              <span className="illo-half illo-half--a" />
              <span className="illo-half illo-half--b" />
            </div>
          </div>
        </div>
      </section>
    );
  };

  /** Renders the notice — always visible between hero and workspace. */
  const renderNotice = (): React.ReactElement => (
    <div className="notice">
      <span className="notice-icon" aria-hidden="true">
        i
      </span>
      <p className="notice-text">
        The file stays in your browser. Check undercut warnings and print a
        test piece before committing.
      </p>
    </div>
  );

  return (
    <main className="app">
      {/* === Top bar === */}
      <header className="top-bar">
        <div className="logo" aria-hidden="true">
          <svg
            viewBox="0 0 12 14"
            width="12"
            height="14"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
          >
            <path
              d="M6 1 C 6 1 2.5 5.6 2.5 8.2 a 3.5 3.5 0 0 0 7 0 C 9.5 5.6 6 1 6 1 Z"
              fill="#ffffff"
            />
          </svg>
        </div>
        <div className="name">Pourwright</div>
        <div className="pill">
          <span className="dot" aria-hidden="true" />
          Runs in your browser
        </div>
      </header>

      {/* Shared hidden file input: every load button triggers it. tabIndex -1
          keeps the invisible input out of the tab order; the labelled buttons
          are the accessible controls. */}
      <input
        id="stl-file"
        type="file"
        accept=".stl"
        className="visually-hidden-input"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void loadFile(file);
          e.target.value = "";
        }}
      />

      {renderHero()}
      {renderNotice()}

      {inWorkspace && (
        <>
          {/* === Workspace: 3D view card + control panels === */}
          <div className="workspace">
            <div className="viewer-card">
              <Viewer mesh={mesh} mold={mold} explode={explode} showModel={showModel} />
            </div>

            <div className="controls">
              {/* Orient panel */}
              <Section eyebrow="PARTING" label="Orient" disabled={!mesh}>
                <div className="group-label" id="parting-axis-label">
                  Parting axis
                </div>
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
                      onChange={() =>
                        setParams((prev) => ({
                          ...prev,
                          partingAxis: "x",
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
                      onChange={() =>
                        setParams((prev) => ({
                          ...prev,
                          partingAxis: "y",
                          partingOffset: 0,
                        }))
                      }
                    />
                    Y
                  </label>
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
              </Section>

              {/* Mold panel, with the Preview sub-group at the bottom */}
              <Section eyebrow="GEOMETRY" label="Mold" disabled={!mesh}>
                <Field label="Wall thickness" htmlFor="wall">
                  <input
                    id="wall"
                    type="number"
                    min="1"
                    step="0.5"
                    value={params.wall}
                    onChange={(e) =>
                      setParams((prev) => ({
                        ...prev,
                        wall: Number(e.target.value),
                      }))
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
                <label className="check-row">
                  <input
                    type="checkbox"
                    checked={params.keys}
                    onChange={(e) =>
                      setParams((prev) => ({ ...prev, keys: e.target.checked }))
                    }
                  />
                  Keys
                </label>
                <Field label="Key Ø" htmlFor="key-diameter">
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
                <Field label="Key height" htmlFor="key-height">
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
                <div className="subgroup">
                  <div className="subgroup-title">Preview</div>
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
                  <label className="check-row">
                    <input
                      type="checkbox"
                      checked={showModel}
                      onChange={(e) => setShowModel(e.target.checked)}
                    />
                    Show model
                  </label>
                </div>
              </Section>

              {/* Download panel */}
              <Section eyebrow="EXPORT" label="Download">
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
              </Section>
            </div>
          </div>

          {/* === Model check + Messages, side by side === */}
          <div className="check-messages">
            <Section eyebrow="SOURCE" label="Model check">
              <div className="model-check-row">
                <span
                  className={`dot${sourceName ? " dot--good" : ""}`}
                  aria-hidden="true"
                />
                <span className="label">Source</span>
                <span className="file-name">{sourceName ?? "No file loaded"}</span>
              </div>
              <div className="model-check-row">
                <span
                  className={`dot${mesh ? " dot--good" : ""}`}
                  aria-hidden="true"
                />
                <span className="label">Size</span>
                <span className="value">
                  {mesh
                    ? `${mesh.dims.width.toFixed(1)} × ${mesh.dims.depth.toFixed(1)} × ${mesh.dims.height.toFixed(1)} mm`
                    : "—"}
                </span>
              </div>
              <div className="model-check-row">
                <span
                  className={`dot${mesh ? " dot--good" : ""}`}
                  aria-hidden="true"
                />
                <span className="label">Mesh</span>
                <span className="value">
                  {mesh
                    ? `${mesh.triangleCount.toLocaleString("en-US")} triangles, closed`
                    : "—"}
                </span>
              </div>
              <div className="model-check-row">
                <span
                  className={
                    hasUndercuts
                      ? "dot dot--warn"
                      : mesh
                        ? "dot dot--good"
                        : "dot"
                  }
                  aria-hidden="true"
                />
                <span className="label">Undercuts</span>
                <span className="value">
                  {moldInfo
                    ? hasUndercuts
                      ? `${moldInfo.undercutAreaMm2.toFixed(1)} mm² across ${moldInfo.undercutTriangleCount} faces${moldInfo.trappedAirWarning ? " — trapped air" : ""}`
                      : "none"
                    : "—"}
                </span>
              </div>
              <div className="model-check-row">
                <span
                  className={`dot${moldInfo ? " dot--good" : ""}`}
                  aria-hidden="true"
                />
                <span className="label">Material</span>
                <span className="value">
                  {moldInfo
                    ? `${moldInfo.materialEstimateMl.toFixed(1)} ml`
                    : "—"}
                </span>
              </div>
              <div className="model-check-row">
                <span className="dot" aria-hidden="true" />
                <span className="label">Keys</span>
                <span className="value">{params.keys ? "on" : "off"}</span>
              </div>
              <div className="model-check-buttons">
                <Button
                  variant="secondary"
                  disabled={loading}
                  onClick={() => document.getElementById("stl-file")?.click()}
                >
                  Choose STL
                </Button>
                <Button variant="secondary" disabled={loading} onClick={loadExample}>
                  Try an example
                </Button>
              </div>
            </Section>

            <Section eyebrow="STATUS" label="Messages">
              {error && (
                <Banner tone={error.tone} role="alert">
                  {error.text}
                </Banner>
              )}
              {warning && (
                <Banner tone="warn" role="status">
                  {warning}
                </Banner>
              )}
              {status && (
                <p className="msg" role="status">
                  <span className="dot" aria-hidden="true" />
                  <span>{status}</span>
                </p>
              )}
              {!error && !warning && !status && (
                <p className="msg">
                  <span className="dot dot--good" aria-hidden="true" />
                  <span>All checks passed.</span>
                </p>
              )}
            </Section>
          </div>
        </>
      )}

      {/* === Footer === */}
      <footer className="footer">Your model never leaves your browser.</footer>
    </main>
  );
}
