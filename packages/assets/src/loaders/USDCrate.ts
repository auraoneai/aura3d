// Binary layout follows the OpenUSD Sdf crate format (crateFile, crateDataTypes,
// integerCoding), supporting both single-block and multiblock TfFastCompression LZ4.
import type { USDLoaderLimits, USDDiagnostic } from "./USDLoader";

export type Value = number | string | boolean | null | Value[] | { [key: string]: Value };
export interface VariantBody {
  properties: Map<string, Value>;
  children: Prim[];
  metadata?: Map<string, Value>;
}
export interface Prim {
  type: string;
  name: string;
  path: string;
  properties: Map<string, Value>;
  children: Prim[];
  specifier?: "def" | "over" | "class";
  metadata?: Map<string, Value>;
  variantSets?: Map<string, Map<string, VariantBody>>;
}
export interface ParsedUSD { stage: { metadata: Map<string, Value>; prims: Prim[] }; diagnostics: USDDiagnostic[] }

function invalid(message: string): never { throw new Error(message); }
function at<T>(items: ArrayLike<T>, index: number): T {
  return items[index] ?? invalid("invalid crate table reference");
}

class Reader {
  readonly view: DataView;
  offset = 0;
  readonly bytes: Uint8Array;
  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  }
  take(size: number): Uint8Array {
    const start = this.offset;
    if (size < 0 || size > this.bytes.length - start) invalid("truncated crate data");
    this.offset += size;
    return this.bytes.subarray(start, this.offset);
  }
  u8(): number { return this.view.getUint8(this.offset++); }
  u32(): number { const n = this.view.getUint32(this.offset, true); this.offset += 4; return n; }
  u64(): number {
    const value = this.u32() + this.u32() * 4294967296;
    if (!Number.isSafeInteger(value)) invalid("unsafe crate size or offset");
    return value;
  }
  float(double: boolean): number {
    const n = double ? this.view.getFloat64(this.offset, true) : this.view.getFloat32(this.offset, true);
    this.offset += double ? 8 : 4;
    if (!Number.isFinite(n)) invalid("nonfinite value");
    return n;
  }
  end(): void { if (this.offset !== this.bytes.length) invalid("invalid crate section length"); }
}

function decompressLz4Block(input: Reader, out: Uint8Array, startPos: number, capacity: number): number {
  let pos = startPos;
  function length(n: number): number {
    if (n === 15) {
      let next: number;
      do { next = input.u8(); n += next; } while (next === 255);
    }
    return n;
  }
  while (input.offset < input.bytes.length) {
    const control = input.u8(), literals = length(control >> 4);
    if (literals > capacity - pos) invalid("oversized literal run");
    out.set(input.take(literals), pos);
    pos += literals;
    if (input.offset === input.bytes.length) break;
    const distance = input.u8() + input.u8() * 256;
    const match = length(control & 15) + 4;
    if (!distance || distance > pos - startPos || match > capacity - pos) invalid("invalid compressed match");
    for (let i = 0; i < match; ++i, ++pos) out[pos] = out[pos - distance]!;
  }
  return pos;
}

function decompress(source: Reader, capacity: number, exact = true): Reader {
  const input = new Reader(source.take(source.u64()));
  const chunks = input.u8();
  const out = new Uint8Array(capacity);
  let pos = 0;
  if (chunks === 0) {
    pos = decompressLz4Block(input, out, 0, capacity);
  } else {
    if (chunks > 127) invalid("invalid multiblock chunk count");
    for (let chunk = 0; chunk < chunks; chunk++) {
      const chunkSize = input.u32();
      if (chunkSize === 0) invalid("empty compressed chunk");
      const block = new Reader(input.take(chunkSize));
      pos = decompressLz4Block(block, out, pos, capacity);
    }
    if (input.offset !== input.bytes.length) invalid("trailing multiblock compressed bytes");
  }
  if (exact && pos !== capacity) invalid("short compressed block");
  return new Reader(out.subarray(0, pos));
}

