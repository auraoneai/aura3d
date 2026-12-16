import { LDrawPalette, type LDrawColor } from "./LDrawPalette";
import { asNode, asNums, elevationGrid, extrusion, indexedFaces, indexedLines, pointSet, vrmlPrimitive, type VrNode } from "./VrmlGeometry";
import { legacyMaterials, embedLegacyTextures, type LegacyMap, type LegacyMaterial as Material } from "./LegacyTextureMaps";
import { parseBoundedXml, type XmlNode } from "./BoundedXml";
/* Format references used for this independent implementation:
 * ISO/ASTM 52915 (AMF): https://www.iso.org/standard/74640.html
 * Autodesk 3D Studio format, revision 0.91: https://paulbourke.net/dataformats/3ds/
 * ISO/IEC 14772-1 (VRML97): https://www.web3d.org/documents/specifications/14772/V2.0/part1/nodesRef.html
 * LDraw file and MPD: https://www.ldraw.org/article/218.html and https://www.ldraw.org/article/47.html
 * Google KML/KMZ models: https://developers.google.com/kml/documentation/models
 */
import { mergeAssetRequestOptions, type AssetLoadRequest, type AssetLoader } from "../AssetLoader";
import { GLTFLoader, type GLTFAsset } from "../GLTFLoader";
import { LoadContext } from "../LoadContext";
import { fetchBytes } from "../LoaderFetch";
import { ColladaLoader } from "./ColladaLoader";
import { read3MFPackageEntries, type Model3MFArchiveLimits } from "./Model3MFLoader";

/** These importers are explicitly registered. Limits include generated data and
 * referenced documents, not just the root file. No external library is fetched. */
export interface LegacySceneOptions extends Model3MFArchiveLimits {
  readonly maxFileBytes?: number;
  readonly maxVertices?: number;
  readonly maxTriangles?: number;
  readonly maxNodes?: number;
  readonly maxDepth?: number;
  readonly maxDependencies?: number;
  readonly maxDependencyBytes?: number;
}
type LDrawPoint = readonly [number, number, number];
interface LDrawSource {
  readonly subfile: string;
  readonly instance: number;
}
interface LDrawSurface extends LDrawSource {
  readonly colorCode: string;
  readonly rgba: LDrawColor["rgba"];
  readonly doubleSided: boolean;
  /** Merged index range. Surface order also matches glTF mesh order. */
  readonly start: number;
  readonly count: number;
}
interface ResolvedLDrawEdge extends Omit<LDrawEdge, "subfile" | "instance" | "rgba">, LDrawSource {
  readonly rgba: LDrawColor["rgba"];
}
export interface LDrawEdge {
  readonly colorCode: string;
  readonly points: readonly [LDrawPoint, LDrawPoint];
  readonly controls?: readonly [LDrawPoint, LDrawPoint];
  readonly subfile?: string;
  readonly instance?: number;
  readonly rgba?: LDrawColor["rgba"];
}
export interface LegacySceneImport {
  readonly surfaces?: readonly LDrawSurface[];
  /** Pass each edge to lines.conditional when controls exist, otherwise lines.segments. */
  readonly edges?: readonly LDrawEdge[];
  readonly format: "amf" | "3ds" | "vrml" | "ldraw";
  readonly gltf: Readonly<Record<string, unknown>>;
  readonly diagnostics: readonly string[];
  readonly dependencies: readonly string[];
}
export interface LoadedLegacySceneAsset extends GLTFAsset {
  readonly legacyScene: { readonly surfaces?: readonly LDrawSurface[]; readonly edges?: readonly LDrawEdge[]; readonly format: string; readonly diagnostics: readonly string[]; readonly dependencies: readonly string[] };
}

const DEFAULTS = { maxFileBytes: 32 * 1024 * 1024, maxVertices: 250_000, maxTriangles: 250_000,
  maxNodes: 20_000, maxDepth: 64, maxDependencies: 128, maxDependencyBytes: 32 * 1024 * 1024 };
function limits(options: LegacySceneOptions) {
  const out = { ...DEFAULTS, ...Object.fromEntries(Object.keys(DEFAULTS).map((key) => [key, options[key as keyof typeof DEFAULTS] ?? DEFAULTS[key as keyof typeof DEFAULTS]])) };
  for (const [key, value] of Object.entries(out)) {
    if (!Number.isSafeInteger(value) || value < 1 || value > DEFAULTS[key as keyof typeof DEFAULTS]) throw new RangeError(`LEGACY_LIMIT: ${key} exceeds the supported bound`);
  }
  return out;
}
function checkAbort(signal?: AbortSignal): void { if (signal?.aborted) throw signal.reason ?? new DOMException("Legacy asset import aborted", "AbortError"); }
function inputBytes(input: string | ArrayBuffer | Uint8Array, max: number): Uint8Array {
  if (typeof input === "string" && input.length > max) throw new RangeError("LEGACY_FILE_LIMIT: document too large");
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length > max) throw new RangeError("LEGACY_FILE_LIMIT: document too large");
  return bytes;
}
function utf8(bytes: Uint8Array): string { try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes).replace(/^\uFEFF/, ""); } catch { throw new Error("LEGACY_UTF8: invalid UTF-8"); } }
function num(value: string | number | undefined, label: string): number {
  if (value === undefined || value === "" || !Number.isFinite(Number(value)) || !Number.isFinite(Math.fround(Number(value)))) throw new Error(`LEGACY_NUMBER: invalid ${label}`);
  return Number(value);
}
function uint(value: string | number | undefined, label: string): number {
  const n = num(value, label); if (!Number.isSafeInteger(n) || n < 0) throw new Error(`LEGACY_INDEX: invalid ${label}`); return n;
}
function base64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary);
}

function xml(input: string, options: LegacySceneOptions): XmlNode {
  const { maxNodes, maxDepth } = limits(options);
  return parseBoundedXml(input, { maxNodes: maxNodes * 32, maxDepth }, () => checkAbort(options.signal));
}
function local(node: XmlNode): string { return node.name.slice(node.name.lastIndexOf(":") + 1); }
function children(node: XmlNode | undefined, name: string): XmlNode[] { return node?.children.filter((child) => local(child) === name) ?? []; }
function child(node: XmlNode | undefined, name: string): XmlNode | undefined { return children(node, name)[0]; }
function required(node: XmlNode | undefined, name: string): XmlNode { const result = child(node, name); if (!result) throw new Error(`LEGACY_XML: missing ${name}`); return result; }
function value(node: XmlNode | undefined, name: string): string { return required(node, name).text.trim(); }
function all(node: XmlNode, name: string): XmlNode[] { const out: XmlNode[] = [], pending = [node]; while (pending.length) { const next = pending.pop()!; if (local(next) === name) out.push(next); for(const entry of next.children) pending.push(entry); } return out; }

interface Mesh { name: string; positions: number[]; indices: number[]; normals?: number[]; texcoords?: number[]; colors?: number[]; material?: number; mode?: 0 | 1 | 4 }
interface SceneNode { name?: string; mesh?: number; matrix?: number[]; translation?: number[]; rotation?: number[]; scale?: number[]; children?: number[] }
class SceneBuilder {
  meshes: Mesh[] = []; nodes: SceneNode[] = []; roots: number[] = []; materials: Material[] = []; diagnostics = new Set<string>(); dependencies = new Set<string>();
  vertices = 0; triangles = 0; readonly bounds: ReturnType<typeof limits>;
  constructor(readonly format: LegacySceneImport["format"], readonly options: LegacySceneOptions) { this.bounds = limits(options); }
  addMesh(mesh: Mesh): number {
    const mode = mesh.mode ?? 4;
    const divisor = mode === 0 ? 1 : mode === 1 ? 2 : 3;
    this.vertices += mesh.positions.length / 3;
    if (mode === 4) this.triangles += mesh.indices.length / 3;
    if (this.vertices > this.bounds.maxVertices || this.triangles > this.bounds.maxTriangles) throw new RangeError("LEGACY_GEOMETRY_LIMIT: too many vertices or triangles");
    if (!mesh.positions.length || mesh.positions.length % 3 || !mesh.indices.length || mesh.indices.length % divisor || mesh.positions.some((n) => !Number.isFinite(n) || !Number.isFinite(Math.fround(n))) || mesh.indices.some((n) => !Number.isInteger(n) || n < 0 || n >= mesh.positions.length / 3)) throw new Error("LEGACY_GEOMETRY: invalid mesh");
    this.meshes.push(mesh); return this.meshes.length - 1;
  }
  addNode(node: SceneNode, root = true): number { if (this.nodes.length >= this.bounds.maxNodes) throw new RangeError("LEGACY_NODE_LIMIT: too many nodes"); this.nodes.push(node); const index = this.nodes.length - 1; if (root) this.roots.push(index); return index; }
  result(): LegacySceneImport {
    if (!this.meshes.length) throw new Error(`${this.format.toUpperCase()}_GEOMETRY: no supported triangles`);
    const bytes: number[] = [], views: object[] = [], accessors: object[] = [];
    const append = (data: number[], kind: "VEC3" | "VEC2" | "SCALAR", integer = false): number => {
      while (bytes.length % 4) bytes.push(0);
      const array = new ArrayBuffer(data.length * 4), view = new DataView(array);
      data.forEach((n, i) => integer ? view.setUint32(i * 4, n, true) : view.setFloat32(i * 4, n, true));
      const index = views.length; views.push({ buffer: 0, byteOffset: bytes.length, byteLength: array.byteLength }); for (const byte of new Uint8Array(array)) bytes.push(byte);
      const width = kind === "VEC3" ? 3 : kind === "VEC2" ? 2 : 1;
      const extrema = kind === "VEC3" && !integer ? { min: [0,1,2].map((a) => data.reduce((m, n, i) => i % 3 === a ? Math.min(m, n) : m, Infinity)), max: [0,1,2].map((a) => data.reduce((m, n, i) => i % 3 === a ? Math.max(m, n) : m, -Infinity)) } : {};
      accessors.push({ bufferView: index, componentType: integer ? 5125 : 5126, count: data.length / width, type: kind, ...extrema }); return accessors.length - 1;
    };
    const meshes = this.meshes.map((mesh) => {
      const attributes: Record<string, number> = { POSITION: append(mesh.positions, "VEC3") };
      if (mesh.normals) attributes.NORMAL = append(mesh.normals, "VEC3");
      if (mesh.colors) attributes.COLOR_0 = append(mesh.colors, "VEC3");
      if (mesh.texcoords) attributes.TEXCOORD_0 = append(mesh.texcoords, "VEC2");
      return { name: mesh.name, primitives: [{ attributes, ...(mesh.mode !== undefined && mesh.mode !== 4 ? { mode: mesh.mode } : {}), indices: append(mesh.indices, "SCALAR", true), ...(mesh.material === undefined ? {} : { material: mesh.material }) }] };
    });
    const data = Uint8Array.from(bytes);
    const converted = legacyMaterials(this.materials, this.dependencies, this.bounds.maxDependencies);
    return { format: this.format, diagnostics: [...this.diagnostics], dependencies: [...this.dependencies], gltf: {
      asset: { version: "2.0", generator: "Aura3D legacy import" }, buffers: [{ byteLength: data.length, uri: `data:application/octet-stream;base64,${base64(data)}` }],
      bufferViews: views, accessors, meshes, nodes: this.nodes, scenes: [{ nodes: this.roots }], scene: 0,
      ...converted
    } };
  }
}

