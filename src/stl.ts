/**
 * STL import for Pourwright.
 *
 * Pure parsing only: binary and ASCII STL containers become a raw, unmerged
 * triangle soup plus metadata. Vertex merging, centring and normal
 * recomputation live in `src/geometry/mesh.ts`.
 *
 * This module must stay usable inside a Web Worker: no DOM, no React, no
 * three.js, no side effects on import. All errors are plain `Error`s with
 * human-readable messages suitable for showing to the user.
 */

/** Container format detected in an STL file. */
import type { NormalizedMesh } from "./geometry/mesh";
import type { MoldHalfData } from "./geometry/mold-export";

export type StlFormat = "binary" | "ascii";

/**
 * A parsed STL file before any processing: the raw triangle soup exactly as
 * stored, plus provenance metadata.
 */
export interface RawStlMesh {
  /** Container format the parser detected. */
  readonly format: StlFormat;
  /**
   * Flat vertex soup: 9 numbers (x, y, z) per triangle, in file order,
   * unmerged and uncentred. STL itself declares no units — the file is
   * conventionally millimetres and the app shows the resulting dimensions
   * for the user to confirm.
   */
  readonly vertices: Float64Array;
  /** Number of triangles actually stored in the file. */
  readonly triangleCount: number;
  /**
   * Triangle count declared in the binary header. `undefined` for ASCII STL,
   * which has no declared count (the parser counts facets instead).
   */
  readonly declaredTriangleCount?: number;
}

/** Generic, user-safe message for input that is not a readable STL at all. */
const INVALID_FILE = "This does not look like a valid STL file.";

/** Number of bytes in a binary STL header (80-byte comment + uint32 count). */
const BINARY_HEADER_BYTES = 84;

/** Bytes per binary STL triangle record (normal + 3 vertices + attribute). */
const BINARY_RECORD_BYTES = 50;

/** Bytes inspected when deciding whether a "solid …" file is ASCII. */
const DETECTION_WINDOW_BYTES = 1024;

/** Parses an STL file held in an `ArrayBuffer` (or a view onto one). */
export function parseStl(data: ArrayBuffer | Uint8Array): RawStlMesh {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (bytes.byteLength === 0) {
    throw new Error(`${INVALID_FILE} The file is empty.`);
  }
  return isAsciiStl(bytes)
    ? parseAsciiStl(new TextDecoder("latin1").decode(bytes))
    : parseBinaryStl(bytes);
}

/**
 * Classic format detection: a file is ASCII only when it starts with the
 * word "solid" *and* looks like facet data within the first kilobyte. The
 * second condition is what defeats binary files whose 80-byte header
 * happens to begin with "solid".
 */
function isAsciiStl(bytes: Uint8Array): boolean {
  const marker = "solid";
  if (bytes.byteLength < marker.length) return false;
  for (let i = 0; i < marker.length; i++) {
    if (bytes[i] !== marker.charCodeAt(i)) return false;
  }
  const head = new TextDecoder("latin1").decode(
    bytes.subarray(0, Math.min(bytes.byteLength, DETECTION_WINDOW_BYTES)),
  );
  return head.includes("facet normal") || head.includes("vertex");
}

/** Matches plain decimal or scientific-notation numbers only. */
const NUMBER_PATTERN = /^[-+]?(\d+(\.\d*)?|\.\d+)([eE][-+]?\d+)?$/;

function isNumberToken(token: string): boolean {
  return NUMBER_PATTERN.test(token);
}

/**
 * Defensive ASCII parser. Tolerates CRLF line endings, extra whitespace,
 * scientific notation, missing or zero facet normals, "solid" lines with
 * spaces in the name, facets in any order, missing `endloop`/`endfacet`
 * and a missing `endsolid`. Malformed input throws a plain Error.
 */
function parseAsciiStl(text: string): RawStlMesh {
  const tokens = text.split(/\s+/).filter((token) => token.length > 0);
  let i = 0;

  // Skip everything before the first facet (covers "solid <name with spaces>").
  while (i < tokens.length && tokens[i] !== "facet") {
    i++;
  }
  if (i >= tokens.length) {
    throw new Error(
      `${INVALID_FILE} No facets were found in this ASCII STL file.`,
    );
  }

  const soup: number[] = [];

  while (i < tokens.length) {
    if (tokens[i] === "endsolid") {
      // Trailing "endsolid <name>" — the name tokens are irrelevant; stop.
      break;
    }
    if (tokens[i] !== "facet") {
      throw new Error(
        `${INVALID_FILE} Malformed ASCII STL: expected "facet" but found "${tokens[i]}".`,
      );
    }
    i++; // consume "facet"

    // Optional "normal" keyword followed by up to three numbers. Files with
    // missing or zero normals are common and harmless — we ignore stored
    // normals entirely anyway.
    if (tokens[i] === "normal") i++;
    let normalNumbers = 0;
    while (
      normalNumbers < 3 &&
      i < tokens.length &&
      isNumberToken(tokens[i])
    ) {
      i++;
      normalNumbers++;
    }

    // Optional "outer loop" keywords.
    if (tokens[i] === "outer") i++;
    if (tokens[i] === "loop") i++;

    // Exactly three vertices.
    for (let v = 0; v < 3; v++) {
      if (tokens[i] !== "vertex") {
        throw new Error(
          `${INVALID_FILE} Malformed ASCII STL: expected "vertex" but found "${tokens[i] ?? "end of file"}".`,
        );
      }
      i++;
      for (let axis = 0; axis < 3; axis++) {
        const token = tokens[i];
        if (token === undefined || !isNumberToken(token)) {
          throw new Error(
            `${INVALID_FILE} Malformed ASCII STL: a vertex coordinate is missing or invalid.`,
          );
        }
        i++;
        const value = Number(token);
        if (!Number.isFinite(value)) {
          throw new Error(
            `${INVALID_FILE} Malformed ASCII STL: a vertex coordinate is not a finite number.`,
          );
        }
        soup.push(value);
      }
    }

    // Optional closing keywords; facets may simply follow each other.
    if (tokens[i] === "endloop") i++;
    if (tokens[i] === "endfacet") i++;
  }

  const triangleCount = soup.length / 9;
  if (triangleCount === 0) {
    throw new Error(`${INVALID_FILE} This STL file contains no triangles.`);
  }
  return {
    format: "ascii",
    vertices: Float64Array.from(soup),
    triangleCount,
  };
}

