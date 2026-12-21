import {
  checkedScientificInput,
  DEFAULT_SCIENTIFIC_INPUT_BYTES,
  ScientificImportError,
  scientificLineEnd
} from "./ScientificInput";

export interface NRRDHeader {
  readonly fields: Record<string, string>;
  readonly metadata: Record<string, string>;
  readonly cursor: number;
  /** File names after a `data file: LIST` field. */
  readonly list?: readonly string[];
}

function fail(code: string, message: string): never {
  throw new ScientificImportError(code, message);
}

/** Shared header parser used by both NRRD import and dependency inspection. */
export function readNRRDHeader(bytes: Uint8Array): NRRDHeader {
  let cursor = 0; const magic = scientificLineEnd(bytes, cursor); cursor = magic.next;
  if (!/^NRRD000[1-5]$/.test(magic.line)) fail("SCIENTIFIC_UNSUPPORTED", "Unsupported NRRD version or magic");
  const fields: Record<string, string> = Object.create(null), metadata: Record<string, string> = Object.create(null);
  let terminated = false;
  while (cursor < bytes.length) {
    const item = scientificLineEnd(bytes, cursor); cursor = item.next;
    if (cursor > 1024 * 1024) fail("SCIENTIFIC_INPUT_LIMIT", "NRRD header exceeds 1 MiB");
    if (!item.line.trim()) { terminated = true; break; }
    if (item.line.startsWith("#")) continue;
    const sep = item.line.indexOf(":");
    if (sep <= 0) fail("SCIENTIFIC_MALFORMED", "Malformed NRRD header field");
    if (item.line[sep + 1] === "=") {
      // User key/value pairs occupy a separate namespace from standard fields.
      const key = `${item.line.slice(0, sep)}:=`;
      if (metadata[key] !== undefined) fail("SCIENTIFIC_MALFORMED", `Duplicate NRRD key ${key}`);
      metadata[key] = item.line.slice(sep + 2);
      continue;
    }
    const rawKey = item.line.slice(0, sep).trim().toLowerCase();
    const key = rawKey === "datafile" ? "data file" : rawKey === "byteskip" ? "byte skip" : rawKey === "lineskip" ? "line skip" : rawKey;
    if (fields[key] !== undefined) fail("SCIENTIFIC_MALFORMED", `Duplicate NRRD field ${key}`);
    fields[key] = item.line.slice(sep + 1).trim();
    // "data file: LIST" must be the header's last field; every following line names one data file.
    if (key === "data file" && /^LIST(?:\s|$)/i.test(fields[key]!)) { terminated = true; break; }
  }
  const detached = fields["data file"];
  if (!terminated && detached === undefined) fail("SCIENTIFIC_TRUNCATED", "NRRD header lacks blank terminator");
  if (detached !== undefined && !detached) fail("SCIENTIFIC_MALFORMED", "NRRD data file is empty");
  let list: string[] | undefined;
  if (detached !== undefined && /^LIST(?:\s|$)/i.test(detached)) {
    // `data file: LIST [<subdim>]`: the remaining lines of the header file are the data files, one per line.
    list = [];
    while (cursor < bytes.length) {
      const item = scientificLineEnd(bytes, cursor); cursor = item.next;
      if (cursor > 1024 * 1024) fail("SCIENTIFIC_INPUT_LIMIT", "NRRD file list exceeds 1 MiB");
      const name = item.line.trim();
      if (name) list.push(name);
      if (list.length > MAX_NRRD_DATA_FILES) fail("SCIENTIFIC_INPUT_LIMIT", `NRRD file list exceeds ${MAX_NRRD_DATA_FILES} files`);
    }
    if (!list.length) fail("SCIENTIFIC_MALFORMED", "NRRD LIST data file names no files");
  }
  return { fields, metadata: { ...fields, ...metadata }, cursor, ...(list ? { list } : {}) };
}

/** Upper bound on the files of one multi-file NRRD (each is fetched and verified separately). */
export const MAX_NRRD_DATA_FILES = 4096;

/** The detached data files of an NRRD header, in data order, and the slab dimension each one holds. */
export interface NRRDDataFiles {
  readonly files: readonly string[];
  /** Number of slowest axes split across files (1 for one slab per file); `dimension` for a single data file. */
  readonly subdim: number;
}

/**
 * Resolve `data file` (NRRD0004+ section "detached headers") to its file list:
 * - `data file: <name>` one file holding all samples;
 * - `data file: <format> <min> <max> <step> [<subdim>]` printf-style names for each index from min to max;
 * - `data file: LIST [<subdim>]` with the names on the following header lines.
 * The files are concatenated in order after each file's own skip/encoding is undone. Without `subdim`, each file
 * holds one slab along the slowest axis.
 */