// For sparse normal data, fill only missing vertices from this volume's
// area-weighted face normals. Never smooth across a material boundary.
function amfNormals(positions: number[], indices: number[], authored: number[]): number[] {
  const result = authored.slice();
  for (let i = 0; i < indices.length; i += 3) {
    const a = 3 * indices[i]!, b = 3 * indices[i+1]!, c = 3 * indices[i+2]!;
    const x = positions[b]! - positions[a]!, y = positions[b+1]! - positions[a+1]!, z = positions[b+2]! - positions[a+2]!;
    const u = positions[c]! - positions[a]!, v = positions[c+1]! - positions[a+1]!, w = positions[c+2]! - positions[a+2]!;
    for (const offset of [a,b,c]) {
      if (authored[offset] || authored[offset+1] || authored[offset+2]) continue;
      result[offset]! += y*w-z*v;
      result[offset+1]! += z*u-x*w;
      result[offset+2]! += x*v-y*u;
    }
  }
  for (let i = 0; i < result.length; i += 3) {
    const length = Math.hypot(result[i]!, result[i+1]!, result[i+2]!);
    if (!length) result[i+1] = 1; // unused vertex
    else for (let j = i; j < i+3; j++) result[j]! /= length;
  }
  return result;
}

function crc32Bytes(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    c ^= data[i]!;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function encodeUncompressedPng(width: number, height: number, rgba: Uint8Array): Uint8Array {
  const stride = width * 4 + 1;
  const raw = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0;
    raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * stride + 1);
  }
  // Stored DEFLATE blocks wrapped in a zlib stream
  const maxBlock = 65535;
  const blockCount = Math.max(1, Math.ceil(raw.length / maxBlock));
  const zlib = new Uint8Array(2 + raw.length + blockCount * 5 + 4);
  zlib[0] = 0x78; zlib[1] = 0x01;
  let zp = 2;
  for (let offset = 0; offset < raw.length || offset === 0; offset += maxBlock) {
    const len = Math.min(maxBlock, raw.length - offset);
    const last = offset + len >= raw.length ? 1 : 0;
    zlib[zp++] = last;
    zlib[zp++] = len & 0xff; zlib[zp++] = (len >>> 8) & 0xff;
    const nlen = (~len) & 0xffff;
    zlib[zp++] = nlen & 0xff; zlib[zp++] = (nlen >>> 8) & 0xff;
    zlib.set(raw.subarray(offset, offset + len), zp);
    zp += len;
    if (last) break;
  }
  let s1 = 1, s2 = 0;
  for (let i = 0; i < raw.length; i++) { s1 = (s1 + raw[i]!) % 65521; s2 = (s2 + s1) % 65521; }
  const adler = ((s2 << 16) | s1) >>> 0;
  zlib[zp++] = (adler >>> 24) & 0xff; zlib[zp++] = (adler >>> 16) & 0xff; zlib[zp++] = (adler >>> 8) & 0xff; zlib[zp++] = adler & 0xff;

  const chunk = (type: string, body: Uint8Array): Uint8Array => {
    const out = new Uint8Array(12 + body.length);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, body.length, false);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(body, 8);
    dv.setUint32(8 + body.length, crc32Bytes(out.subarray(4, 8 + body.length)), false);
    return out;
  };
  const ihdr = new Uint8Array(13);
  const idv = new DataView(ihdr.buffer);
  idv.setUint32(0, width, false); idv.setUint32(4, height, false);
  ihdr[8] = 8; ihdr[9] = 6;
  const sig = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const c1 = chunk("IHDR", ihdr), c2 = chunk("IDAT", zlib.subarray(0, zp)), c3 = chunk("IEND", new Uint8Array(0));
  const png = new Uint8Array(sig.length + c1.length + c2.length + c3.length);
  png.set(sig, 0); png.set(c1, sig.length); png.set(c2, sig.length + c1.length); png.set(c3, sig.length + c1.length + c2.length);
  return png;
}

function mulMat4(a: readonly number[], b: readonly number[]): number[] {
  const out = new Array<number>(16).fill(0);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      for (let k = 0; k < 4; k++) out[c * 4 + r]! += a[k * 4 + r]! * b[c * 4 + k]!;
    }
  }
  return out;
}

function axisAngleMat4(axis: readonly number[], angle: number): number[] {
  const len = Math.hypot(axis[0]!, axis[1]!, axis[2]!);
  if (!len || Math.abs(angle) < 1e-12) return [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1];
  const x = axis[0]! / len, y = axis[1]! / len, z = axis[2]! / len;
  const c = Math.cos(angle), s = Math.sin(angle), t = 1 - c;
  return [
    x*x*t + c, y*x*t + z*s, z*x*t - y*s, 0,
    x*y*t - z*s, y*y*t + c, z*y*t + x*s, 0,
    x*z*t + y*s, y*z*t - x*s, z*z*t + c, 0,
    0, 0, 0, 1
  ];
}

function translateMat4(x: number, y: number, z: number): number[] {
  return [1,0,0,0, 0,1,0,0, 0,0,1,0, x,y,z,1];
}

function scaleMat4(x: number, y: number, z: number): number[] {
  return [x,0,0,0, 0,y,0,0, 0,0,z,0, 0,0,0,1];
}

/** ISO/ASTM 52915: plain XML or a ZIP containing one AMF document. Mesh
 * coordinates are converted from the declared unit and Z-up into metres/Y-up.
 * Supports authored normals, vertex/triangle colours, `<texture>`/`<texmap>`, and `<constellation>` instances. */