/**
 * Binary parser. Layout: 80-byte header, uint32 triangle count, then one
 * 50-byte record per triangle (3 float32 normal, 9 float32 vertex
 * components, uint16 attribute byte count), all little-endian. The declared
 * count is validated against the actual byte length. Stored normals are
 * read for nothing — they are frequently wrong or zero and are never
 * trusted.
 */
function parseBinaryStl(bytes: Uint8Array): RawStlMesh {
  if (bytes.byteLength < BINARY_HEADER_BYTES) {
    throw new Error(INVALID_FILE);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const declared = view.getUint32(80, true);
  const needed = BINARY_HEADER_BYTES + declared * BINARY_RECORD_BYTES;
  if (bytes.byteLength < needed) {
    throw new Error(
      `${INVALID_FILE} The file is truncated: it declares ${declared} triangle${declared === 1 ? "" : "s"} but ends early.`,
    );
  }
  if (declared === 0) {
    throw new Error(`${INVALID_FILE} This STL file contains no triangles.`);
  }

  const vertices = new Float64Array(declared * 9);
  for (let t = 0; t < declared; t++) {
    const recordStart = BINARY_HEADER_BYTES + t * BINARY_RECORD_BYTES;
    const vertexStart = recordStart + 12; // skip the stored normal
    const base = t * 9;
    for (let k = 0; k < 9; k++) {
      const value = view.getFloat32(vertexStart + k * 4, true);
      if (!Number.isFinite(value)) {
        throw new Error(
          `${INVALID_FILE} Triangle ${t + 1} contains a coordinate that is not a finite number.`,
        );
      }
      vertices[base + k] = value;
    }
  }
  return {
    format: "binary",
    vertices,
    triangleCount: declared,
    declaredTriangleCount: declared,
  };
}

/** Text written into the 80-byte header of exported binary STL files. */
const EXPORT_HEADER = "Pourwright";

/**
 * Writes a normalised mesh to a binary STL `ArrayBuffer`, little-endian:
 * an 80-byte header ("Pourwright" padded with zeros), a uint32 triangle
 * count, then 50 bytes per triangle — float32 normal (3), float32
 * vertices (9), uint16 attribute byte count (0). Total size is exactly
 * 84 + 50 × triangleCount bytes. The header deliberately does not start
 * with "solid", so our own output is never mistaken for ASCII STL.
 *
 * The mesh's normals are written as-is: recomputed unit normals from
 * `normalizeMesh`, with zero normals for degenerate faces.
 *
 * Pure: no DOM, no React, no three.js, no side effects — safe inside an
 * ES module Web Worker. Throws a plain `Error` on zero triangles or any
 * non-finite coordinate; NaN/Infinity never makes it into the buffer.
 */
export function exportBinaryStl(mesh: NormalizedMesh | MoldHalfData): ArrayBuffer {
  const { triangleCount, triangles, normals, vertices } = mesh;

  if (!triangleCount) {
    throw new Error("Nothing to export: the mesh has zero triangles.");
  }

  const buffer = new ArrayBuffer(84 + triangleCount * 50);
  const view = new DataView(buffer);

  const header = new TextEncoder().encode(EXPORT_HEADER);
  new Uint8Array(buffer, 0, 80).set(header.subarray(0, 80));
  view.setUint32(80, triangleCount, true);

  for (let t = 0; t < triangleCount; t++) {
    const record = 84 + t * 50;
    const i0 = triangles[t * 3];
    const i1 = triangles[t * 3 + 1];
    const i2 = triangles[t * 3 + 2];

    // 12 float32 values: normal (as-is), then the three indexed vertices.
    const values: number[] = [
      normals[t * 3],
      normals[t * 3 + 1],
      normals[t * 3 + 2],
      vertices[i0 * 3],
      vertices[i0 * 3 + 1],
      vertices[i0 * 3 + 2],
      vertices[i1 * 3],
      vertices[i1 * 3 + 1],
      vertices[i1 * 3 + 2],
      vertices[i2 * 3],
      vertices[i2 * 3 + 1],
      vertices[i2 * 3 + 2],
    ];
    for (let k = 0; k < 12; k++) {
      const value = values[k];
      if (!Number.isFinite(value)) {
        throw new Error(
          `Cannot export triangle ${t + 1}: it contains a non-finite coordinate (NaN or Infinity), so nothing is written.`,
        );
      }
      view.setFloat32(record + k * 4, value, true);
    }
    view.setUint16(record + 48, 0, true);
  }

  return buffer;
}