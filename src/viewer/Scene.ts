/**
 * 3D scene for Pourwright.
 *
 * Plain class with no React: owns the three.js renderer, camera, lights,
 * OrbitControls and the displayed mesh. Browser-only — three.js is imported
 * here and never in `src/geometry` or `src/stl`, so those stay worker-safe.
 *
 * The renderer keeps its canvas opaque with a theme colour read from CSS
 * custom properties; `applyTheme` syncs the key light colour/intensity and
 * the canvas background whenever the OS colour scheme changes, and the
 * matchMedia listener is removed on `dispose`.
 */

import {
  AmbientLight,
  Box3,
  BufferAttribute,
  BufferGeometry,
  DirectionalLight,
  DoubleSide,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  Scene as ThreeScene,
  Vector3,
  WebGLRenderer,
} from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { NormalizedMesh } from "../geometry/mesh";
import type { MoldHalfData } from "../geometry/mold-export";

/** Extra slack between the model and the camera's view bounds. */
const CAMERA_ZOOM_MARGIN = 1.5;

/** Near clip plane as a fraction of the model's largest dimension. */
const NEAR_PLANE_RATIO = 1 / 1000;

/** Far clip plane as a multiple of the model's largest dimension. */
const FAR_PLANE_RATIO = 100;

/** Explode distance: fraction of the largest box extent used to pull halves apart. */
const EXPLODE_FACTOR = 0.75;

/** Colours for the two mold halves (DESIGN.md indigo direction). */
const HALF_A_COLOUR = 0x5357e8;
const HALF_B_COLOUR = 0x9a9df5;
/** Cool grey for the model itself. */
const MODEL_COLOUR = 0xb9bccf;
/** Rose used for the undercut overlay. */
const UNDERCUT_COLOUR = 0xde6872;

/** Key light colour/intensity per theme (user-approved: warm key in light). */
const KEY_LIGHT = {
  light: { colour: 0xfdf8f1, intensity: 0.9 },
  dark: { colour: 0xffffff, intensity: 0.95 },
};
/** Fill light: softens the shadow side of the mould halves. */
const FILL_COLOUR = 0x94a3b8;
const FILL_INTENSITY = 0.5;
/** Ambient light (unchanged across themes): soft, even base. */
const AMBIENT_INTENSITY = 0.4;


/**
 * A mold ready for display: the two halves in model space, the flagged
 * undercut triangles, the parting axis and the outer box bounding box.
 */
export interface MoldDisplay {
  readonly halfA: MoldHalfData;
  readonly halfB: MoldHalfData;
  /** Flat positions of undercut-flagged triangles, 9 per triangle, model space. */
  readonly undercutTriangles: Float64Array;
  readonly partingAxis: "x" | "y";
  readonly boxBBox: {
    readonly min: readonly [number, number, number];
    readonly max: readonly [number, number, number];
  };
}

export class Scene {
  readonly container: HTMLElement;
  readonly renderer: WebGLRenderer;
  readonly camera: PerspectiveCamera;
  readonly scene: ThreeScene;
  readonly controls: OrbitControls;

  private animationFrameId: number | null = null;
  private geometry: BufferGeometry | null = null;
  private material: MeshStandardMaterial | null = null;
  private mesh: Mesh | null = null;
  /** The currently displayed mold halves + undercut overlay, or null. */
  private mold: {
    halfA: { mesh: Mesh; geometry: BufferGeometry; material: MeshStandardMaterial };
    halfB: { mesh: Mesh; geometry: BufferGeometry; material: MeshStandardMaterial };
    undercut: { mesh: Mesh; geometry: BufferGeometry; material: MeshStandardMaterial } | null;
  } | null = null;
  /** Largest extent of the mold box along any axis, used for explode distance. */
  private moldMaxExtent = 0;
  /** Unit parting normal (+X or +Y), used by setExplode. */
  private partingNormal = new Vector3(1, 0, 0);
  /** Whether the model mesh is visible (controls the undercut overlay too). */
  private modelVisible = true;
  private readonly resizeObserver: ResizeObserver;

