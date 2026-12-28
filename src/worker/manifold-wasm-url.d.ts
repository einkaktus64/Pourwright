/**
 * Ambient type for Vite `?url` asset imports.
 *
 * `import wasmUrl from "manifold-3d/manifold.wasm?url"` resolves (through
 * Vite, in dev and in the build) to the public URL of the manifold WASM
 * asset. Vite performs the resolution and emits the asset; this declaration
 * only gives tsc a type for the specifier — a plain string URL.
 */
declare module "manifold-3d/manifold.wasm?url" {
  const url: string;
  export default url;
}
