import { mergeAssetRequestOptions, type AssetLoadRequest, type AssetLoader } from "../AssetLoader";
import { GLTFLoader, type GLTFAsset } from "../GLTFLoader";
import { LoadContext } from "../LoadContext";
import { fetchBytes } from "../LoaderFetch";
import type { RGBAImage, VectorImage } from "./FBXTextures";
import type { P4 } from "./FBXCurves";
import { createPoseEvaluator, type FBXConstraintKind, type FBXConstraintSource, type FBXConstraintSpec, type LocalTRS } from "./FBXConstraints";

/**
 * Bounded FBX 7000-7999 (ASCII and binary) import to glTF 2.0. Lengths are in metres in the resulting scene and
 * the GlobalSettings axis system is converted to glTF +Y up (CoordAxis -> +X, UpAxis -> +Y, FrontAxis -> +Z).
 *
 * Converted:
 * - Geometry: polygon meshes (triangulated), NURBS curves and lines (line primitives), NURBS surfaces including
 *   trimmed surfaces, and Bezier / quadratic Bezier / Cardinal / B-spline / linear patches with optional caps
 *   (tessellated triangles with normals and a 0..1 parameter UV).
 * - Attributes: normals, every UV set (layer n is TEXCOORD_n and textures keep their set; only a material that
 *   samples a layer past TEXCOORD_7, the last set the renderer binds, has its sampled sets moved to the front
 *   with the texture `texCoord` remapped), every vertex colour set
 *   (`COLOR_0` renders; later sets are `COLOR_n` and, through `FBXLoader`, `a_color<n>` custom attributes), skin
 *   clusters and blend shapes as morph targets (each in-between `Shape` of a `BlendShapeChannel` is its own target;
 *   `DeformPercent` maps piecewise-linearly through `FullWeights`, animated or not).
 * - Textures: PNG, JPEG, WebP, GIF, BMP, TGA, TIFF (strips; none/LZW/Deflate/PackBits), DDS and PSD (merged
 *   image). Slots: diffuse (with a DiffuseFactor map multiplied in), opacity/transparency into base-colour alpha,
 *   normal map or bump map (converted to a normal map by BumpFactor), emissive, specular colour and specular factor
 *   (`KHR_materials_specular`), roughness or gloss (inverted), metalness and ambient occlusion packed into glTF's
 *   occlusion/roughness/metallic channels, displacement (baked into vertex positions along the normal by
 *   DisplacementFactor) and vector displacement (`VectorDisplacementColor`, object space or tangent space by
 *   `VectorDisplacementSpace` 0/1, scaled by `VectorDisplacementFactor`; EXR maps keep float vectors, 8-bit maps are
 *   signed with 128 as zero), with normals rebuilt from the displaced surface. Phong reflection: a ReflectionColor
 *   texture is the environment map (2:1 equirectangular, 4:3 or 3:4 cross, 1:1 mirror ball, or a DDS cube map),
 *   converted to equirectangular with ReflectionFactor multiplied in (a ReflectionFactor map contributes its mean),
 *   and carried as `material.extras.aura3dReflection`; `FBXLoader` sets it as the material's `reflectionTexture`, which
 *   the renderer adds to the emitted light along the reflected view (`parity.reflectionMap`). A reflection colour with no
 *   map (ReflectionColor x ReflectionFactor) becomes the material's `reflectionColor`, which tints a mirror lookup of the
 *   scene environment the renderer binds (probe, environment map, procedural or default sky; `parity.sceneReflection`). `LayeredTexture` stacks are composited with all FbxLayeredTexture blend modes and layer
 *   alphas.
 * - Scene: perspective and orthographic cameras and point/directional/spot lights (`KHR_lights_punctual`, on child
 *   nodes turned to glTF's -Z forward), full FBX transforms including PreRotation/PostRotation,
 *   RotationOffset/RotationPivot and ScalingOffset/ScalingPivot (static or animated), animation stacks and layers.
 * - Constraints: Aim, Parent-Child, Position, Rotation and Scale (per-axis masks honoured) and Single Chain IK
 *   (rotate-plane with pole vector or pole object and twist, or single-chain solver) are baked into the rest pose
 *   and into sampled clips when a source, pole or ancestor moves.
 * - Characters (HumanIK): a Character whose source is another Character or a ControlSetPlug is FK-retargeted slot
 *   by slot (`<Slot>Link` connections): each target bone takes the source bone's world rotation change from bind,
 *   applied in its own bind frame, and the Hips slot also takes the source hips' travel scaled by the leg-length
 *   ratio. The result is baked into sampled rotation and translation.
 *
 * Reported in `diagnostics` and not converted: a Character with no source character or control rig
 * (`FBX_CHARACTER_NO_SOURCE`); custom plug-in constraints, whose code is not stored in the file
 * (`FBX_UNSUPPORTED_CONSTRAINT`); inactive, unbound or stacked constraints; a material that samples
 * more than eight distinct UV sets (`FBX_MATERIAL_UV_SET_LIMIT`, the renderer binds TEXCOORD_0..7);
 * textures whose bytes are unavailable for pixel work (`FBX_TEXTURE_UNRESOLVED`,
 * the raw texture is kept in its slot); non-quadratic light decay and non-RSrs scale inheritance.
 */
export interface FBXImportOptions {
  readonly maxBytes?: number;
  readonly maxNodes?: number;
  readonly maxArrayElements?: number;
  /** Maximum pixels across distinct textures, including embedded images. */
  readonly maxTexturePixels?: number;
  readonly maxTextureDimension?: number;
  readonly signal?: AbortSignal;
  /**
   * Returns the bytes of an external texture path (relative to the FBX document), or undefined when unavailable.
   * `FBXLoader` supplies one that fetches next to the document. Without it, external PNG/JPEG/WebP textures stay
   * as relative URIs and textures that need pixel work (other formats, layers, packed maps) are reported with
   * `FBX_TEXTURE_UNRESOLVED`.
   */
  readonly resolveTexture?: (path: string) => Promise<Uint8Array | undefined>;
}
export interface FBXDiagnostic {
  readonly code: string;
  readonly message: string;
  readonly severity: "warning";
}
export interface FBXImportResult {
  readonly gltf: Record<string, unknown>;
  readonly version: number;
  readonly unitInMeters: number;
  readonly dependencies: readonly string[];
  readonly diagnostics: readonly FBXDiagnostic[];
  readonly embeddedTexturePixels: number;
  /** Colour sets after the first. They are also `COLOR_n` attributes in `gltf`; `FBXLoader` exposes them as `a_color<n>` custom attributes. */
  readonly extraVertexColors?: readonly FBXExtraVertexColors[];
}
/** A vertex colour set after the first, in the corner order of its glTF primitive (`COLOR_<set>`). */
export interface FBXExtraVertexColors {
  readonly mesh: number;
  readonly primitive: number;
  /** 1 for the second FBX colour layer, and so on. */
  readonly set: number;
  /** The FBX layer name, possibly empty. */
  readonly name: string;
  /** RGBA, four floats per vertex, unclamped as authored. */
  readonly values: Float32Array;
}
export interface FBXAsset extends GLTFAsset {
  readonly fbx: Omit<FBXImportResult, "gltf">;
}

type Value = string | number | boolean | Uint8Array | readonly number[] | readonly string[];
interface Node { name: string; values: Value[]; children: Node[] }
interface Limits { maxBytes: number; maxNodes: number; maxArrayElements: number; maxTexturePixels: number; maxTextureDimension: number; texturePixels: number; nodes: number; elements: number; work: number; signal?: AbortSignal }
interface Link { child: string; parent: string; property: string }
type Vec3 = [number, number, number];
type Quat = [number, number, number, number];

const DEFAULT_BYTES = 64 * 1024 * 1024;
const DEFAULT_NODES = 200_000;
const DEFAULT_ELEMENTS = 16_000_000;
const DEFAULT_TEXTURE_PIXELS = 16_777_216;
const DEFAULT_TEXTURE_DIMENSION = 8192;
const FBX_TICKS = 46_186_158_000;
const BINARY_MAGIC = "Kaydara FBX Binary  \0\x1a\0";

function limits(options: FBXImportOptions): Limits {
  const values = [options.maxBytes ?? DEFAULT_BYTES, options.maxNodes ?? DEFAULT_NODES, options.maxArrayElements ?? DEFAULT_ELEMENTS, options.maxTexturePixels ?? DEFAULT_TEXTURE_PIXELS, options.maxTextureDimension ?? DEFAULT_TEXTURE_DIMENSION];
  if (values.some((n) => !Number.isSafeInteger(n) || n <= 0)) throw new Error("FBX_LIMIT_INVALID: limits must be positive safe integers");
  return { maxBytes: values[0]!, maxNodes: values[1]!, maxArrayElements: values[2]!, maxTexturePixels: values[3]!, maxTextureDimension: values[4]!, texturePixels: 0, nodes: 0, elements: 0, work: 0, signal: options.signal };
}
function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw signal.reason ?? new DOMException("FBX import aborted", "AbortError");
}
function chargeNode(limits: Limits): void {
  throwIfAborted(limits.signal);
  if (++limits.nodes > limits.maxNodes) throw new Error("FBX_LIMIT_NODES: node count exceeds limit");
}
function chargeElements(limits: Limits, n: number): void {
  throwIfAborted(limits.signal);
  if (!Number.isSafeInteger(n) || n < 0 || limits.elements + n > limits.maxArrayElements) throw new Error("FBX_LIMIT_ARRAY: element count exceeds limit");
  limits.elements += n;
}
function child(node: Node | undefined, name: string): Node | undefined { return node?.children.find((item) => item.name === name); }
function children(node: Node | undefined, name: string): Node[] { return node?.children.filter((item) => item.name === name) ?? []; }
function text(value: Value | undefined): string { return value === undefined ? "" : String(value); }
function number(value: Value | undefined, label: string): number {
  const n = Number(value);
  if (value === undefined || !Number.isFinite(n)) throw new Error(`FBX_INVALID_NUMBER: ${label}`);
  return n;
}
function scalar(node: Node | undefined, fallback = ""): string { return node?.values.length ? text(node.values[0]) : fallback; }
function array(node: Node | undefined, label: string): number[] {
  if (!node) return [];
  const value = node.values[0];
  const source: readonly Value[] = Array.isArray(value) ? value : (child(node, "a")?.values ?? node.values);
  if (typeof value === "string" && value.startsWith("*")) {
    const count = Number(value.slice(1));
    if (!Number.isSafeInteger(count) || count < 0 || count !== source.length) throw new Error(`FBX_INVALID_ARRAY: ${label} declared count mismatch`);
  }
  return source.map((entry) => number(entry, label));
}
function property(node: Node | undefined, name: string): Value[] | undefined {
  return children(child(node, "Properties70"), "P").find((p) => text(p.values[0]) === name)?.values.slice(4);
}
function propNumber(node: Node | undefined, name: string, fallback: number): number {
  const p = property(node, name); return p?.length ? number(p[0], name) : fallback;
}
function propVec(node: Node | undefined, name: string, fallback: Vec3): Vec3 {
  const p = property(node, name); return p && p.length >= 3 ? [number(p[0], name), number(p[1], name), number(p[2], name)] : [...fallback];
}
function identifier(node: Node): string { const id = text(node.values[0]); if (!id) throw new Error(`FBX_INVALID_ID: ${node.name}`); return id; }
function cleanName(raw: string): string { return (raw.includes("::") ? raw.slice(raw.indexOf("::") + 2) : raw).replace(/\0.*$/, ""); }

interface Token { kind: "value" | "{" | "}" | ":" | "," | "nl"; value: string }
function tokenize(source: string, limit: Limits): Token[] {
  const result: Token[] = [];
  let i = 0;
  while (i < source.length) {
    const c = source[i]!;
    if (c === "\r" || c === "\n") { if (c === "\r" && source[i + 1] === "\n") i++; result.push({ kind: "nl", value: "" }); i++; continue; }
    if (/\s/.test(c)) { i++; continue; }
    if (c === ";") { while (i < source.length && source[i] !== "\r" && source[i] !== "\n") i++; continue; }
    if (c === "{" || c === "}" || c === ":" || c === ",") { result.push({ kind: c, value: c }); i++; continue; }
    if (c === '"') {
      let out = ""; i++; let closed = false;
      while (i < source.length) {
        const x = source[i++]!;
        if (x === '"') { closed = true; break; }
        if (x === "\\" && i < source.length) { const next = source[i]!; if (next === '"' || next === "\\") { out += next; i++; continue; } }
        out += x;
      }
      if (!closed) throw new Error("FBX_ASCII_TRUNCATED: unterminated string");
      result.push({ kind: "value", value: out });
    } else {
      const start = i;
      while (i < source.length && !/[\s{}:,;]/.test(source[i]!)) i++;
      if (i === start) throw new Error("FBX_ASCII_INVALID: unexpected character");
      result.push({ kind: "value", value: source.slice(start, i) });
    }
    if (result.length > limit.maxArrayElements * 3 + limit.maxNodes * 4) throw new Error("FBX_LIMIT_TOKENS: token count exceeds limit");
  }
  return result;
}
function parseAscii(source: string, limit: Limits): Node[] {
  const tokens = tokenize(source, limit); let pos = 0;
  function parseChildren(depth: number, nested: boolean): Node[] {
    if (depth > 128) throw new Error("FBX_LIMIT_DEPTH: nesting exceeds limit");
    const nodes: Node[] = [];
    while (pos < tokens.length) {
      while (tokens[pos]?.kind === "nl" || tokens[pos]?.kind === ",") pos++;
      if (tokens[pos]?.kind === "}") { if (!nested) throw new Error("FBX_ASCII_INVALID: unexpected closing brace"); pos++; return nodes; }
      if (pos >= tokens.length) break;
      const name = tokens[pos++];
      if (name?.kind !== "value" || tokens[pos++]?.kind !== ":") throw new Error("FBX_ASCII_INVALID: expected node and colon");
      chargeNode(limit);
      const values: Value[] = []; let trailingComma = false; let appended = false;
      while (pos < tokens.length) {
        const token = tokens[pos]!;
        if (token.kind === "{") { pos++; const nestedNodes = parseChildren(depth + 1, true); nodes.push({ name: name.value, values, children: nestedNodes }); appended = true; break; }
        if (token.kind === "}") { nodes.push({ name: name.value, values, children: [] }); appended = true; break; }
        if (token.kind === "nl") {
          pos++;
          if (trailingComma) continue;
          nodes.push({ name: name.value, values, children: [] }); appended = true; break;
        }
        if (token.kind === ",") { trailingComma = true; pos++; continue; }
        if (token.kind !== "value") throw new Error("FBX_ASCII_INVALID: unexpected property token");
        trailingComma = false; values.push(token.value); chargeElements(limit, 1); pos++;
      }
      if (!appended) nodes.push({ name: name.value, values, children: [] });
    }
    if (nested) throw new Error("FBX_ASCII_TRUNCATED: unclosed node");
    return nodes;
  }
  return parseChildren(0, false);
}

async function inflate(bytes: Uint8Array, expected: number, signal?: AbortSignal): Promise<Uint8Array> {
  if (typeof DecompressionStream === "undefined") throw new Error("FBX_UNSUPPORTED_DEFLATE: DecompressionStream is unavailable");
  const source = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate"));
  const reader = source.getReader(); const chunks: Uint8Array[] = []; let total = 0;
  const abort = (): void => { void reader.cancel(signal?.reason).catch(() => {}); };
  signal?.addEventListener("abort", abort, { once: true });
  try {
    for (;;) { throwIfAborted(signal); const part = await reader.read(); throwIfAborted(signal); if (part.done) break; total += part.value.length; if (total > expected) throw new Error("FBX_INVALID_ARRAY: decompressed data exceeds declared size"); chunks.push(part.value); }
  } catch (error) {
    await reader.cancel(error).catch(() => {});
    throwIfAborted(signal);
    if (error instanceof Error && error.message.startsWith("FBX_")) throw error;
    throw new Error("FBX_INVALID_DEFLATE: compressed array cannot be decoded", { cause: error });
  } finally { signal?.removeEventListener("abort", abort); reader.releaseLock(); }
  if (total !== expected) throw new Error("FBX_INVALID_ARRAY: decompressed data length mismatch");
  const result = new Uint8Array(total); let offset = 0; for (const c of chunks) { result.set(c, offset); offset += c.length; } return result;
}
async function parseBinary(bytes: Uint8Array, limit: Limits): Promise<{ nodes: Node[]; version: number }> {
  if (bytes.length < 27) throw new Error("FBX_BINARY_TRUNCATED: missing header");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); const version = view.getUint32(23, true); const wide = version >= 7500; const header = wide ? 25 : 13;
  if (version < 7000 || version >= 8000) throw new Error(`FBX_UNSUPPORTED_VERSION: ${version}`);
  let offset = 27;
  const requireBytes = (n: number): void => { if (!Number.isSafeInteger(n) || n < 0 || offset + n > bytes.length) throw new Error("FBX_BINARY_TRUNCATED: invalid record length"); };
  const u32 = (): number => { requireBytes(4); const n = view.getUint32(offset, true); offset += 4; return n; };
  const u64 = (): number => { requireBytes(8); const n = view.getBigUint64(offset, true); offset += 8; if (n > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("FBX_LIMIT_OFFSET: integer exceeds safe range"); return Number(n); };
  async function propertyValue(end: number): Promise<Value> {
    requireBytes(1); const type = String.fromCharCode(bytes[offset++]!);
    const sizes: Record<string, number> = { Y: 2, C: 1, I: 4, F: 4, D: 8, L: 8 };
    if (type in sizes) {
      const size = sizes[type]!; requireBytes(size); const at = offset; offset += size;
      if (type === "Y") return view.getInt16(at, true);
      if (type === "C") return view.getUint8(at) !== 0;
      if (type === "I") return view.getInt32(at, true);
      if (type === "F") return view.getFloat32(at, true);
      if (type === "D") return view.getFloat64(at, true);
      return view.getBigInt64(at, true).toString();
    }
    if (type === "S" || type === "R") { const length = u32(); requireBytes(length); const data = bytes.subarray(offset, offset + length); offset += length; return type === "S" ? new TextDecoder().decode(data) : data.slice(); }
    const arraySizes: Record<string, number> = { f: 4, d: 8, l: 8, i: 4, b: 1, c: 1 };
    const size = arraySizes[type]; if (!size) throw new Error(`FBX_UNSUPPORTED_PROPERTY: ${type}`);
    const count = u32(), encoding = u32(), length = u32(); chargeElements(limit, count); requireBytes(length);
    const expected = count * size; if (!Number.isSafeInteger(expected) || expected > limit.maxBytes * 4) throw new Error("FBX_LIMIT_ARRAY_BYTES: decoded array exceeds limit");
    const raw = bytes.subarray(offset, offset + length); offset += length;
    const data = encoding === 0 ? raw : encoding === 1 ? await inflate(raw, expected, limit.signal) : (() => { throw new Error(`FBX_UNSUPPORTED_ENCODING: ${encoding}`); })();
    if (data.length !== expected) throw new Error("FBX_INVALID_ARRAY: array byte length mismatch");
    const arrView = new DataView(data.buffer, data.byteOffset, data.byteLength); const result: number[] | string[] = [];
    for (let i = 0; i < count; i++) {
      const at = i * size;
      if (type === "l") (result as string[]).push(arrView.getBigInt64(at, true).toString());
      else (result as number[]).push(type === "d" ? arrView.getFloat64(at, true) : type === "f" ? arrView.getFloat32(at, true) : type === "i" ? arrView.getInt32(at, true) : arrView.getUint8(at));
    }
    if (offset > end) throw new Error("FBX_BINARY_INVALID: property extends beyond record");
    return result;
  }
  async function node(depth: number): Promise<Node | null> {
    if (depth > 128) throw new Error("FBX_LIMIT_DEPTH: nesting exceeds limit"); requireBytes(header);
    const end = wide ? u64() : u32(); const count = wide ? u64() : u32(); const propertyLength = wide ? u64() : u32(); const nameLength = bytes[offset++]!;
    if (end === 0 && count === 0 && propertyLength === 0 && nameLength === 0) return null;
    if (end > bytes.length || end <= offset || count > limit.maxArrayElements) throw new Error("FBX_BINARY_INVALID: invalid node boundary");
    requireBytes(nameLength); const name = new TextDecoder().decode(bytes.subarray(offset, offset + nameLength)); offset += nameLength; chargeNode(limit); chargeElements(limit, count);
    const startProperties = offset; const values: Value[] = [];
    for (let i = 0; i < count; i++) values.push(await propertyValue(end));
    if (offset !== startProperties + propertyLength || offset > end) throw new Error("FBX_BINARY_INVALID: property length mismatch");
    const nested: Node[] = [];
    while (offset < end) { const item = await node(depth + 1); if (!item) break; nested.push(item); }
    if (offset !== end) throw new Error("FBX_BINARY_INVALID: node end mismatch");
    return { name, values, children: nested };
  }
  const nodes: Node[] = []; let terminated = false;
  while (offset + header <= bytes.length) { const item = await node(0); if (!item) { terminated = true; break; } nodes.push(item); }
  if (!terminated) throw new Error("FBX_BINARY_TRUNCATED: missing root terminator");
  return { nodes, version };
}