export async function parseAMF(input: string | ArrayBuffer | Uint8Array, options: LegacySceneOptions = {}): Promise<LegacySceneImport> {
  const bound = limits(options); checkAbort(options.signal); let bytes = inputBytes(input, bound.maxFileBytes);
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    const entries = await read3MFPackageEntries(bytes, { ...options, maxArchiveBytes: Math.min(options.maxArchiveBytes ?? bound.maxFileBytes, bound.maxFileBytes), maxEntryBytes: Math.min(options.maxEntryBytes ?? bound.maxFileBytes, bound.maxFileBytes), maxExpandedBytes: Math.min(options.maxExpandedBytes ?? bound.maxDependencyBytes, bound.maxDependencyBytes), maxEntries: Math.min(options.maxEntries ?? 2048, 2048), maxCompressionRatio: Math.min(options.maxCompressionRatio ?? 1000, 1000) });
    const candidates = [...entries].filter(([name]) => /\.amf$/i.test(name));
    if (candidates.length !== 1) throw new Error("AMF_ARCHIVE: expected exactly one AMF document");
    bytes = candidates[0]![1];
    if (bytes.length > bound.maxFileBytes) throw new RangeError("AMF_FILE_LIMIT: document too large");
  }
  const root = xml(utf8(bytes), options); if (local(root) !== "amf") throw new Error("AMF_HEADER: expected amf root");
  if (root.attrs.version && !/^1(?:\.[012])?$/.test(root.attrs.version)) throw new Error("AMF_UNSUPPORTED_VERSION: unsupported format version");
  const units: Record<string, number> = { millimeter: .001, meter: 1, micron: .000001, inch: .0254, feet: .3048 };
  const unit = root.attrs.unit ?? "millimeter"; const scale = units[unit]; if (!scale) throw new Error(`AMF_UNSUPPORTED_UNIT: ${unit}`);
  const scene = new SceneBuilder("amf", options);
  if (all(root, "metadata").length) scene.diagnostics.add("AMF_UNSUPPORTED_METADATA");

  // Parse <texture> elements (grayscale byte planes, base64-encoded).
  interface AmfTexture { width: number; height: number; tiled: boolean; bytes: Uint8Array }
  const amfTextures = new Map<string, AmfTexture>();
  for (const tex of children(root, "texture")) {
    const id = tex.attrs.id;
    const w = uint(tex.attrs.width, "texture width"), h = uint(tex.attrs.height, "texture height");
    const depth = tex.attrs.depth ? uint(tex.attrs.depth, "texture depth") : 1;
    if (!id || amfTextures.has(id) || w < 1 || h < 1 || depth < 1 || w * h > 4_194_304) throw new Error("AMF_TEXTURE: invalid texture definition");
    const rawStr = atob(tex.text.replace(/\s+/g, ""));
    const decoded = new Uint8Array(rawStr.length);
    for (let i = 0; i < rawStr.length; i++) decoded[i] = rawStr.charCodeAt(i);
    if (decoded.length < w * h) throw new Error("AMF_TEXTURE: truncated texture payload");
    amfTextures.set(id, { width: w, height: h, tiled: /^true$/i.test(tex.attrs.tiled ?? "false"), bytes: decoded.subarray(0, w * h) });
  }
  const texmapCache = new Map<string, string>();
  const resolveTexmapUri = (rId?: string, gId?: string, bId?: string, aId?: string): string | undefined => {
    const key = [rId ?? "", gId ?? "", bId ?? "", aId ?? ""].join("|");
    if (!rId && !gId && !bId && !aId) return undefined;
    const existing = texmapCache.get(key);
    if (existing) return existing;
    const ref = [rId, gId, bId, aId].map(id => id ? amfTextures.get(id) : undefined).find(Boolean);
    if (!ref) throw new Error("AMF_TEXTURE: unknown texmap reference");
    const { width, height } = ref;
    const ch = (id: string | undefined, fallback: number): Uint8Array | number => {
      if (!id) return fallback;
      const t = amfTextures.get(id);
      if (!t || t.width !== width || t.height !== height) throw new Error("AMF_TEXTURE: mismatched texmap channel dimensions");
      return t.bytes;
    };
    const r = ch(rId, 255), g = ch(gId, 255), b = ch(bId, 255), a = ch(aId, 255);
    const rgba = new Uint8Array(width * height * 4);
    for (let i = 0; i < width * height; i++) {
      rgba[i * 4] = typeof r === "number" ? r : r[i]!;
      rgba[i * 4 + 1] = typeof g === "number" ? g : g[i]!;
      rgba[i * 4 + 2] = typeof b === "number" ? b : b[i]!;
      rgba[i * 4 + 3] = typeof a === "number" ? a : a[i]!;
    }
    const uri = `data:image/png;base64,${base64(encodeUncompressedPng(width, height, rgba))}`;
    texmapCache.set(key, uri);
    return uri;
  };

  const materialMap = new Map<string, number>();
  const colorOf = (element: XmlNode | undefined): number[] | undefined => {
    const color = child(element, "color"); if (!color) return undefined;
    const rgba = ["r", "g", "b"].map((x) => num(value(color, x), x)); rgba.push(child(color, "a") ? num(value(color, "a"), "alpha") : 1);
    if (rgba.some((n) => n < 0 || n > 1)) throw new RangeError("AMF_COLOR: components outside [0,1]"); return rgba;
  };
  for (const material of children(root, "material")) {
    const id = material.attrs.id; if (!id || materialMap.has(id)) throw new Error("AMF_MATERIAL: missing or duplicate id");
    if (children(material, "composite").length) scene.diagnostics.add("AMF_UNSUPPORTED_COMPOSITE_MATERIAL");
    materialMap.set(id, scene.materials.length); scene.materials.push({ name: id, color: colorOf(material) ?? [1,1,1,1] });
  }
  const objectMeshes = new Map<string, number[]>();
  for (const object of children(root, "object")) {
    checkAbort(options.signal); const id = object.attrs.id; if (!id || objectMeshes.has(id)) throw new Error("AMF_OBJECT: missing or duplicate id");
    const mesh = required(object, "mesh"), vertices = children(required(mesh, "vertices"), "vertex");
    if (vertices.length > bound.maxVertices) throw new RangeError("AMF_GEOMETRY_LIMIT: too many vertices");
    const positions: number[] = [], authored: number[] = [], vertexColors: (number[] | undefined)[] = [];
    let hasVertexColors = false;
    for (const vertex of vertices) {
      const coords = required(vertex, "coordinates"), x = num(value(coords, "x"), "x"), y = num(value(coords, "y"), "y"), z = num(value(coords, "z"), "z");
      positions.push(x * scale, z * scale, y === 0 ? 0 : -y * scale);
      const normal = child(vertex, "normal");
      if (normal) {
        const nx = num(value(normal, "nx"), "nx"), ny = num(value(normal, "ny"), "ny"), nz = num(value(normal, "nz"), "nz");
        const length = Math.hypot(nx, ny, nz);
        if (!length || !Number.isFinite(length)) throw new Error("AMF_NORMAL: expected a finite nonzero vector");
        authored.push(nx / length, nz / length, ny === 0 ? 0 : -ny / length);
      } else authored.push(0,0,0);
      const vColor = colorOf(vertex);
      if (vColor) hasVertexColors = true;
      vertexColors.push(vColor);
    }
    const hasNormals = authored.some(Boolean);
    const meshIndicesForObject: number[] = [];
    for (const [volumeIndex, volume] of children(mesh, "volume").entries()) {
      const triangles = children(volume, "triangle");
      if (!triangles.length) continue;
      if (triangles.length > bound.maxTriangles) throw new RangeError("AMF_GEOMETRY_LIMIT: too many triangles");
      let hasTriColors = false;
      let hasTexmap = false;
      let volumeTexUri: string | undefined;
      const triRecords: Array<{ v: [number, number, number]; color?: number[]; uv?: [number, number, number, number, number, number] }> = [];
      const rawIndices: number[] = [];
      for (const tri of triangles) {
        const values = ["v1","v2","v3"].map((key) => uint(value(tri, key), key)) as [number, number, number];
        if (new Set(values).size !== 3 || values.some((i) => i >= vertices.length)) throw new Error("AMF_INDEX: invalid triangle");
        rawIndices.push(...values);
        const triColor = colorOf(tri);
        if (triColor) hasTriColors = true;
        const tm = child(tri, "texmap");
        let uv: [number, number, number, number, number, number] | undefined;
        if (tm) {
          hasTexmap = true;
          const uri = resolveTexmapUri(tm.attrs.rtexid, tm.attrs.gtexid, tm.attrs.btexid, tm.attrs.atexid);
          if (uri && !volumeTexUri) volumeTexUri = uri;
          uv = [
            num(value(tm, "utex1"), "utex1"), num(value(tm, "vtex1"), "vtex1"),
            num(value(tm, "utex2"), "utex2"), num(value(tm, "vtex2"), "vtex2"),
            num(value(tm, "utex3"), "utex3"), num(value(tm, "vtex3"), "vtex3")
          ];
        }
        triRecords.push({ v: values, color: triColor, uv });
      }
      let material = volume.attrs.materialid === undefined ? undefined : materialMap.get(volume.attrs.materialid);
      if (volume.attrs.materialid !== undefined && material === undefined) throw new Error("AMF_MATERIAL: unknown material reference");
      const volColor = colorOf(volume) ?? colorOf(object);
      if (volColor || volumeTexUri) {
        const baseColor = volColor ?? (material !== undefined ? scene.materials[material]!.color : [1, 1, 1, 1]);
        const mapped: Material = {
          name: `volume-${id}-${volumeIndex}`,
          color: baseColor,
          ...(volumeTexUri ? { maps: { diffuse: { uri: volumeTexUri } } } : {})
        };
        material = scene.materials.push(mapped) - 1;
      }
      const computedNormals = hasNormals ? amfNormals(positions, rawIndices, authored) : undefined;
      if (hasTriColors || hasTexmap) {
        const outPos: number[] = [], outIdx: number[] = [];
        const outNorm: number[] | undefined = computedNormals ? [] : undefined;
        const outCol: number[] | undefined = (hasTriColors || hasVertexColors) ? [] : undefined;
        const outUv: number[] | undefined = hasTexmap ? [] : undefined;
        for (const rec of triRecords) {
          for (let c = 0; c < 3; c++) {
            const vi = rec.v[c]!;
            const nextId = outPos.length / 3;
            outPos.push(positions[vi * 3]!, positions[vi * 3 + 1]!, positions[vi * 3 + 2]!);
            if (outNorm && computedNormals) outNorm.push(computedNormals[vi * 3]!, computedNormals[vi * 3 + 1]!, computedNormals[vi * 3 + 2]!);
            if (outCol) {
              const col = rec.color ?? vertexColors[vi] ?? [1, 1, 1, 1];
              outCol.push(col[0]!, col[1]!, col[2]!);
            }
            if (outUv) outUv.push(rec.uv ? rec.uv[c * 2]! : 0, rec.uv ? rec.uv[c * 2 + 1]! : 0);
            outIdx.push(nextId);
          }
        }
        meshIndicesForObject.push(scene.addMesh({ name: `${id}:${volumeIndex}`, positions: outPos, indices: outIdx, material, normals: outNorm, colors: outCol, texcoords: outUv }));
      } else {
        const colors = hasVertexColors ? vertexColors.flatMap(c => c ? [c[0]!, c[1]!, c[2]!] : [1, 1, 1]) : undefined;
        meshIndicesForObject.push(scene.addMesh({ name: `${id}:${volumeIndex}`, positions: [...positions], indices: rawIndices, material, normals: computedNormals, colors }));
      }
    }
    objectMeshes.set(id, meshIndicesForObject);
    if (children(mesh, "edge").length) scene.diagnostics.add("AMF_UNSUPPORTED_CURVED_EDGES");
  }

  // Resolve <constellation> instance hierarchy if present; otherwise place all objects directly.
  const constellations = children(root, "constellation");
  if (constellations.length > 0) {
    const constellationMap = new Map<string, XmlNode>();
    for (const c of constellations) {
      const cid = c.attrs.id;
      if (!cid || constellationMap.has(cid)) throw new Error("AMF_CONSTELLATION: missing or duplicate id");
      constellationMap.set(cid, c);
    }
    const referencedObjects = new Set<string>();
    const activeConstellations = new Set<string>();
    const instantiateConstellation = (cNode: XmlNode, depth: number): number => {
      if (depth > bound.maxDepth) throw new RangeError("AMF_DEPTH_LIMIT: constellation nesting too deep");
      const cid = cNode.attrs.id!;
      if (activeConstellations.has(cid)) throw new Error(`AMF_CONSTELLATION: cyclic reference ${cid}`);
      activeConstellations.add(cid);
      const childNodes: number[] = [];
      for (const inst of children(cNode, "instance")) {
        const refId = inst.attrs.objectid;
        if (!refId) throw new Error("AMF_CONSTELLATION: instance missing objectid");
        const dx = child(inst, "deltax") ? num(value(inst, "deltax"), "deltax") : 0;
        const dy = child(inst, "deltay") ? num(value(inst, "deltay"), "deltay") : 0;
        const dz = child(inst, "deltaz") ? num(value(inst, "deltaz"), "deltaz") : 0;
        const rx = (child(inst, "rx") ? num(value(inst, "rx"), "rx") : 0) * Math.PI / 180;
        const ry = (child(inst, "ry") ? num(value(inst, "ry"), "ry") : 0) * Math.PI / 180;
        const rz = (child(inst, "rz") ? num(value(inst, "rz"), "rz") : 0) * Math.PI / 180;
        // Convert AMF Z-up (x, y, z) transform to Y-up (x, z, -y)
        const mZup = mulMat4(
          translateMat4(dx * scale, dy * scale, dz * scale),
          mulMat4(axisAngleMat4([0, 0, 1], rz), mulMat4(axisAngleMat4([0, 1, 0], ry), axisAngleMat4([1, 0, 0], rx)))
        );
        const zToY = [1,0,0,0, 0,0,-1,0, 0,1,0,0, 0,0,0,1];
        const yToZ = [1,0,0,0, 0,0,1,0, 0,-1,0,0, 0,0,0,1];
        const matrix = mulMat4(zToY, mulMat4(mZup, yToZ));
        const subConst = constellationMap.get(refId);
        if (subConst) {
          const subIdx = instantiateConstellation(subConst, depth + 1);
          childNodes.push(scene.addNode({ name: `instance:${refId}`, matrix, children: [subIdx] }, false));
        } else {
          const meshesForObj = objectMeshes.get(refId);
          if (!meshesForObj) throw new Error(`AMF_CONSTELLATION: unknown objectid ${refId}`);
          referencedObjects.add(refId);
          if (meshesForObj.length === 1) {
            childNodes.push(scene.addNode({ name: `instance:${refId}`, mesh: meshesForObj[0], matrix }, false));
          } else {
            const subMeshes = meshesForObj.map((mi, idx) => scene.addNode({ name: `${refId}:${idx}`, mesh: mi }, false));
            childNodes.push(scene.addNode({ name: `instance:${refId}`, matrix, children: subMeshes }, false));
          }
        }
      }
      activeConstellations.delete(cid);
      return scene.addNode({ name: `constellation:${cid}`, children: childNodes }, depth === 0);
    };
    for (const c of constellations) instantiateConstellation(c, 0);
    for (const [id, meshIds] of objectMeshes) {
      if (referencedObjects.has(id)) continue;
      for (const [vi, mi] of meshIds.entries()) scene.addNode({ name: `${id}:${vi}`, mesh: mi });
    }
  } else {
    for (const [id, meshIds] of objectMeshes) {
      for (const [vi, mi] of meshIds.entries()) scene.addNode({ name: `${id}:${vi}`, mesh: mi });
    }
  }
  return scene.result();
}

