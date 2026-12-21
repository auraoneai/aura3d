import { describe, expect, it } from "vitest";
import { inspectNRRDDataReference as rootInspector } from "../../packages/assets/src";
import { inspectNRRDDataReference, parseNRRD, ScientificImportError } from "../../packages/assets/src/loaders/ScientificFormatLoaders";
import { inspectNRRDDataFiles } from "../../packages/assets/src/NRRDHeader";

const encode = (value: string): Uint8Array => new TextEncoder().encode(value);
const detached = (reference: string): string =>
  `NRRD0005\ntype: uint8\ndimension: 1\nsizes: 1\nencoding: raw\ndata file: ${reference}\n`;

describe("bounded NRRD dependency-reference inspection", () => {
  it("exposes the same synchronous inspector at the assets root and preserves error identity", async () => {
    expect(rootInspector).toBe(inspectNRRDDataReference);
    expect(() => rootInspector("bad magic\n")).toThrow(ScientificImportError);
    await expect(parseNRRD("bad magic\n")).rejects.toBeInstanceOf(ScientificImportError);
  });

  it("returns the declared reference unchanged for string, byte-view and buffer inputs", () => {
    const text = detached("../voxels.raw?version=2"), bytes = encode(text);
    expect(inspectNRRDDataReference(text)).toBe("../voxels.raw?version=2");
    const padded = new Uint8Array(bytes.length + 2);
    padded.set(bytes, 1);
    expect(inspectNRRDDataReference(padded.subarray(1, -1))).toBe("../voxels.raw?version=2");
    expect(inspectNRRDDataReference(Uint8Array.from(bytes).buffer)).toBe("../voxels.raw?version=2");
  });

  it("recognizes the datafile alias and CRLF without resolving or fetching a path", () => {
    const source = "NRRD0004\r\ntype: uint8\r\ndimension: 1\r\nsizes: 1\r\nencoding: raw\r\ndatafile: nested/voxels.raw\r\n";
    expect(inspectNRRDDataReference(source)).toBe("nested/voxels.raw");
  });

  it("does not mistake embedded data or a namespaced metadata key for a detached reference", () => {
    const source = "NRRD0005\ntype: uint8\ndimension: 1\nsizes: 1\nencoding: raw\ndata file:=metadata only\n\nA";
    expect(inspectNRRDDataReference(source)).toBeUndefined();
  });

  it.each([
    ["NOT-NRRD\ndata file: voxels.raw\n", /unsupported/i],
    ["NRRD0005\nmalformed line\n", /malformed/i],
    ["NRRD0005\ndata file: one.raw\ndatafile: two.raw\n", /duplicate/i],
    // Multi-file forms are supported (see inspectNRRDDataFiles); one with no files is malformed, and the
    // single-reference API refuses to pick one file out of several.
    ["NRRD0005\ndata file: LIST\n", /LIST data file names no files/i],
    ["NRRD0005\ndimension: 3\ndata file: slice%03d.raw 0 3 1\n", /several data files/i],
    ["NRRD0005\ndata file:\n", /data file is empty/i],
    ["NRRD0005\ntype: uint8\n", /truncated/i]
  ] as const)("rejects malformed or unsupported headers: %#", (source, error) => {
    expect(() => inspectNRRDDataReference(source)).toThrow(error);
  });

  it("enforces the input, line and total-header bounds", () => {
    expect(() => inspectNRRDDataReference(detached("voxels.raw"), { maxBytes: 10 })).toThrow(/input_limit/i);
    expect(() => inspectNRRDDataReference(detached("voxels.raw"), { maxBytes: 0 })).toThrow(/invalid_limit/i);
    expect(() => inspectNRRDDataReference(`NRRD0005\n#${"x".repeat(65_536)}\n`)).toThrow(/line is too long/i);
    const comments = Array.from({ length: 17 }, () => `#${"x".repeat(65_530)}`).join("\n");
    expect(() => inspectNRRDDataReference(`NRRD0005\n${comments}\ndata file: voxels.raw\n`)).toThrow(/header exceeds/i);
  });

  it("rejects invalid UTF-8 in a header without interpreting its bytes as a path", () => {
    const prefix = encode("NRRD0005\ndata file: ");
    const input = new Uint8Array(prefix.length + 2);
    input.set(prefix); input.set([0xff, 0x0a], prefix.length);
    expect(() => inspectNRRDDataReference(input)).toThrow(/UTF-8/i);
  });

  it("expands printf-style and LIST data files in data order", () => {
    expect(inspectNRRDDataFiles("NRRD0005\ndimension: 3\nsizes: 2 2 3\ndata file: slice%02d.raw 0 2 1\n")).toEqual(["slice00.raw", "slice01.raw", "slice02.raw"]);
    expect(inspectNRRDDataFiles("NRRD0005\ndimension: 3\nsizes: 2 2 4\ndata file: s%d.raw 6 0 -2 2\n")).toEqual(["s6.raw", "s4.raw", "s2.raw", "s0.raw"]);
    expect(inspectNRRDDataFiles("NRRD0005\ndimension: 3\nsizes: 2 2 2\ndata file: LIST\nb.raw\na.raw\n")).toEqual(["b.raw", "a.raw"]);
    expect(inspectNRRDDataFiles("NRRD0005\ndimension: 3\nsizes: 2 2 2\ndata file: one.raw\n")).toEqual(["one.raw"]);
    expect(() => inspectNRRDDataFiles("NRRD0005\ndimension: 3\ndata file: s%d.raw 0 3 -1\n")).toThrow(/does not reach its end/);
  });
});