class BufferBuilder {
  private readonly chunks: Uint8Array[] = [];
  private length = 0;
  readonly views: Array<Record<string, number>> = [];
  readonly accessors: Array<Record<string, unknown>> = [];
  constructor(private readonly limits: Limits) {}
  add(values: readonly number[], width: number, kind: "float" | "ushort" | "uint" = "float", bounds = false): number {
    if (values.length % width !== 0 || values.some((v) => !Number.isFinite(v))) throw new Error("FBX_INVALID_ACCESSOR: invalid values");
    chargeElements(this.limits, values.length);
    const padding = (4 - this.length % 4) % 4;
    if (padding) { this.chunks.push(new Uint8Array(padding)); this.length += padding; }
    const size = kind === "ushort" ? 2 : 4; const bytes = new Uint8Array(values.length * size); const view = new DataView(bytes.buffer);
    for (let i = 0; i < values.length; i++) {
      const value = values[i]!;
      if (kind !== "float" && (!Number.isInteger(value) || value < 0 || value > (kind === "ushort" ? 65535 : 4294967295))) throw new Error("FBX_INVALID_ACCESSOR: integer out of range");
      if (kind === "float") { if (!Number.isFinite(Math.fround(value))) throw new Error("FBX_INVALID_ACCESSOR: float32 overflow"); view.setFloat32(i * size, value, true); }
      else if (kind === "ushort") view.setUint16(i * size, value, true); else view.setUint32(i * size, value, true);
    }
    const viewIndex = this.views.length; this.views.push({ buffer: 0, byteOffset: this.length, byteLength: bytes.length }); this.chunks.push(bytes); this.length += bytes.length;
    const accessor: Record<string, unknown> = { bufferView: viewIndex, componentType: kind === "float" ? 5126 : kind === "ushort" ? 5123 : 5125, count: values.length / width, type: width === 1 ? "SCALAR" : width === 16 ? "MAT4" : `VEC${width}` };
    if (bounds && values.length) {
      const min = Array(width).fill(Infinity) as number[], max = Array(width).fill(-Infinity) as number[];
      for (let i = 0; i < values.length; i++) { const axis = i % width; min[axis] = Math.min(min[axis]!, values[i]!); max[axis] = Math.max(max[axis]!, values[i]!); }
      accessor.min = min; accessor.max = max;
    }
    this.accessors.push(accessor); return this.accessors.length - 1;
  }
  bytes(): Uint8Array { const result = new Uint8Array(this.length); let offset = 0; for (const chunk of this.chunks) { result.set(chunk, offset); offset += chunk.length; } return result; }
}
function base64(bytes: Uint8Array): string {
  let out = ""; const block = 0x8000;
  for (let i = 0; i < bytes.length; i += block) out += String.fromCharCode(...bytes.subarray(i, i + block));
  return btoa(out);
}
const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let value = n; for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ ((value & 1) ? 0xedb88320 : 0); return value >>> 0;
});
function pngCrc(bytes: Uint8Array, start: number, end: number): number {
  let crc = 0xffffffff; for (let i = start; i < end; i++) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ bytes[i]!) & 0xff]!; return (crc ^ 0xffffffff) >>> 0;
}
/** Inspect PNG/JPEG structure and dimensions before allowing a decoder to allocate. */
function inspectTexture(bytes: Uint8Array, limits: Limits): { mime: "image/png" | "image/jpeg" | "image/webp" | "image/gif" | "image/bmp" | "image/x-tga"; width: number; height: number } {
  const fail = (reason: string): never => { throw new Error(`FBX_INVALID_TEXTURE: ${reason}`); };
  const check = (width: number, height: number): void => {
    if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0 || width > limits.maxTextureDimension || height > limits.maxTextureDimension) throw new Error("FBX_LIMIT_TEXTURE_DIMENSION: invalid or oversized texture dimensions");
    const pixels = width * height;
    if (!Number.isSafeInteger(pixels) || limits.texturePixels + pixels > limits.maxTexturePixels) throw new Error("FBX_LIMIT_TEXTURE_PIXELS: aggregate texture pixels exceed limit");
    limits.texturePixels += pixels;
  };
  if (bytes.length >= 8 && [137, 80, 78, 71, 13, 10, 26, 10].every((byte, i) => bytes[i] === byte)) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let offset = 8, width = 0, height = 0, foundData = false, ended = false, chunks = 0;
    while (offset < bytes.length) {
      if (++chunks > 100_000 || offset + 12 > bytes.length) fail("truncated or excessive PNG chunks");
      const size = view.getUint32(offset, false); const end = offset + 12 + size;
      if (!Number.isSafeInteger(end) || end > bytes.length) fail("truncated PNG chunk");
      const kind = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
      if (pngCrc(bytes, offset + 4, end - 4) !== view.getUint32(end - 4, false)) fail("PNG checksum mismatch");
      if (offset === 8) {
        if (kind !== "IHDR" || size !== 13) fail("PNG must start with IHDR");
        width = view.getUint32(offset + 8, false); height = view.getUint32(offset + 12, false); check(width, height);
        const bitDepth = bytes[offset + 16]!, colorType = bytes[offset + 17]!;
        const validDepths: Record<number, readonly number[]> = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] };
        if (!validDepths[colorType]?.includes(bitDepth) || bytes[offset + 18] !== 0 || bytes[offset + 19] !== 0 || bytes[offset + 20]! > 1) fail("unsupported PNG color, compression, filter, or interlace");
      } else if (kind === "IHDR") fail("duplicate PNG IHDR");
      if (kind === "IDAT") foundData = true;
      if (kind === "IEND") { if (size !== 0 || !foundData) fail("invalid PNG IEND"); ended = true; break; }
      offset = end;
    }
    if (!ended) fail("PNG has no IEND");
    return { mime: "image/png", width, height };
  }
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); let offset = 2, width = 0, height = 0, foundScan = false;
    while (offset < bytes.length) {
      if (bytes[offset++] !== 0xff) fail("malformed JPEG marker");
      while (bytes[offset] === 0xff) offset++;
      if (offset >= bytes.length) fail("truncated JPEG marker");
      const marker = bytes[offset++]!;
      if (marker === 0xd9) break;
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      if (offset + 2 > bytes.length) fail("truncated JPEG segment");
      const length = view.getUint16(offset, false);
      if (length < 2 || offset + length > bytes.length) fail("invalid JPEG segment length");
      if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker)) {
        if (length < 8 || width || height) fail("invalid JPEG frame");
        height = view.getUint16(offset + 3, false); width = view.getUint16(offset + 5, false); check(width, height);
      }
      offset += length;
      if (marker === 0xda) { foundScan = true; break; }
    }
    if (!width || !height || !foundScan) fail("JPEG lacks frame or scan");
    let ended = false; for (; offset + 1 < bytes.length; offset++) if (bytes[offset] === 0xff && bytes[offset + 1] === 0xd9) { ended = true; break; }
    if (!ended) fail("JPEG has no EOI");
    return { mime: "image/jpeg", width, height };
  }
  // WebP (RIFF....WEBP)
  if (bytes.length >= 30 && String.fromCharCode(...bytes.subarray(0, 4)) === "RIFF" && String.fromCharCode(...bytes.subarray(8, 12)) === "WEBP") {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const chunk = String.fromCharCode(...bytes.subarray(12, 16));
    let width = 0, height = 0;
    if (chunk === "VP8X" && bytes.length >= 30) {
      width = 1 + (bytes[24]! | (bytes[25]! << 8) | (bytes[26]! << 16));
      height = 1 + (bytes[27]! | (bytes[28]! << 8) | (bytes[29]! << 16));
    } else if (chunk === "VP8 " && bytes.length >= 30 && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
      width = view.getUint16(26, true) & 0x3fff;
      height = view.getUint16(28, true) & 0x3fff;
    } else if (chunk === "VP8L" && bytes.length >= 25 && bytes[20] === 0x2f) {
      const bits = view.getUint32(21, true);
      width = (bits & 0x3fff) + 1;
      height = ((bits >>> 14) & 0x3fff) + 1;
    }
    if (!width || !height) fail("invalid WebP dimensions");
    check(width, height);
    return { mime: "image/webp", width, height };
  }
  // GIF87a / GIF89a
  if (bytes.length >= 10 && (String.fromCharCode(...bytes.subarray(0, 6)) === "GIF87a" || String.fromCharCode(...bytes.subarray(0, 6)) === "GIF89a")) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const width = view.getUint16(6, true), height = view.getUint16(8, true);
    check(width, height);
    return { mime: "image/gif", width, height };
  }
  // BMP
  if (bytes.length >= 26 && bytes[0] === 0x42 && bytes[1] === 0x4d) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const width = Math.abs(view.getInt32(18, true)), height = Math.abs(view.getInt32(22, true));
    check(width, height);
    return { mime: "image/bmp", width, height };
  }
  // TGA (imageType 1,2,3,9,10,11)
  if (bytes.length >= 18 && [1, 2, 3, 9, 10, 11].includes(bytes[2]!) && [8, 15, 16, 24, 32].includes(bytes[16]!)) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const width = view.getUint16(12, true), height = view.getUint16(14, true);
    check(width, height);
    return { mime: "image/x-tga", width, height };
  }
  throw new Error("FBX_UNSUPPORTED_TEXTURE_FORMAT: expected PNG, JPEG, WebP, GIF, BMP, or TGA bytes");
}
function multiplyQuat(a: Quat, b: Quat): Quat {
  return [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0], a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
}
function quaternion(degrees: Vec3, order = 0): Quat {
  const sequences = ["XYZ", "XZY", "YZX", "YXZ", "ZXY", "ZYX"];
  if (!Number.isInteger(order) || !sequences[order]) throw new Error(`FBX_UNSUPPORTED_ROTATION_ORDER: ${order}`);
  const parts: Quat[] = degrees.map((degree, axis) => {
    const s = Math.sin(degree * Math.PI / 360), c = Math.cos(degree * Math.PI / 360);
    return axis === 0 ? [s, 0, 0, c] : axis === 1 ? [0, s, 0, c] : [0, 0, s, c];
  });
  // FBX eEulerXYZ rotates about X first, then Y, then Z: R = Rz * Ry * Rx.
  let result: Quat = [0, 0, 0, 1]; for (const axis of sequences[order]!) result = multiplyQuat(parts["XYZ".indexOf(axis)]!, result);
  return result;
}
function normalize(v: Vec3): Vec3 { const length = Math.hypot(...v); return length > 1e-20 ? [v[0] / length, v[1] / length, v[2] / length] : [0, 0, 1]; }
function triangleNormal(a: Vec3, b: Vec3, c: Vec3): Vec3 {
  const ab: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], ac: Vec3 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  return normalize([ab[1] * ac[2] - ab[2] * ac[1], ab[2] * ac[0] - ab[0] * ac[2], ab[0] * ac[1] - ab[1] * ac[0]]);
}
/** Project a polygon onto its dominant plane and remove convex ears. */
function triangulate(points: readonly Vec3[], limits: Limits): Array<[number, number, number]> {
  if (points.length === 3) return [[0, 1, 2]];
  if (points.length > 4096) throw new Error("FBX_LIMIT_TRIANGULATION: polygon has too many corners");
  const normal: Vec3 = [0, 0, 0];
  for (let i = 0; i < points.length; i++) {
    const p = points[i]!, q = points[(i + 1) % points.length]!;
    normal[0] += (p[1] - q[1]) * (p[2] + q[2]); normal[1] += (p[2] - q[2]) * (p[0] + q[0]); normal[2] += (p[0] - q[0]) * (p[1] + q[1]);
  }
  const drop = Math.abs(normal[0]) >= Math.abs(normal[1]) && Math.abs(normal[0]) >= Math.abs(normal[2]) ? 0 : Math.abs(normal[1]) >= Math.abs(normal[2]) ? 1 : 2;
  const projected = points.map((p): [number, number] => drop === 0 ? [p[1], p[2]] : drop === 1 ? [p[0], p[2]] : [p[0], p[1]]);
  const origin = projected[0]!;
  const uv = projected.map((p): [number, number] => [p[0] - origin[0], p[1] - origin[1]]);
  let area = 0, magnitude = 1;
  for (let i = 0; i < uv.length; i++) { const a = uv[i]!, b = uv[(i + 1) % uv.length]!; area += a[0] * b[1] - b[0] * a[1]; magnitude = Math.max(magnitude, Math.abs(a[0]), Math.abs(a[1])); }
  const epsilon = magnitude * magnitude * 1e-12;
  if (Math.abs(area) <= epsilon) throw new Error("FBX_INVALID_MESH: degenerate polygon");
  const winding = Math.sign(area), remaining = points.map((_, i) => i), result: Array<[number, number, number]> = [];
  const cross = (a: readonly number[], b: readonly number[], c: readonly number[]): number => (b[0]! - a[0]!) * (c[1]! - a[1]!) - (b[1]! - a[1]!) * (c[0]! - a[0]!);
  while (remaining.length > 3) {
    let removed = false;
    for (let i = 0; i < remaining.length; i++) {
      const a = remaining[(i + remaining.length - 1) % remaining.length]!, b = remaining[i]!, c = remaining[(i + 1) % remaining.length]!;
      if (cross(uv[a]!, uv[b]!, uv[c]!) * winding <= epsilon) continue;
      let occupied = false;
      for (const k of remaining) {
        if (++limits.work > 5_000_000) throw new Error("FBX_LIMIT_TRIANGULATION: import exceeds work limit");
        if (k === a || k === b || k === c) continue;
        if (cross(uv[a]!, uv[b]!, uv[k]!) * winding >= -epsilon && cross(uv[b]!, uv[c]!, uv[k]!) * winding >= -epsilon && cross(uv[c]!, uv[a]!, uv[k]!) * winding >= -epsilon) { occupied = true; break; }
      }
      if (!occupied) { result.push([a, b, c]); remaining.splice(i, 1); removed = true; break; }
    }
    if (!removed) throw new Error("FBX_INVALID_MESH: polygon cannot be triangulated");
  }
  result.push([remaining[0]!, remaining[1]!, remaining[2]!]); return result;
}
interface Layer { mapping: string; reference: string; data: number[]; indices: number[]; width: number }
function layer(node: Node | undefined, dataName: string, indexNames: readonly string[], width: number): Layer | undefined {
  if (!node) return undefined;
  const data = array(child(node, dataName), dataName); if (data.length % width) throw new Error(`FBX_INVALID_LAYER: ${dataName} component count`);
  const indexNode = indexNames.map((name) => child(node, name)).find(Boolean);
  const indices = array(indexNode, `${dataName} index`);
  const mapping = scalar(child(node, "MappingInformationType"), "ByPolygonVertex");
  const reference = scalar(child(node, "ReferenceInformationType"), "Direct");
  if (!["ByPolygonVertex", "ByVertice", "ByVertex", "ByPolygon", "AllSame"].includes(mapping)) throw new Error(`FBX_UNSUPPORTED_MAPPING: ${mapping}`);
  if (!["Direct", "IndexToDirect", "Index"].includes(reference)) throw new Error(`FBX_UNSUPPORTED_REFERENCE: ${reference}`);
  return { mapping, reference, data, indices, width };
}
function layerValue(input: Layer, vertex: number, polygonVertex: number, polygon: number): number[] {
  let index = input.mapping === "AllSame" ? 0 : input.mapping === "ByPolygon" ? polygon : input.mapping === "ByPolygonVertex" ? polygonVertex : vertex;
  if (input.reference !== "Direct") index = input.indices[index] ?? -1;
  if (!Number.isInteger(index) || index < 0 || (index + 1) * input.width > input.data.length) throw new Error("FBX_INVALID_LAYER: attribute index out of range");
  return input.data.slice(index * input.width, (index + 1) * input.width);
}
function multiply(a: readonly number[], b: readonly number[]): number[] {
  const out = Array(16).fill(0) as number[];
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) out[c * 4 + r] += a[k * 4 + r]! * b[c * 4 + k]!;
  return out;
}
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
function trs(translation: Vec3 = [0, 0, 0], rotation: Quat = [0, 0, 0, 1], scale: Vec3 = [1, 1, 1]): number[] {
  const [x, y, z, w] = rotation; const [sx, sy, sz] = scale;
  return [
    (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
    2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
    2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
    translation[0], translation[1], translation[2], 1
  ];
}
const transformNames = ["Lcl Translation", "Lcl Rotation", "Lcl Scaling", "PreRotation", "PostRotation", "RotationPivot", "RotationOffset", "ScalingPivot", "ScalingOffset"] as const;
function transformSampler(model: Node, tracks = new Map<string, Track>()) {
  const order = propNumber(model, "RotationOrder", 0);
  const sources = transformNames.map(name => ({
    initial: propVec(model, name, name === "Lcl Scaling" ? [1, 1, 1] : [0, 0, 0]),
    track: tracks.get(name)
  }));
  return (time: number) => {
    const read = (i: number): Vec3 => {
      const { initial, track } = sources[i]!;
      return track ? initial.map((v, axis) => sample(track.curves[axis], time, v)) as Vec3 : initial;
    };
    const translation = [...read(0)] as Vec3, scale = read(2);
    const pre = quaternion(read(3)), post = quaternion(read(4));
    const rotation = multiplyQuat(multiplyQuat(pre, quaternion(read(1), order)), [-post[0], -post[1], -post[2], post[3]]);
    // T * Roff * Rp * R * -Rp * Soff * Sp * S * -Sp. Fold the
    // pivot translations into T without decomposing a negative scale.
    const rp = read(5), ro = read(6), sp = read(7), so = read(8);
    const basis = trs(undefined, rotation);
    for (let i = 0; i < 3; i++) {
      translation[i] += ro[i]! + rp[i]!;
      for (let j = 0; j < 3; j++) translation[i] += basis[j * 4 + i]! * (so[j]! + sp[j]! * (1 - scale[j]!) - rp[j]!);
    }
    return { translation, rotation, scale };
  };
}
function inverse(matrix: readonly number[]): number[] {
  if (matrix.length !== 16 || matrix.some((n) => !Number.isFinite(n))) throw new Error("FBX_INVALID_MATRIX: expected 16 finite values");
  const rows = Array.from({ length: 4 }, (_, r) => [...Array.from({ length: 4 }, (_, c) => matrix[c * 4 + r]!), ...Array.from({ length: 4 }, (_, c) => Number(c === r))]);
  for (let col = 0; col < 4; col++) {
    let pivot = col; for (let r = col + 1; r < 4; r++) if (Math.abs(rows[r]![col]!) > Math.abs(rows[pivot]![col]!)) pivot = r;
    if (Math.abs(rows[pivot]![col]!) < 1e-12) throw new Error("FBX_INVALID_MATRIX: singular bind transform");
    [rows[col], rows[pivot]] = [rows[pivot]!, rows[col]!]; const d = rows[col]![col]!;
    for (let c = 0; c < 8; c++) rows[col]![c] /= d;
    for (let r = 0; r < 4; r++) if (r !== col) { const factor = rows[r]![col]!; for (let c = 0; c < 8; c++) rows[r]![c] -= factor * rows[col]![c]!; }
  }
  return Array.from({ length: 16 }, (_, i) => rows[i % 4]![4 + Math.floor(i / 4)]!);
}
interface SkinData { jointModels: string[]; inverseBind: number[]; influences: Map<number, Array<{ joint: number; weight: number }>> }
function skinForGeometry(geometryId: string, objects: Map<string, Node>, incoming: ReadonlyMap<string, readonly Link[]>, diagnostics: FBXDiagnostic[]): SkinData | undefined {
  const skins = (incoming.get(geometryId) ?? []).filter((l) => text(objects.get(l.child)?.values[2]) === "Skin");
  if (!skins.length) return undefined;
  if (skins.length > 1) throw new Error("FBX_UNSUPPORTED_SKIN: multiple skins per geometry");
  const clusters = (incoming.get(skins[0]!.child) ?? []).filter((l) => text(objects.get(l.child)?.values[2]) === "Cluster");
  if (!clusters.length) throw new Error("FBX_INVALID_SKIN: no clusters");
  if (clusters.length > 1024) throw new Error("FBX_LIMIT_JOINTS: exceeds 1024 joints");
  const result: SkinData = { jointModels: [], inverseBind: [], influences: new Map() };
  for (const clusterLink of clusters) {
    const cluster = objects.get(clusterLink.child)!;
    const bone = (incoming.get(clusterLink.child) ?? []).find((l) => objects.get(l.child)?.name === "Model");
    if (!bone) throw new Error("FBX_INVALID_SKIN: cluster has no joint model");
    const joint = result.jointModels.length; result.jointModels.push(bone.child);
    const indices = array(child(cluster, "Indexes"), "cluster index"), weights = array(child(cluster, "Weights"), "cluster weight");
    if (indices.length !== weights.length) throw new Error("FBX_INVALID_SKIN: index/weight count mismatch");
    for (let i = 0; i < indices.length; i++) {
      const index = indices[i]!, weight = weights[i]!;
      if (!Number.isSafeInteger(index) || index < 0 || weight < 0 || !Number.isFinite(weight)) throw new Error("FBX_INVALID_SKIN: invalid influence");
      const list = result.influences.get(index) ?? []; list.push({ joint, weight }); result.influences.set(index, list);
    }
    const meshMatrix = array(child(cluster, "Transform"), "cluster transform"), jointMatrix = array(child(cluster, "TransformLink"), "cluster link transform");
    if (!jointMatrix.length) diagnostics.push({ code: "FBX_MISSING_BIND_MATRIX", message: "Cluster has no TransformLink; identity bind transform used.", severity: "warning" });
    result.inverseBind.push(...multiply(inverse(jointMatrix.length ? jointMatrix : IDENTITY), meshMatrix.length ? meshMatrix : IDENTITY));
  }
  if ([...result.influences.values()].some((entries) => entries.filter((x) => x.weight > 0).length > 4)) diagnostics.push({ code: "FBX_SKIN_INFLUENCES_TRUNCATED", message: "Only the four largest joint influences per control point are retained and normalized.", severity: "warning" });
  return result;
}
interface Shape {
  geometry: string;
  name: string;
  offsets: Map<number, number>;
  positions: number[];
  normals: number[];
}
interface BlendChannel {
  id: string;
  initial: number;
  thresholds: number[];
  shapes: Shape[];
}
function blendChannels(geometry: string, objects: Map<string, Node>, incoming: Map<string, Link[]>, limit: Limits): BlendChannel[] {
  const linked = (id: string, kind: string) => (incoming.get(id) ?? []).filter(link => objects.get(link.child)?.values[2] === kind);
  return linked(geometry, "BlendShape").flatMap(blend => linked(blend.child, "BlendShapeChannel").map(({ child: id }) => {
    const channel = objects.get(id)!;
    const shapes = linked(id, "Shape").map(link => {
      const shape = objects.get(link.child)!;
      const indices = array(child(shape, "Indexes"), "shape indices");
      chargeElements(limit, indices.length);
      const positions = array(child(shape, "Vertices"), "shape deltas");
      const normals = array(child(shape, "Normals"), "shape normals");
      const offsets = new Map(indices.map((vertex, i) => [vertex, i * 3]));
      if (!indices.length || indices.length !== offsets.size || positions.length !== indices.length * 3 ||
          (normals.length && normals.length !== positions.length)) throw new Error("FBX_INVALID_SHAPE: inconsistent deltas");
      return { geometry, name: cleanName(text(shape.values[1])) || cleanName(text(channel.values[1])), offsets, positions, normals };
    });
    const thresholds = array(child(channel, "FullWeights"), "shape thresholds");
    if (!thresholds.length && shapes.length === 1) thresholds.push(100);
    if (!shapes.length || shapes.length !== thresholds.length || thresholds.some((v, i) => v <= (thresholds[i - 1] ?? 0))) {
      throw new Error("FBX_INVALID_SHAPE: expected increasing full weights for each target");
    }
    const initial = propNumber(channel, "DeformPercent", number(scalar(child(channel, "DeformPercent"), "0"), "shape weight"));
    return { id, initial, thresholds, shapes };
  }));
}

// FBX progressive targets are absolute deltas from the neutral pose. Between
// thresholds only the two adjacent targets contribute, in complementary amounts.
function blendWeights(channel: BlendChannel, percent = channel.initial): number[] {
  const weights = channel.thresholds.map(() => 0);
  let i = 0;
  while (i + 1 < weights.length && percent > channel.thresholds[i]!) i++;
  const lower = channel.thresholds[i - 1] ?? 0;
  const fraction = (percent - lower) / (channel.thresholds[i]! - lower);
  weights[i] = fraction;
  if (i) weights[i - 1] = 1 - fraction;
  return weights;
}

interface MeshBuild { primitives: Record<string, unknown>[]; skin?: SkinData; colorSets: Array<{ primitive: number; set: number; name: string; values: Float32Array }> }
interface MeshContext {
  materialUv: Map<number, MaterialUv>; displacement: Map<number, MaterialDisplacement>;
  sample: (image: RGBAImage, u: number, v: number) => number;
  sampleVector: (image: VectorImage, u: number, v: number) => [number, number, number];
}
/** Per-corner orthonormal tangent and bitangent from positions, normals and one UV set (corners in triangle order). */
function tangentFrames(p: readonly number[], n: readonly number[], uv: readonly number[], vertices: readonly number[]) {
  const tSum = new Map<number, Vec3>(), bSum = new Map<number, Vec3>();
  for (let t = 0; t < vertices.length; t += 3) {
    const P = (j: number): Vec3 => [p[(t + j) * 3]!, p[(t + j) * 3 + 1]!, p[(t + j) * 3 + 2]!];
    const U = (j: number) => [uv[(t + j) * 2]!, uv[(t + j) * 2 + 1]!] as const;
    const e1 = P(1).map((v, k) => v - P(0)[k]!), e2 = P(2).map((v, k) => v - P(0)[k]!);
    const du1 = U(1)[0] - U(0)[0], dv1 = U(1)[1] - U(0)[1], du2 = U(2)[0] - U(0)[0], dv2 = U(2)[1] - U(0)[1];
    const det = du1 * dv2 - du2 * dv1;
    if (Math.abs(det) < 1e-20) continue;
    const r = 1 / det;
    const tangent = [0, 1, 2].map(k => (e1[k]! * dv2 - e2[k]! * dv1) * r) as Vec3, bitangent = [0, 1, 2].map(k => (e2[k]! * du1 - e1[k]! * du2) * r) as Vec3;
    for (let j = 0; j < 3; j++) {
      const v = vertices[t + j]!, ts = tSum.get(v) ?? [0, 0, 0], bs = bSum.get(v) ?? [0, 0, 0];
      for (let k = 0; k < 3; k++) { ts[k]! += tangent[k]!; bs[k]! += bitangent[k]!; }
      tSum.set(v, ts); bSum.set(v, bs);
    }
  }
  const tangent: Vec3[] = [], bitangent: Vec3[] = [];
  vertices.forEach((v, i) => {
    const N = normalize([n[i * 3]!, n[i * 3 + 1]!, n[i * 3 + 2]!]), T0 = tSum.get(v) ?? [1, 0, 0], B0 = bSum.get(v) ?? [0, 1, 0];
    const d = T0[0] * N[0] + T0[1] * N[1] + T0[2] * N[2];
    const T = normalize([T0[0] - N[0] * d, T0[1] - N[1] * d, T0[2] - N[2] * d]);
    let B: Vec3 = [N[1] * T[2] - N[2] * T[1], N[2] * T[0] - N[0] * T[2], N[0] * T[1] - N[1] * T[0]];
    if (B[0] * B0[0] + B[1] * B0[1] + B[2] * B0[2] < 0) B = [-B[0], -B[1], -B[2]];
    tangent.push(T); bitangent.push(B);
  });
  return { tangent, bitangent };
}
/** UV sets the renderer binds per primitive (TEXCOORD_0..7, four vertex streams of two sets each). */
const RENDER_UV_SLOTS = 8;
function buildMesh(geometry: Node, shapes: Shape[], materialIndexes: readonly number[], skin: SkinData | undefined, builder: BufferBuilder, diagnostics: FBXDiagnostic[], limit: Limits, mesh?: MeshContext): MeshBuild {
  const positions = array(child(geometry, "Vertices"), "vertex"); const polygonIndices = array(child(geometry, "PolygonVertexIndex"), "polygon index");
  if (!positions.length || positions.length % 3 || !polygonIndices.length) throw new Error("FBX_INVALID_MESH: missing positions or polygons");
  if (skin && [...skin.influences.keys()].some((index) => index >= positions.length / 3)) throw new Error("FBX_INVALID_SKIN: cluster references missing vertex");
  const geometryId = identifier(geometry);
  for (const shape of shapes) if (shape.geometry === geometryId) {
    for (const index of shape.offsets.keys()) {
      if (!Number.isInteger(index) || index < 0 || index >= positions.length / 3) throw new Error("FBX_INVALID_SHAPE: missing control point");
    }
  }
  const normals = layer(child(geometry, "LayerElementNormal"), "Normals", ["NormalsIndex", "NormalIndex"], 3);
  // Every LayerElementUV is read, in layer-index order. Each primitive orders them so the sets its material's
  // textures sample stay on their own TEXCOORD_n while every sampled layer is below RENDER_UV_SLOTS.
  const geometryName = cleanName(text(geometry.values[1]));
  const byIndex = (list: Node[]) => list.map((node, order) => ({ node, order, index: Number(node.values[0] ?? order) }))
    .sort((a, b) => (Number.isFinite(a.index) ? a.index : a.order) - (Number.isFinite(b.index) ? b.index : b.order) || a.order - b.order).map(entry => entry.node);
  const uvNodes = byIndex(children(geometry, "LayerElementUV"));
  const uvNames = uvNodes.map(node => scalar(child(node, "Name")));
  const uvs = uvNodes.map(node => layer(node, "UV", ["UVIndex"], 2)!);
  const resolveUv = (key: string): number => {
    if (!uvs.length) return -1;
    if (key === "#0") return 0;
    const at = uvNames.indexOf(key);
    if (at < 0) diagnostics.push({ code: "FBX_UV_SET_MISSING", message: `A texture names UV set ${key}, which geometry ${geometryName} does not have; its first UV set is used.`, severity: "warning" });
    return Math.max(0, at);
  };
  // Vertex colours are RGBA doubles in the same linear space as material colours. Set 0 is COLOR_0; the rest are
  // kept as COLOR_n glTF attributes and a_color<n> shader attributes for custom materials.
  const colorLayers = byIndex(children(geometry, "LayerElementColor")).map(node => ({ name: scalar(child(node, "Name")), data: layer(node, "Colors", ["ColorIndex"], 4)! }));
  const colors = colorLayers[0]?.data;
  const materialsNode = child(geometry, "LayerElementMaterial");
  const materialMapping = scalar(child(materialsNode, "MappingInformationType"), "AllSame");
  if (materialsNode && materialMapping !== "AllSame" && materialMapping !== "ByPolygon") throw new Error(`FBX_UNSUPPORTED_MATERIAL_MAPPING: ${materialMapping}`);
  const polygonMaterials = array(child(materialsNode, "Materials"), "material index");
  const groups = new Map<number, { p: number[]; n: number[]; uv: number[][]; vertices: number[]; color: number[]; colors: number[][]; joints: number[]; weights: number[] }>();
  let polygon = 0, start = 0;
  for (let cursor = 0; cursor < polygonIndices.length; cursor++) {
    if (!Number.isInteger(polygonIndices[cursor])) throw new Error("FBX_INVALID_MESH: non-integer polygon index");
    if (polygonIndices[cursor]! >= 0) continue;
    const corners: Array<{ vertex: number; position: Vec3; corner: number }> = [];
    for (let c = start; c <= cursor; c++) {
      const raw = polygonIndices[c]!; const index = raw < 0 ? -raw - 1 : raw;
      if (index < 0 || index * 3 + 2 >= positions.length) throw new Error("FBX_INVALID_MESH: polygon references missing vertex");
      corners.push({ vertex: index, position: [positions[index * 3]!, positions[index * 3 + 1]!, positions[index * 3 + 2]!], corner: c });
    }
    if (corners.length < 3) throw new Error("FBX_INVALID_MESH: polygon has fewer than three vertices");
    const triangles = triangulate(corners.map((corner) => corner.position), limit);
    const slot = polygonMaterials.length ? polygonMaterials[materialMapping === "AllSame" ? 0 : polygon]! : 0;
    if (!Number.isInteger(slot) || slot < 0 || (materialIndexes.length && slot >= materialIndexes.length)) throw new Error("FBX_INVALID_MATERIAL: material index out of range");
    if (!materialIndexes.length && materialsNode && !diagnostics.some((d) => d.code === "FBX_MATERIAL_UNBOUND")) diagnostics.push({ code: "FBX_MATERIAL_UNBOUND", message: "Mesh material indices have no material connected to the model; default material is used.", severity: "warning" });
    const material = materialIndexes[slot] ?? -1;
    let group = groups.get(material);
    if (!group) {
      group = { p: [], n: [], uv: uvs.map(() => []), vertices: [], color: [], colors: colorLayers.slice(1).map(() => []), joints: [], weights: [] };
      groups.set(material, group);
    }
    for (const tri of triangles) {
      const selected = tri.map((index) => corners[index]!); const faceNormal = triangleNormal(selected[0]!.position, selected[1]!.position, selected[2]!.position);
      for (const corner of selected) {
        chargeElements(limit, 7 + uvs.length * 2 + (colors ? 4 : 0) + (skin ? 8 : 0));
        group.p.push(...corner.position); group.n.push(...(normals ? layerValue(normals, corner.vertex, corner.corner, polygon) : faceNormal));
        group.vertices.push(corner.vertex);
        uvs.forEach((uv, i) => group.uv[i]!.push(...layerValue(uv, corner.vertex, corner.corner, polygon)));
        if (colors) group.color.push(...layerValue(colors, corner.vertex, corner.corner, polygon).map((value) => Math.min(1, Math.max(0, value))));
        colorLayers.slice(1).forEach((set, i) => group.colors[i]!.push(...layerValue(set.data, corner.vertex, corner.corner, polygon)));
        if (skin) {
          const influences = [...(skin.influences.get(corner.vertex) ?? [])].filter((entry) => entry.weight > 0).sort((a, b) => b.weight - a.weight).slice(0, 4);
          const total = influences.reduce((sum, item) => sum + item.weight, 0);
          while (influences.length < 4) influences.push({ joint: 0, weight: 0 });
          if (total === 0) influences[0]!.weight = 1;
          for (const influence of influences) { group.joints.push(influence.joint); group.weights.push(total > 0 ? influence.weight / total : influence.weight); }
        }
      }
    }
    polygon++; start = cursor + 1;
  }
  if (start !== polygonIndices.length) throw new Error("FBX_INVALID_MESH: unterminated polygon");
  if (!groups.size) throw new Error("FBX_INVALID_MESH: no faces");
  const colorSets: MeshBuild["colorSets"] = [];
  const primitives = [...groups].map(([material, group], primitiveIndex) => {
    const uvOrder = uvLayout(material);
    const disp = mesh?.displacement.get(material);
    if (disp && uvs.length) {
      // Displacement: move each corner along its normal by map * DisplacementFactor (source units), then
      // rebuild smooth normals per control point from the displaced triangles.
      const uv = group.uv[resolveUv(disp.key)]!;
      // Tangent frames for tangent-space vector maps: per-triangle dP/dUV accumulated per control point,
      // then made orthonormal against the vertex normal (Gram-Schmidt; bitangent sign from handedness).
      const frames = disp.vector?.space === "tangent" ? tangentFrames(group.p, group.n, uv, group.vertices) : undefined;
      const offsets = new Float64Array(group.p.length);
      for (let i = 0; i < group.vertices.length; i++) {
        const n = normalize([group.n[i * 3]!, group.n[i * 3 + 1]!, group.n[i * 3 + 2]!]);
        // FBX V runs up the image; the samplers read rows top-down like glTF.
        const u = uv[i * 2]!, v = 1 - uv[i * 2 + 1]!;
        if (disp.image) {
          const height = mesh!.sample(disp.image, u, v) * disp.scale;
          for (let k = 0; k < 3; k++) offsets[i * 3 + k]! += n[k]! * height;
        }
        if (disp.vector) {
          const d = mesh!.sampleVector(disp.vector.image, u, v);
          const scale = disp.vector.scale;
          if (frames) {
            const t = frames.tangent[i]!, b = frames.bitangent[i]!;
            for (let k = 0; k < 3; k++) offsets[i * 3 + k]! += (d[0] * t[k]! + d[1] * b[k]! + d[2] * n[k]!) * scale;
          } else for (let k = 0; k < 3; k++) offsets[i * 3 + k]! += d[k]! * scale;
        }
      }
      for (let i = 0; i < group.p.length; i++) group.p[i]! += offsets[i]!;
      const sums = new Map<number, Vec3>();
      for (let t = 0; t < group.vertices.length; t += 3) {
        const at = (j: number): Vec3 => [group.p[(t + j) * 3]!, group.p[(t + j) * 3 + 1]!, group.p[(t + j) * 3 + 2]!];
        const a = at(0), b = at(1), c = at(2);
        const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], ac = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
        const face: Vec3 = [ab[1]! * ac[2]! - ab[2]! * ac[1]!, ab[2]! * ac[0]! - ab[0]! * ac[2]!, ab[0]! * ac[1]! - ab[1]! * ac[0]!];
        for (let j = 0; j < 3; j++) { const v = group.vertices[t + j]!; const sum = sums.get(v) ?? [0, 0, 0]; for (let k = 0; k < 3; k++) sum[k]! += face[k]!; sums.set(v, sum); }
      }
      group.vertices.forEach((v, i) => { const n = normalize(sums.get(v)!); for (let k = 0; k < 3; k++) group.n[i * 3 + k] = n[k]!; });
      if (!diagnostics.some(d => d.code === "FBX_DISPLACEMENT_BAKED" && d.message.includes(geometryName))) {
        diagnostics.push({ code: "FBX_DISPLACEMENT_BAKED", message: `${disp.vector ? `Vector displacement (${disp.vector.space} space)` : "Displacement"} map ${disp.texture} was baked into the vertices of geometry ${geometryName}; detail finer than its vertex spacing is not represented.`, severity: "warning" });
      }
    } else if (disp) diagnostics.push({ code: "FBX_DISPLACEMENT_NO_UV", message: `Geometry ${geometryName} has no UV set, so its displacement map cannot be sampled.`, severity: "warning" });
    const attributes: Record<string, number> = { POSITION: builder.add(group.p, 3, "float", true), NORMAL: builder.add(group.n, 3) };
    uvOrder.forEach((layerIndex, slot) => { attributes[`TEXCOORD_${slot}`] = builder.add(group.uv[layerIndex]!, 2); });
    group.colors.forEach((values, i) => {
      attributes[`COLOR_${i + 1}`] = builder.add(values.map(v => Math.min(1, Math.max(0, v))), 4);
      colorSets.push({ primitive: primitiveIndex, set: i + 1, name: colorLayers[i + 1]!.name, values: Float32Array.from(values) });
    });
    // Expand sparse control-point deltas in exactly the same corner order as
    // the material primitive. Other geometries on this model get zero deltas.
    const targets = shapes.map(shape => {
      const expand = (data: number[], bounds: boolean) => {
        chargeElements(limit, group.p.length);
        const values = Array<number>(group.p.length).fill(0);
        if (shape.geometry === geometryId) group.vertices.forEach((vertex, i) => {
          const offset = shape.offsets.get(vertex);
          if (offset !== undefined) for (let k = 0; k < 3; k++) values[i * 3 + k] = data[offset + k]!;
        });
        return builder.add(values, 3, "float", bounds);
      };
      return { POSITION: expand(shape.positions, true), ...(shape.normals.length ? { NORMAL: expand(shape.normals, false) } : {}) };
    });
    if (group.color.length) attributes.COLOR_0 = builder.add(group.color, 4);
    if (skin) { attributes.JOINTS_0 = builder.add(group.joints, 4, "ushort"); attributes.WEIGHTS_0 = builder.add(group.weights, 4); }
    return { attributes, ...(targets.length ? { targets } : {}), ...(material >= 0 ? { material } : {}), mode: 4 };
  });
  return { primitives, colorSets, ...(skin ? { skin } : {}) };

  /**
   * Layer order for a primitive of `material`. Layer n stays TEXCOORD_n when every layer the material samples is
   * one the renderer binds; otherwise its sampled sets come first in slot order, then the remaining layers.
   */
  function uvLayout(material: number): number[] {
    const all = uvs.map((_, i) => i), entry = mesh?.materialUv.get(material);
    if (!entry?.infos.length || !uvs.length) return all;
    if (!entry.slots) {
      // First geometry using the material decides its slots.
      const layerOf = new Map(entry.infos.map(({ key }) => [key, resolveUv(key)]));
      const distinct = [...new Set(layerOf.values())].sort((a, b) => a - b);
      const direct = distinct.every(at => at < RENDER_UV_SLOTS);
      entry.slots = new Map([...layerOf].map(([key, at]) => [key, direct ? at : distinct.indexOf(at)]));
      entry.direct = direct;
      if (distinct.length > RENDER_UV_SLOTS) {
        diagnostics.push({ code: "FBX_MATERIAL_UV_SET_LIMIT", message: `A material on geometry ${geometryName} samples ${distinct.length} distinct UV sets; the renderer binds TEXCOORD_0..${RENDER_UV_SLOTS - 1}, so textures on TEXCOORD_${RENDER_UV_SLOTS}+ sample TEXCOORD_0.`, severity: "warning" });
      }
      for (const { info, key } of entry.infos) { const slot = entry.slots.get(key) ?? 0; if (slot > 0) info.texCoord = slot; else delete info.texCoord; }
    }
    if (entry.direct) return all;
    const order: number[] = [];
    const bySlot = [...entry.slots].sort((a, b) => a[1] - b[1]);
    for (const [key, slot] of bySlot) if (order[slot] === undefined) order[slot] = resolveUv(key);
    for (let i = 0; i < order.length; i++) if (order[i] === undefined) order[i] = 0;
    return [...order, ...all.filter(i => !order.includes(i))];
  }
}

