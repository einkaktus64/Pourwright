import { useEffect, useRef } from "react";
import type { NormalizedMesh } from "../geometry/mesh";
import type { MoldDisplay } from "./Scene";
import { Scene } from "./Scene";

interface ViewerProps {
  /** The mesh to display, or null to show an empty view. */
  mesh: NormalizedMesh | null;
  /** The mold to display, or null until a mold is built or cleared. */
  mold: MoldDisplay | null;
  /** Preview separation, 0..1. */
  explode: number;
  /** "Show model" toggle. */
  showModel: boolean;
}

/**
 * Thin React wrapper around `Scene`. Creates the scene on mount, disposes on
 * unmount and rebuilds the displayed mesh / mold whenever the props change.
 *
 * When the mold changes, `setMold` runs first (it resets the halves to their
 * model-space positions), then `setExplode` reapplies the current separation,
 * then `setModelVisible` syncs visibility — that ordering matters because
 * `setMold` resets positions.
 */
export default function Viewer({ mesh, mold, explode, showModel }: ViewerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<Scene | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const scene = new Scene(container);
    sceneRef.current = scene;

    return () => {
      scene.dispose();
      sceneRef.current = null;
    };
  }, []);

  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    scene.setMesh(mesh);
  }, [mesh]);

  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    scene.setMold(mold);
  }, [mold]);

  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    scene.setExplode(explode);
  }, [explode, mold]);

  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;
    scene.setModelVisible(showModel);
  }, [showModel]);

  // Keep the canvas background in sync with the OS colour scheme, including
  // when the user switches themes while the page is open.
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;

    const updateBackground = (): void => {
      const computed = getComputedStyle(document.documentElement);
      const canvasBg = computed.getPropertyValue("--canvas-bg").trim();
      scene.setBackground(canvasBg || "rgb(241, 245, 249)");
    };

    updateBackground();
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    media.addEventListener("change", updateBackground);
    return () => media.removeEventListener("change", updateBackground);
  }, []);

  return <div className="viewer" ref={containerRef} />;
}