/** Autodesk 3D Studio chunk format (revision 0.91). Meshes carry their local
 * axes, material groups and mapped UVs. Animation remains diagnostic. The file has no dependable physical unit, so 1 unit = 1 metre. */
export function parse3DS(input: ArrayBuffer | Uint8Array, options: LegacySceneOptions = {}): LegacySceneImport {
  checkAbort(options.signal); const bound = limits(options), bytes = inputBytes(input, bound.maxFileBytes), view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const scene = new SceneBuilder("3ds", options); scene.diagnostics.add("3DS_UNIT_ASSUMED_METERS");
  interface ObjectData { name: string; positions: number[]; faces: number[]; uv?: number[]; matrix?: number[]; groups: Map<string, number[]> }
  const objects: ObjectData[] = [], materials = new Map<string, number>(); let chunkCount=0;
  const ensure = (at: number, size: number, end: number) => { if (at < 0 || size < 0 || at + size > end) throw new Error("3DS_TRUNCATED: chunk exceeds parent"); };
  const stringAt = (at: number, end: number): [string, number] => {
    let finish = at; while (finish < end && bytes[finish] !== 0) finish++;
    if (finish === end) throw new Error("3DS_TRUNCATED: missing string terminator");
    return [new TextDecoder("windows-1252").decode(bytes.subarray(at, finish)), finish + 1];
  };
  const chunks = (start: number, end: number, depth: number, fn: (id: number, begin: number, finish: number) => void): void => {
    if (depth > bound.maxDepth) throw new RangeError("3DS_DEPTH_LIMIT: nesting too deep");
    for (let at = start; at < end;) {
      checkAbort(options.signal); if(++chunkCount>bound.maxNodes*32)throw new RangeError("3DS_CHUNK_LIMIT: too many chunks"); ensure(at, 6, end); const id = view.getUint16(at, true), size = view.getUint32(at + 2, true);
      if (size < 6 || at + size > end) throw new Error("3DS_TRUNCATED: invalid chunk length");
      fn(id, at + 6, at + size); at += size;
    }
  };
  const parseMaterial = (start: number, end: number): void => {
    let name = "", color = [1,1,1,1];
    const maps: NonNullable<Material["maps"]> = {};
    const roles: Record<number, keyof typeof maps> = {
      0xa200:"diffuse", 0xa204:"specular", 0xa210:"opacity", 0xa220:"reflection",
      0xa230:"bump", 0xa33a:"secondary", 0xa33d:"emissive"
    };
    chunks(start, end, 3, (id, begin, finish) => {
      if (id === 0xa000) [name] = stringAt(begin, finish);
      else if (id === 0xa020) chunks(begin, finish, 4, (colorId, from, to) => {
        if (colorId === 0x0010 || colorId === 0x0013) { ensure(from, 12, to); color = [view.getFloat32(from,true), view.getFloat32(from+4,true), view.getFloat32(from+8,true),1]; }
        else if (colorId === 0x0011 || colorId === 0x0012) { ensure(from, 3, to); color = [bytes[from]!/255,bytes[from+1]!/255,bytes[from+2]!/255,1]; }
        else scene.diagnostics.add(`3DS_UNSUPPORTED_COLOR_CHUNK_${colorId.toString(16)}`);
      });
      else if (roles[id]) {
        const role = roles[id];
        if (maps[role]) throw new Error("3DS_DUPLICATE: repeated texture map");
        const scale = [1,1], offset = [0,0];
        const map: LegacyMap = {uri:"", scale, offset};
        chunks(begin, finish, 4, (part, from, to) => {
          if (part === 0xa300) [map.uri] = stringAt(from, to);
          else if (part === 0xa351) {
            ensure(from, 2, to);
            const flags = view.getUint16(from,true);
            map.wrapS = map.wrapT = flags & 16 ? 33071 : flags & 2 ? 33648 : 10497;
          } else if ([0xa354,0xa356,0xa358,0xa35a,0xa35c].includes(part)) {
            ensure(from, 4, to);
            const value = num(view.getFloat32(from,true), "3DS texture transform");
            if (part === 0xa35c) map.rotation = value;
            else if (part < 0xa358) scale[(part - 0xa354)/2] = value;
            else offset[(part - 0xa358)/2] = value;
          } else scene.diagnostics.add("3DS_UNSUPPORTED_MAP_CHUNK_" + part.toString(16));
        });
        maps[role] = map;
        if (role !== "diffuse" && role !== "specular" && role !== "emissive" && role !== "bump") {
          scene.diagnostics.add("3DS_METADATA_ONLY_" + role.toUpperCase() + "_MAP");
        }
      }
      else scene.diagnostics.add(`3DS_UNSUPPORTED_MATERIAL_CHUNK_${id.toString(16)}`);
    });
    if (!name || materials.has(name) || color.some((x) => !Number.isFinite(x) || x < 0 || x > 1)) throw new Error("3DS_MATERIAL: invalid or duplicate material");
    if(materials.size>=bound.maxNodes)throw new RangeError("3DS_MATERIAL_LIMIT: too many materials");
    materials.set(name, scene.materials.length); scene.materials.push({ name, color, maps, doubleSided: true });
  };
  const parseObject = (start: number, end: number) => {
    const [name, after] = stringAt(start, end), object: ObjectData = { name, positions: [], faces: [], groups: new Map() }; objects.push(object);
    if (objects.length > bound.maxNodes) throw new RangeError("3DS_NODE_LIMIT: too many objects");
    let sawMesh=false;
    chunks(after, end, 3, (id, begin, finish) => {
      if (id === 0x4100) { if(sawMesh)throw new Error("3DS_DUPLICATE: repeated object mesh"); sawMesh=true; }
      if (id !== 0x4100) { scene.diagnostics.add(`3DS_UNSUPPORTED_OBJECT_CHUNK_${id.toString(16)}`); return; }
      const seen=new Set<number>();
      chunks(begin, finish, 4, (meshId, from, to) => {
        if ([0x4110,0x4120,0x4140,0x4160].includes(meshId)) { if(seen.has(meshId))throw new Error("3DS_DUPLICATE: repeated geometry chunk"); seen.add(meshId); }
        if (meshId === 0x4110) {
          ensure(from, 2, to); const count = view.getUint16(from,true); ensure(from + 2, count * 12, to);
          if (count > bound.maxVertices) throw new RangeError("3DS_GEOMETRY_LIMIT: too many vertices");
          for (let i = 0; i < count; i++) { const p = from + 2 + i * 12; const y=view.getFloat32(p+4,true); object.positions.push(view.getFloat32(p,true),view.getFloat32(p+8,true),y===0?0:-y); }
        } else if (meshId === 0x4120) {
          ensure(from,2,to); const count = view.getUint16(from,true); ensure(from+2,count*8,to);
          if (count > bound.maxTriangles) throw new RangeError("3DS_GEOMETRY_LIMIT: too many faces");
          for (let i=0;i<count;i++) { const p=from+2+i*8; object.faces.push(view.getUint16(p,true),view.getUint16(p+2,true),view.getUint16(p+4,true)); }
          chunks(from+2+count*8,to,5,(sub, p, q) => {
            if (sub !== 0x4130) { scene.diagnostics.add(`3DS_UNSUPPORTED_FACE_CHUNK_${sub.toString(16)}`); return; }
            const [material, afterName] = stringAt(p,q); ensure(afterName,2,q); const n=view.getUint16(afterName,true); ensure(afterName+2,n*2,q);
            if (object.groups.has(material)) throw new Error("3DS_MATERIAL: duplicate face group");
            const faces = Array.from({length:n},(_,i)=>view.getUint16(afterName+2+i*2,true));
            if (faces.some((face)=>face>=count)) throw new Error("3DS_INDEX: material face out of range"); object.groups.set(material,faces);
          });
        } else if (meshId === 0x4140) {
          ensure(from,2,to); const count=view.getUint16(from,true); ensure(from+2,count*8,to); object.uv=[];
          for(let i=0;i<count;i++) object.uv.push(view.getFloat32(from+2+i*8,true),view.getFloat32(from+6+i*8,true));
        } else if (meshId === 0x4160) {
          ensure(from,48,to);
          const m = Array.from({length:12}, (_,i) => num(view.getFloat32(from+4*i,true), "3DS local matrix"));
          // Both the input and output axes change from Z-up to Y-up,
          // since the position stream has already been converted.
          object.matrix = [
            m[0],m[2],-m[1],0, m[6],m[8],-m[7],0,
            -m[3],-m[5],m[4],0, m[9],m[11],-m[10],1
          ];
        }
        else scene.diagnostics.add(`3DS_UNSUPPORTED_MESH_CHUNK_${meshId.toString(16)}`);
      });
    });
  };
  ensure(0,6,bytes.length); if (view.getUint16(0,true)!==0x4d4d || view.getUint32(2,true)!==bytes.length) throw new Error("3DS_HEADER: invalid main chunk");
  chunks(6,bytes.length,1,(id,begin,finish)=>{
    if (id===0x3d3d) chunks(begin,finish,2,(part,from,to)=>{ if(part===0x4000) parseObject(from,to); else if(part===0xafff) parseMaterial(from,to); else scene.diagnostics.add(`3DS_UNSUPPORTED_EDITOR_CHUNK_${part.toString(16)}`); });
    else if(id!==0x0002) scene.diagnostics.add(`3DS_UNSUPPORTED_MAIN_CHUNK_${id.toString(16)}`);
  });
  for (const object of objects) {
    if (object.faces.some((n)=>n>=object.positions.length/3)) throw new Error("3DS_INDEX: face vertex out of range");
    if (object.uv && (object.uv.length !== object.positions.length/3*2 || object.uv.some((n)=>!Number.isFinite(n)))) throw new Error("3DS_UV: coordinate count or value invalid");
    const assigned=new Set<number>();
    for (const [name, faces] of object.groups) {
      const material=materials.get(name); if(material===undefined) throw new Error("3DS_MATERIAL: unknown material reference");
      const indices:number[]=[]; for(const face of faces) { if(assigned.has(face)) throw new Error("3DS_MATERIAL: overlapping face groups"); assigned.add(face); indices.push(...object.faces.slice(face*3,face*3+3)); }
      if(indices.length) { const mesh=scene.addMesh({name:object.name,positions:[...object.positions],indices,texcoords:object.uv,material}); scene.addNode({name:object.name,mesh,matrix:object.matrix}); }
    }
    const remaining:number[]=[]; for(let i=0;i<object.faces.length/3;i++) if(!assigned.has(i)) remaining.push(...object.faces.slice(i*3,i*3+3));
    if(remaining.length) { const mesh=scene.addMesh({name:object.name,positions:object.positions,indices:remaining,texcoords:object.uv}); scene.addNode({name:object.name,mesh,matrix:object.matrix}); }
  }
  return scene.result();
}