/** UV assignment of one material: which named FBX UV sets its textures sample, and the decided TEXCOORD slots. */
interface MaterialUv { infos: Array<{ info: Record<string, unknown>; key: string }>; slots?: Map<string, number>; direct?: boolean }
/** Displacement baked into the vertices of primitives that use the material. */
interface MaterialDisplacement {
  /** Scalar height map (moves along the normal). */
  image?: RGBAImage;
  /** Vector map: offsets in object space or in the tangent frame (X tangent, Y bitangent, Z normal). */
  vector?: { image: VectorImage; space: "object" | "tangent"; scale: number };
  scale: number; key: string; texture: string;
}

type TextureSlot = "base" | "baseFactor" | "opacity" | "normal" | "bump" | "emissive" | "specularColor" | "specularFactor"
  | "gloss" | "roughness" | "metalness" | "occlusion" | "displacement" | "vectorDisplacement" | "reflection" | "reflectionFactor";
/** FBX material property name (lower case) to a glTF-mappable slot. */
function textureSlot(property: string): TextureSlot | undefined {
  const p = property.toLowerCase().replace(/\s+/g, "");
  if (!p || p === "diffusecolor" || p === "diffuse" || p === "basecolor" || p === "maps|base_color_map" || p === "color") return "base";
  if (p === "diffusefactor") return "baseFactor";
  if (p.includes("transparen") || p.includes("opacity") || p === "alpha") return "opacity";
  if (p.includes("normalmap") || p === "normal" || p === "normalcamera") return "normal";
  if (p.includes("bump")) return "bump";
  if (p.includes("emissive") || p.includes("emission") || p === "incandescence") return "emissive";
  if (p === "specularfactor" || p === "specularweight") return "specularFactor";
  if (p.includes("specular")) return "specularColor";
  if (p.includes("roughness")) return "roughness";
  if (p.includes("shininess") || p.includes("gloss")) return "gloss";
  if (p === "reflectionfactor") return "reflectionFactor";
  if (p === "reflectioncolor" || p === "reflection" || p === "reflectionmap") return "reflection";
  if (p.includes("metal")) return "metalness";
  if (p.includes("occlusion") || p.startsWith("ambient") || p === "ao" || p.includes("aomap")) return "occlusion";
  if (p === "displacementcolor" || p === "displacementfactor" || p === "displacement") return "displacement";
  if (p === "vectordisplacementcolor" || p === "vectordisplacement" || p === "vectordisplacementfactor") return "vectorDisplacement";
  return undefined;
}

