import { describe, expect, it } from "vitest";
import { parseStl } from "../src/stl";

/** A 3D point and one triangle as [normal, v0, v1, v2]. */
type Vec3 = readonly [number, number, number];
type Tri = readonly [Vec3, Vec3, Vec3, Vec3];

/**
 * Test-only helper: builds a binary STL ArrayBuffer from raw triangle data.
 * Stored normals are written as given (they may be garbage — the parser must
 * not trust them anyway).
 */
function buildBinaryStl(
  triangles: ReadonlyArray<Tri>,
  header = "binary stl from test",
): ArrayBuffer {
  const buffer = new ArrayBuffer(84 + triangles.length * 50);
  const view = new DataView(buffer);
  const headerBytes = new TextEncoder().encode(header);
  new Uint8Array(buffer, 0, 80).set(headerBytes.subarray(0, 80));
  view.setUint32(80, triangles.length, true);
  let offset = 84;
  for (const [normal, a, b, c] of triangles) {
    for (const vec of [normal, a, b, c]) {
      for (const comp of vec) {
        view.setFloat32(offset, comp, true);
        offset += 4;
      }
    }
    view.setUint16(offset, 0, true);
    offset += 2;
  }
  return buffer;
}

/** Two distinct triangles, used to check parse results. */
const TWO_TRIANGLES = [
  [
    [0, 0, 1],
    [0, 0, 0],
    [10, 0, 0],
    [10, 10, 0],
  ],
  [
    [0, 0, 1],
    [0, 0, 0],
    [10, 10, 0],
    [0, 10, 0],
  ],
] as const;

describe("parseStl — binary", () => {
  it("parses a tiny binary STL: count, format and vertex data", () => {
    const raw = parseStl(buildBinaryStl(TWO_TRIANGLES));
    expect(raw.format).toBe("binary");
    expect(raw.triangleCount).toBe(2);
    expect(raw.declaredTriangleCount).toBe(2);
    expect(raw.vertices.length).toBe(2 * 9);
    // First triangle, first vertex.
    expect(raw.vertices[0]).toBe(0);
    expect(raw.vertices[1]).toBe(0);
    expect(raw.vertices[2]).toBe(0);
    // Second triangle, last vertex: (0, 10, 0).
    expect(raw.vertices[9 + 6]).toBe(0);
    expect(raw.vertices[9 + 7]).toBe(10);
    expect(raw.vertices[9 + 8]).toBe(0);
  });

  it("detects a binary file whose 80-byte header starts with 'solid'", () => {
    const buffer = buildBinaryStl(TWO_TRIANGLES, "solid false-positive header");
    const raw = parseStl(buffer);
    expect(raw.format).toBe("binary");
    expect(raw.triangleCount).toBe(2);
  });

  it("rejects a truncated binary file with a plain message", () => {
    const full = buildBinaryStl(TWO_TRIANGLES);
    // Keep the header (declaring 2 triangles) but cut the payload short.
    const truncated = full.slice(0, 84 + 30);
    expect(() => parseStl(truncated)).toThrow(
      /truncated|does not look like a valid STL/i,
    );
  });

  it("rejects a binary file with a non-finite coordinate", () => {
    const buffer = buildBinaryStl([
      [
        [0, 0, 1],
        [0, 0, 0],
        [Number.POSITIVE_INFINITY, 0, 0],
        [10, 10, 0],
      ],
    ]);
    expect(() => parseStl(buffer)).toThrow(Error);
  });
});

describe("parseStl — ASCII", () => {
  it("parses an ASCII STL equivalent to the binary fixture", () => {
    const ascii = [
      "solid test",
      "  facet normal 0 0 1",
      "    outer loop",
      "      vertex 0 0 0",
      "      vertex 10 0 0",
      "      vertex 10 10 0",
      "    endloop",
      "  endfacet",
      "  facet normal 0 0 1",
      "    outer loop",
      "      vertex 0 0 0",
      "      vertex 10 10 0",
      "      vertex 0 10 0",
      "    endloop",
      "  endfacet",
      "endsolid test",
      "",
    ].join("\n");
    const raw = parseStl(new TextEncoder().encode(ascii).buffer as ArrayBuffer);
    expect(raw.format).toBe("ascii");
    expect(raw.triangleCount).toBe(2);
    expect(raw.declaredTriangleCount).toBeUndefined();
    expect(raw.vertices.length).toBe(18);
    // Second triangle, second vertex: (10, 10, 0).
    expect(raw.vertices[9 + 3]).toBe(10);
    expect(raw.vertices[9 + 4]).toBe(10);
  });

  it("tolerates CRLF, scientific notation, extra whitespace and missing normals", () => {
    const ascii = [
      "solid name with spaces",
      "facet normal 0.0e0 -0E0 1",
      "outer loop",
      "   vertex   0   0   0",
      "  vertex 1.0e+1 0 0",
      "vertex 10 1.0E1 0",
      "endloop",
      "endfacet",
      "facet normal",
      "outer loop",
      "vertex 0 0 0",
      "vertex 10 10 0",
      "vertex 0 10 0",
      "endloop",
      "endfacet",
      // No "endsolid" line — must still parse.
    ].join("\r\n");
    const raw = parseStl(new TextEncoder().encode(ascii).buffer as ArrayBuffer);
    expect(raw.format).toBe("ascii");
    expect(raw.triangleCount).toBe(2);
    expect(raw.vertices[9 + 0]).toBe(0);
    expect(raw.vertices[9 + 1]).toBe(0);
    expect(raw.vertices[9 + 2]).toBe(0);
  });

  it("rejects malformed ASCII with a plain message", () => {
    const ascii = [
      "solid broken",
      "facet normal 0 0 1",
      "outer loop",
      "vertex 0 0 0",
      "vertex 1 0 0",
      // Third vertex missing, file ends mid-facet.
    ].join("\n");
    expect(() =>
      parseStl(new TextEncoder().encode(ascii).buffer as ArrayBuffer),
    ).toThrow(/facet|vertex|valid STL/i);
  });
});

describe("parseStl — garbage input", () => {
  it("rejects an empty file", () => {
    expect(() => parseStl(new ArrayBuffer(0))).toThrow(
      /valid STL/i,
    );
  });

  it("rejects random bytes with a plain human-readable error", () => {
    const bytes = new Uint8Array(200);
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = (i * 37 + 11) % 256;
    }
    let message = "";
    try {
      parseStl(bytes.buffer);
      throw new Error("expected parseStl to throw");
    } catch (err) {
      expect(err).toBeInstanceOf(Error);
      message = (err as Error).message;
    }
    // Plain message: no stack-trace noise, no "Error:" prefix.
    expect(message).not.toContain("\n");
    expect(message).not.toMatch(/^Error:/);
    expect(message.length).toBeGreaterThan(0);
  });

  it("rejects an ASCII-looking file with no facets", () => {
    const ascii = "solid empty\nendsolid empty\n";
    expect(() =>
      parseStl(new TextEncoder().encode(ascii).buffer as ArrayBuffer),
    ).toThrow(/no triangles|valid STL/i);
  });
});