  /** Theme-reactive lights, so `applyTheme` can retune them live. */
  private readonly ambientLight: AmbientLight;
  private readonly keyLight: DirectionalLight;
  private readonly fillLight: DirectionalLight;
  /** matchMedia listener for OS theme changes, removed on dispose. */
  private readonly themeMedia: MediaQueryList;
  private readonly onThemeChange = (e: MediaQueryListEvent): void =>
    this.applyTheme(e.matches);

  constructor(container: HTMLElement) {
    this.container = container;

    this.renderer = new WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: "high-performance",
    });
    this.renderer.setPixelRatio(window.devicePixelRatio);
    this.renderer.setClearAlpha(1);
    this.container.appendChild(this.renderer.domElement);

    this.camera = new PerspectiveCamera(45, 1, 0.1, 1000);
    this.camera.position.set(10, 10, 10);

    this.scene = new ThreeScene();

    this.ambientLight = new AmbientLight(0xffffff, AMBIENT_INTENSITY);
    this.scene.add(this.ambientLight);

    this.keyLight = new DirectionalLight(
      KEY_LIGHT.light.colour,
      KEY_LIGHT.light.intensity,
    );
    this.keyLight.position.set(8, 6, 10);
    this.scene.add(this.keyLight);

    this.fillLight = new DirectionalLight(FILL_COLOUR, FILL_INTENSITY);
    this.fillLight.position.set(-6, -4, -8);
    this.scene.add(this.fillLight);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.05;
    this.controls.rotateSpeed = 0.8;

    this.resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const inline =
          entry.contentBoxSize?.[0]?.inlineSize ?? entry.contentRect.width;
        const block =
          entry.contentBoxSize?.[0]?.blockSize ?? entry.contentRect.height;
        this.resize(inline, block);
      }
    });
    this.resizeObserver.observe(this.container);

    const initialWidth = this.container.clientWidth || 400;
    const initialHeight = this.container.clientHeight || 300;
    this.resize(initialWidth, initialHeight);

    // Sync lights + canvas background with the OS colour scheme, then keep
    // listening so a live theme switch is reflected without a reload.
    this.themeMedia = window.matchMedia("(prefers-color-scheme: dark)");
    this.applyTheme(this.themeMedia.matches);
    this.themeMedia.addEventListener("change", this.onThemeChange);

    this.animate();
  }

  private resize = (width: number, height: number): void => {
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.render();
  };

  private animate = (): void => {
    this.animationFrameId = requestAnimationFrame(this.animate);
    if (this.controls.update()) {
      this.render();
    }
  };

  /** Renders one frame. */
  render(): void {
    this.renderer.render(this.scene, this.camera);
  }

  /**
   * Reads the OS colour scheme and retunes the theme-dependent parts of the
   * scene: key light colour/intensity and the canvas clear colour.
   */
  private applyTheme(dark: boolean): void {
    const theme = dark ? KEY_LIGHT.dark : KEY_LIGHT.light;
    this.keyLight.color.set(theme.colour);
    this.keyLight.intensity = theme.intensity;

    const computed = getComputedStyle(document.documentElement);
    const canvasBg = computed.getPropertyValue("--canvas-bg").trim();
    this.setBackground(canvasBg || (dark ? "#0b0e14" : "#f1f5f9"));
  }

  /**
   * Displays a `NormalizedMesh` (or null to clear the view), rebuilding the
   * geometry from the typed arrays and fitting the camera to the bounding
   * box. Models are millimetre-scale, so near/far planes and the orbit
   * target adapt to the mesh size.
   */
  setMesh(mesh: NormalizedMesh | null): void {
    if (this.mesh) {
      this.scene.remove(this.mesh);
      this.geometry?.dispose();
      this.material?.dispose();
      this.geometry = null;
      this.material = null;
      this.mesh = null;
    }

    if (!mesh) {
      this.render();
      return;
    }

    const geometry = new BufferGeometry();
    // WebGL buffers cannot take Float64 data — upload as Float32. The mesh
    // itself keeps its Float64 precision; only the GPU upload is narrowed.
    geometry.setAttribute(
      "position",
      new BufferAttribute(Float32Array.from(mesh.vertices), 3),
    );
    geometry.setIndex(new BufferAttribute(mesh.triangles, 1));
    geometry.setAttribute(
      "normal",
      new BufferAttribute(Float32Array.from(mesh.normals), 3),
    );
    // Normals from the mesh are kept on the geometry; smooth them for shaded
    // display so curved surfaces (e.g. the example egg) shade smoothly.
    geometry.computeVertexNormals();

    const material = new MeshStandardMaterial({
      color: MODEL_COLOUR, // cool grey — the model itself, not the accent
      roughness: 0.55,
      metalness: 0.05,
    });

    const object = new Mesh(geometry, material);
    this.scene.add(object);

    this.geometry = geometry;
    this.material = material;
    this.mesh = object;

    this.fitCameraToMesh();
    this.render();
  }

  /** Frame a bounding box: camera distance, clip planes and orbit target. */
  private fitCameraToBox(box: Box3): void {
    const center = box.getCenter(new Vector3());
    const size = box.getSize(new Vector3());
    const maxDim = Math.max(size.x, size.y, size.z, 1);

    const fovRad = (this.camera.fov * Math.PI) / 180;
    const distance = (maxDim / (2 * Math.tan(fovRad / 2))) * CAMERA_ZOOM_MARGIN;

    this.camera.position.set(center.x + distance, center.y + distance, center.z + distance);
    this.camera.near = Math.max(maxDim * NEAR_PLANE_RATIO, 0.1);
    this.camera.far = maxDim * FAR_PLANE_RATIO;
    this.camera.updateProjectionMatrix();

    this.controls.target.copy(center);
    this.controls.minDistance = maxDim / 50;
    this.controls.maxDistance = maxDim * 50;
    this.controls.update();
  }

  /** Frame the mesh's bounding box: camera distance, clip planes and orbit target. */
  private fitCameraToMesh(): void {
    if (!this.mesh) return;
    this.fitCameraToBox(new Box3().setFromObject(this.mesh));
  }

  /** Theme-aware canvas background: a CSS colour string (e.g. from `getComputedStyle`). */
  setBackground(color: string): void {
    this.renderer.setClearColor(color);
    this.render();
  }

  /**
   * Displays a mold (or null to clear it), building one shaded mesh per half
   * from the typed arrays plus the undercut overlay. The halves and overlay
   * stay in model space; the camera is reframed on the mold's outer box.
   */
  setMold(mold: MoldDisplay | null): void {
    this.clearMold();

    if (!mold) {
      if (this.mesh) this.fitCameraToMesh();
      this.render();
      return;
    }

    const { halfA, halfB, undercutTriangles, partingAxis, boxBBox } = mold;

    this.partingNormal.copy(partingAxis === "x" ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0));

    const min = new Vector3().fromArray(boxBBox.min);
    const max = new Vector3().fromArray(boxBBox.max);
    this.moldMaxExtent = Math.max(max.x - min.x, max.y - min.y, max.z - min.z, 1);

    const halfAMesh = this.buildHalfMesh(halfA, HALF_A_COLOUR);
    const halfBMesh = this.buildHalfMesh(halfB, HALF_B_COLOUR);

    const undercutGeometry = new BufferGeometry();
    undercutGeometry.setAttribute(
      "position",
      new BufferAttribute(Float32Array.from(undercutTriangles), 3),
    );
    const undercutMaterial = new MeshStandardMaterial({
      color: UNDERCUT_COLOUR,
      side: DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    const undercutMesh = new Mesh(undercutGeometry, undercutMaterial);
    undercutMesh.renderOrder = 1;
    const hasUndercut = undercutTriangles.length > 0;
    undercutMesh.visible = this.modelVisible && hasUndercut;
    this.scene.add(undercutMesh);

    this.mold = {
      halfA: halfAMesh,
      halfB: halfBMesh,
      undercut: hasUndercut ? { mesh: undercutMesh, geometry: undercutGeometry, material: undercutMaterial } : null,
    };

    this.fitCameraToBox(new Box3(min, max));
    this.render();
  }

  /**
   * Pulls the two halves apart along the parting normal: half A by
   * `-N * t * D`, half B by `+N * t * D`, where `D` is 0.75 × the largest
   * mold-box extent. The model and undercut overlay do not move. No-op when
   * no mold is displayed.
   */
  setExplode(t: number): void {
    if (!this.mold) return;
    const D = EXPLODE_FACTOR * this.moldMaxExtent;
    const moveA = this.partingNormal.clone().multiplyScalar(-t * D);
    const moveB = this.partingNormal.clone().multiplyScalar(t * D);
    this.mold.halfA.mesh.position.copy(moveA);
    this.mold.halfB.mesh.position.copy(moveB);
    this.render();
  }

  /**
   * Toggles the model mesh's visibility. The undercut overlay is visible only
   * when the model is shown and undercut data exists.
   */
  setModelVisible(v: boolean): void {
    this.modelVisible = v;
    if (this.mesh) this.mesh.visible = v;
    if (this.mold && this.mold.undercut) {
      this.mold.undercut.mesh.visible = v && this.mold.undercut.geometry.attributes.position.count > 0;
    }
    this.render();
  }

  /** Builds one shaded half mesh from typed-array geometry (normals used as-is). */
  private buildHalfMesh(
    half: MoldHalfData,
    color: number,
  ): { mesh: Mesh; geometry: BufferGeometry; material: MeshStandardMaterial } {
    const geometry = new BufferGeometry();
    geometry.setAttribute(
      "position",
      new BufferAttribute(Float32Array.from(half.vertices), 3),
    );
    geometry.setIndex(new BufferAttribute(half.triangles, 1));
    geometry.setAttribute(
      "normal",
      new BufferAttribute(Float32Array.from(half.normals), 3),
    );
    const material = new MeshStandardMaterial({
      color,
      roughness: 0.55,
      metalness: 0.05,
    });
    const object = new Mesh(geometry, material);
    this.scene.add(object);
    return { mesh: object, geometry, material };
  }

  /** Removes and disposes the previously displayed mold halves and overlay. */
  private clearMold(): void {
    if (!this.mold) return;
    this.scene.remove(this.mold.halfA.mesh);
    this.scene.remove(this.mold.halfB.mesh);
    if (this.mold.undercut) {
      this.scene.remove(this.mold.undercut.mesh);
      this.mold.undercut.geometry.dispose();
      this.mold.undercut.material.dispose();
    }
    this.mold.halfA.geometry.dispose();
    this.mold.halfA.material.dispose();
    this.mold.halfB.geometry.dispose();
    this.mold.halfB.material.dispose();
    this.mold = null;
    this.moldMaxExtent = 0;
  }

  /** Cancel the render loop, dispose of every three.js object, detach listeners and remove the canvas. */
  dispose(): void {
    this.themeMedia.removeEventListener("change", this.onThemeChange);
    if (this.animationFrameId !== null) {
      cancelAnimationFrame(this.animationFrameId);
      this.animationFrameId = null;
    }
    this.resizeObserver.disconnect();
    this.clearMold();
    if (this.mesh) {
      this.scene.remove(this.mesh);
      this.mesh = null;
    }
    this.geometry?.dispose();
    this.material?.dispose();
    this.geometry = null;
    this.material = null;
    this.controls.dispose();
    this.renderer.dispose();
    const canvas = this.renderer.domElement;
    if (canvas.parentNode === this.container) {
      this.container.removeChild(canvas);
    }
  }
}