/** A deliberately narrow VRML97 reader; unhandled field grammars fail closed. */
export function parseVRML(input: string | ArrayBuffer | Uint8Array, options: LegacySceneOptions = {}): LegacySceneImport {
  checkAbort(options.signal); const bound=limits(options), text=utf8(inputBytes(input,bound.maxFileBytes));
  if(!/^#VRML V2\.0 utf8(?:\r?\n|$)/.test(text)) throw new Error("VRML_HEADER: expected VRML V2.0 utf8");
  const tokens: string[]=[]; const lexer=/\s+|#[^\r\n]*|[,\[\]{}]|"(?:[^"\\]|\\.)*"|[^\s,\[\]{}#]+/gy; let at=0;
  while(at<text.length) { lexer.lastIndex=at; const match=lexer.exec(text); if(!match) throw new Error("VRML_SYNTAX: invalid token"); at=lexer.lastIndex; const token=match[0]; if(!/^\s|^#|^,$/.test(token)) tokens.push(token); if(tokens.length>bound.maxVertices*20+bound.maxNodes*40) throw new RangeError("VRML_TOKEN_LIMIT: too many tokens"); }
  const definitions=new Map<string,VrNode>(); let cursor=0, count=0;
  const peek=()=>tokens[cursor]; const take=()=>{ const x=tokens[cursor++]; if(x===undefined) throw new Error("VRML_TRUNCATED: unexpected end"); return x; };
  const expect=(s:string)=>{ if(take()!==s) throw new Error(`VRML_SYNTAX: expected ${s}`); };
  const scalar=()=>num(take(),"VRML number");
  const vector=(size:number)=>Array.from({length:size},scalar);
  const boolean=()=>{const v=take();if(v!=="TRUE"&&v!=="FALSE")throw new Error("VRML_SYNTAX: expected boolean");return v==="TRUE";};
  const list=()=>{const result:number[]=[];expect("[");while(peek()!=="]") { result.push(scalar()); if(result.length>Math.max(bound.maxVertices*3,bound.maxTriangles*4))throw new RangeError("VRML_LIST_LIMIT: too many values"); }expect("]");return result;};
  const fields:Record<string,Record<string,string>>={
    Group:{children:"nodes",bboxCenter:"v3",bboxSize:"v3"}, Transform:{children:"nodes",translation:"v3",rotation:"v4",scale:"v3",center:"v3",scaleOrientation:"v4",bboxCenter:"v3",bboxSize:"v3"},
    Shape:{appearance:"node",geometry:"node"}, Appearance:{material:"node",texture:"node",textureTransform:"node"},
    Material:{diffuseColor:"v3",emissiveColor:"v3",specularColor:"v3",ambientIntensity:"n",shininess:"n",transparency:"n"},
    IndexedFaceSet:{coord:"node",coordIndex:"list",ccw:"bool",solid:"bool",convex:"bool",creaseAngle:"n",color:"node",colorIndex:"list",colorPerVertex:"bool",normal:"node",normalIndex:"list",normalPerVertex:"bool",texCoord:"node",texCoordIndex:"list"},
    IndexedLineSet:{coord:"node",coordIndex:"list",color:"node",colorIndex:"list",colorPerVertex:"bool"},
    PointSet:{coord:"node",color:"node"},
    ElevationGrid:{xDimension:"n",zDimension:"n",xSpacing:"n",zSpacing:"n",height:"list",ccw:"bool",solid:"bool",creaseAngle:"n",color:"node",colorPerVertex:"bool",normal:"node",normalPerVertex:"bool",texCoord:"node"},
    Extrusion:{crossSection:"list",spine:"list",scale:"list",orientation:"list",beginCap:"bool",endCap:"bool",ccw:"bool",solid:"bool",convex:"bool",creaseAngle:"n"},
    Box:{size:"v3"}, Sphere:{radius:"n"}, Cylinder:{radius:"n",height:"n",top:"bool",bottom:"bool",side:"bool"},
    Cone:{bottomRadius:"n",height:"n",side:"bool",bottom:"bool"},
    ImageTexture:{url:"urls",repeatS:"bool",repeatT:"bool"},
    TextureTransform:{center:"v2",rotation:"n",scale:"v2",translation:"v2"},
    Coordinate:{point:"list"}, Normal:{vector:"list"}, Color:{color:"list"}, TextureCoordinate:{point:"list"}
  };
  const node=(depth:number):VrNode|null=>{
    if(depth>bound.maxDepth) throw new RangeError("VRML_DEPTH_LIMIT: nesting too deep"); checkAbort(options.signal);
    let name=take(), def:string|undefined;
    if(name==="NULL")return null;
    if(name==="USE") { const id=take(), found=definitions.get(id); if(!found)throw new Error(`VRML_USE: unknown or cyclic DEF ${id}`); return found; }
    if(name==="DEF") { def=take(); if(definitions.has(def))throw new Error("VRML_DEF: duplicate definition"); name=take(); }
    const grammar=fields[name]; if(!Object.hasOwn(fields,name))throw new Error(`VRML_UNSUPPORTED_NODE: ${name}`);
    if(++count>bound.maxNodes)throw new RangeError("VRML_NODE_LIMIT: too many nodes");
    expect("{"); const result:VrNode={kind:name,name:def,fields:{}};
    while(peek()!=="}") {
      const key=take(), type=grammar[key]; if(!Object.hasOwn(grammar,key))throw new Error(`VRML_UNSUPPORTED_FIELD: ${name}.${key}`);
      if(Object.hasOwn(result.fields,key))throw new Error("VRML_SYNTAX: duplicate field");
      if(type==="node") result.fields[key]=node(depth+1);
      else if(type==="nodes") { const values:VrNode[]=[]; if(peek()==="[") { take(); while(peek()!=="]") {const n=node(depth+1);if(n)values.push(n);} expect("]"); } else { const n=node(depth+1);if(n)values.push(n); } result.fields[key]=values; }
      else if (type === "urls") {
        const many = peek() === "[";
        if (many) take();
        let first = "";
        while (!many || peek() !== "]") {
          const url = take();
          if (!url.startsWith('"') || !url.endsWith('"')) throw new Error("VRML_TEXTURE: expected quoted URL");
          first ||= JSON.parse(url);
          if (!many) break;
        }
        if (many) expect("]");
        result.fields[key] = first;
      }
      else if(type==="list")result.fields[key]=list(); else if(type==="bool")result.fields[key]=boolean(); else if(type==="n")result.fields[key]=scalar(); else result.fields[key]=vector(type==="v2"?2:type==="v3"?3:4);
    }
    expect("}"); if(def)definitions.set(def,result); return result;
  };
  const roots:VrNode[]=[]; while(cursor<tokens.length){const n=node(0);if(n)roots.push(n);}
  const scene=new SceneBuilder("vrml",options);
  const visit=(n:VrNode, depth:number):number|undefined=>{
    if(depth>bound.maxDepth)throw new RangeError("VRML_DEPTH_LIMIT: nesting too deep"); checkAbort(options.signal);
    if(n.kind==="Group"||n.kind==="Transform") {
      const translation=asNums(n.fields.translation,[0,0,0]);
      const center=asNums(n.fields.center,[0,0,0]), so=asNums(n.fields.scaleOrientation,[0,0,1,0]);
      const rotation=asNums(n.fields.rotation,[0,0,1,0]), len=Math.hypot(...rotation.slice(0,3));
      const scaleVec=asNums(n.fields.scale,[1,1,1]);
      if(len===0 && rotation[3]!==0)throw new Error("VRML_TRANSFORM: zero rotation axis");
      const hasCenterOrSO = center.some((v)=>v!==0) || so[3]!==0;
      let out: SceneNode;
      if (hasCenterOrSO) {
        const soLen = Math.hypot(so[0]!, so[1]!, so[2]!);
        if (soLen === 0 && so[3] !== 0) throw new Error("VRML_TRANSFORM: zero scaleOrientation axis");
        // VRML97 §4.6.52: M = T * C * R * SR * S * SR^-1 * C^-1
        const T = translateMat4(translation[0]!, translation[1]!, translation[2]!);
        const C = translateMat4(center[0]!, center[1]!, center[2]!);
        const Cinv = translateMat4(-center[0]!, -center[1]!, -center[2]!);
        const R = axisAngleMat4(rotation.slice(0, 3), rotation[3]!);
        const SR = axisAngleMat4(so.slice(0, 3), so[3]!);
        const SRinv = axisAngleMat4(so.slice(0, 3), -so[3]!);
        const S = scaleMat4(scaleVec[0]!, scaleVec[1]!, scaleVec[2]!);
        const matrix = mulMat4(T, mulMat4(C, mulMat4(R, mulMat4(SR, mulMat4(S, mulMat4(SRinv, Cinv))))));
        out = { name: n.name ?? n.kind, matrix, children: [] };
      } else {
        const h=rotation[3]!/2, factor=len ? Math.sin(h)/len : 0;
        out = {name:n.name ?? n.kind,translation,rotation:[rotation[0]!*factor,rotation[1]!*factor,rotation[2]!*factor,Math.cos(h)],scale:scaleVec,children:[]};
      }
      const index=scene.addNode(out,false);
      for(const c of (Array.isArray(n.fields.children)? n.fields.children:[]) as VrNode[]) {const childIndex=visit(c,depth+1);if(childIndex!==undefined)out.children!.push(childIndex);}
      return index;
    }
    if(n.kind!=="Shape")throw new Error(`VRML_UNSUPPORTED_ROOT: ${n.kind}`);
    const geometry = asNode(n.fields.geometry);
    if (!geometry) throw new Error("VRML_GEOMETRY: missing geometry");
    const maxV = bound.maxVertices - scene.vertices, maxT = bound.maxTriangles - scene.triangles;
    const data = geometry.kind === "IndexedFaceSet"
      ? indexedFaces(geometry, maxV, maxT)
      : geometry.kind === "IndexedLineSet"
        ? indexedLines(geometry, maxV, maxT)
        : geometry.kind === "PointSet"
          ? pointSet(geometry, maxV)
          : geometry.kind === "ElevationGrid"
            ? elevationGrid(geometry, maxV, maxT)
            : geometry.kind === "Extrusion"
              ? extrusion(geometry, maxV, maxT)
              : vrmlPrimitive(geometry);
    if (geometry.fields.creaseAngle && !data.normals) scene.diagnostics.add("VRML_UNSUPPORTED_CREASE_ANGLE");
    const appearance = asNode(n.fields.appearance);
    if (appearance && appearance.kind !== "Appearance") throw new Error("VRML_APPEARANCE: expected Appearance");
    const mat = asNode(appearance?.fields.material);
    const image = asNode(appearance?.fields.texture);
    const transform = asNode(appearance?.fields.textureTransform);
    if (mat && mat.kind !== "Material") throw new Error("VRML_MATERIAL: expected Material");
    if (image && image.kind !== "ImageTexture") throw new Error("VRML_TEXTURE: expected ImageTexture");
    if (transform && transform.kind !== "TextureTransform") throw new Error("VRML_TEXTURE: expected TextureTransform");
    let material: number | undefined;
    if (mat || image || geometry.fields.solid === false) {
      const diffuse = asNums(mat?.fields.diffuseColor, mat ? [.8,.8,.8] : [1,1,1]);
      const alpha = 1 - Number(mat?.fields.transparency ?? 0);
      const emissive = asNums(mat?.fields.emissiveColor,[0,0,0]);
      const specular = asNums(mat?.fields.specularColor,[0,0,0]);
      const ambientIntensity = Number(mat?.fields.ambientIntensity ?? .2);
      const shininess = Number(mat?.fields.shininess ?? .2);
      if ([...diffuse,alpha,...emissive,...specular,ambientIntensity,shininess].some(x => x < 0 || x > 1)) {
        throw new RangeError("VRML_MATERIAL: component out of range");
      }
      const mapped: Material = {name: mat?.name, color:[...diffuse,alpha], doubleSided:geometry.fields.solid === false,
        emissive, specular, roughness: Math.sqrt(2/(2+128*shininess)), extras:{ambientIntensity,shininess}};
      if (image?.fields.url) {
        mapped.maps = {diffuse: {
          uri: String(image.fields.url),
          wrapS: image.fields.repeatS === false ? 33071 : 10497,
          wrapT: image.fields.repeatT === false ? 33071 : 10497,
          center: asNums(transform?.fields.center,[0,0]),
          scale: asNums(transform?.fields.scale,[1,1]),
          offset: asNums(transform?.fields.translation,[0,0]),
          rotation: Number(transform?.fields.rotation ?? 0)
        }};
        if (!data.texcoords) {
          // VRML97's default projection uses the two largest bounding-box axes.
          const lo = [Infinity,Infinity,Infinity], hi = [-Infinity,-Infinity,-Infinity];
          data.positions.forEach((v,i) => {lo[i%3] = Math.min(lo[i%3],v); hi[i%3] = Math.max(hi[i%3],v);});
          const extent = hi.map((v,i) => v-lo[i]);
          const [u,v] = [0,1,2].sort((a,b) => extent[b]-extent[a]);
          const span = extent[u] || 1;
          data.texcoords = [];
          for (let i=0; i<data.positions.length; i+=3) {
            data.texcoords.push((data.positions[i+u]-lo[u])/span,(data.positions[i+v]-lo[v])/span);
          }
        }
      }
      material = scene.materials.push(mapped)-1;
    }
    const mesh = scene.addMesh({...data,name:geometry.name ?? n.name ?? "VRML shape",material});
    return scene.addNode({name:n.name ?? "Shape",mesh},false);
  };
  for(const root of roots) {const index=visit(root,0);if(index!==undefined)scene.roots.push(index);}
  return scene.result();
}

export interface LDrawImportOptions extends LegacySceneOptions {
  readonly baseUrl?: string;
  /** Caller-supplied resolver for the standalone parser. The loader uses the
   * scoped LoadContext policy and verifies external bytes before decoding. */
  readonly resolveDependency?: (name: string, containingDocument: string | undefined, signal?: AbortSignal) => Promise<{ readonly url: string; readonly text: string }>;
}
async function expandLDraw(input: string | ArrayBuffer | Uint8Array, options: LDrawImportOptions) {
  checkAbort(options.signal); const bound=limits(options), root=utf8(inputBytes(input,bound.maxFileBytes)), scene=new SceneBuilder("ldraw",options);
  scene.diagnostics.add("LDRAW_UNIT_0_4MM_APPROXIMATION");
  scene.diagnostics.add("LDRAW_APPROXIMATE_BUILTIN_PALETTE");
  const files=new Map<string,{text:string;url:string|undefined}>(), loaded=new Map<string,{text:string;url:string|undefined}>();
  let bytesTotal=0, faces=0, vertices=0, instances=0;
  const split=(source:string, url:string|undefined):{entry:string;text:string}=>{
    const lines=source.split(/\r\n|\n|\r/); let current:string|undefined, first:string|undefined, part:string[]=[]; const sections:Array<[string,string]>=[];
    const save=()=>{if(current!==undefined){if(sections.length>=bound.maxDependencies)throw new RangeError("LDRAW_DEPENDENCY_LIMIT: too many MPD sections");sections.push([current,part.join("\n")]);}};
    for(const line of lines) {
      const file=/^\s*0\s+FILE\s+(.+?)\s*$/i.exec(line);
      if(file){save();current=file[1]!.replace(/\\/g,"/").toLowerCase();first??=current;part=[];continue;}
      if(/^\s*0\s+NOFILE\s*$/i.test(line)){save();current=undefined;part=[];continue;}
      if(current!==undefined)part.push(line);
    }
    if(current!==undefined)save();
    if(!first)return {entry:"",text:source};
    for(const [name,body] of sections){if(files.has(name))throw new Error("LDRAW_MPD: duplicate embedded file");files.set(name,{text:body,url});}
    return {entry:first,text:files.get(first)!.text};
  };
  const start=split(root,options.baseUrl);
  const meshes: Array<LDrawSource & { color: LDrawColor; doubleSided: boolean; positions: number[]; indices: number[] }> = [];
  // Row-major affine matrices; points are column vectors.
  const identity=[1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1];
  const multiply=(a:number[],b:number[])=>Array.from({length:16},(_,i)=>{const row=Math.floor(i/4),col=i%4;return a[row*4]!*b[col]!+a[row*4+1]!*b[4+col]!+a[row*4+2]!*b[8+col]!+a[row*4+3]!*b[12+col]!;});
  const edges: ResolvedLDrawEdge[] = [];
  const process = async (
    source: string, url: string | undefined, matrix: number[], currentColor: LDrawColor,
    stack: Set<string>, depth: number, subfile: string, parentPalette: LDrawPalette,
    inverted: boolean, parentClip: boolean
  ): Promise<void> => {
    if(depth>bound.maxDepth)throw new RangeError("LDRAW_DEPTH_LIMIT: nested references too deep");
    if(++instances>bound.maxNodes)throw new RangeError("LDRAW_NODE_LIMIT: too many expanded part instances");
    const instance = instances;
    const palette = new LDrawPalette(scene.diagnostics, parentPalette);
    const color = (raw: string) => raw === "16" ? currentColor : palette.resolve(raw);
    const groups = new Map<string, (typeof meshes)[number]>();
    let certified = false, clip = true, clockwise = false, invertNext = false;
    function group(paint: LDrawColor) {
      const doubleSided = !(certified && clip && parentClip);
      const key = JSON.stringify([paint.code, paint.rgba, doubleSided]);
      let mesh = groups.get(key);
      if (!mesh) {
        mesh = { subfile, instance, color: paint, doubleSided, positions: [], indices: [] };
        groups.set(key, mesh);
        meshes.push(mesh);
      }
      return mesh;
    }
    for(const line of source.split(/\r\n|\n|\r/)) {
      checkAbort(options.signal); const words=line.trim().split(/\s+/); if(!words[0])continue;
      const type=words[0];
      const invertChild = invertNext;
      invertNext = false;
      if (invertChild && type !== "1") scene.diagnostics.add("LDRAW_BFC_UNUSED_INVERTNEXT");
      if (type === "0") {
        const meta = words[1]?.toUpperCase();
        if (meta === "!COLOUR") palette.define(words);
        else if (meta === "BFC") {
          for (const command of words.slice(2).map(word => word.toUpperCase())) {
            switch (command) {
              case "CERTIFY": certified = true; clockwise = false; break;
              case "NOCERTIFY": certified = false; break;
              case "CW": clockwise = true; break;
              case "CCW": clockwise = false; break;
              case "CLIP": clip = true; break;
              case "NOCLIP": clip = false; break;
              case "INVERTNEXT": invertNext = true; break;
              default: scene.diagnostics.add("LDRAW_UNSUPPORTED_BFC_COMMAND");
            }
          }
        } else if (meta === "!TEXMAP" || meta === "!DATA" || meta === "!:") {
          scene.diagnostics.add("LDRAW_UNSUPPORTED_META_" + meta.replace(/\W/g,""));
        }
        continue;
      }
      if(type==="1") {
        if(words.length<15)throw new Error("LDRAW_SYNTAX: malformed subfile reference");
        const data=words.slice(2,14).map((v)=>num(v,"subfile transform")); const rawName=words.slice(14).join(" ").replace(/\\/g,"/");
        if(!rawName || /^(?:\/|[a-z][\w+.-]*:)/i.test(rawName) || rawName.includes("%") || rawName.split("/").some((s)=>s===".."||s==="."||s===""))throw new Error("LDRAW_DEPENDENCY_PATH: invalid subfile name");
        const key=rawName.toLowerCase(); const localFile=files.get(key); let part=localFile;
        if(!part) {
          if(!options.resolveDependency)throw new Error(`LDRAW_DEPENDENCY_REQUIRED: ${rawName}`);
          const cacheKey=`${url??""}\n${key}`; part=loaded.get(cacheKey);
          if(!part) {
            if(loaded.size>=bound.maxDependencies)throw new RangeError("LDRAW_DEPENDENCY_LIMIT: too many files");
            const result=await options.resolveDependency(rawName,url,options.signal);checkAbort(options.signal);
            const encoded=inputBytes(result.text,bound.maxFileBytes);bytesTotal+=encoded.length;if(bytesTotal>bound.maxDependencyBytes)throw new RangeError("LDRAW_DEPENDENCY_LIMIT: total bytes exceeded");
            if(/^\s*0\s+FILE\s+/im.test(result.text))throw new Error("LDRAW_UNSUPPORTED_NESTED_MPD: external MPD requires explicit import");
            part={text:result.text,url:result.url};loaded.set(cacheKey,part);scene.dependencies.add(result.url);
          }
        }
        const identityKey=localFile ? `mpd:${key}` : `url:${part.url}`;
        if(stack.has(identityKey))throw new Error("LDRAW_DEPENDENCY_CYCLE: recursive part");
        const [x,y,z,a,b,c,d,e,f,g,h,i]=data; const childMatrix=[a!,b!,c!,x!, d!,e!,f!,y!, g!,h!,i!,z!, 0,0,0,1];
        const next = new Set(stack);
        next.add(identityKey);
        // A reflection and INVERTNEXT independently reverse subtree winding.
        const mirrored = a! * (e!*i! - f!*h!) - b! * (d!*i! - f!*g!) + c! * (d!*h! - e!*g!) < 0;
        await process(part.text, part.url, multiply(matrix,childMatrix), color(words[1]!), next,
          depth + 1, localFile ? key : part.url ?? rawName, palette,
          (inverted !== mirrored) !== invertChild, parentClip && clip);
      } else if(type==="3"||type==="4") {
        const pointCount=type==="3"?3:4;if(words.length!==2+pointCount*3)throw new Error("LDRAW_SYNTAX: invalid polygon");
        const numbers=words.slice(2).map((v)=>num(v,"polygon coordinate")), out=group(color(words[1]!));
        vertices+=pointCount;faces+=pointCount-2;if(vertices>bound.maxVertices||faces>bound.maxTriangles)throw new RangeError("LDRAW_GEOMETRY_LIMIT: expanded geometry exceeds limit");
        const offset=out.positions.length/3;
        for(let j=0;j<pointCount;j++) {const x=numbers[j*3]!,y=numbers[j*3+1]!,z=numbers[j*3+2]!;
          const px=matrix[0]!*x+matrix[1]!*y+matrix[2]!*z+matrix[3]!,py=matrix[4]!*x+matrix[5]!*y+matrix[6]!*z+matrix[7]!,pz=matrix[8]!*x+matrix[9]!*y+matrix[10]!*z+matrix[11]!;
          out.positions.push(px*.0004,-py*.0004,-pz*.0004);
        }
        const reverse = clockwise !== inverted;
        for (let j = 1; j < pointCount - 1; j++) {
          out.indices.push(offset, offset + j + (reverse ? 1 : 0), offset + j + (reverse ? 0 : 1));
        }
      } else if (type === "2" || type === "5") {
        const count = type === "2" ? 2 : 4;
        if (words.length !== 2 + 3 * count) throw new Error("LDRAW_SYNTAX: invalid edge");
        vertices += count;
        if (vertices > bound.maxVertices) throw new RangeError("LDRAW_GEOMETRY_LIMIT: expanded geometry exceeds limit");
        const point = (index: number): LDrawPoint => {
          const [x, y, z] = words.slice(index, index + 3).map(v => num(v, "edge coordinate"));
          const row = (i: number) => num((matrix[i]! * x! + matrix[i + 1]! * y! + matrix[i + 2]! * z! + matrix[i + 3]!) * 0.0004, "transformed edge");
          return [row(0), -row(4), -row(8)];
        };
        const paint = words[1] === "24" ? currentColor : color(words[1]!);
        edges.push({ subfile, instance, colorCode: words[1] === "24" ? "24" : paint.code,
          rgba: words[1] === "24" ? paint.edge : paint.rgba, points: [point(2), point(5)],
          ...(type === "5" ? { controls: [point(8), point(11)] as const } : {}) });
      }
      else scene.diagnostics.add(`LDRAW_UNSUPPORTED_LINE_TYPE_${type}`);
    }
    if (invertNext) scene.diagnostics.add("LDRAW_BFC_UNUSED_INVERTNEXT");
  };
  const palette = new LDrawPalette(scene.diagnostics);
  await process(start.text, options.baseUrl, identity, palette.resolve("7"),
    new Set(start.entry ? ["mpd:" + start.entry] : []), 0, start.entry || (/^data:/i.test(options.baseUrl ?? "") ? "" : options.baseUrl ?? ""),
    palette, false, true);
  let offset = 0;
  const surfaces: LDrawSurface[] = meshes.map(({ subfile, instance, color, doubleSided, indices }) => {
    const start = offset;
    offset += indices.length;
    return { subfile, instance, colorCode: color.code, rgba: color.rgba, doubleSided, start, count: indices.length };
  });
  return { scene, meshes, surfaces, edges };
}

export interface MergedLDrawObject {
  /** Available on new merges. Older records may contain only mesh groups. */
  readonly surfaces?: readonly LDrawSurface[];
  /** Single indexed triangle mesh in metres, with index ranges per instance, colour and culling state. */
  readonly mesh: {
    readonly positions: Float32Array;
    readonly indices: Uint32Array;
    readonly groups: readonly { readonly colorCode: string; readonly start: number; readonly count: number }[];
  };
  readonly lines: readonly LDrawEdge[];
  readonly conditionalEdges: readonly Required<LDrawEdge>[];
  readonly diagnostics: readonly string[];
  readonly dependencies: readonly string[];
}

interface ResolvedLDrawObject extends MergedLDrawObject {
  readonly surfaces: readonly LDrawSurface[];
  readonly lines: readonly ResolvedLDrawEdge[];
  readonly conditionalEdges: readonly Required<ResolvedLDrawEdge>[];
}

interface ParsedLDraw extends LegacySceneImport {
  readonly surfaces: readonly LDrawSurface[];
  readonly edges: readonly ResolvedLDrawEdge[];
}

/**
 * Flatten a document and its subfiles into one mesh and two edge sets.
 * Endpoints and conditional control points share the polygon transform and units.
 * Uses the same resolution, cancellation and expansion limits as parseLDraw.
 */
export async function mergeLDrawObject(
  input: string | ArrayBuffer | Uint8Array, options: LDrawImportOptions = {}
): Promise<ResolvedLDrawObject> {
  const { scene, meshes, surfaces, edges } = await expandLDraw(input, options);
  let components = 0, count = 0;
  for (const mesh of meshes) {
    components += mesh.positions.length;
    count += mesh.indices.length;
  }
  const positions = new Float32Array(components), indices = new Uint32Array(count);
  const groups: { colorCode: string; start: number; count: number }[] = [];
  let offset = 0, start = 0;
  for (const mesh of meshes) {
    const colorCode = mesh.color.code;
    positions.set(mesh.positions, offset);
    groups.push({ colorCode, start, count: mesh.indices.length });
    for (const index of mesh.indices) indices[start++] = offset / 3 + index;
    offset += mesh.positions.length;
  }
  if (!positions.every(Number.isFinite)) throw new RangeError("LDRAW_GEOMETRY: non-finite transformed position");
  const lines: ResolvedLDrawEdge[] = [], conditionalEdges: Required<ResolvedLDrawEdge>[] = [];
  for (const edge of edges) {
    if (edge.controls) conditionalEdges.push({ ...edge, controls: edge.controls });
    else lines.push(edge);
  }
  return { mesh: { positions, indices, groups }, surfaces, lines, conditionalEdges,
    diagnostics: [...scene.diagnostics], dependencies: [...scene.dependencies] };
}

/** LDraw lines 1 through 5, including MPD embedded files and nested external
 * parts. The remaining line/meta types are reported instead of invented. */
export async function parseLDraw(input: string | ArrayBuffer | Uint8Array, options: LDrawImportOptions = {}): Promise<ParsedLDraw> {
  const { scene, meshes, surfaces, edges } = await expandLDraw(input, options);
  for (const mesh of meshes) {
    const name = "LDraw " + mesh.color.code;
    const material = scene.materials.push({ name, color: [...mesh.color.rgba], doubleSided: mesh.doubleSided }) - 1;
    const meshIndex = scene.addMesh({ name, positions: mesh.positions, indices: mesh.indices, material });
    scene.addNode({ name: mesh.subfile || name, mesh: meshIndex });
  }
  if (edges.length && !meshes.length) {
    return { format: "ldraw", edges, surfaces, diagnostics: [...scene.diagnostics], dependencies: [...scene.dependencies],
      gltf: { asset: { version: "2.0" }, scenes: [{}], scene: 0 } };
  }
  return { ...scene.result(), edges, surfaces };
}

function archivePath(base: string, raw: string): string {
  if (!raw || /^(?:\/|[a-z][\w+.-]*:)/i.test(raw) || raw.includes("\\") || /[?#\0]/.test(raw)) throw new Error("KMZ_DEPENDENCY_PATH: external or invalid reference");
  let decoded: string; try { decoded=decodeURIComponent(raw); } catch { throw new Error("KMZ_DEPENDENCY_PATH: invalid encoding"); }
  if (decoded.includes("\\") || decoded.includes("\0") || decoded.startsWith("/") || /^[a-z][\w+.-]*:/i.test(decoded)) throw new Error("KMZ_DEPENDENCY_PATH: invalid decoded path");
  const parts=base.split("/").slice(0,-1);
  for(const p of decoded.split("/")){if(p===""||p===".")continue;if(p===".."){if(!parts.length)throw new Error("KMZ_DEPENDENCY_PATH: escapes archive");parts.pop();}else parts.push(p);}
  return parts.join("/");
}

export interface KMZImport { readonly kmlPath?: string; readonly modelPath: string; readonly diagnostics: readonly string[]; readonly modelSource: string; readonly resources: ReadonlyMap<string, Uint8Array>; readonly aliases: ReadonlyMap<string, string> }
/** Resolve a KML Model or, only when KML is absent, a unique archive-local DAE. */
export async function parseKMZ(input: ArrayBuffer | Uint8Array, options: LegacySceneOptions = {}): Promise<KMZImport> {
  checkAbort(options.signal); const bound=limits(options), bytes=inputBytes(input,bound.maxFileBytes);
  const entries=await read3MFPackageEntries(bytes,{...options,maxArchiveBytes:Math.min(bound.maxFileBytes,options.maxArchiveBytes??bound.maxFileBytes),maxEntryBytes:Math.min(bound.maxFileBytes,options.maxEntryBytes??bound.maxFileBytes),maxExpandedBytes:Math.min(bound.maxDependencyBytes,options.maxExpandedBytes??bound.maxDependencyBytes),maxEntries:Math.min(options.maxEntries??2048,2048),maxCompressionRatio:Math.min(options.maxCompressionRatio??1000,1000)});
  const kmls=[...entries.keys()].filter((name)=>/\.kml$/i.test(name));
  if (!kmls.length) {
    const models = [...entries.keys()].filter((name) => /\.dae$/i.test(name));
    if (models.length !== 1) throw new Error("KMZ_MODEL: archive without KML requires exactly one DAE, found " + models.length);
    const modelPath = models[0]!;
    return { modelPath, modelSource: utf8(entries.get(modelPath)!), diagnostics: [], resources: entries, aliases: new Map() };
  }
  if(kmls.length!==1)throw new Error("KMZ_DOCUMENT: expected exactly one KML document");
  const kmlPath=kmls[0]!, root=xml(utf8(entries.get(kmlPath)!),options);
  if(local(root)!=="kml")throw new Error("KMZ_DOCUMENT: expected kml root");
  const models=all(root,"Model"); if(models.length!==1)throw new Error("KMZ_UNSUPPORTED_MODELS: exactly one Model required");
  const model=models[0]!, link=child(model,"Link")??child(model,"Url"), href=value(link,"href");
  const modelPath=archivePath(kmlPath,href), source=entries.get(modelPath);
  if(!source || !/\.dae$/i.test(modelPath))throw new Error("KMZ_MODEL: referenced Collada model is missing");
  const diagnostics:string[]=[];
  if(child(model,"Location"))diagnostics.push("KMZ_UNSUPPORTED_GEOGRAPHIC_LOCATION");
  if(child(model,"Orientation"))diagnostics.push("KMZ_UNSUPPORTED_MODEL_ORIENTATION");
  if(child(model,"Scale"))diagnostics.push("KMZ_UNSUPPORTED_MODEL_SCALE");
  if(all(root,"NetworkLink").length)diagnostics.push("KMZ_UNSUPPORTED_NETWORK_LINK");
  for(const feature of ["Point","LineString","LinearRing","Polygon","GroundOverlay","ScreenOverlay","PhotoOverlay","Track","MultiTrack"]) {
    if(all(root,feature).length)diagnostics.push(`KMZ_UNSUPPORTED_${feature.toUpperCase()}`);
  }
  const aliases=new Map<string,string>();
  for(const alias of children(child(model,"ResourceMap"),"Alias")) {
    const from=value(alias,"sourceHref"), target=archivePath(kmlPath,value(alias,"targetHref"));
    if(aliases.has(from))throw new Error("KMZ_RESOURCE_MAP: duplicate source");
    if(!entries.has(target))throw new Error("KMZ_RESOURCE_MAP: target not found");
    aliases.set(from,target);
  }
  return { kmlPath,modelPath,modelSource:utf8(source),diagnostics,resources:entries,aliases };
}

abstract class LegacyLoader implements AssetLoader<LoadedLegacySceneAsset> {
  abstract readonly type: string;
  protected abstract readonly extensions: readonly string[];
  private readonly inner=new GLTFLoader(); private readonly owned=new WeakMap<LoadedLegacySceneAsset,GLTFAsset>();
  constructor(protected readonly options: LegacySceneOptions = {}) {}
  canLoad(request: AssetLoadRequest):boolean {
    const type=(request.format??request.type??"").toLowerCase();
    return type===this.type || this.extensions.includes(type) || this.extensions.some((ext)=>new RegExp(`\\.${ext}(?:[?#]|$)`,"i").test(request.url));
  }
  protected abstract parseBytes(bytes:Uint8Array,options:LegacySceneOptions,request:AssetLoadRequest,context:LoadContext):Promise<LegacySceneImport>;
  async load(request:AssetLoadRequest,context:LoadContext):Promise<LoadedLegacySceneAsset> {
    const bound=limits(this.options), signal=new LoadContext({signal:context.signalFor(request.signal)}).signalFor(this.options.signal);
    checkAbort(signal);context.throwIfAborted(request.url);
    const policy=mergeAssetRequestOptions(context.requestOptionsFor(request.url),request), url=context.resolve(request.url);
    const bytes=new Uint8Array(await fetchBytes(url,signal,(p)=>request.onProgress?.({url:request.url,phase:"document",loadedBytes:p.loaded,...(p.total===undefined?{}:{totalBytes:p.total})}),{...policy,maxBytes:Math.min(bound.maxFileBytes,policy.maxBytes??bound.maxFileBytes)}));
    checkAbort(signal);const parsed=await this.parseBytes(bytes,{...this.options,signal}, {...request,url},context);checkAbort(signal);
    const synthetic=`data:model/gltf+json,${encodeURIComponent(JSON.stringify(parsed.gltf))}`, inner=await this.inner.load({url:synthetic,type:"gltf",signal},new LoadContext({signal}));
    if(signal?.aborted){this.inner.dispose(inner);checkAbort(signal);}
    const loaderDiagnostics={...inner.loaderDiagnostics,features:[...inner.loaderDiagnostics.features,`${this.type}-native-import`],unsupportedFeatures:[...inner.loaderDiagnostics.unsupportedFeatures,...parsed.diagnostics]};
    const wrapper:LoadedLegacySceneAsset={...inner,url:request.url,legacyScene:{...(parsed.surfaces ? {surfaces:parsed.surfaces} : {}),...(parsed.edges ? {edges:parsed.edges} : {}),format:parsed.format,diagnostics:parsed.diagnostics,dependencies:parsed.dependencies},get disposed(){return inner.disposed;},loaderDiagnostics,createScene:(opts)=>inner.createScene(opts),toJSON:()=>({...inner.toJSON(),url:request.url,loaderDiagnostics})};
    this.owned.set(wrapper,inner);
    try {request.onProgress?.({url:request.url,phase:"complete",loadedBytes:bytes.length,totalBytes:bytes.length});} catch(error){this.owned.delete(wrapper);this.inner.dispose(inner);throw error;}
    return wrapper;
  }
  dispose(asset:LoadedLegacySceneAsset):void {this.inner.dispose(this.owned.get(asset)??asset);this.owned.delete(asset);}
}
export class AMFLoader extends LegacyLoader { readonly type="amf";protected readonly extensions=["amf"]; protected parseBytes(bytes:Uint8Array,options:LegacySceneOptions):Promise<LegacySceneImport>{return parseAMF(bytes,options);} }
export class TDSLoader extends LegacyLoader {
  readonly type="3ds";
  protected readonly extensions=["3ds"];
  protected parseBytes(bytes:Uint8Array,options:LegacySceneOptions,request:AssetLoadRequest,context:LoadContext):Promise<LegacySceneImport> {
    return embedLegacyTextures(parse3DS(bytes,options), request, context, options.signal, limits(options).maxDependencyBytes, base64);
  }
}
export class VRMLLoader extends LegacyLoader {
  readonly type="vrml";
  protected readonly extensions=["wrl","vrml"];
  protected parseBytes(bytes:Uint8Array,options:LegacySceneOptions,request:AssetLoadRequest,context:LoadContext):Promise<LegacySceneImport> {
    return embedLegacyTextures(parseVRML(bytes,options), request, context, options.signal, limits(options).maxDependencyBytes, base64);
  }
}
export class LDrawLoader extends LegacyLoader {
  readonly type="ldraw";protected readonly extensions=["ldr","mpd","dat"];
  protected parseBytes(bytes:Uint8Array,options:LegacySceneOptions,request:AssetLoadRequest,context:LoadContext):Promise<LegacySceneImport>{
    const root=request.url;let baseUrl:string;try{baseUrl=new URL(".",root).toString();}catch{baseUrl=root.slice(0,root.lastIndexOf("/")+1);}
    const settings=mergeAssetRequestOptions(context.requestOptionsFor(root),request), policyContext=new LoadContext({...settings,baseUrl,documentUrl:root,signal:options.signal}); let dependencyBytes=0;
    return parseLDraw(bytes,{...options,baseUrl:root,resolveDependency:async(name,containing,signal)=>{
      let url:string;try{url=new URL(name,containing??root).toString();}catch{throw new Error("LDRAW_DEPENDENCY_REQUIRED: references require an absolute source URL");}
      const dependencyPolicy=policyContext.requestOptionsFor(url), bound=limits(options);const maxBytes=Math.min(dependencyPolicy.maxBytes??bound.maxFileBytes,bound.maxFileBytes,bound.maxDependencyBytes-dependencyBytes);
      if(maxBytes<=0)throw new RangeError("LDRAW_DEPENDENCY_LIMIT: total bytes exceeded");
      const result=await fetchBytes(url,signal,undefined,{...dependencyPolicy,maxBytes});checkAbort(signal); dependencyBytes+=result.byteLength;
      return {url,text:utf8(new Uint8Array(result))};
    }});
  }
}

/** KMZ delegates verified archive-local Collada to the existing scene loader. */
export class KMZLoader implements AssetLoader<LoadedLegacySceneAsset> {
  readonly type="kmz";private readonly inner=new ColladaLoader();private readonly owned=new WeakMap<LoadedLegacySceneAsset,GLTFAsset>();
  constructor(private readonly options:LegacySceneOptions={}){}
  canLoad(request:AssetLoadRequest):boolean{return request.type==="kmz"||request.format==="kmz"||/\.kmz(?:[?#]|$)/i.test(request.url);}
  async load(request:AssetLoadRequest,context:LoadContext):Promise<LoadedLegacySceneAsset>{
    const bound=limits(this.options),signal=new LoadContext({signal:context.signalFor(request.signal)}).signalFor(this.options.signal),policy=mergeAssetRequestOptions(context.requestOptionsFor(request.url),request);
    checkAbort(signal);const bytes=await fetchBytes(context.resolve(request.url),signal,(p)=>request.onProgress?.({url:request.url,phase:"document",loadedBytes:p.loaded,...(p.total===undefined?{}:{totalBytes:p.total})}),{...policy,maxBytes:Math.min(bound.maxFileBytes,policy.maxBytes??bound.maxFileBytes)});
    const parsed=await parseKMZ(new Uint8Array(bytes),{...this.options,signal});checkAbort(signal);
    const dataUri=(uri:string):string=>{
      if(uri.startsWith("data:"))return uri;
      const path=parsed.aliases.get(uri)??archivePath(parsed.modelPath,uri),resource=parsed.resources.get(path);
      if(!resource)throw new Error(`KMZ_DEPENDENCY: archive entry not found: ${path}`);
      const mime=/\.png$/i.test(path)?"image/png":/\.jpe?g$/i.test(path)?"image/jpeg":undefined;
      if(!mime)throw new Error("KMZ_UNSUPPORTED_DEPENDENCY: only embedded PNG/JPEG textures are supported");
      return `data:${mime};base64,${base64(resource)}`;
    };
    const inner=await this.inner.parse(parsed.modelSource,{baseUrl:`archive://kmz/${parsed.modelPath}`,maxBytes:Math.min(bound.maxFileBytes,32*1024*1024),maxVertices:bound.maxVertices,resolveDependency:dataUri},new LoadContext({signal}));
    if(signal?.aborted){this.inner.dispose(inner);checkAbort(signal);}
    const loaderDiagnostics={...inner.loaderDiagnostics,features:[...inner.loaderDiagnostics.features,"kmz-native-import"],unsupportedFeatures:[...inner.loaderDiagnostics.unsupportedFeatures,...parsed.diagnostics]};
    const wrapper:LoadedLegacySceneAsset={...inner,url:request.url,legacyScene:{format:"kmz",diagnostics:parsed.diagnostics,dependencies:[]},get disposed(){return inner.disposed;},loaderDiagnostics,createScene:(opts)=>inner.createScene(opts),toJSON:()=>({...inner.toJSON(),url:request.url,loaderDiagnostics})};
    this.owned.set(wrapper,inner);
    try {request.onProgress?.({url:request.url,phase:"complete",loadedBytes:bytes.byteLength,totalBytes:bytes.byteLength});} catch(error){this.owned.delete(wrapper);this.inner.dispose(inner);throw error;}
    return wrapper;
  }
  dispose(asset:LoadedLegacySceneAsset):void{this.inner.dispose(this.owned.get(asset)??asset);this.owned.delete(asset);}
}