interface TextureSource { name: string; uvSet: string; bytes?: Uint8Array; path?: string; layer?: { blendMode: number; alpha: number } }

/**
 * Resolve every Texture and LayeredTexture connected to a material, decode what needs pixel work and write the
 * glTF images, textures and material texture infos. See {@link FBXImportOptions} for the slot mapping.
 */
async function buildMaterialTextures(ctx: {
  objectMap: Map<string, Node>; links: readonly Link[]; incoming: ReadonlyMap<string, readonly Link[]>;
  materialEntries: ReadonlyArray<[string, Node]>; materials: Record<string, any>[]; materialIndex: ReadonlyMap<string, number>;
  images: Record<string, unknown>[]; textures: Record<string, unknown>[]; diagnostics: FBXDiagnostic[]; dependencies: string[];
  limit: Limits; resolveTexture?: FBXImportOptions["resolveTexture"];
}): Promise<{ materialUv: Map<number, MaterialUv>; displacement: Map<number, MaterialDisplacement>; usesWebp: boolean }> {
  const { objectMap, incoming, diagnostics, limit } = ctx;
  const pixels = await import("./FBXTextures.js");
  const materialUv = new Map<number, MaterialUv>(), displacement = new Map<number, MaterialDisplacement>();
  let usesWebp = false;
  const warn = (code: string, message: string) => diagnostics.push({ code, message, severity: "warning" });
  const textureLimits = { maxDimension: limit.maxTextureDimension, maxPixels: limit.maxTexturePixels };
  const charge = (width: number, height: number) => {
    const n = width * height;
    if (!Number.isSafeInteger(n) || limit.texturePixels + n > limit.maxTexturePixels) throw new Error("FBX_LIMIT_TEXTURE_PIXELS: aggregate texture pixels exceed limit");
    limit.texturePixels += n;
  };
  const bytesCache = new Map<string, Promise<Uint8Array | undefined>>();
  /** Bytes of one Texture node, from its Video content or the caller's resolver. */
  async function source(textureId: string, layer?: TextureSource["layer"]): Promise<TextureSource | undefined> {
    const texture = objectMap.get(textureId)!;
    const name = cleanName(text(texture.values[1])) || textureId;
    const videoLink = (incoming.get(textureId) ?? []).find((candidate) => objectMap.get(candidate.child)?.name === "Video");
    const video = videoLink && objectMap.get(videoLink.child);
    const path = scalar(child(texture, "RelativeFilename")) || scalar(child(video, "RelativeFilename")) || scalar(child(texture, "FileName")) || scalar(child(video, "Filename"));
    const uvSetValue = property(texture, "UVSet")?.[0];
    const uvSet = typeof uvSetValue === "string" && uvSetValue && uvSetValue !== "default" ? uvSetValue : "#0";
    const content = child(video, "Content")?.values[0];
    let embedded: Uint8Array | undefined;
    if (content instanceof Uint8Array && content.length) embedded = content;
    else if (typeof content === "string" && content) {
      try { const decoded = atob(content.replace(/\s/g, "")); embedded = Uint8Array.from(decoded, (char) => char.charCodeAt(0)); }
      catch { throw new Error("FBX_INVALID_TEXTURE: invalid embedded base64"); }
    }
    if (embedded?.length) return { name, uvSet, bytes: embedded, ...(layer ? { layer } : {}) };
    const normalized = path.replace(/\\/g, "/");
    if (!path) { warn("FBX_TEXTURE_MISSING_PATH", `Texture ${name} has no external path.`); return undefined; }
    if (/^(?:[a-z]:\/|\/|file:)/i.test(normalized)) { warn("FBX_TEXTURE_ABSOLUTE_PATH", `Absolute texture path ${normalized} is not portable.`); return undefined; }
    let decodedPath: string;
    try { decodedPath = decodeURIComponent(normalized).replace(/\\/g, "/"); }
    catch { throw new Error("FBX_INVALID_DEPENDENCY: malformed texture path encoding"); }
    if (decodedPath.includes("\0") || decodedPath.split(/[/?#]/).includes("..")) throw new Error("FBX_INVALID_DEPENDENCY: texture path traversal");
    if (!/\.(?:png|jpe?g|webp|gif|bmp|tga|tiff?|dds|psd)(?:[?#]|$)/i.test(normalized)) {
      warn("FBX_UNSUPPORTED_TEXTURE_FORMAT", `Texture ${normalized} is not PNG, JPEG, WebP, GIF, BMP, TGA, TIFF, DDS or PSD.`); return undefined;
    }
    ctx.dependencies.push(normalized);
    let bytes: Promise<Uint8Array | undefined> | undefined = bytesCache.get(normalized);
    if (!bytes && ctx.resolveTexture) { bytes = ctx.resolveTexture(normalized); bytesCache.set(normalized, bytes); }
    const resolved = bytes ? await bytes : undefined;
    throwIfAborted(limit.signal);
    return { name, uvSet, path: normalized, ...(resolved ? { bytes: resolved } : {}), ...(layer ? { layer } : {}) };
  }
  /** One slot's sources: a Texture, or the layers of a LayeredTexture (index 0 on top). */
  async function slotSources(textureId: string): Promise<TextureSource[]> {
    const node = objectMap.get(textureId)!;
    if (node.name !== "LayeredTexture") { const one = await source(textureId); return one ? [one] : []; }
    const layers = (incoming.get(textureId) ?? []).filter(link => objectMap.get(link.child)?.name === "Texture");
    const modes = array(child(node, "BlendModes"), "layer blend modes"), alphas = array(child(node, "Alphas"), "layer alphas");
    const out: TextureSource[] = [];
    for (const [i, link] of layers.entries()) {
      const one = await source(link.child, { blendMode: modes[i] ?? 0, alpha: alphas[i] ?? 1 });
      if (one) out.push(one);
    }
    if (modes.some(mode => !Number.isInteger(mode) || mode < 0 || mode >= pixels.FBX_BLEND_MODES.length)) {
      warn("FBX_LAYER_BLEND_MODE", `Layered texture ${cleanName(text(node.values[1]))} uses an unknown blend mode; Normal is used.`);
    }
    return out;
  }
  const decodeCache = new Map<Uint8Array, Promise<RGBAImage>>();
  const decode = (bytes: Uint8Array): Promise<RGBAImage> => {
    let image = decodeCache.get(bytes);
    if (!image) {
      image = pixels.decodeImage(bytes, textureLimits).then(decoded => { charge(decoded.width, decoded.height); return decoded; });
      decodeCache.set(bytes, image);
    }
    return image;
  };
  /** Pixels of a slot: one decoded image, or its composited layers. Undefined when bytes are unavailable. */
  async function slotImage(sources: readonly TextureSource[], label: string): Promise<RGBAImage | undefined> {
    if (sources.some(src => !src.bytes)) {
      warn("FBX_TEXTURE_UNRESOLVED", `${label} needs the bytes of ${sources.filter(src => !src.bytes).map(src => src.path).join(", ")} to process its pixels; pass resolveTexture (FBXLoader does) or embed the texture.`);
      return undefined;
    }
    try {
      if (sources.length === 1 && !sources[0]!.layer) return await decode(sources[0]!.bytes!);
      const layers = await Promise.all(sources.map(async src => ({ image: await decode(src.bytes!), blendMode: src.layer?.blendMode ?? 5, alpha: src.layer?.alpha ?? 1 })));
      return pixels.compositeLayers(layers);
    } catch (error) {
      // A WebP or progressive JPEG outside a browser has no CPU decoder here; the slot falls back to the raw image.
      if (!(error instanceof Error) || !error.message.startsWith("FBX_UNSUPPORTED_TEXTURE_FORMAT")) throw error;
      warn("FBX_TEXTURE_UNRESOLVED", `${label} cannot be decoded for pixel processing (${error.message}).`);
      return undefined;
    }
  }
  const addImage = async (image: RGBAImage): Promise<number> => {
    images.push({ uri: `data:image/png;base64,${base64(await pixels.encodePNG(image))}` }); textures.push({ source: images.length - 1 }); return textures.length - 1;
  };
  const { images, textures } = ctx;
  /** A texture the glTF loader can take unchanged (PNG, JPEG, WebP bytes or an external PNG/JPEG/WebP path). */
  function passthrough(src: TextureSource): number | undefined {
    if (src.bytes) {
      const kind = pixels.sniffImage(src.bytes);
      if (kind !== "png" && kind !== "jpeg" && kind !== "webp") return undefined;
      inspectTexture(src.bytes, limit);
      if (kind === "webp") usesWebp = true;
      images.push({ uri: `data:image/${kind};base64,${base64(src.bytes)}` });
    } else {
      if (!/\.(?:png|jpe?g|webp)(?:[?#]|$)/i.test(src.path ?? "")) return undefined;
      if (/\.webp(?:[?#]|$)/i.test(src.path!)) usesWebp = true;
      images.push({ uri: src.path });
    }
    textures.push({ source: images.length - 1 }); return textures.length - 1;
  }
  /**
   * When pixels are unavailable, put the first source in the slot unchanged so the material still samples it
   * (the previous import behaviour); packing, inversion or layering for that slot is then not applied.
   */
  const fallback = (sources: readonly TextureSource[]): number | undefined => sources.length ? passthrough(sources[0]!) : undefined;
  /** Texture index for a colour slot: passthrough when possible, else decoded (and layered) pixels as PNG. */
  async function colorTexture(sources: readonly TextureSource[], label: string): Promise<number | undefined> {
    if (sources.length === 1 && !sources[0]!.layer) { const direct = passthrough(sources[0]!); if (direct !== undefined) return direct; }
    const image = await slotImage(sources, label);
    return image ? addImage(image) : fallback(sources);
  }

  /**
   * Phong reflection with no environment map: ReflectionColor x ReflectionFactor is carried as
   * `material.extras.aura3dReflectionColor`; `FBXLoader` sets it as the material's `reflectionColor`, which the
   * renderer uses to tint a mirror lookup of the scene environment it already binds (`parity.sceneReflection`).
   */
  function sceneReflection(target: Record<string, any>, materialNode: Node, factor: number): void {
    if (!property(materialNode, "ReflectionColor") || !(factor > 0)) return;
    const color = colorProperty(materialNode, "ReflectionColor", [0, 0, 0]).map(c => Math.max(0, c * factor));
    if (!color.some(c => c > 0) || !color.every(Number.isFinite)) return;
    target.extras = { ...(target.extras ?? {}), aura3dReflectionColor: color };
  }

  for (const [materialId, materialNode] of ctx.materialEntries) {
    const index = ctx.materialIndex.get(materialId)!, target = ctx.materials[index]!;
    const label = (slot: string) => `Material ${target.name} ${slot} texture`;
    const bySlot = new Map<TextureSlot, { sources: TextureSource[]; property: string }>();
    for (const link of incoming.get(materialId) ?? []) {
      const kind = objectMap.get(link.child)?.name;
      if (kind !== "Texture" && kind !== "LayeredTexture") continue;
      const slot = textureSlot(link.property);
      if (!slot) {
        warn("FBX_UNSUPPORTED_TEXTURE_SLOT", `Texture slot ${link.property} of material ${target.name} has no glTF equivalent (unknown property); it is not represented.`);
        continue;
      }
      const sources = await slotSources(link.child);
      if (!sources.length) continue;
      const existing = bySlot.get(slot);
      if (existing) {
        // Several textures on one slot without a LayeredTexture: stack them with Normal blending, first on top.
        warn("FBX_TEXTURE_SLOT_STACKED", `${label(slot)} has several textures connected; they are composited with Normal blending.`);
        existing.sources.push(...sources.map(src => ({ ...src, layer: src.layer ?? { blendMode: 5, alpha: 1 } })));
        if (existing.sources[0] && !existing.sources[0].layer) existing.sources[0] = { ...existing.sources[0], layer: { blendMode: 5, alpha: 1 } };
      } else bySlot.set(slot, { sources, property: link.property });
    }
    if (!bySlot.size) {
      sceneReflection(target, materialNode, Math.max(0, propNumber(materialNode, "ReflectionFactor", 1)));
      continue;
    }
    const uv: MaterialUv = { infos: [] };
    materialUv.set(index, uv);
    const info = (textureIndex: number, key: string, extra: Record<string, unknown> = {}): Record<string, unknown> => {
      const entry: Record<string, unknown> = { index: textureIndex, ...extra }; uv.infos.push({ info: entry, key }); return entry;
    };
    const keyOf = (slot: TextureSlot) => bySlot.get(slot)!.sources[0]!.uvSet;
    const mismatch = (a: TextureSlot, b: TextureSlot) => {
      if (keyOf(a) !== keyOf(b)) warn("FBX_TEXTURE_UV_MISMATCH", `${label(b)} uses UV set ${keyOf(b)} but is combined with the ${a} texture on ${keyOf(a)}; the ${a} set is used.`);
    };

    // Base colour, optionally multiplied by a DiffuseFactor map and given alpha from an opacity map.
    const base = bySlot.get("base"), factor = bySlot.get("baseFactor"), opacity = bySlot.get("opacity");
    if (base || opacity || factor) {
      const key = keyOf(base ? "base" : opacity ? "opacity" : "baseFactor");
      let textureIndex: number | undefined;
      if (!opacity && !factor) textureIndex = await colorTexture(base!.sources, label("base colour"));
      else {
        let rgba = base ? await slotImage(base.sources, label("base colour")) : undefined;
        if (factor) {
          const f = await slotImage(factor.sources, label("diffuse factor"));
          if (f) {
            if (base) mismatch("base", "baseFactor");
            rgba = rgba ? pixels.compositeLayers([{ image: f, blendMode: 2, alpha: 1 }, { image: rgba, blendMode: 5, alpha: 1 }])
              : { ...f, data: Uint8Array.from(f.data, (v, i) => i % 4 === 3 ? 255 : Math.round((0.2126 * f.data[i - (i % 4)]! + 0.7152 * f.data[i - (i % 4) + 1]! + 0.0722 * f.data[i - (i % 4) + 2]!))) };
          }
        }
        if (opacity) {
          const op = await slotImage(opacity.sources, label("opacity"));
          if (op) {
            if (base) mismatch("base", "opacity");
            // A map with a real alpha channel carries opacity in alpha; otherwise white is opaque (luminance).
            let hasAlpha = false; for (let i = 3; i < op.data.length; i += 4) if (op.data[i] !== 255) { hasAlpha = true; break; }
            rgba = pixels.applyOpacity(rgba, target.pbrMetallicRoughness.baseColorFactor, op, hasAlpha ? "alpha" : "luminance", false);
            target.alphaMode = "BLEND";
          }
        }
        if (rgba) textureIndex = await addImage(rgba);
        else if (base) textureIndex = await colorTexture(base.sources, label("base colour"));
        if (opacity && target.alphaMode !== "BLEND") {
          // Opacity pixels unavailable: blend with the opacity map kept for tooling.
          target.alphaMode = "BLEND";
          const raw = fallback(opacity.sources);
          if (raw !== undefined) target.extras = { ...(target.extras ?? {}), alphaTexture: { index: raw } };
        }
      }
      if (textureIndex !== undefined) target.pbrMetallicRoughness.baseColorTexture = info(textureIndex, key);
    }

    // Normal map, else a normal map derived from the bump (height) map.
    const normal = bySlot.get("normal"), bump = bySlot.get("bump");
    if (normal) {
      const t = await colorTexture(normal.sources, label("normal"));
      if (t !== undefined) target.normalTexture = info(t, keyOf("normal"));
      if (bump) warn("FBX_BUMP_WITH_NORMAL_MAP", `${label("bump")} is ignored because the material also has a normal map.`);
    } else if (bump) {
      const height = await slotImage(bump.sources, label("bump"));
      if (!height) { const raw = fallback(bump.sources); if (raw !== undefined) target.normalTexture = info(raw, keyOf("bump")); }
      else {
        // BumpFactor scales the height map: a full black-to-white step across one texel tilts the normal by atan(BumpFactor * 4).
        const strength = Math.max(0, propNumber(materialNode, "BumpFactor", 1)) * 4;
        target.normalTexture = info(await addImage(pixels.bumpToNormal(height, strength)), keyOf("bump"));
      }
    }

    const emissive = bySlot.get("emissive");
    if (emissive) {
      const t = await colorTexture(emissive.sources, label("emissive"));
      if (t !== undefined) {
        target.emissiveTexture = info(t, keyOf("emissive"));
        if (Array.isArray(target.emissiveFactor) && target.emissiveFactor.every((c: number) => c === 0)) target.emissiveFactor = [1, 1, 1];
      }
    }

    // KHR_materials_specular: colour map as specularColorTexture, scalar map in the alpha of specularTexture.
    const specColor = bySlot.get("specularColor"), specFactor = bySlot.get("specularFactor");
    if (specColor || specFactor) {
      const ext: Record<string, unknown> = { ...(target.extensions?.KHR_materials_specular ?? {}) };
      if (specColor) { const t = await colorTexture(specColor.sources, label("specular colour")); if (t !== undefined) ext.specularColorTexture = info(t, keyOf("specularColor")); }
      if (specFactor) {
        const img = await slotImage(specFactor.sources, label("specular factor"));
        if (img) {
          const data = new Uint8Array(img.data.length);
          for (let i = 0; i < data.length; i += 4) { data[i] = data[i + 1] = data[i + 2] = 255; data[i + 3] = Math.round(0.2126 * img.data[i]! + 0.7152 * img.data[i + 1]! + 0.0722 * img.data[i + 2]!); }
          ext.specularTexture = info(await addImage({ ...img, data }), keyOf("specularFactor"));
        } else { const raw = fallback(specFactor.sources); if (raw !== undefined) ext.specularTexture = info(raw, keyOf("specularFactor")); }
      }
      if (Object.keys(ext).length) target.extensions = { ...(target.extensions ?? {}), KHR_materials_specular: ext };
    }

    // Roughness (or gloss, inverted), metalness and occlusion pack into glTF's ORM channels.
    const rough = bySlot.get("roughness") ?? bySlot.get("gloss"), metal = bySlot.get("metalness"), occ = bySlot.get("occlusion");
    if (bySlot.has("roughness") && bySlot.has("gloss")) warn("FBX_GLOSS_WITH_ROUGHNESS", `${label("glossiness")} is ignored because the material has a roughness map.`);
    const roughSlot: TextureSlot | undefined = bySlot.has("roughness") ? "roughness" : bySlot.has("gloss") ? "gloss" : undefined;
    if (rough || metal) {
      const [ri, mi] = await Promise.all([rough && slotImage(rough.sources, label(roughSlot!)), metal && slotImage(metal.sources, label("metalness"))]);
      const ormKey = keyOf(roughSlot ?? "metalness");
      if (roughSlot && metal) mismatch(roughSlot, "metalness");
      const occlusionShares = occ && keyOf("occlusion") === ormKey;
      const oi = occlusionShares ? await slotImage(occ!.sources, label("occlusion")) : undefined;
      if (ri || mi) {
        const packed = pixels.packMetallicRoughness({
          ...(ri ? { roughness: { image: ri, map: roughSlot === "gloss" ? (g: number) => 1 - g : (r: number) => r } } : {}),
          ...(mi ? { metalness: { image: mi } } : {}),
          ...(oi ? { occlusion: { image: oi } } : {})
        });
        const t = await addImage(packed);
        target.pbrMetallicRoughness.metallicRoughnessTexture = info(t, ormKey);
        if (ri) target.pbrMetallicRoughness.roughnessFactor = 1;
        if (mi) target.pbrMetallicRoughness.metallicFactor = 1;
        if (oi) target.occlusionTexture = info(t, ormKey);
      } else {
        const raw = fallback((rough ?? metal)!.sources);
        if (raw !== undefined) {
          target.pbrMetallicRoughness.metallicRoughnessTexture = info(raw, ormKey);
          if (rough) target.pbrMetallicRoughness.roughnessFactor = 1;
          if (metal) target.pbrMetallicRoughness.metallicFactor = 1;
        }
      }
    }
    if (occ && !target.occlusionTexture) {
      const oi = await slotImage(occ.sources, label("occlusion"));
      if (oi) target.occlusionTexture = info(await addImage(pixels.packMetallicRoughness({ occlusion: { image: oi } })), keyOf("occlusion"));
      else { const raw = fallback(occ.sources); if (raw !== undefined) target.occlusionTexture = info(raw, keyOf("occlusion")); }
    }

    const disp = bySlot.get("displacement");
    if (disp) {
      const image = await slotImage(disp.sources, label("displacement"));
      if (image) displacement.set(index, { image, scale: propNumber(materialNode, "DisplacementFactor", 1), key: keyOf("displacement"), texture: disp.sources[0]!.name });
    }
    // Phong reflection: ReflectionColor x ReflectionFactor x envLookup(reflect(-V, N)), added to the shaded colour.
    // A texture on ReflectionColor is the environment map and replaces the colour; ReflectionFactor scales it.
    const reflection = bySlot.get("reflection");
    let reflectionFactor = Math.max(0, propNumber(materialNode, "ReflectionFactor", 1));
    const factorMap = bySlot.get("reflectionFactor");
    if (factorMap) {
      const image = await slotImage(factorMap.sources, label("reflection factor"));
      if (image) {
        reflectionFactor *= pixels.meanLuminance(image);
        warn("FBX_REFLECTION_FACTOR_MAP", `${label("reflection factor")} varies the reflection strength across the surface; the reflection uses its mean (${reflectionFactor.toFixed(3)}) because the reflection map is indexed by direction, not by UV.`);
      }
    }
    if (reflection) {
      const src = reflection.sources[0]!;
      if (reflection.sources.length > 1 || src.layer) warn("FBX_TEXTURE_SLOT_STACKED", `${label("reflection")} is layered; only its first layer is used as the environment map.`);
      if (!src.bytes) warn("FBX_TEXTURE_UNRESOLVED", `${label("reflection")} needs the bytes of ${src.path} to build its environment map; pass resolveTexture (FBXLoader does) or embed the texture.`);
      else if (reflectionFactor > 0) {
        const env = await pixels.environmentToEquirect(src.bytes, [reflectionFactor, reflectionFactor, reflectionFactor], textureLimits);
        charge(env.image.width, env.image.height);
        if (env.clamped) warn("FBX_REFLECTION_CLAMPED", `${label("reflection")}: environment x ReflectionFactor exceeds 1 in places and was clipped to 8-bit range.`);
        const t = await addImage(env.image);
        target.extras = { ...(target.extras ?? {}), aura3dReflection: { index: t, layout: env.layout, factor: reflectionFactor } };
      }
    } else sceneReflection(target, materialNode, reflectionFactor);
    const vdisp = bySlot.get("vectorDisplacement");
    if (vdisp) {
      const src = vdisp.sources[0]!;
      if (vdisp.sources.length > 1 || src.layer) warn("FBX_TEXTURE_SLOT_STACKED", `${label("vector displacement")} is layered; only its first layer is used because vector offsets do not composite as colours.`);
      if (!src.bytes) warn("FBX_TEXTURE_UNRESOLVED", `${label("vector displacement")} needs the bytes of ${src.path} to bake its offsets; pass resolveTexture (FBXLoader does) or embed the texture.`);
      else {
        const image = await pixels.decodeVectorMap(src.bytes, textureLimits);
        charge(image.width, image.height);
        // VectorDisplacementSpace: 0 object space (default), 1 tangent space.
        const space = propNumber(materialNode, "VectorDisplacementSpace", 0) === 1 ? "tangent" : "object";
        const existing = displacement.get(index), vector = { image, space, scale: propNumber(materialNode, "VectorDisplacementFactor", 1) } as const;
        if (existing) existing.vector = vector;
        else displacement.set(index, { vector, scale: 1, key: src.uvSet, texture: src.name });
        if (existing) warn("FBX_DISPLACEMENT_COMBINED", `${label("vector displacement")} is added to the scalar displacement of the same material.`);
      }
    }
  }
  // Texture objects connected to nothing are not an error, but a texture linked to a non-material is reported.
  for (const link of ctx.links) {
    const kind = objectMap.get(link.child)?.name;
    if ((kind === "Texture" || kind === "LayeredTexture") && !ctx.materialIndex.has(link.parent) && objectMap.get(link.parent)?.name !== "LayeredTexture" && objectMap.has(link.parent)) {
      warn("FBX_TEXTURE_UNBOUND", `Texture ${cleanName(text(objectMap.get(link.child)!.values[1]))} is connected to a ${objectMap.get(link.parent)!.name}, not a material; it is not represented.`);
    }
  }
  return { materialUv, displacement, usesWebp };
}

const CURVE_GEOMETRY = new Set(["NurbsCurve", "NurbsSurface", "Nurbs", "TrimNurbsSurface", "Line", "Patch"]);
/** Upper bound on tessellated grid steps per direction and on polyline segments per curve. */
const MAX_TESSELLATION_STEPS = 1024;

/**
 * Tessellate FBX NURBS curves and surfaces, trimmed NURBS surfaces, patches and lines into glTF primitives
 * (triangles for surfaces with normals and a 0..1 parameter UV in TEXCOORD_0, line segments for curves).
 */
async function buildCurveGeometry(geometry: Node, objects: Map<string, Node>, incoming: ReadonlyMap<string, readonly Link[]>, material: number | undefined,
  builder: BufferBuilder, diagnostics: FBXDiagnostic[], limit: Limits): Promise<Record<string, unknown>[]> {
  const curves = await import("./FBXCurves.js");
  const kind = text(geometry.values[2]), name = cleanName(text(geometry.values[1]));
  const points4 = (node: Node, label: string, dimension = 4): P4[] => {
    const data = array(child(node, "Points"), label);
    if (!data.length || data.length % dimension) throw new Error(`FBX_INVALID_NURBS: ${label} points must be groups of ${dimension}`);
    return Array.from({ length: data.length / dimension }, (_, i) => [data[i * dimension]!, data[i * dimension + 1]!, dimension > 2 ? data[i * dimension + 2]! : 0, dimension > 3 ? data[i * dimension + 3]! : 1] as P4);
  };
  const pairNumbers = (node: Node, field: string, fallback: [number, number]): [number, number] => {
    const values = child(node, field)?.values ?? [];
    const list = Array.isArray(values[0]) ? (values[0] as number[]) : values.map(v => Number(v));
    return list.length >= 2 ? [number(list[0], field), number(list[1], field)] : fallback;
  };
  const pairText = (node: Node, field: string): [string, string] => {
    const values = child(node, field)?.values ?? [];
    return [text(values[0]), text(values[1] ?? values[0])];
  };
  const lineStrips = (strips: Vec3[][]): Record<string, unknown> => {
    const positions: number[] = [];
    for (const strip of strips) for (let i = 0; i + 1 < strip.length; i++) positions.push(...strip[i]!, ...strip[i + 1]!);
    if (!positions.length) throw new Error(`FBX_INVALID_NURBS: ${kind} ${name} has no segments`);
    chargeElements(limit, positions.length);
    return { attributes: { POSITION: builder.add(positions, 3, "float", true) }, mode: 1, ...(material !== undefined ? { material } : {}) };
  };
  const triangles = (mesh: import("./FBXCurves").SurfaceMesh): Record<string, unknown> => {
    if (!mesh.indices.length) throw new Error(`FBX_INVALID_NURBS: ${kind} ${name} has no triangles after trimming`);
    chargeElements(limit, mesh.positions.length * 3);
    return {
      attributes: { POSITION: builder.add(mesh.positions, 3, "float", true), NORMAL: builder.add(mesh.normals, 3), TEXCOORD_0: builder.add(mesh.uvs.map((v, i) => i % 2 ? 1 - v : v), 2) },
      indices: builder.add(mesh.indices, 1, "uint"), mode: 4, ...(material !== undefined ? { material } : {})
    };
  };
  const curve = (node: Node, dimension = 4) => {
    const order = number(scalar(child(node, "Order"), "4"), "curve order");
    const spec = curves.curveFromFBX(order - 1, scalar(child(node, "Form"), "Open"), points4(node, "NURBS curve", dimension), array(child(node, "KnotVector"), "curve knots"));
    const spans = new Set(spec.knots.slice(spec.degree, spec.points.length + 1)).size - 1;
    const segments = Math.min(MAX_TESSELLATION_STEPS, Math.max(spans * 16, spec.points.length * 8));
    chargeElements(limit, segments * 3);
    return curves.tessellateCurve(spec, segments);
  };
  const surface = (node: Node): import("./FBXCurves").SurfaceMesh => {
    const [orderU, orderV] = pairNumbers(node, "NurbsSurfaceOrder", [4, 4]);
    const [countU, countV] = pairNumbers(node, "Dimensions", [0, 0]);
    const [stepU, stepV] = pairNumbers(node, "Step", [4, 4]);
    const points = points4(node, "NURBS surface");
    if (!Number.isInteger(countU) || !Number.isInteger(countV) || countU * countV !== points.length) throw new Error("FBX_INVALID_NURBS: surface Dimensions do not match its point count");
    const [formU, formV] = pairText(node, "Form");
    // Periodic directions wrap their first degree rows/columns, as for curves.
    let grid = points, cu = countU, cv = countV;
    const degreeU = orderU - 1, degreeV = orderV - 1;
    if (/periodic/i.test(formU)) { const rows: P4[] = []; for (let j = 0; j < cv; j++) { const row = grid.slice(j * cu, (j + 1) * cu); rows.push(...row, ...row.slice(0, degreeU)); } grid = rows; cu += degreeU; }
    if (/periodic/i.test(formV)) { grid = [...grid, ...grid.slice(0, degreeV * cu)]; cv += degreeV; }
    const extend = (knots: number[], count: number, degree: number) => {
      const out = [...knots];
      while (out.length < count + degree + 1) out.push(out[out.length - 1]! + ((out[out.length - 1]! - out[out.length - 2]!) || 1));
      return out;
    };
    const knotsU = extend(array(child(node, "KnotVectorU"), "surface U knots"), cu, degreeU), knotsV = extend(array(child(node, "KnotVectorV"), "surface V knots"), cv, degreeV);
    curves.checkNurbs(degreeU, knotsU, cu, "surface U"); curves.checkNurbs(degreeV, knotsV, cv, "surface V");
    const spec = { degreeU, degreeV, countU: cu, countV: cv, knotsU, knotsV, points: grid };
    const spansU = new Set(knotsU.slice(degreeU, cu + 1)).size - 1, spansV = new Set(knotsV.slice(degreeV, cv + 1)).size - 1;
    const su = Math.min(MAX_TESSELLATION_STEPS, Math.max(1, spansU * Math.max(1, stepU))), sv = Math.min(MAX_TESSELLATION_STEPS, Math.max(1, spansV * Math.max(1, stepV)));
    chargeElements(limit, (su + 1) * (sv + 1) * 10);
    return curves.tessellateGrid(curves.nurbsSurfaceEvaluator(spec), su, sv, propNumber(node, "FlipNormals", number(scalar(child(node, "FlipNormals"), "0"), "FlipNormals")) !== 0);
  };
  const linked = (id: string, type: string) => (incoming.get(id) ?? []).map(link => objects.get(link.child)).filter((n): n is Node => n?.name === "Geometry" && text(n.values[2]) === type);

  if (kind === "NurbsCurve") return [lineStrips([curve(geometry)])];
  if (kind === "Line") {
    const points = points4(geometry, "line", array(child(geometry, "Points"), "line").length % 3 === 0 && array(child(geometry, "Points"), "line").length % 4 !== 0 ? 3 : 4);
    const indexes = array(child(geometry, "PointsIndex"), "line index");
    const strips: Vec3[][] = []; let current: Vec3[] = [];
    const order = indexes.length ? indexes : points.map((_, i) => i);
    for (const raw of order) {
      const at = raw < 0 ? -raw - 1 : raw;
      const p = points[at]; if (!p) throw new Error("FBX_INVALID_NURBS: line index out of range");
      current.push([p[0], p[1], p[2]]);
      if (raw < 0) { strips.push(current); current = []; }
    }
    if (current.length) strips.push(current);
    return [lineStrips(strips)];
  }
  if (kind === "NurbsSurface" || kind === "Nurbs") return [triangles(surface(geometry))];
  if (kind === "TrimNurbsSurface") {
    const base = linked(identifier(geometry), "NurbsSurface")[0];
    if (!base) throw new Error(`FBX_INVALID_NURBS: trimmed surface ${name} has no NurbsSurface`);
    const mesh = surface(base);
    // Boundaries are NURBS curves in the surface's parameter space; map them to the normalized [0, 1] range.
    const boundaries = linked(identifier(geometry), "Boundary").map(boundary =>
      linked(identifier(boundary), "NurbsCurve").flatMap(c => curve(c)).map(p => [p[0], p[1]] as [number, number]));
    const knotsU = array(child(base, "KnotVectorU"), "surface U knots"), knotsV = array(child(base, "KnotVectorV"), "surface V knots");
    const [orderU, orderV] = pairNumbers(base, "NurbsSurfaceOrder", [4, 4]), [countU, countV] = pairNumbers(base, "Dimensions", [0, 0]);
    const range = (knots: number[], degree: number, count: number) => [knots[degree] ?? 0, knots[count] ?? 1] as const;
    const [ua, ub] = range(knotsU, orderU - 1, countU), [va, vb] = range(knotsV, orderV - 1, countV);
    const normalized = boundaries.map(loop => loop.map(([u, v]) => [(u - ua) / ((ub - ua) || 1), (v - va) / ((vb - va) || 1)] as [number, number]));
    return [triangles(curves.trimSurface(mesh, normalized.filter(loop => loop.length >= 3)))];
  }
  // Patch
  const types = pairText(geometry, "PatchType").map(curves.patchType);
  if (!types[0] || !types[1]) throw new Error(`FBX_INVALID_PATCH: patch ${name} has unknown PatchType ${pairText(geometry, "PatchType").join(",")}`);
  const [countU, countV] = pairNumbers(geometry, "Dimensions", [0, 0]);
  const [stepU, stepV] = pairNumbers(geometry, "Steps", [4, 4]);
  const [closedU, closedV] = pairNumbers(geometry, "Closed", [0, 0]);
  const points = points4(geometry, "patch", array(child(geometry, "Points"), "patch").length === countU * countV * 3 ? 3 : 4);
  if (countU * countV !== points.length || countU < 2 || countV < 2) throw new Error("FBX_INVALID_PATCH: patch Dimensions do not match its point count");
  const patch = curves.patchEvaluator(types[0], types[1], countU, countV, closedU !== 0, closedV !== 0, points);
  const su = Math.min(MAX_TESSELLATION_STEPS, patch.segmentsU * Math.max(1, stepU)), sv = Math.min(MAX_TESSELLATION_STEPS, patch.segmentsV * Math.max(1, stepV));
  chargeElements(limit, (su + 1) * (sv + 1) * 10);
  const mesh = curves.tessellateGrid(patch.point, su, sv);
  // Caps close a tube: a capped direction fans each end ring (the rows at the other parameter's ends) to its centroid.
  const cap = (field: string) => { const v = child(geometry, field)?.values[0]; return v !== undefined ? number(v, field) !== 0 : propNumber(geometry, field, 0) !== 0; };
  const row = su + 1;
  const gridCount = mesh.positions.length / 3, middle = [0, 1, 2].map(k => { let sum = 0; for (let i = 0; i < gridCount; i++) sum += mesh.positions[i * 3 + k]!; return sum / gridCount; });
  const fan = (ring: number[]) => {
    const centre = [0, 0, 0];
    for (const i of ring) for (let k = 0; k < 3; k++) centre[k]! += mesh.positions[i * 3 + k]! / ring.length;
    const normal = [0, 0, 0];
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]!, b = ring[(i + 1) % ring.length]!, p = (j: number, k: number) => mesh.positions[j * 3 + k]! - centre[k]!;
      normal[0]! += p(a, 1) * p(b, 2) - p(a, 2) * p(b, 1); normal[1]! += p(a, 2) * p(b, 0) - p(a, 0) * p(b, 2); normal[2]! += p(a, 0) * p(b, 1) - p(a, 1) * p(b, 0);
    }
    // Face the cap away from the middle of the patch.
    const outward = normal[0]! * (centre[0]! - middle[0]!) + normal[1]! * (centre[1]! - middle[1]!) + normal[2]! * (centre[2]! - middle[2]!) >= 0;
    const l = Math.hypot(...normal) || 1, sign = outward ? 1 : -1;
    const base = mesh.positions.length / 3, centreIndex = base + ring.length;
    for (const i of ring) { mesh.positions.push(mesh.positions[i * 3]!, mesh.positions[i * 3 + 1]!, mesh.positions[i * 3 + 2]!); mesh.normals.push(...normal.map(n => (n / l) * sign)); mesh.uvs.push(mesh.uvs[i * 2]!, mesh.uvs[i * 2 + 1]!); mesh.params.push(0, 0); }
    mesh.positions.push(...centre); mesh.normals.push(...normal.map(n => (n / l) * sign)); mesh.uvs.push(0.5, 0.5); mesh.params.push(0, 0);
    for (let i = 0; i < ring.length; i++) {
      const a = base + i, b = base + (i + 1) % ring.length;
      if (outward) mesh.indices.push(centreIndex, a, b); else mesh.indices.push(centreIndex, b, a);
    }
  };
  if (cap("VCapped")) { fan(Array.from({ length: su }, (_, i) => i)); fan(Array.from({ length: su }, (_, i) => sv * row + i)); }
  if (cap("UCapped")) { fan(Array.from({ length: sv }, (_, j) => j * row)); fan(Array.from({ length: sv }, (_, j) => j * row + su)); }
  return [triangles(mesh)];
}

function connections(nodes: readonly Node[]): Link[] {
  return children(nodes.find((node) => node.name === "Connections"), "C").map((c) => ({ child: text(c.values[1]), parent: text(c.values[2]), property: text(c.values[3]) }));
}
function colorProperty(node: Node, name: string, fallback: Vec3): Vec3 {
  const value = propVec(node, name, fallback); return value.map((n) => Math.max(0, Math.min(1, n))) as Vec3;
}
async function compile(nodes: readonly Node[], version: number, limit: Limits, resolveTexture?: FBXImportOptions["resolveTexture"]): Promise<FBXImportResult> {
  const objectNode = nodes.find((n) => n.name === "Objects");
  if (!objectNode) throw new Error("FBX_INVALID_DOCUMENT: Objects section missing");
  const objectMap = new Map<string, Node>();
  for (const object of objectNode.children) {
    const id = identifier(object); if (objectMap.has(id)) throw new Error(`FBX_DUPLICATE_ID: ${id}`); objectMap.set(id, object);
  }
  const links = connections(nodes), diagnostics: FBXDiagnostic[] = [], dependencies: string[] = [], builder = new BufferBuilder(limit);
  const incoming = new Map<string, Link[]>(), outgoing = new Map<string, Link[]>();
  for (const link of links) {
    const from = outgoing.get(link.child) ?? []; from.push(link); outgoing.set(link.child, from);
    const to = incoming.get(link.parent) ?? []; to.push(link); incoming.set(link.parent, to);
  }
  const globals = nodes.find((n) => n.name === "GlobalSettings");
  const unitInMeters = propNumber(globals, "UnitScaleFactor", 1) / 100;
  if (!Number.isFinite(unitInMeters) || unitInMeters <= 0 || unitInMeters > 1e6) throw new Error("FBX_INVALID_UNITS: UnitScaleFactor must be positive");
  const coord = propNumber(globals, "CoordAxis", 0), up = propNumber(globals, "UpAxis", 1), front = propNumber(globals, "FrontAxis", 2);
  const cs = propNumber(globals, "CoordAxisSign", 1), us = propNumber(globals, "UpAxisSign", 1), fs = propNumber(globals, "FrontAxisSign", 1);
  if (new Set([coord, up, front]).size !== 3 || [coord, up, front].some((v) => !Number.isInteger(v) || v < 0 || v > 2) || [cs, us, fs].some((v) => v !== 1 && v !== -1)) throw new Error("FBX_INVALID_AXES: invalid axis declaration");
  const rootMatrix = Array(16).fill(0) as number[]; rootMatrix[15] = 1; rootMatrix[coord * 4] = cs * unitInMeters; rootMatrix[up * 4 + 1] = us * unitInMeters; rootMatrix[front * 4 + 2] = fs * unitInMeters;
  // FBX maps CoordAxis -> +X, UpAxis -> +Y and FrontAxis -> +Z (toward the viewer), so the Maya/Blender
  // default (X, Y, +Z) is the identity and 3ds Max Z-up (X, Z, -Y) is a -90 degree X turn.
  const handedness = Math.sign([0, 1, 2].reduce((det, i) => det + rootMatrix[i]! * (rootMatrix[4 + (i + 1) % 3]! * rootMatrix[8 + (i + 2) % 3]! - rootMatrix[4 + (i + 2) % 3]! * rootMatrix[8 + (i + 1) % 3]!), 0));
  if (handedness < 0) diagnostics.push({ code: "FBX_LEFT_HANDED_AXES", message: "GlobalSettings declares a left-handed axis system; the scene is mirrored into glTF's right-handed space.", severity: "warning" });
  const models = [...objectMap.entries()].filter(([, n]) => n.name === "Model");
  if (!models.length) throw new Error("FBX_INVALID_DOCUMENT: no Model objects");
  const modelIndex = new Map(models.map(([id], i) => [id, i + 1]));
  const modelNodes: Array<Record<string, unknown>> = models.map(([id, n]) => {
    const transform = transformSampler(n)(0);
    return { name: cleanName(text(n.values[1])) || `model-${text(n.values[0])}`, ...transform, children: [] as number[] };
  });
  const parentByModel = new Map<string, string>();
  for (const link of links) if (modelIndex.has(link.child) && modelIndex.has(link.parent)) {
    if (parentByModel.has(link.child)) throw new Error("FBX_INVALID_HIERARCHY: model has multiple parents"); parentByModel.set(link.child, link.parent);
  }
  const checked = new Set<string>();
  for (const [id] of models) {
    const seen = new Set<string>(); let at: string | undefined = id;
    while (at && !checked.has(at)) { if (seen.has(at)) throw new Error("FBX_INVALID_HIERARCHY: model cycle"); seen.add(at); at = parentByModel.get(at); }
    for (const visited of seen) checked.add(visited);
  }
  const roots: number[] = [];
  for (const [id] of models) {
    const index = modelIndex.get(id)!; const parent = parentByModel.get(id);
    if (parent) (modelNodes[modelIndex.get(parent)! - 1]!.children as number[]).push(index); else roots.push(index);
  }
  const materialEntries = [...objectMap.entries()].filter(([, n]) => n.name === "Material");
  const materials = materialEntries.map(([, m]) => {
    const diffuse = colorProperty(m, "DiffuseColor", [0.8, 0.8, 0.8]), factor = Math.max(0, propNumber(m, "DiffuseFactor", 1));
    const transparency = Math.max(0, Math.min(1, propNumber(m, "TransparencyFactor", 0))); const alpha = 1 - transparency;
    const shininess = Math.max(0, propNumber(m, "Shininess", propNumber(m, "ShininessExponent", 20)));
    return { name: cleanName(text(m.values[1])), alphaMode: alpha < 0.999 ? "BLEND" : "OPAQUE", pbrMetallicRoughness: { baseColorFactor: [Math.min(1, diffuse[0] * factor), Math.min(1, diffuse[1] * factor), Math.min(1, diffuse[2] * factor), alpha], metallicFactor: 0, roughnessFactor: Math.sqrt(2 / (shininess + 2)) }, emissiveFactor: colorProperty(m, "EmissiveColor", [0, 0, 0]) } as Record<string, any>;
  });
  const materialIndex = new Map(materialEntries.map(([id], index) => [id, index]));
  const images: Record<string, unknown>[] = [], textures: Record<string, unknown>[] = [];
  const { materialUv, displacement, usesWebp } = await buildMaterialTextures({
    objectMap, links, incoming, materialEntries, materials, materialIndex, images, textures, diagnostics, dependencies, limit, resolveTexture
  });
  const { sampleScalar, sampleVector } = await import("./FBXTextures.js");
  const meshContext: MeshContext = { materialUv, displacement, sample: (image, u, v) => sampleScalar(image, u, v), sampleVector };
  const extraVertexColors: FBXExtraVertexColors[] = [];
  const meshes: Record<string, unknown>[] = [], skins: Record<string, unknown>[] = [], geometricNodes: Record<string, unknown>[] = [];
  // The scene path looks a node's geometry up by mesh name, so two models with the same name must not share one.
  const morphs = new Map<number, BlendChannel[]>();
  const meshNames = new Set<string>();
  const uniqueMeshName = (name: string): string => {
    let unique = name;
    for (let suffix = 1; meshNames.has(unique); suffix += 1) unique = `${name}_${suffix}`;
    meshNames.add(unique);
    return unique;
  };
  // A parametric surface has no authored front: which way it faces follows from its u and v directions, and FBX tools draw
  // both sides. Its triangles use a double-sided copy of the material, so a quarter cylinder is not culled from outside.
  const doubleSided = new Map<number | undefined, number>();
  const doubleSidedMaterial = (index: number | undefined): number => {
    let copy = doubleSided.get(index);
    if (copy === undefined) {
      copy = materials.push({ ...(index === undefined ? { name: "Surface", pbrMetallicRoughness: { metallicFactor: 0 } } : materials[index]), doubleSided: true }) - 1;
      doubleSided.set(index, copy);
    }
    return copy;
  };
  for (const [id, model] of models) {
    const meshLinks = (incoming.get(id) ?? []).filter((link) => objectMap.get(link.child)?.name === "Geometry" && text(objectMap.get(link.child)?.values[2]) === "Mesh");
    const curveLinks = (incoming.get(id) ?? []).filter((link) => objectMap.get(link.child)?.name === "Geometry" && CURVE_GEOMETRY.has(text(objectMap.get(link.child)?.values[2])));
    if (!meshLinks.length && !curveLinks.length) continue;
    const localMaterials = (incoming.get(id) ?? []).filter((link) => materialIndex.has(link.child)).map((link) => materialIndex.get(link.child)!);
    const primitives: Record<string, unknown>[] = []; let modelSkin: SkinData | undefined, sawUnskinned = false;
    const channels = meshLinks.flatMap(link => blendChannels(link.child, objectMap, incoming, limit));
    const shapes = channels.flatMap(channel => channel.shapes);
    for (const link of meshLinks) {
      const geometry = objectMap.get(link.child)!; const skin = skinForGeometry(link.child, objectMap, incoming, diagnostics);
      if (modelSkin && skin) throw new Error("FBX_UNSUPPORTED_SKIN: multiple skinned geometry objects on one model");
      if ((skin && sawUnskinned) || (!skin && modelSkin)) throw new Error("FBX_UNSUPPORTED_SKIN: mixed skinned and unskinned geometry on one model");
      if (!skin) sawUnskinned = true;
      const mesh = buildMesh(geometry, shapes, localMaterials, skin, builder, diagnostics, limit, meshContext);
      for (const set of mesh.colorSets) extraVertexColors.push({ mesh: meshes.length, primitive: primitives.length + set.primitive, set: set.set, name: set.name, values: set.values });
      primitives.push(...mesh.primitives); modelSkin = skin ?? modelSkin;
    }
    for (const link of curveLinks) {
      const built = await buildCurveGeometry(objectMap.get(link.child)!, objectMap, incoming, localMaterials[0], builder, diagnostics, limit);
      primitives.push(...built.map(primitive => primitive.mode === 4 ? { ...primitive, material: doubleSidedMaterial(localMaterials[0]) } : primitive));
    }
    const modelNode = modelNodes[modelIndex.get(id)! - 1]!;
    const geoTranslation = propVec(model, "GeometricTranslation", [0, 0, 0]), geoRotation = propVec(model, "GeometricRotation", [0, 0, 0]), geoScale = propVec(model, "GeometricScaling", [1, 1, 1]);
    const hasGeometricTransform = geoTranslation.some((v) => v !== 0) || geoRotation.some((v) => v !== 0) || geoScale.some((v) => v !== 1);
    let target = modelNode;
    if (hasGeometricTransform) {
      target = { name: `${cleanName(text(model.values[1]))}-geometry`, translation: geoTranslation, rotation: quaternion(geoRotation), scale: geoScale };
      (modelNode.children as number[]).push(1 + models.length + geometricNodes.length); geometricNodes.push(target);
    }
    if (channels.length) morphs.set(hasGeometricTransform ? models.length + geometricNodes.length : modelIndex.get(id)!, channels);
    target.mesh = meshes.length;
    meshes.push({ name: uniqueMeshName(cleanName(text(model.values[1]))), primitives, ...(channels.length ? {
      weights: channels.flatMap(channel => blendWeights(channel)), extras: { targetNames: shapes.map(shape => shape.name) }
    } : {}) });
    if (modelSkin) {
      const joints = modelSkin.jointModels.map((joint) => { const index = modelIndex.get(joint); if (index === undefined) throw new Error("FBX_INVALID_SKIN: missing joint model"); return index; });
      target.skin = skins.length; skins.push({ name: `${cleanName(text(model.values[1]))}-skin`, joints, inverseBindMatrices: builder.add(modelSkin.inverseBind, 16) });
    }
  }
  const extraNode = (node: Record<string, unknown>): number => { geometricNodes.push(node); return models.length + geometricNodes.length; };
  const { cameras, lights, bindings } = sceneAttributes(objectMap, modelIndex, modelNodes, outgoing, unitInMeters, diagnostics, extraNode);
  const sceneUp: Vec3 = [0, 0, 0]; sceneUp[up] = us;
  const constraints = constraintSpecs(objectMap, incoming, modelIndex, diagnostics, sceneUp, (id: string) => parentByModel.get(id));
  for (const [id, model] of models) {
    const inherit = propNumber(model, "InheritType", 1);
    if (inherit !== 1 && parentByModel.has(id)) diagnostics.push({ code: "FBX_INHERIT_TYPE", message: `Model ${cleanName(text(model.values[1]))} uses scale inheritance ${inherit === 0 ? "RrSs" : "Rrs"}; glTF composes full parent matrices (RSrs), which differs only under non-uniform parent scale.`, severity: "warning" });
  }
  const parentOf = (id: string) => parentByModel.get(id);
  if (constraints.size) {
    // Bake each constraint into the rest pose; animated sources are sampled into clips below.
    const restLocal = new Map(models.map(([id, n]) => [id, transformSampler(n)(0) as LocalTRS]));
    const rest = createPoseEvaluator(parentOf, id => restLocal.get(id)!, constraints);
    for (const id of constraints.keys()) Object.assign(modelNodes[modelIndex.get(id)! - 1]!, rest.local(id, 0));
  }
  const animations = buildAnimations(objectMap, incoming, outgoing, modelIndex, builder, diagnostics, limit, morphs, bindings, constraints, parentOf);
  const unsupportedTypes = new Set([...objectMap.values()].filter(node =>
    node.name === "Geometry" && !["Mesh", "Shape", "Boundary"].includes(text(node.values[2])) && !CURVE_GEOMETRY.has(text(node.values[2]))
  ).map(node => `Geometry:${text(node.values[2])}`));
  if (unsupportedTypes.size) diagnostics.push({ code: "FBX_UNSUPPORTED_OBJECTS", message: `Unrepresented FBX objects: ${[...unsupportedTypes].join(", ")}.`, severity: "warning" });
  const extensionsUsed = [];
  if (lights.length) extensionsUsed.push("KHR_lights_punctual");
  if (usesWebp) extensionsUsed.push("EXT_texture_webp");
  if (bindings.some(binding => binding.animated)) extensionsUsed.push("KHR_animation_pointer");
  if (materials.some((m) => m.extensions?.KHR_materials_specular)) extensionsUsed.push("KHR_materials_specular");
  const gltf: Record<string, unknown> = {
    asset: { version: "2.0", generator: "Aura3D FBX import" },
    buffers: [{ uri: `data:application/octet-stream;base64,${base64(builder.bytes())}`, byteLength: builder.bytes().byteLength }],
    bufferViews: builder.views, accessors: builder.accessors,
    nodes: [{ name: "FBX coordinate and unit conversion", matrix: rootMatrix, children: roots }, ...modelNodes, ...geometricNodes],
    ...(cameras.length ? { cameras } : {}),
    ...(extensionsUsed.length ? { extensionsUsed } : {}),
    ...(lights.length ? { extensions: { KHR_lights_punctual: { lights } } } : {}),
    scenes: [{ nodes: [0] }], scene: 0, meshes, materials, images, textures, skins, animations
  };
  return { gltf, version, unitInMeters, dependencies: [...new Set(dependencies)], diagnostics, embeddedTexturePixels: limit.texturePixels, extraVertexColors };
}

interface Binding {
  id: string;
  property: string;
  pointer: string;
  initial: number[];
  convert: (v: number) => number;
  animated?: boolean;
}
// FBX cameras look along +X with +Y up; glTF cameras look along -Z. FBX lights
// shine along -Y; glTF lights along -Z. A child node carries the fixed turn.
const CAMERA_AXIS_FIX: Quat = [0, -Math.SQRT1_2, 0, Math.SQRT1_2];
const LIGHT_AXIS_FIX: Quat = [-Math.SQRT1_2, 0, 0, Math.SQRT1_2];
function sceneAttributes(objects: Map<string, Node>, modelIndex: Map<string, number>, nodes: Record<string, unknown>[],
  outgoing: Map<string, Link[]>, unit: number, diagnostics: FBXDiagnostic[], extraNode: (node: Record<string, unknown>) => number) {
  const attach = (owner: Record<string, unknown>, suffix: string, rotation: Quat, fields: Record<string, unknown>) => {
    const index = extraNode({ name: `${String(owner.name)}-${suffix}`, rotation, ...fields });
    ((owner.children as number[] | undefined) ?? (owner.children = [])).push(index);
  };
  const cameras: Record<string, unknown>[] = [], lights: Record<string, unknown>[] = [], bindings: Binding[] = [];
  for (const [id, attr] of objects) {
    const kind = text(attr.values[2]), name = cleanName(text(attr.values[1]));
    if (attr.name !== "NodeAttribute" || (kind !== "Camera" && kind !== "Light")) continue;
    const owners = (outgoing.get(id) ?? []).flatMap(link => modelIndex.has(link.parent) ? [nodes[modelIndex.get(link.parent)! - 1]!] : []);
    if (!owners.length) {
      diagnostics.push({ code: "FBX_UNBOUND_ATTRIBUTE", message: `${kind} ${name} has no owning model.`, severity: "warning" });
      continue;
    }
    const bind = (property: string, pointer: string, fallback: number, convert: Binding["convert"]) => {
      const value = propNumber(attr, property, fallback);
      bindings.push({ id, property, pointer, initial: [value], convert });
      return convert(value);
    };
    if (kind === "Camera") {
      const type = propNumber(attr, "CameraProjectionType", 0) === 1 ? "orthographic" : "perspective";
      const path = `/cameras/${cameras.length}/${type}/`;
      const znear = bind("NearPlane", path + "znear", 0.1 / unit, v => v * unit);
      const zfar = bind("FarPlane", path + "zfar", 1000 / unit, v => v * unit);
      const aspectRatio = propNumber(attr, "AspectWidth", 1) / propNumber(attr, "AspectHeight", 1);
      if (!(aspectRatio > 0 && Number.isFinite(aspectRatio))) throw new Error("FBX_INVALID_CAMERA: invalid aspect");
      const projection: Record<string, number> = { znear, zfar };
      if (type === "perspective") {
        const aperture = propNumber(attr, "ApertureMode", 2);
        const film = propNumber(attr, "FilmHeight", 0.612) * 25.4;
        projection.aspectRatio = aspectRatio;
        projection.yfov = aperture === 3
          ? bind("FocalLength", path + "yfov", 35, v => 2 * Math.atan(film / (2 * v)))
          : bind(aperture === 0 ? "FieldOfViewY" : "FieldOfView", path + "yfov", 45,
            v => aperture === 1 ? 2 * Math.atan(Math.tan(v * Math.PI / 360) / aspectRatio) : v * Math.PI / 180);
      } else {
        projection.ymag = bind("OrthoZoom", path + "ymag", 1, v => v * unit);
        projection.xmag = bind("OrthoZoom", path + "xmag", 1, v => v * unit * aspectRatio);
      }
      for (const owner of owners) attach(owner, "camera", CAMERA_AXIS_FIX, { camera: cameras.length });
      cameras.push({ name, type, [type]: projection });
    } else {
      const type = ["point", "directional", "spot"][propNumber(attr, "LightType", 0)];
      if (!type) {
        diagnostics.push({ code: "FBX_UNSUPPORTED_LIGHT", message: `Non-punctual light ${name} is unsupported.`, severity: "warning" });
        continue;
      }
      const path = `/extensions/KHR_lights_punctual/lights/${lights.length}/`;
      const intensity = bind("Intensity", path + "intensity", 100, v => Math.max(0, v / 100));
      const color = propVec(attr, "Color", [1, 1, 1]);
      bindings.push({ id, property: "Color", pointer: path + "color", initial: color, convert: v => v });
      // InnerAngle/OuterAngle are full cone angles in degrees; glTF stores half angles in radians.
      const outer = Math.min(Math.PI / 2, Math.max(1e-4, propNumber(attr, "OuterAngle", propNumber(attr, "ConeAngle", 90)) * Math.PI / 360));
      const spot = type === "spot" ? { innerConeAngle: Math.min(outer - 1e-4, Math.max(0, propNumber(attr, "InnerAngle", 0) * Math.PI / 360)), outerConeAngle: outer } : undefined;
      const range = type !== "directional" && propNumber(attr, "EnableFarAttenuation", 0) !== 0 ? propNumber(attr, "FarAttenuationEnd", 0) * unit : 0;
      if (type !== "directional" && propNumber(attr, "DecayType", 2) !== 2) diagnostics.push({ code: "FBX_LIGHT_DECAY", message: `Light ${name} uses a non-quadratic decay; glTF punctual lights use inverse-square falloff.`, severity: "warning" });
      for (const owner of owners) attach(owner, "light", LIGHT_AXIS_FIX, { extensions: { KHR_lights_punctual: { light: lights.length } } });
      lights.push({ name, type, intensity, color, ...(spot ? { spot } : {}), ...(range > 0 ? { range } : {}) });
    }
  }
  return { cameras, lights, bindings };
}

/**
 * Read FBX `Constraint` objects. Aim, Parent ("Parent-Child"), Position,
 * Rotation and Scale constraints become specs that are baked into the
 * constrained node's rest transform and sampled animation. Other kinds (IK,
 * path, expression, relation, ...) and constraints without a constrained model
 * or source are reported with a diagnostic and leave the node unchanged.
 */
function constraintSpecs(objects: Map<string, Node>, incoming: ReadonlyMap<string, readonly Link[]>, modelIndex: ReadonlyMap<string, number>, diagnostics: FBXDiagnostic[], sceneUp: Vec3, parentOf: (id: string) => string | undefined): Map<string, FBXConstraintSpec> {
  const specs = new Map<string, FBXConstraintSpec>();
  // Character (HumanIK) support: body slots are "<Slot>Link" connections from bones; the source is another
  // Character or a ControlSetPlug (control rig) connected with an Input/Source property.
  const isRig = (objectId: string) => { const o = objects.get(objectId); return !!o && (o.name === "ControlSetPlug" || (o.name === "Constraint" && /^character$/i.test(scalar(child(o, "Type")) || text(o.values[2])))); };
  const characterSource = (characterId: string) => (incoming.get(characterId) ?? []).find(link => /^(input|source)/i.test(link.property) && isRig(link.child))?.child;
  const characterSources = new Set([...objects.keys()].map(characterSource).filter((x): x is string => !!x));
  const slotLinks = (rigId: string) => new Map((incoming.get(rigId) ?? []).filter(link => modelIndex.has(link.child) && /link$/i.test(link.property)).map(link => [link.property.replace(/link$/i, ""), link.child] as [string, string]));
  const restWorlds = new Map<string, number[]>();
  const restWorld = (modelId: string): number[] => {
    let m = restWorlds.get(modelId);
    if (!m) {
      const local = transformSampler(objects.get(modelId)!)(0);
      const parent = parentOf(modelId);
      m = multiply(parent ? restWorld(parent) : IDENTITY, trs(local.translation as Vec3, local.rotation as Quat, local.scale as Vec3));
      restWorlds.set(modelId, m);
    }
    return m;
  };
  for (const [id, node] of objects) {
    if (node.name !== "Constraint") continue;
    const name = cleanName(text(node.values[1])) || id;
    const rawType = scalar(child(node, "Type")) || text(node.values[2]);
    const kind: FBXConstraintKind | undefined = /^aim/i.test(rawType) ? "aim" : /parent/i.test(rawType) ? "parent"
      : /^position/i.test(rawType) ? "position" : /^rotation/i.test(rawType) ? "rotation" : /^scale/i.test(rawType) ? "scale" : undefined;
    if (/^character$/i.test(rawType)) {
      if (propNumber(node, "Active", 1) === 0) { diagnostics.push({ code: "FBX_CONSTRAINT_INACTIVE", message: `Character ${name} is inactive and was not applied.`, severity: "warning" }); continue; }
      const sourceId = characterSource(id);
      if (!sourceId) {
        if (!characterSources.has(id)) diagnostics.push({ code: "FBX_CHARACTER_NO_SOURCE", message: `Character ${name} has no source character or control rig in the file, so there is no motion to retarget; its bones keep their own animation.`, severity: "warning" });
        continue;
      }
      const targetSlots = slotLinks(id), sourceSlots = slotLinks(sourceId);
      const legLength = (slots: Map<string, string>) => {
        const at = (slot: string) => { const bone = slots.get(slot); return bone ? restWorld(bone) : undefined; };
        for (const side of ["Left", "Right"]) {
          const hip = at(`${side}UpLeg`), knee = at(`${side}Leg`), foot = at(`${side}Foot`);
          if (hip && knee && foot) return Math.hypot(knee[12]! - hip[12]!, knee[13]! - hip[13]!, knee[14]! - hip[14]!) + Math.hypot(foot[12]! - knee[12]!, foot[13]! - knee[13]!, foot[14]! - knee[14]!);
        }
        const hips = at("Hips"); return hips ? Math.abs(hips[13]!) : 0;
      };
      const sourceLeg = legLength(sourceSlots), targetLeg = legLength(targetSlots);
      const hipsScale = sourceLeg > 1e-9 && targetLeg > 1e-9 ? targetLeg / sourceLeg : 1;
      if (!(sourceLeg > 1e-9 && targetLeg > 1e-9)) diagnostics.push({ code: "FBX_CHARACTER_LEG_LENGTH", message: `Character ${name}: leg lengths could not be measured, so hips translation is copied unscaled.`, severity: "warning" });
      let mapped = 0;
      for (const [slot, target] of targetSlots) {
        const source = sourceSlots.get(slot);
        if (!source) continue;
        if (specs.has(target)) { diagnostics.push({ code: "FBX_CONSTRAINT_STACKED", message: `Character ${name} slot ${slot} targets a bone that already has a constraint; only the first is applied.`, severity: "warning" }); continue; }
        specs.set(target, {
          id: `${id}:${slot}`, name: `${name}.${slot}`, kind: "retarget", constrained: target, sources: [{ id: source, weight: 1 }], weight: 1,
          affectTranslation: [true, true, true], affectRotation: [true, true, true], affectScale: [false, false, false],
          offsetTranslation: [0, 0, 0], offsetRotation: [0, 0, 0, 1], aimVector: [1, 0, 0], upVector: [0, 1, 0], worldUpType: 4, worldUpVector: [0, 1, 0],
          retarget: { slot, sourceBind: restWorld(source), targetBind: restWorld(target), ...(slot === "Hips" ? { hipsScale } : {}) }
        });
        mapped++;
      }
      if (!mapped) diagnostics.push({ code: "FBX_CHARACTER_NO_SLOTS", message: `Character ${name} and its source share no mapped body slots; nothing was retargeted.`, severity: "warning" });
      continue;
    }
    if (/ik/i.test(rawType) && /chain/i.test(rawType)) {
      if (propNumber(node, "Active", 1) === 0) { diagnostics.push({ code: "FBX_CONSTRAINT_INACTIVE", message: `Constraint ${name} is inactive and was not applied.`, severity: "warning" }); continue; }
      const role = (r: RegExp) => (incoming.get(id) ?? []).find(link => modelIndex.has(link.child) && r.test(link.property))?.child;
      const first = role(/first\s*joint/i), end = role(/end\s*joint/i), effector = role(/effector/i), poleObject = role(/pole/i);
      if (!first || !end || !effector) {
        diagnostics.push({ code: "FBX_CONSTRAINT_UNBOUND", message: `IK constraint ${name} needs a first joint, an end joint and an effector; it was not applied.`, severity: "warning" });
        continue;
      }
      const chain: string[] = [];
      for (let at: string | undefined = end; at !== undefined; at = parentOf(at)) { chain.unshift(at); if (at === first) break; }
      if (chain[0] !== first || chain.length < 2) {
        diagnostics.push({ code: "FBX_CONSTRAINT_UNBOUND", message: `IK constraint ${name}: the end joint is not a descendant of the first joint; it was not applied.`, severity: "warning" });
        continue;
      }
      const taken = chain.slice(0, -1).find(joint => specs.has(joint));
      if (taken) { diagnostics.push({ code: "FBX_CONSTRAINT_STACKED", message: `IK constraint ${name} rotates a joint that already has a constraint; only the first is applied.`, severity: "warning" }); continue; }
      const solverValue = property(node, "Solver Type")?.[0] ?? property(node, "SolverType")?.[0];
      const solver: "rp" | "sc" = solverValue === undefined || Number(solverValue) === 0 || /rp|rotate/i.test(String(solverValue)) ? "rp" : "sc";
      const usePoleObject = propNumber(node, "Pole Vector Type", poleObject ? 1 : 0) === 1 && poleObject;
      const spec: FBXConstraintSpec = {
        id, name, kind: "ik", constrained: first, sources: [{ id: effector, weight: 1 }],
        weight: Math.max(0, Math.min(1, propNumber(node, "Weight", 100) / 100)),
        affectTranslation: [false, false, false], affectRotation: [true, true, true], affectScale: [false, false, false],
        offsetTranslation: [0, 0, 0], offsetRotation: [0, 0, 0, 1], aimVector: [1, 0, 0], upVector: [0, 1, 0], worldUpType: 4, worldUpVector: [0, 1, 0],
        ik: { chain, solver, poleVector: propVec(node, "Pole Vector", propVec(node, "PoleVector", [0, 1, 0])), ...(usePoleObject ? { poleObject } : {}), twist: propNumber(node, "Twist", 0) }
      };
      for (const joint of chain.slice(0, -1)) specs.set(joint, spec);
      continue;
    }
    if (!kind) {
      diagnostics.push({ code: "FBX_UNSUPPORTED_CONSTRAINT", message: `Constraint ${name} of type ${rawType || "unknown"} has no glTF or engine equivalent (${/custom/i.test(rawType) ? "a custom constraint is evaluated by plug-in code that is not in the FBX file" : "unknown constraint type"}); bake it in the authoring tool. Its effect is not represented.`, severity: "warning" });
      continue;
    }
    if (propNumber(node, "Active", 1) === 0) {
      diagnostics.push({ code: "FBX_CONSTRAINT_INACTIVE", message: `Constraint ${name} is inactive and was not applied.`, severity: "warning" });
      continue;
    }
    let constrained: string | undefined, worldUpObject: string | undefined;
    const sourceIds: string[] = [];
    for (const link of incoming.get(id) ?? []) {
      if (!modelIndex.has(link.child)) continue;
      const role = link.property.toLowerCase();
      if (role.startsWith("constrained")) constrained = link.child;
      else if (role.includes("world up")) worldUpObject = link.child;
      else if (role.includes("source") || role.includes("aim at") || role.includes("parent") || role === "") sourceIds.push(link.child);
    }
    if (!constrained || !sourceIds.length) {
      diagnostics.push({ code: "FBX_CONSTRAINT_UNBOUND", message: `Constraint ${name} (${rawType}) has no ${constrained ? "source" : "constrained"} model; it was not applied.`, severity: "warning" });
      continue;
    }
    if (specs.has(constrained)) {
      diagnostics.push({ code: "FBX_CONSTRAINT_STACKED", message: `Constraint ${name} targets a model that already has a constraint; only the first is applied.`, severity: "warning" });
      continue;
    }
    const sourceName = (sourceId: string) => cleanName(text(objects.get(sourceId)!.values[1]));
    const optionalVec = (prop: string): Vec3 | undefined => { const p = property(node, prop); return p && p.length >= 3 ? [number(p[0], prop), number(p[1], prop), number(p[2], prop)] : undefined; };
    const sources: FBXConstraintSource[] = sourceIds.map(sourceId => {
      const label = sourceName(sourceId);
      const weight = Math.max(0, propNumber(node, `${label}.Weight`, 100) / 100);
      const offsetT = optionalVec(`${label}.Offset T`), offsetR = optionalVec(`${label}.Offset R`);
      return { id: sourceId, weight, ...(offsetT || offsetR ? { offsetTranslation: offsetT ?? [0, 0, 0], offsetRotation: quaternion(offsetR ?? [0, 0, 0]) } : {}) };
    });
    const affect = (prefix: string): [boolean, boolean, boolean] => ["X", "Y", "Z"].map(axis => propNumber(node, `${prefix}${axis}`, 1) !== 0) as [boolean, boolean, boolean];
    const affectRotation = kind === "parent" ? affect("AffectRotation") : affect("Affect");
    const worldUpType = propNumber(node, "WorldUpType", 0);
    specs.set(constrained, {
      id, name, kind, constrained, sources,
      weight: Math.max(0, Math.min(1, propNumber(node, "Weight", 100) / 100)),
      affectTranslation: kind === "parent" ? affect("AffectTranslation") : affect("Affect"),
      affectRotation,
      affectScale: affect("Affect"),
      offsetTranslation: kind === "position" ? propVec(node, "Translation", [0, 0, 0]) : [0, 0, 0],
      offsetRotation: quaternion(kind === "rotation" ? propVec(node, "Rotation", [0, 0, 0]) : kind === "aim" ? optionalVec("RotationOffset") ?? propVec(node, "Rotation Offset", [0, 0, 0]) : [0, 0, 0]),
      aimVector: propVec(node, "AimVector", propVec(node, "Aim Vector", [1, 0, 0])),
      upVector: propVec(node, "UpVector", propVec(node, "Up Vector", [0, 1, 0])),
      worldUpType: Number.isInteger(worldUpType) && worldUpType >= 0 && worldUpType <= 4 ? worldUpType : 0,
      worldUpVector: propVec(node, "WorldUpVector", propVec(node, "World Up Vector", [0, 1, 0])),
      sceneUp,
      ...(worldUpObject ? { worldUpObject } : {})
    });
    if ((worldUpType === 1 || worldUpType === 2) && !worldUpObject) diagnostics.push({ code: "FBX_CONSTRAINT_UP_OBJECT_MISSING", message: `Aim constraint ${name} uses an up object that is not connected; scene up is used.`, severity: "warning" });
  }
  return specs;
}

interface Curve { times: number[]; values: number[]; flags: number[]; tangents: number[]; attributes: number[] }
interface Track { id: string; owner: string; property: string; curves: Array<Curve | undefined> }
function readCurve(curve: Node, diagnostics: FBXDiagnostic[], limit: Limits): Curve {
  const times = array(child(curve, "KeyTime"), "animation time").map(v => v / FBX_TICKS);
  const values = array(child(curve, "KeyValueFloat") ?? child(curve, "KeyValueDouble"), "animation value");
  if (!times.length || times.length !== values.length || times.some((time, i) => i > 0 && time <= times[i - 1]!)) throw new Error("FBX_INVALID_ANIMATION: keys must have matching counts and increasing times");
  const flags = array(child(curve, "KeyAttrFlags"), "animation flags");
  const tangents = array(child(curve, "KeyAttrDataFloat") ?? child(curve, "KeyAttrDataDouble"), "animation tangents");
  const counts = array(child(curve, "KeyAttrRefCount"), "animation attribute counts");
  const attributes: number[] = [];
  chargeElements(limit, times.length);
  for (const [i, count] of counts.entries()) {
    if (i >= flags.length || !Number.isInteger(count) || count <= 0 || attributes.length + count > times.length) throw new Error("FBX_INVALID_ANIMATION: invalid attribute count");
    for (let j = 0; j < count; j++) attributes.push(i);
  }
  if (counts.length && attributes.length !== times.length) throw new Error("FBX_INVALID_ANIMATION: incomplete key attributes");
  if (flags.some(flag => flag & 0x33000000)) diagnostics.push({ code: "FBX_WEIGHTED_TANGENTS", message: "Weighted or velocity tangents use unweighted Hermite slopes.", severity: "warning" });
  return { times, values, flags, tangents, attributes };
}
function attribute(curve: Curve, key: number) {
  return curve.attributes[key] ?? (curve.flags.length === 1 ? 0 : key);
}
function sample(curve: Curve | undefined, time: number, fallback: number): number {
  if (!curve?.times.length) return fallback;
  if (time <= curve.times[0]!) return curve.values[0]!;
  const last = curve.times.length - 1; if (time >= curve.times[last]!) return curve.values[last]!;
  let low = 0, high = last;
  while (high - low > 1) { const mid = (low + high) >>> 1; if (curve.times[mid]! <= time) low = mid; else high = mid; }
  const duration = curve.times[high]! - curve.times[low]!, t = (time - curve.times[low]!) / duration;
  const a = curve.values[low]!, b = curve.values[high]!;
  const index = attribute(curve, low), flag = curve.flags[index] ?? 4;
  if (flag & 2) return t > 0 && (flag & 256) ? b : a;
  if (!(flag & 8)) return a + (b - a) * t;
  const right = curve.tangents[index * 4] ?? 0, nextLeft = curve.tangents[index * 4 + 1] ?? 0;
  return a + (b - a) * t * t * (3 - 2 * t) + duration * t * (1 - t) * ((1 - t) * right - t * nextLeft);
}

// Bake the union of all contributing keys. Subdivide non-linear spans by both
// normalized segment length and elapsed time so short facial motions survive.
function timeline(tracks: Track[], bake: boolean, shift: number, limit: Limits) {
  const keys = new Map<number, number>();
  const jumps: Array<[number, number]> = [];
  let step = true;
  for (const track of tracks) for (const curve of track.curves) if (curve) {
    curve.times.forEach((time, i) => {
      const encoded = Math.fround(time + shift);
      keys.set(encoded, time);
      if (i + 1 === curve.times.length) return;
      const flag = curve.flags[attribute(curve, i)] ?? 4;
      const end = curve.times[i + 1]!, duration = end - time;
      if (Math.fround(end + shift) <= encoded) throw new Error("FBX_INVALID_ANIMATION: key times collapse at float precision");
      if (flag & 2) {
        const next = !!(flag & 256);
        if (next) step = false;
        jumps.push(next ? [encoded, 1] : [Math.fround(end + shift), -1]);
        return;
      }
      step = false;
      if (!bake && !(flag & 8)) return;
      const degrees = track.property.endsWith("Rotation") ? Math.abs(curve.values[i + 1]! - curve.values[i]!) : 0;
      const count = Math.max(16, Math.ceil(duration * 60), Math.ceil(degrees / 5));
      chargeElements(limit, count);
      for (let j = 1; j < count; j++) {
        const sampleTime = time + duration * j / count;
        const key = Math.fround(sampleTime + shift);
        if (!keys.has(key)) keys.set(key, sampleTime);
      }
    });
  }
  // glTF only allows one interpolation mode per sampler. For a stepped
  // component sharing a continuous sampler, bracket each jump one float apart.
  if (!step) {
    const value = new Float32Array(1), bits = new Uint32Array(value.buffer);
    for (const [time, direction] of jumps) {
      value[0] = time;
      bits[0] += direction;
      const adjacent = value[0];
      if (!keys.has(adjacent)) keys.set(adjacent, adjacent - shift);
    }
  }
  return { times: [...keys.values()].sort((a, b) => a - b), interpolation: step ? "STEP" : "LINEAR" };
}
function buildAnimations(objects: Map<string, Node>, incoming: ReadonlyMap<string, readonly Link[]>, outgoing: ReadonlyMap<string, readonly Link[]>,
  modelIndex: ReadonlyMap<string, number>, builder: BufferBuilder, diagnostics: FBXDiagnostic[], limit: Limits,
  morphs: Map<number, BlendChannel[]>, bindings: Binding[],
  constraints: ReadonlyMap<string, FBXConstraintSpec> = new Map(), parentOf: (id: string) => string | undefined = () => undefined): Record<string, unknown>[] {
  const tracks: Track[] = [];
  const morphIds = new Set([...morphs.values()].flatMap(channels => channels.map(channel => channel.id)));
  for (const [id, curveNode] of objects) {
    if (curveNode.name !== "AnimationCurveNode") continue;
    const curves: Track["curves"] = [];
    for (const link of incoming.get(id) ?? []) {
      const source = objects.get(link.child);
      if (source?.name !== "AnimationCurve") continue;
      const component = link.property.split("|").pop()!.toUpperCase();
      const axis = "XYZ".indexOf(component);
      const index = axis >= 0 ? axis : Math.max(0, "RGB".indexOf(component));
      if (curves[index]) throw new Error("FBX_INVALID_ANIMATION: duplicate component curve");
      curves[index] = readCurve(source, diagnostics, limit);
    }
    if (!curves.length) continue;
    for (const { parent: owner, property } of outgoing.get(id) ?? []) {
      if (objects.get(owner)?.name === "AnimationLayer") continue;
      if ((modelIndex.has(owner) && transformNames.some(name => name === property)) ||
          (morphIds.has(owner) && property === "DeformPercent") ||
          bindings.some(binding => binding.id === owner && binding.property === property)) {
        tracks.push({ id, owner, property, curves });
      } else diagnostics.push({ code: "FBX_UNSUPPORTED_ANIMATION_TARGET", message: `Animation target ${property} is not represented.`, severity: "warning" });
    }
  }
  if (!tracks.length) return [];
  const restSamplers = new Map<string, (time: number) => LocalTRS>();
  const restOf = (owner: string) => {
    let sampler = restSamplers.get(owner);
    if (!sampler) { const at0 = transformSampler(objects.get(owner)!)(0) as LocalTRS; sampler = () => at0; restSamplers.set(owner, sampler); }
    return sampler;
  };
  interface LayerSpec { name: string; weight: number; blendMode: number; mute: boolean; ids: Set<string> }
  const stackGroups: Array<{ name: string; layers: LayerSpec[] }> = [], assigned = new Set<string>();
  for (const [stackId, stack] of objects) {
    if (stack.name !== "AnimationStack") continue;
    const layers = (incoming.get(stackId) ?? []).filter((link) => objects.get(link.child)?.name === "AnimationLayer");
    const layerSpecs: LayerSpec[] = [];
    for (const layerLink of layers) {
      const layer = objects.get(layerLink.child)!;
      const ids = new Set((incoming.get(layerLink.child) ?? []).filter((link) => objects.get(link.child)?.name === "AnimationCurveNode").map((link) => link.child));
      for (const id of ids) assigned.add(id);
      layerSpecs.push({
        name: cleanName(text(layer.values[1])) || "Layer",
        weight: Math.max(0, Math.min(1, propNumber(layer, "Weight", 100) / 100)),
        blendMode: propNumber(layer, "BlendMode", 0), // 0 = Additive, 1 = Override, 2 = OverridePassthrough
        mute: propNumber(layer, "Mute", 0) !== 0,
        ids
      });
    }
    if (layerSpecs.length) stackGroups.push({ name: cleanName(text(stack.values[1])) || "FBX animation", layers: layerSpecs });
  }
  const orphanIds = tracks.filter((track) => !assigned.has(track.id)).map((track) => track.id);
  if (orphanIds.length) stackGroups.push({ name: "FBX animation", layers: [{ name: "Base", weight: 1, blendMode: 0, mute: false, ids: new Set(orphanIds) }] });
  const clips: Record<string, unknown>[] = [];
  for (const group of stackGroups) {
    const activeLayers = group.layers.filter((l) => !l.mute);
    if (!activeLayers.length) continue;
    const layerSources: Array<{ layer: LayerSpec; sources: Map<string, Map<string, Track>> }> = [];
    const allOwners = new Set<string>();
    const allSelected: Track[] = [];
    let first = 0;
    for (const layer of activeLayers) {
      const selected = tracks.filter((track) => layer.ids.has(track.id));
      if (!selected.length) continue;
      const sources = new Map<string, Map<string, Track>>();
      for (const track of selected) {
        const byProperty = sources.get(track.owner) ?? new Map<string, Track>();
        if (byProperty.has(track.property)) throw new Error("FBX_UNSUPPORTED_ANIMATION: multiple curves target one property in a layer");
        byProperty.set(track.property, track);
        sources.set(track.owner, byProperty);
        allOwners.add(track.owner);
        allSelected.push(track);
        for (const curve of track.curves) if (curve) first = Math.min(first, curve.times[0]!);
      }
      layerSources.push({ layer, sources });
    }
    if (!allSelected.length) continue;
    const shift = -first;
    const samplers: Record<string, unknown>[] = [], channels: Record<string, unknown>[] = [];
    function emit(tracksToEmit: Track[], bake: boolean, width: number, target: Record<string, unknown>, evaluate: (time: number) => number[]) {
      const { times, interpolation } = timeline(tracksToEmit, bake, shift, limit);
      const shifted = times.map(time => time + shift);
      if (shifted.some((time, i) => i > 0 && Math.fround(time) <= Math.fround(shifted[i - 1]!))) throw new Error("FBX_INVALID_ANIMATION: key times collapse at float precision");
      chargeElements(limit, times.length * width);
      const input = builder.add(shifted, 1, "float", true);
      const output = builder.add(times.flatMap(evaluate), target.path === "weights" ? 1 : width);
      samplers.push({ input, output, interpolation });
      channels.push({ sampler: samplers.length - 1, target });
    }
    const blendScalar = (baseVal: number, overlayVal: number, weight: number, blendMode: number, multiplicative = false): number => {
      if (blendMode === 1 || blendMode === 2) return baseVal * (1 - weight) + overlayVal * weight;
      return multiplicative ? baseVal * Math.pow(Math.max(1e-6, overlayVal), weight) : baseVal + overlayVal * weight;
    };
    const slerpQ = (a: Quat, b: Quat, t: number): Quat => {
      let dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
      const qb: Quat = dot < 0 ? [-b[0], -b[1], -b[2], -b[3]] : b;
      dot = Math.abs(dot);
      if (dot > 0.9995) {
        const q = [a[0] + (qb[0] - a[0]) * t, a[1] + (qb[1] - a[1]) * t, a[2] + (qb[2] - a[2]) * t, a[3] + (qb[3] - a[3]) * t] as [number, number, number, number];
        const l = Math.hypot(...q) || 1;
        return [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
      }
      const theta = Math.acos(Math.min(1, dot)), sinT = Math.sin(theta);
      const w1 = Math.sin((1 - t) * theta) / sinT, w2 = Math.sin(t * theta) / sinT;
      return [a[0] * w1 + qb[0] * w2, a[1] * w1 + qb[1] * w2, a[2] * w1 + qb[2] * w2, a[3] * w1 + qb[3] * w2];
    };
    // Per-owner local transform evaluators for this clip; the constraint pass reuses them.
    const evaluators = new Map<string, { evaluate: (t: number) => LocalTRS; tracks: Track[]; trans: Track[]; rot: Track[]; scale: Track[]; bakeTrans: boolean }>();
    for (const owner of allOwners) {
      if (!modelIndex.has(owner)) continue;
      const modelObj = objects.get(owner)!;
      const ownerLayers = layerSources.filter((ls) => ls.sources.has(owner));
      const staticPivot = ["RotationPivot", "ScalingPivot", "ScalingOffset"].some(name => propVec(modelObj, name, [0, 0, 0]).some(v => v !== 0));
      if (ownerLayers.length === 1) {
        const properties = ownerLayers[0]!.sources.get(owner)!;
        const transform = transformSampler(modelObj, properties);
        const transforms = [...properties.values()];
        const rotations = transforms.filter(track => track.property.endsWith("Rotation"));
        const pivoted = staticPivot || ["RotationPivot", "ScalingPivot", "ScalingOffset"].some(name => properties.has(name));
        const translations = pivoted ? transforms : transforms.filter(track => ["Lcl Translation", "RotationOffset"].includes(track.property));
        evaluators.set(owner, { evaluate: t => transform(t) as LocalTRS, tracks: transforms, trans: translations, rot: rotations, scale: properties.has("Lcl Scaling") ? [properties.get("Lcl Scaling")!] : [], bakeTrans: pivoted });
      } else {
        // Multi-layer composite: evaluate base layer + blend overlay layers in order
        const samplersByLayer = ownerLayers.map(({ layer, sources }) => ({
          layer,
          props: sources.get(owner)!,
          sampleTransform: transformSampler(modelObj, sources.get(owner)!)
        }));
        const allOwnerTracks = ownerLayers.flatMap(({ sources }) => [...sources.get(owner)!.values()]);
        // Pivots turn rotation and scale into translation, so a pivoted node bakes translation from every track.
        const pivoted = staticPivot || ownerLayers.some(({ sources }) => ["RotationPivot", "ScalingPivot", "ScalingOffset"].some(name => sources.get(owner)!.has(name)));
        const hasTrans = pivoted || ownerLayers.some(({ sources }) => {
          const p = sources.get(owner)!;
          return p.has("Lcl Translation") || p.has("RotationOffset");
        });
        const hasRot = allOwnerTracks.some((tr) => tr.property.endsWith("Rotation"));
        const hasScale = ownerLayers.some(({ sources }) => sources.get(owner)!.has("Lcl Scaling"));
        const evalBlended = (t: number): LocalTRS => {
          const firstLayer = samplersByLayer[0]!.sampleTransform(t);
          let trans: [number, number, number] = [...firstLayer.translation] as [number, number, number];
          let rot: Quat = [...firstLayer.rotation] as Quat;
          let scl: [number, number, number] = [...firstLayer.scale] as [number, number, number];
          for (let li = 1; li < samplersByLayer.length; li++) {
            const { layer, props, sampleTransform } = samplersByLayer[li]!;
            const next = sampleTransform(t);
            const w = layer.weight;
            if (pivoted || props.has("Lcl Translation") || props.has("RotationOffset")) {
              trans = [0, 1, 2].map((i) => blendScalar(trans[i]!, next.translation[i]!, w, layer.blendMode, false)) as [number, number, number];
            }
            if ([...props.keys()].some((k) => k.endsWith("Rotation"))) {
              rot = layer.blendMode === 1 || layer.blendMode === 2
                ? slerpQ(rot, next.rotation as Quat, w)
                : multiplyQuat(rot, slerpQ([0, 0, 0, 1], next.rotation as Quat, w));
            }
            if (props.has("Lcl Scaling")) {
              scl = [0, 1, 2].map((i) => blendScalar(scl[i]!, next.scale[i]!, w, layer.blendMode, true)) as [number, number, number];
            }
          }
          return { translation: trans, rotation: rot, scale: scl };
        };
        evaluators.set(owner, { evaluate: evalBlended, tracks: allOwnerTracks, trans: hasTrans ? allOwnerTracks : [], rot: hasRot ? allOwnerTracks : [], scale: hasScale ? allOwnerTracks : [], bakeTrans: true });
      }
    }
    // Constrained nodes whose sources, up objects or ancestors move in this clip are sampled with the constraint applied.
    const constrainedHere = new Set<string>();
    if (constraints.size) {
      const pose = createPoseEvaluator(parentOf, (id, t) => (evaluators.get(id)?.evaluate ?? restOf(id))(t), constraints);
      for (const constrained of constraints.keys()) {
        const involved = [...pose.dependencies(constrained)].flatMap(id => evaluators.get(id)?.tracks ?? []);
        if (!involved.length) continue;
        constrainedHere.add(constrained);
        const node = modelIndex.get(constrained)!;
        emit(involved, true, 3, { node, path: "translation" }, t => pose.local(constrained, t).translation);
        emit(involved, true, 4, { node, path: "rotation" }, t => pose.local(constrained, t).rotation);
        emit(involved, true, 3, { node, path: "scale" }, t => pose.local(constrained, t).scale);
      }
    }
    for (const [owner, entry] of evaluators) {
      if (constrainedHere.has(owner)) continue;
      const node = modelIndex.get(owner)!;
      const multi = layerSources.filter((ls) => ls.sources.has(owner)).length > 1;
      if (entry.trans.length) emit(entry.trans, entry.bakeTrans, 3, { node, path: "translation" }, t => entry.evaluate(t).translation);
      if (entry.rot.length) emit(entry.rot, true, 4, { node, path: "rotation" }, t => entry.evaluate(t).rotation);
      if (entry.scale.length) emit(entry.scale, multi, 3, { node, path: "scale" }, t => entry.evaluate(t).scale);
    }
    for (const [node, targets] of morphs) {
      const active = layerSources.flatMap(({ sources }) => targets.flatMap(channel => sources.get(channel.id)?.get("DeformPercent") ?? []));
      if (!active.length) continue;
      const width = targets.reduce((n, channel) => n + channel.shapes.length, 0);
      emit(active, targets.some(channel => channel.shapes.length > 1) || layerSources.length > 1, width, { node, path: "weights" }, t => targets.flatMap(channel => {
        let percent = channel.initial;
        let initialized = false;
        for (const { layer, sources } of layerSources) {
          const curve = sources.get(channel.id)?.get("DeformPercent")?.curves[0];
          if (!curve) continue;
          const v = sample(curve, t, channel.initial);
          if (!initialized) { percent = v; initialized = true; }
          else percent = blendScalar(percent, v, layer.weight, layer.blendMode, false);
        }
        return blendWeights(channel, percent);
      }));
    }
    for (const binding of bindings) {
      const layerHits = layerSources.filter(({ sources }) => sources.get(binding.id)?.has(binding.property));
      if (!layerHits.length) continue;
      binding.animated = true;
      const bindingTracks = layerHits.map(({ sources }) => sources.get(binding.id)!.get(binding.property)!);
      const target = { path: "pointer", extensions: { KHR_animation_pointer: { pointer: binding.pointer } } };
      emit(bindingTracks, binding.pointer.endsWith("/yfov") || layerHits.length > 1, binding.initial.length, target,
        t => binding.initial.map((v, i) => {
          let raw = sample(bindingTracks[0]!.curves[i], t, v);
          for (let li = 1; li < layerHits.length; li++) {
            const { layer } = layerHits[li]!;
            const nextVal = sample(bindingTracks[li]!.curves[i], t, v);
            raw = blendScalar(raw, nextVal, layer.weight, layer.blendMode, false);
          }
          return binding.convert(raw);
        }));
    }
    if (shift) diagnostics.push({ code: "FBX_ANIMATION_TIME_SHIFT", message: `Negative animation time was shifted by ${shift} seconds.`, severity: "warning" });
    clips.push({ name: group.name, samplers, channels });
  }
  return clips;
}

/**
 * Parse FBX 7.x ASCII or binary into a glTF 2.0 document plus loss diagnostics. See {@link FBXImportOptions}
 * for what is converted and what is reported. Throws `FBX_*` errors for malformed input, exceeded limits and
 * constraint cycles (`FBX_CONSTRAINT_CYCLE`).
 */
export async function parseFBX(input: string | Uint8Array | ArrayBuffer, options: FBXImportOptions = {}): Promise<FBXImportResult> {
  const limit = limits(options);
  throwIfAborted(limit.signal);
  if (typeof input === "string" && input.length > limit.maxBytes) throw new Error("FBX_LIMIT_BYTES: source exceeds limit");
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.byteLength > limit.maxBytes) throw new Error("FBX_LIMIT_BYTES: source exceeds limit");
  const magic = String.fromCharCode(...bytes.subarray(0, BINARY_MAGIC.length));
  let nodes: Node[], version: number;
  if (magic === BINARY_MAGIC) { const parsed = await parseBinary(bytes, limit); nodes = parsed.nodes; version = parsed.version; }
  else {
    if (magic.startsWith("Kaydara FBX Binary")) throw new Error("FBX_BINARY_TRUNCATED: incomplete or invalid header");
    let source: string;
    try { source = typeof input === "string" ? input : new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
    catch (error) { throw new Error("FBX_INVALID_ENCODING: expected UTF-8 ASCII FBX", { cause: error }); }
    if (source.includes("\0")) throw new Error("FBX_UNSUPPORTED_BINARY: unrecognized binary header");
    nodes = parseAscii(source, limit);
    const header = nodes.find((node) => node.name === "FBXHeaderExtension");
    version = number(child(header, "FBXVersion")?.values[0], "FBXVersion");
    if (!Number.isInteger(version) || version < 7000 || version >= 8000) throw new Error(`FBX_UNSUPPORTED_VERSION: ${version}`);
  }
  throwIfAborted(limit.signal);
  return compile(nodes, version, limit, options.resolveTexture);
}

/**
 * FBX asset loader. `model(assets.x)` with `format: "fbx"` or an `.fbx` URL uses it through the built-in format
 * registry with no registration; register it with an AssetManager or FormatRegistry to use it directly. The
 * result is a glTF asset (see {@link parseFBX}) whose `fbx.diagnostics` lists every reported conversion loss.
 */
export class FBXLoader implements AssetLoader<FBXAsset> {
  readonly type = "fbx";
  private readonly gltfLoader: GLTFLoader;
  private readonly inner = new WeakMap<FBXAsset, GLTFAsset>();
  constructor(private readonly options: FBXImportOptions = {}, gltfLoader = new GLTFLoader()) { this.gltfLoader = gltfLoader; }
  canLoad(request: AssetLoadRequest): boolean { return request.type === "fbx" || /\.fbx(?:[?#]|$)/i.test(request.url); }
  async load(request: AssetLoadRequest, context: LoadContext): Promise<FBXAsset> {
    const alreadyScoped = context.dependencyChain.at(-1) === request.url;
    const documentUrl = alreadyScoped ? request.url : context.resolve(request.url);
    const scope = alreadyScoped ? context : context.child(request.url, undefined, request);
    scope.throwIfAborted(documentUrl); const maximum = limits(this.options).maxBytes;
    const signal = new LoadContext({ signal: scope.signalFor(request.signal) }).signalFor(this.options.signal);
    const sourceOptions = mergeAssetRequestOptions(scope.requestOptionsFor(documentUrl), request);
    const maximumBytes = Math.min(maximum, sourceOptions.maxBytes ?? maximum);
    const source = await fetchBytes(documentUrl, signal, ({ loaded, total }) => {
      if (loaded > maximum || (total !== undefined && total > maximum)) throw new Error("FBX_LIMIT_BYTES: source exceeds limit");
      request.onProgress?.({ url: documentUrl, phase: "document", loadedBytes: loaded, ...(total !== undefined ? { totalBytes: total } : {}) });
    }, { ...sourceOptions, maxBytes: maximumBytes });
    scope.throwIfAborted(documentUrl);
    let remaining = maximumBytes - source.byteLength;
    const extensions: Record<string, RegExp> = { png: /^\x89PNG/, jpeg: /^\xff\xd8/, webp: /^RIFF....WEBP/s, gif: /^GIF8[79]a/, bmp: /^BM/, tiff: /^(?:II\*\0|MM\0\*)/, dds: /^DDS /, psd: /^8BPS/ };
    const resolveTexture = async (path: string): Promise<Uint8Array> => {
      if (/^(?:data|blob):/i.test(documentUrl)) throw new Error("FBX_DEPENDENCY_BASE_MISSING: external textures require a document URL");
      if (remaining <= 0) throw new Error("FBX_LIMIT_BYTES: source and dependencies exceed limit");
      const resolved = scope.resolve(path), policy = scope.requestOptionsFor(path);
      const imageBytes = new Uint8Array(await fetchBytes(resolved, signal, ({ loaded, total }) => {
        request.onProgress?.({ url: resolved, phase: "buffer", loadedBytes: loaded, ...(total !== undefined ? { totalBytes: total } : {}) });
      }, { ...policy, maxBytes: Math.min(remaining, policy.maxBytes ?? remaining) }));
      remaining -= imageBytes.byteLength;
      const ext = (/\.([a-z0-9]+)(?:[?#]|$)/i.exec(path)?.[1] ?? "").toLowerCase();
      const family = ext === "jpg" ? "jpeg" : ext === "tif" ? "tiff" : ext;
      const head = String.fromCharCode(...imageBytes.subarray(0, 12));
      const pattern = extensions[family];
      // TGA has no signature; every other extension must match the file's magic bytes.
      if (pattern ? !pattern.test(head) : family !== "tga") throw new Error("FBX_INVALID_TEXTURE: file extension and image type do not match");
      return imageBytes;
    };
    const result = await parseFBX(source, { ...this.options, signal, resolveTexture });
    const gltf = `data:model/gltf+json,${encodeURIComponent(JSON.stringify(result.gltf))}`;
    // The derived glTF is built only from already verified FBX and dependency bytes;
    // its synthetic data URI must not inherit the FBX document digest.
    const inner = await this.gltfLoader.load({ url: gltf, type: "gltf", signal }, new LoadContext({ signal }));
    if (signal?.aborted) { this.gltfLoader.dispose(inner); throwIfAborted(signal); }
    const metadata = { version: result.version, unitInMeters: result.unitInMeters, dependencies: result.dependencies, diagnostics: result.diagnostics, embeddedTexturePixels: result.embeddedTexturePixels, extraVertexColors: result.extraVertexColors };
    // Colour sets after the first become a_color<n> custom vertex attributes for custom materials.
    // Phong reflection maps travel as material extras; the runtime binds them as u_reflectionMapTexture.
    // A reflection colour without a map travels the same way and binds as u_reflectionColor (parity.sceneReflection).
    const gltfMaterials = (result.gltf.materials ?? []) as Array<{ extras?: { aura3dReflection?: { index: number }; aura3dReflectionColor?: [number, number, number] } }>;
    const gltfTextures = (result.gltf.textures ?? []) as Array<{ source: number }>;
    const materials = gltfMaterials.some(m => m.extras?.aura3dReflection || m.extras?.aura3dReflectionColor) ? inner.materials.map((material, i) => {
      const reflection = gltfMaterials[i]?.extras?.aura3dReflection;
      const color = gltfMaterials[i]?.extras?.aura3dReflectionColor;
      return reflection ? { ...material, reflectionTexture: { texture: reflection.index, image: gltfTextures[reflection.index]!.source, texCoord: 0 } }
        : color ? { ...material, reflectionColor: [color[0], color[1], color[2]] as const } : material;
    }) : inner.materials;
    const extraVertexColors = result.extraVertexColors ?? [];
    const meshes = extraVertexColors.length ? inner.meshes.map(mesh => {
      const sets = extraVertexColors.filter(set => set.mesh === mesh.sourceMeshIndex && set.primitive === mesh.primitiveIndex);
      if (!sets.length) return mesh;
      return { ...mesh, customAttributes: { ...(mesh.customAttributes ?? {}), ...Object.fromEntries(sets.map(set => [`a_color${set.set}`, { components: 4 as const, values: set.values }])) } };
    }) : inner.meshes;
    const loaderDiagnostics = {
      ...inner.loaderDiagnostics,
      features: [...new Set([...inner.loaderDiagnostics.features, "fbx", "fbx-native-import"])].sort(),
      unsupportedFeatures: [...inner.loaderDiagnostics.unsupportedFeatures, ...metadata.diagnostics.map((item) => `${item.code}: ${item.message}`)]
    };
    const output: FBXAsset = {
      url: documentUrl,
      gltfAssetId: inner.gltfAssetId,
      nodeIndexForTrack: inner.nodeIndexForTrack,
      animationPointerForTrack: inner.animationPointerForTrack,
      sceneIncludesTrackTarget: inner.sceneIncludesTrackTarget,
      skinBindingForNode: inner.skinBindingForNode,
      get disposed() { return inner.disposed; },
      loaderDiagnostics,
      images: inner.images, textures: inner.textures, materials, materialVariants: inner.materialVariants,
      scenes: inner.scenes, defaultScene: inner.defaultScene, meshes, cameras: inner.cameras, lights: inner.lights,
      skins: inner.skins, animations: inner.animations, createScene: (options) => inner.createScene(options),
      toJSON: () => ({ ...inner.toJSON(), url: documentUrl, loaderDiagnostics }), fbx: metadata
    };
    this.inner.set(output, inner); return output;
  }
  dispose(asset: FBXAsset): void { this.gltfLoader.dispose(this.inner.get(asset) ?? asset); }
}