export function readNRRDDataFiles(header: NRRDHeader, dimension: number): NRRDDataFiles | undefined {
  const value = header.fields["data file"];
  if (value === undefined) return undefined;
  const subdimOf = (text: string | undefined): number => {
    if (text === undefined) return dimension - 1;
    const n = Number(text);
    if (!Number.isInteger(n) || n < 1 || n > dimension) fail("SCIENTIFIC_MALFORMED", "NRRD data file subdim must be an integer from 1 to the dimension");
    return n;
  };
  const listMatch = /^LIST(?:\s+(\d+))?\s*$/i.exec(value);
  if (listMatch) return { files: header.list ?? [], subdim: subdimOf(listMatch[1]) };
  const indexed = /^(\S*%[-+ #0]*\d*(?:\.\d*)?(?:hh|h|ll|l|j|z|t)?[diuoxX]\S*)\s+([+-]?\d+)\s+([+-]?\d+)\s+([+-]?\d+)(?:\s+(\d+))?\s*$/.exec(value);
  if (indexed) {
    const [, format, minText, maxText, stepText, subdimText] = indexed;
    const min = Number(minText), max = Number(maxText), step = Number(stepText);
    if (!step || Math.sign(max - min) * Math.sign(step) < 0) fail("SCIENTIFIC_MALFORMED", "NRRD data file range does not reach its end with this step");
    const count = Math.floor((max - min) / step) + 1;
    if (count > MAX_NRRD_DATA_FILES) fail("SCIENTIFIC_INPUT_LIMIT", `NRRD data file range exceeds ${MAX_NRRD_DATA_FILES} files`);
    const files = Array.from({ length: count }, (_, i) => formatNRRDIndex(format!, min + i * step));
    return { files, subdim: subdimOf(subdimText) };
  }
  return { files: [value], subdim: dimension };
}

/** The single printf conversion of an NRRD data file template (flags, width, precision, d/i/u/o/x/X). */
function formatNRRDIndex(template: string, index: number): string {
  const match = /%([-+ #0]*)(\d*)(?:\.(\d*))?(?:hh|h|ll|l|j|z|t)?([diuoxX])/.exec(template)!;
  const [whole, flags, widthText, precisionText, conversion] = match;
  if (/%[^%]*%/.test(template.replace(whole!, ""))) fail("SCIENTIFIC_MALFORMED", "NRRD data file template must contain exactly one conversion");
  let digits = Math.abs(index).toString(conversion === "o" ? 8 : conversion === "x" || conversion === "X" ? 16 : 10);
  if (conversion === "X") digits = digits.toUpperCase();
  if (precisionText !== undefined && precisionText !== "") digits = digits.padStart(Number(precisionText), "0");
  const sign = index < 0 ? "-" : flags!.includes("+") ? "+" : flags!.includes(" ") ? " " : "";
  const width = Number(widthText || 0);
  let body = sign + digits;
  if (body.length < width) {
    body = flags!.includes("-") ? body.padEnd(width, " ")
      : flags!.includes("0") && !precisionText ? sign + digits.padStart(width - sign.length, "0") : body.padStart(width, " ");
  }
  return template.replace(whole!, body);
}

/**
 * Read the declared detached-data reference with the same bounded header
 * parser used by the scientific loader. Path resolution, path policy and
 * dependency integrity remain the caller's responsibility. This does not
 * validate the raster payload.
 *
 * @example
 * import { inspectNRRDDataReference } from "@aura3d/engine/assets";
 *
 * const header = "NRRD0004\ntype: uint8\ndimension: 3\nsizes: 64 64 64\nencoding: raw\ndata file: volume.raw\n";
 * inspectNRRDDataReference(header); // "volume.raw"; undefined when the data is inline
 */
export function inspectNRRDDataReference(
  input: string | Uint8Array | ArrayBuffer,
  options: { readonly maxBytes?: number } = {}
): string | undefined {
  const files = inspectNRRDDataFiles(input, options);
  if (files && files.length > 1) fail("SCIENTIFIC_UNSUPPORTED", "NRRD header names several data files; use inspectNRRDDataFiles");
  return files?.[0];
}

/**
 * Every detached data file a header names, in data order (one entry for a single `data file`, the expanded list
 * for printf-style and LIST forms). Undefined when the data is inline.
 *
 * @example
 * import { inspectNRRDDataFiles } from "@aura3d/engine/assets";
 *
 * inspectNRRDDataFiles("NRRD0004\ntype: uint8\ndimension: 3\nsizes: 4 4 2\nencoding: raw\ndata file: slice%02d.raw 0 1 1\n");
 * // ["slice00.raw", "slice01.raw"]
 */
export function inspectNRRDDataFiles(
  input: string | Uint8Array | ArrayBuffer,
  options: { readonly maxBytes?: number } = {}
): readonly string[] | undefined {
  const bytes = checkedScientificInput(input, options.maxBytes ?? DEFAULT_SCIENTIFIC_INPUT_BYTES);
  const header = readNRRDHeader(bytes);
  const dimension = Number(header.fields.dimension);
  return readNRRDDataFiles(header, Number.isInteger(dimension) && dimension > 0 ? dimension : 1)?.files;
}