export function decodeCrate(bytes: Uint8Array, limits: Required<USDLoaderLimits>): ParsedUSD {
  let remaining = limits.maxExpandedBytes;
  const reserve = (n: number): void => {
    if (!Number.isSafeInteger(n) || n < 0 || n > remaining) invalid("crate expansion limit exceeded");
    remaining -= n;
  };
  const count = (r: Reader): number => {
    const n = r.u64();
    if (n > limits.maxTokens) invalid("crate table limit exceeded");
    reserve(n * 8);
    return n;
  };
  // A two-bit selector per signed delta chooses the common delta or 1/2/4 bytes.
  function integers(r: Reader, n: number): Int32Array {
    const selectors = Math.ceil(n / 4), capacity = 4 + selectors + 4 * n;
    reserve(capacity + 4 * n);
    const data = decompress(r, capacity, false);
    const common = data.u32(), codes = data.take(selectors);
    const result = new Int32Array(n);
    let value = 0;
    for (let i = 0; i < n; i++) {
      const code = (codes[i >> 2]! >> ((i % 4) * 2)) & 3;
      const delta = code === 0 ? common : code === 1 ? data.u8() << 24 >> 24 :
        code === 2 ? (data.u8() + 256 * data.u8()) << 16 >> 16 : data.u32();
      result[i] = value = (value + delta) | 0;
    }
    data.end();
    return result;
  }

  const utf8 = new TextDecoder("utf-8", { fatal: true });
  const header = new Reader(bytes);
  if (utf8.decode(header.take(8)) !== "PXR-USDC" || header.u8() !== 0) invalid("invalid crate header");
  const minor = header.u8();
  if (minor < 4 || minor > 15) invalid("unsupported crate version");
  header.offset = 16;
  const toc = header.u64();
  if (toc < 88 || toc >= bytes.length) invalid("invalid table of contents");
  const table = new Reader(bytes.subarray(toc));
  const entries = table.u64();
  if (entries > 64) invalid("too many sections");
  const sections = new Map<string, Reader>();
  const ranges: [number, number][] = [];
  let dataEnd = toc;
  for (let i = 0; i < entries; i++) {
    const name = utf8.decode(table.take(16)).split("\0")[0]!;
    const start = table.u64(), size = table.u64();
    if (!name || sections.has(name) || start < 88 || size > toc - start ||
        ranges.some(([a,b]) => start < b && a < start + size)) invalid("invalid section range");
    ranges.push([start, start + size]);
    dataEnd = Math.min(dataEnd, start);
    sections.set(name, new Reader(bytes.subarray(start, start + size)));
  }
  table.end();
  const section = (name: string): Reader => sections.get(name) ?? invalid("missing " + name);
  const data = (offset: number): Reader => {
    if (offset < 88 || offset >= dataEnd) invalid("invalid value offset");
    return new Reader(bytes.subarray(offset, dataEnd));
  };

  const tokenSection = section("TOKENS"), tokenCount = count(tokenSection);
  const tokenLength = tokenSection.u64();
  reserve(tokenLength * 3);
  const raw = decompress(tokenSection, tokenLength).bytes;
  tokenSection.end();
  const tokens: string[] = [];
  let start = 0;
  for (let i = 0; i < tokenCount; i++) {
    const end = raw.indexOf(0, start);
    if (end < 0) invalid("missing token terminator");
    tokens.push(utf8.decode(raw.subarray(start, end)));
    start = end + 1;
  }
  if (start !== raw.length) invalid("unexpected token bytes");
  const strings = section("STRINGS");
  const text = Array.from({ length: count(strings) }, () => at(tokens, strings.u32()));
  strings.end();

  const pathsSection = section("PATHS"), paths = new Array<string>(count(pathsSection));
  const pathCount = count(pathsSection);
  const indices = integers(pathsSection, pathCount), elements = integers(pathsSection, pathCount), jumps = integers(pathsSection, pathCount);
  pathsSection.end();
  // Paths are depth-first. A positive jump skips a whole subtree to a sibling.
  function visit(index: number, parent: string, depth: number): number {
    if (depth > 257) invalid("crate hierarchy too deep");
    while (true) {
      const dest = at(indices, index), element = at(elements, index), jump = at(jumps, index);
      if (dest < 0 || dest >= paths.length || paths[dest] !== undefined || jump < -2) invalid("invalid path index or jump");
      const name = index === 0 ? "" : at(tokens, Math.abs(element));
      reserve(2 * (parent.length + name.length + 1));
      const path = index === 0 ? "/" : parent + (element < 0 ? "." : parent === "/" ? "" : "/") + name;
      paths[dest] = path;
      const next = jump > 0 || jump === -1 ? visit(index + 1, path, depth + 1) : index + 1;
      if (jump < 0) return next;
      if (jump > 0 && index + jump !== next) invalid("incorrect path jump");
      index = next;
    }
  }
  if (visit(0, "", 0) !== pathCount) invalid("unreachable paths");

  const fields = section("FIELDS"), fieldCount = count(fields), names = integers(fields, fieldCount);
  const reps = decompress(fields, fieldCount * 8);
  fields.end();
  const sets = section("FIELDSETS"), fieldSets = integers(sets, count(sets));
  sets.end();
  const specs = section("SPECS"), n = count(specs);
  const specPaths = integers(specs, n), specSets = integers(specs, n), types = integers(specs, n);
  specs.end();

  function decode(rep: Reader, nested = false): Value {
    const low = rep.u32(), high = rep.u32(), payload = low + (high & 65535) * 4294967296;
    const kind = (high >>> 16) & 255;
    const array = !!(high >>> 31), inline = !!(high & 0x40000000), compressed = !!(high & 0x20000000);
    if ((high & 0x1f000000) || (inline && array) || (compressed && !array)) invalid("unsupported value flags");
    if (array && !payload) return [];
    const r = inline ? new Reader(rep.bytes.subarray(rep.offset - 8, rep.offset - 4)) : data(payload);
    if (kind === 46) { // TimeSamples contains two relative pointers, each based at its own address.
      if (nested || array || inline) invalid("invalid time sample record");
      const timeOffset = payload + r.u64();
      const times = data(timeOffset);
      const keys = decode(times, true);
      const values = data(timeOffset + times.offset + times.u64());
      if (!Array.isArray(keys) || keys.length !== count(values)) invalid("mismatched time samples");
      const samples: Record<string, Value> = Object.create(null);
      let previous = -Infinity;
      for (const key of keys) {
        if (typeof key !== "number" || key <= previous) invalid("invalid sample time");
        samples[String(key)] = decode(values, true);
        previous = key;
      }
      return samples;
    }
    if (kind === 34) {
      const flags = r.u8();
      if (![3, 4, 32, 64].includes(flags) || count(r) !== 1) invalid("expected one connection or relationship target");
      return at(paths, r.u32());
    }
    if (array && minor < 5) r.u32(); // Legacy shape size.
    const size = kind === 48 || kind === 41 ? r.u64() : !array ? 1 : minor >= 7 ? r.u64() : r.u32();
    const width = kind >= 19 && kind <= 30 ? 2 + ((kind - 19) >> 2) : kind >= 16 && kind <= 18 ? 4 :
      kind >= 13 && kind <= 15 ? (kind - 11) ** 2 : 1;
    reserve(size * (width * 8 + (width > 1 ? 24 : 0)));
    if (compressed && size >= 16) {
      if (kind === 3 || kind === 4) return Array.from(integers(r, size), x => kind === 3 ? x : x >>> 0);
      if (kind < 7 || kind > 9) invalid("unsupported compressed array");
      const code = r.u8();
      if (code === 105) return Array.from(integers(r, size));
      if (code !== 116) invalid("invalid floating-point compression");
      const length = r.u32();
      reserve(length * 8);
      const lookup = Array.from({ length }, () => scalar(kind));
      return Array.from(integers(r, size), index => at(lookup, index));
    }
    function scalar(type: number): number {
      switch (type) {
        case 2: return r.u8();
        case 3: case 42: return r.u32() | 0;
        case 4: return r.u32();
        case 5: case 6: {
          if (inline) return type === 5 ? low | 0 : low;
          const value = Number(type === 5 ? r.view.getBigInt64(r.offset, true) : r.view.getBigUint64(r.offset, true));
          r.offset += 8;
          if (!Number.isSafeInteger(value)) invalid("unsafe integer");
          return value;
        }
        case 7: {
          const bits = r.u8() + r.u8() * 256, exp = (bits >> 10) & 31;
          if (exp === 31) invalid("nonfinite half");
          return (bits & 32768 ? -1 : 1) * (exp ? 1024 + (bits & 1023) : bits & 1023) * 2 ** ((exp || 1) - 25);
        }
        case 8: return r.float(false);
        case 9: case 48: return r.float(!inline);
        default: return invalid("unsupported crate value type " + type);
      }
    }
    function item(): Value {
      if (kind === 1) return !!r.u8();
      if (kind === 10) return at(text, r.u32());
      if (kind === 11 || kind === 12 || kind === 41) return at(tokens, r.u32());
      if (kind >= 13 && kind <= 15) {
        const dim = kind - 11;
        return Array.from({ length: dim }, (_, row) => Array.from({ length: dim }, (_, col) =>
          inline ? row === col ? r.u8() << 24 >> 24 : 0 : r.float(true)));
      }
      if (kind >= 16 && kind <= 30) {
        const type = kind < 19 ? 25 - kind : [9,8,7,3][(kind - 19) % 4]!;
        return Array.from({ length: width }, () => inline ? r.u8() << 24 >> 24 : scalar(type));
      }
      return scalar(kind);
    }
    return array || kind === 48 || kind === 41 ? Array.from({ length: size }, item) : item();
  }

  const metadata = new Map<string, Value>(), diagnostics: USDDiagnostic[] = [], prims: Prim[] = [];
  const orders = new Map<string, Map<Value, number>>();
  const byPath = new Map<string, Prim>(), seen = new Set<string>();
  const properties: [string, Map<string, Value>][] = [];
  const suffixes = new Map([["default", ""], ["timeSamples", ".timeSamples"], ["interpolation", ".__interpolation"],
    ["targetPaths", ""], ["connectionPaths", ".connect"]]);
  for (let i = 0; i < n; i++) {
    const path = at(paths, specPaths[i]!), type = types[i]!;
    if (seen.has(path)) invalid("duplicate spec");
    seen.add(path);
    const values = new Map<string, Value>();
    for (let cursor = specSets[i]!; ; cursor++) {
      const field = at(fieldSets, cursor);
      if (field === -1) break;
      reserve(16);
      const name = at(tokens, at(names, field));
      if (["references", "payload", "inheritPaths", "specializes", "variantSelection", "subLayers"].includes(name)) {
        diagnostics.push({ code: "USD_COMPOSITION_UNSUPPORTED", message: name + " composition is not resolved", path });
      }
      if (name === "primChildren") {
        reps.offset = field * 8;
        const children = decode(reps);
        if (!Array.isArray(children)) invalid("invalid child order");
        orders.set(path, new Map(children.map((child, index) => [child, index])));
      }
      if (type === 7 ? ["upAxis", "metersPerUnit", "timeCodesPerSecond", "framesPerSecond", "startTimeCode", "endTimeCode", "defaultPrim"].includes(name) :
          type === 6 ? name === "typeName" || name === "specifier" : suffixes.has(name)) {
        reps.offset = field * 8;
        values.set(name, decode(reps));
      }
    }
    if (type === 7 && path === "/") {
      for (const [name,value] of values) metadata.set(name,value);
    } else if (type === 6) {
      if (byPath.size >= limits.maxPrims) invalid("crate prim limit exceeded");
      const specCode = values.get("specifier");
      const specifier: "def" | "over" | "class" = specCode === 1 ? "over" : specCode === 2 ? "class" : "def";
      byPath.set(path, { path, name: path.slice(path.lastIndexOf("/") + 1), type: String(values.get("typeName") ?? "Scope"), specifier, properties: new Map(), children: [] });
    } else if (type === 1 || type === 8) properties.push([path, values]);
    else invalid("unsupported spec type " + type);
  }
  if (!seen.has("/")) invalid("missing root spec");
  for (const prim of byPath.values()) {
    const parent = prim.path.slice(0, prim.path.lastIndexOf("/"));
    if (!parent) prims.push(prim);
    else (byPath.get(parent) ?? invalid("missing parent")).children.push(prim);
  }
  for (const [path, order] of orders) {
    const children = path === "/" ? prims : byPath.get(path)?.children;
    children?.sort((a, b) => (order.get(a.name) ?? Infinity) - (order.get(b.name) ?? Infinity));
  }
  for (const [path, values] of properties) {
    const split = path.lastIndexOf(".");
    const owner = byPath.get(path.slice(0, split)) ?? invalid("missing property owner");
    for (const [name,value] of values) owner.properties.set(path.slice(split + 1) + suffixes.get(name)!, value);
  }
  return { stage: { metadata, prims }, diagnostics };
}
