/**
 * Pourwright — filename helpers.
 *
 * Pure, deterministic, no DOM: safe to call from anywhere, including a Web
 * Worker. Produces a download-friendly `.stl` filename from the name of the
 * file the user loaded (or the empty string / "example egg" for the demo).
 */

export const POURWRIGHT_FILENAME_PREFIX = "pourwright";
export const DEFAULT_SLUG = "model";

/**
 * Builds the download filename for a mesh loaded from `sourceName`.
 *
 * - Strips a trailing ".stl" extension (case-insensitive) first.
 * - Lowercases, then replaces every run of characters outside [a-z0-9] with
 *   a single "-", trimming leading/trailing "-".
 * - Returns "pourwright-" + slug + ".stl"; falls back to "model" when the
 *   slug is empty.
 *
 * Examples:
 *   "example egg"        → "pourwright-example-egg.stl"
 *   "My Cube (2).STL"    → "pourwright-my-cube-2.stl"
 *   ""                   → "pourwright-model.stl"
 *   "Wax Seal v2"        → "pourwright-wax-seal-v2.stl"
 *   "Barn\nStar 42"      → "pourwright-barn-star-42.stl"
 */
export function stlFilename(sourceName: string): string {
  const base = slugFromSourceName(sourceName) || DEFAULT_SLUG;
  return `${POURWRIGHT_FILENAME_PREFIX}-${base}.stl`;
}

/**
 * Internal slug logic shared by `stlFilename` and `moldHalfFilename`:
 * strip a trailing ".stl", lowercase, collapse non-alphanumeric runs to a
 * single "-", trim leading/trailing dashes.
 */
export function slugFromSourceName(sourceName: string): string {
  const withoutExtension = sourceName.replace(/\.stl$/i, "");
  return withoutExtension
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * Builds a mold-half download filename.
 *
 * - "pourwright-" + slug + "-half-a.stl" / "-half-b.stl"
 * - empty slug falls back to "model"
 *
 * Examples:
 *   "My Cube (2).STL" + "a"  → "pourwright-my-cube-2-half-a.stl"
 *   ""                       + "b" → "pourwright-model-half-b.stl"
 */
export function moldHalfFilename(sourceName: string, half: "a" | "b"): string {
  const base = slugFromSourceName(sourceName) || DEFAULT_SLUG;
  return `${POURWRIGHT_FILENAME_PREFIX}-${base}-half-${half}.stl`;
}
