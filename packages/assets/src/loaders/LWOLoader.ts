import { mergeAssetRequestOptions, type AssetLoader, type AssetLoadRequest } from "../AssetLoader.js";
import type { BuiltinFormatLimits } from "../builtin-formats/shared.js";
import { inspectBrowserImageDimensions } from "../BrowserImageDimensions.js";
import { GLTFLoader, type GLTFAsset, type GLTFJson } from "../GLTFLoader.js";
import { LoadContext } from "../LoadContext.js";
import { fetchBytes } from "../LoaderFetch.js";

export interface LWOImport {
  readonly format: "LWO2" | "LWO3";
  readonly polygonCount: number;
  readonly dependencies: readonly string[];
  readonly diagnostics: readonly string[];
  readonly gltf: GLTFJson;
}

const caps = { maxFileBytes: 32 << 20, maxElements: 750_000, maxDecodedBytes: 64 << 20, maxPixels: 16 << 20 };
export type LWOImportOptions = Partial<Pick<BuiltinFormatLimits, keyof typeof caps>>;

function limits(options: LWOImportOptions) {
  const result = { ...caps };
  for (const key of Object.keys(caps) as (keyof typeof caps)[]) {
    const n = options[key] ?? caps[key];
    if (!Number.isSafeInteger(n) || n < 1) throw new RangeError(`LWO_LIMIT: invalid ${key}`);
    result[key] = Math.min(n, caps[key]);
  }
  return result;
}

const text = new TextDecoder();
function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(`LWO_INVALID: ${message}`);
}

// All offsets are relative to the supplied byte view. Each subreader owns
// exactly its payload, including neither its header nor the IFF alignment byte.
class Reader {
  constructor(readonly data: DataView, private at = 0, private end = data.byteLength) {}
  get left() { return this.end - this.at; }
  skip(size: number) {
    check(size <= this.left, "truncated chunk");
    this.at += size;
    return this.at - size;
  }
  u16() { return this.data.getUint16(this.skip(2)); }
  u32() { return this.data.getUint32(this.skip(4)); }
  vx() {
    const high = this.u16();
    return high < 0xff00 ? high : ((high & 255) << 16) | this.u16();
  }
  float() {
    const v = this.data.getFloat32(this.skip(4));
    check(Number.isFinite(v), "non-finite scalar");
    return v;
  }
  tag() {
    const start = this.skip(4);
    return String.fromCharCode(...new Uint8Array(this.data.buffer, this.data.byteOffset + start, 4));
  }
  string() {
    const start = this.at;
    while (this.data.getUint8(this.skip(1))) check(this.at - start <= 4096, "string too long");
    const length = this.at - start - 1;
    if (!(length & 1)) this.skip(1);
    return text.decode(new Uint8Array(this.data.buffer, this.data.byteOffset + start, length));
  }
  *chunks(short = false): Generator<[string, Reader]> {
    while (this.left) {
      const tag = this.tag(), length = short ? this.u16() : this.u32();
      const start = this.skip(length);
      this.skip(length & 1);
      yield [tag, new Reader(this.data, start, start + length)];
    }
  }
}

type Channel = { name: string; points: Map<number, number[]>; seams: Map<number, Map<number, number[]>> };
type PolygonKind = "face" | "subpatch" | "curve";
interface LayerPolygon { kind: PolygonKind; vertices: number[] }
interface Layer {
  id: number;
  name: string;
  pivot: number[];
  parent?: number;
  points: number[];
  polygons: LayerPolygon[];
  tags: Map<number, number>;
  uvs: Channel[];
  color?: Channel;
}
interface SurfaceMap { clip: number; vmap?: string; scale?: number }
interface Surface {
  color: number[];
  alpha?: number;
  metallic?: number;
  roughness?: number;
  glossiness?: number;
  specular?: number;
  luminosity?: number;
  emissiveColor?: [number, number, number];
  doubleSided?: boolean;
  baseColorMap?: SurfaceMap;
  normalMap?: SurfaceMap;
  emissiveMap?: SurfaceMap;
  metallicRoughnessMap?: SurfaceMap;
  metallicMapped?: boolean;
  occlusionMap?: SurfaceMap;
}

interface TextureBlock {
  channel?: string;
  clip?: number;
  vmap?: string;
  enabled: boolean;
  scale?: number;
}

const KNOWN_IMAP_TAGS = new Set(["CHAN", "ENAB", "OPAC", "NEGA", "AXIS", "IMAG", "VMAP", "WRAP", "WRPW", "WRPH", "AAST", "PIXB", "TMAP", "PROJ"]);

function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

function readBlockFields(reader: Reader, block: TextureBlock, wide: boolean, depth = 0): void {
  check(depth < 12, "surface block nesting limit");
  for (const [tag, chunk] of reader.chunks(!wide)) {
    const id = tag === "FORM" ? chunk.tag() : tag;
    if (id === "CHAN" && chunk.left >= 4) block.channel = chunk.tag();
    else if (id === "ENAB" && chunk.left >= 2) block.enabled = chunk.u16() !== 0;
    else if (id === "IMAG" && chunk.left >= 2) block.clip = chunk.vx();
    else if (id === "VMAP" && chunk.left >= 1) block.vmap = chunk.string();
    else if (id === "OPAC" && chunk.left >= 6) {
      chunk.u16(); // opacity type
      block.scale = chunk.float();
    } else if (id === "IMAP") {
      if (wide) {
        // LWO3 IMAP chunks may begin with either a 10-byte header or direct subchunks.
        if (chunk.left >= 10) {
          const probe = new Reader(chunk.data, chunk.skip(0), chunk.skip(0) + 4);
          if (!KNOWN_IMAP_TAGS.has(probe.tag())) chunk.skip(10);
        }
      } else if (chunk.left > 0) {
        chunk.string();
      }
      readBlockFields(chunk, block, wide, depth + 1);
    } else if (id === "BLOK") {
      readBlockFields(chunk, block, wide, depth + 1);
    }
  }
}

function assignBlockToSurface(surface: Surface, block: TextureBlock): void {
  if (!block.enabled || block.clip === undefined) return;
  const entry: SurfaceMap = { clip: block.clip, vmap: block.vmap, scale: block.scale };
  const channel = (block.channel ?? "COLR").toUpperCase();
  if (channel === "COLR" || channel === "DIFF") surface.baseColorMap = entry;
  else if (channel === "BUMP" || channel === "NORM") surface.normalMap = entry;
  else if (channel === "LUMI" || channel === "EMIS") surface.emissiveMap = entry;
  else if (channel === "ROUG" || channel === "GLOS" || channel === "SPEC") {
    surface.metallicRoughnessMap = entry;
  } else if (channel === "METL") {
    surface.metallicRoughnessMap = entry;
    surface.metallicMapped = true;
  } else if (channel === "OCCL") surface.occlusionMap = entry;
  else if (!surface.baseColorMap) surface.baseColorMap = entry;
}

function surfaceFields(reader: Reader, surface: Surface, wide: boolean, diagnostics: Set<string>, depth = 0) {
  check(depth < 12, "surface nesting limit");
  for (const [tag, chunk] of reader.chunks(!wide)) {
    const id = tag === "FORM" ? chunk.tag() : tag;
    if (id === "COLR") surface.color = [chunk.float(), chunk.float(), chunk.float(), 1];
    else if (id === "SIDE") surface.doubleSided = chunk.u16() === 3;
    else if (id === "METL" && chunk.left >= 4) surface.metallic = clamp01(chunk.float());
    else if (id === "ROUG" && chunk.left >= 4) surface.roughness = clamp01(chunk.float());
    else if (id === "GLOS" && chunk.left >= 4) surface.glossiness = clamp01(chunk.float());
    else if (id === "SPEC" && chunk.left >= 4) surface.specular = clamp01(chunk.float());
    else if (id === "LUMI" && chunk.left >= 4) surface.luminosity = Math.max(0, chunk.float());
    else if ((id === "EMIS" || id === "LCLR") && chunk.left >= 12) {
      surface.emissiveColor = [Math.max(0, chunk.float()), Math.max(0, chunk.float()), Math.max(0, chunk.float())];
    } else if (id === "TRAN" && chunk.left >= 4) surface.alpha = clamp01(1 - clamp01(chunk.float()));
    else if (id === "IMAG") surface.baseColorMap = { clip: chunk.vx() };
    else if (id === "BLOK") {
      const block: TextureBlock = { enabled: true };
      readBlockFields(chunk, block, wide, depth + 1);
      assignBlockToSurface(surface, block);
    } else if (id === "IMAP") {
      const block: TextureBlock = { enabled: true };
      if (wide) {
        if (chunk.left >= 10) {
          const probe = new Reader(chunk.data, chunk.skip(0), chunk.skip(0) + 4);
          if (!KNOWN_IMAP_TAGS.has(probe.tag())) chunk.skip(10);
        }
      } else if (chunk.left > 0) {
        chunk.string();
      }
      readBlockFields(chunk, block, wide, depth + 1);
      assignBlockToSurface(surface, block);
    } else if (id === "NTAG" || id === "NODS") diagnostics.add("LWO procedural shading nodes omitted");
  }
}

/** Parse a complete LightWave object before resolving any external clip.
 * Positions and pivots are converted from LightWave's left-handed space.
 * Polygon corners remain distinct so VMAD overrides cannot bleed across seams. */
export function parseLWO(input: ArrayBuffer | Uint8Array, options: LWOImportOptions = {}): LWOImport {
  const bound = limits(options);
  check(input.byteLength <= bound.maxFileBytes, "file byte limit");
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const file = new Reader(new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength));
  check(file.tag() === "FORM" && file.u32() === file.left, "truncated or invalid FORM");
  const format = file.tag();
  check(format === "LWO2" || format === "LWO3", "unsupported version");
  const layers: Layer[] = [], ids = new Map<number, number>(), tags: string[] = [];
  const surfaces = new Map<string, Surface>(), clips = new Map<number, string>(), diagnostics = new Set<string>();
  let current: Layer | undefined, points = 0, corners = 0, polygonCount = 0, records = 0, chunks = 0;
  function layer(id: number, name: string, pivot: number[]): Layer {
    check(!ids.has(id) && layers.length < 4096, "duplicate or excessive layers");
    ids.set(id, layers.length);
    current = { id, name, pivot, points: [], polygons: [], tags: new Map(), uvs: [] };
    layers.push(current);
    return current;
  }
  for (const [tag, c] of file.chunks()) {
    check(++chunks <= 100_000, "chunk count limit");
    const wide = tag === "FORM", id = wide ? c.tag() : tag;
    if (id === "LAYR") {
      const number = c.u16();
      c.skip(2);
      const pivot = [c.float(), c.float(), -c.float()];
      const l = layer(number, c.string(), pivot);
      const parent = c.left ? c.u16() : 0xffff;
      if (parent !== 0xffff) l.parent = parent;
    } else if (id === "TAGS") {
      while (c.left) {
        check(tags.length < 65536, "tag count limit");
        tags.push(c.string());
      }
    } else if (id === "SURF") {
      if (wide) c.skip(8);
      const name = c.string();
      c.string(); // source surface
      const surface = { color: [1, 1, 1, 1] };
      surfaceFields(c, surface, wide, diagnostics);
      surfaces.set(name, surface);
    } else if (id === "CLIP") {
      if (wide) c.skip(8);
      const index = c.u32();
      for (const [kind, image] of c.chunks(!wide)) {
        if ((kind === "FORM" ? image.tag() : kind) !== "STIL") continue;
        if (kind === "FORM") image.skip(8);
        clips.set(index, image.string().replaceAll("\\", "/"));
      }
    } else if (id === "PNTS") {
      const l = current ?? layer(0, "Layer", [0, 0, 0]);
      points += c.left / 12;
      check(c.left % 12 === 0 && points <= bound.maxElements, "invalid point size or count limit");
      while (c.left) l.points.push(c.float(), c.float(), -c.float());
    } else if (id === "POLS") {
      check(current, "polygons outside layer");
      const polyType = c.tag();
      check(
        polyType === "FACE" || polyType === "PTCH" || polyType === "SUBP" || polyType === "CURV" || polyType === "BONE" || polyType === "MBAL",
        `unsupported polygon type: ${polyType}`,
      );
      while (c.left) {
        const count = c.u16() & 1023;
        if (polyType === "MBAL") {
          check(count >= 1, "invalid metaball polygon");
          for (let k = 0; k < count; k++) c.vx();
          diagnostics.add("LWO metaball points omitted");
          continue;
        }
        if (polyType === "CURV" || polyType === "BONE") {
          corners += Math.max(0, count - 1) * 2;
          check(count >= 2 && corners <= bound.maxElements, "invalid curve or vertex limit");
          const vertices = Array.from({ length: count }, () => c.vx());
          current.polygons.push({ kind: "curve", vertices });
          polygonCount++;
        } else {
          const isSubpatch = polyType === "PTCH" || polyType === "SUBP";
          const emittedVerts = isSubpatch && count >= 4 ? count * 3 : (count - 2) * 3;
          corners += emittedVerts;
          check(count >= 3 && corners <= bound.maxElements, "invalid polygon or vertex limit");
          const vertices = Array.from({ length: count }, () => c.vx());
          current.polygons.push({ kind: isSubpatch ? "subpatch" : "face", vertices });
          polygonCount++;
        }
      }
    } else if (id === "PTAG" && c.tag() === "SURF") {
      check(current, "surface tags outside layer");
      while (c.left) {
        check(current.tags.size < bound.maxElements, "polygon tags limit");
        current.tags.set(c.vx(), c.u16());
      }
    } else if (id === "VMAP" || id === "VMAD") {
      check(current, "vertex map outside layer");
      const type = c.tag(), size = c.u16(), name = c.string();
      const width = type === "TXUV" ? 2 : type === "RGB " ? 3 : type === "RGBA" ? 4 : 0;
      if (!width) { diagnostics.add(`LWO map omitted: ${type}`); continue; }
      check(width === size, "invalid map dimensions");
      let channel: Channel;
      if (width === 2) {
        let existing = current.uvs.find(uv => uv.name === name);
        if (!existing) {
          check(current.uvs.length < 8, "too many UV maps");
          existing = { name, points: new Map(), seams: new Map() };
          current.uvs.push(existing);
        }
        channel = existing;
      } else {
        channel = current.color ??= { name, points: new Map(), seams: new Map() };
        if (channel.name !== name) { diagnostics.add("LWO secondary color maps omitted"); continue; }
      }
      while (c.left) {
        check(++records <= 4 * bound.maxElements, "map record limit");
        const point = c.vx(), polygon = id === "VMAD" ? c.vx() : undefined;
        const value = Array.from({ length: width }, () => c.float());
        if (width === 3) value.push(1);
        if (polygon === undefined) channel.points.set(point, value);
        else {
          const seam = channel.seams.get(polygon) ?? new Map<number, number[]>();
          seam.set(point, value);
          channel.seams.set(polygon, seam);
        }
      }
    }
  }
  check(polygonCount, "no polygons");
  const gltf = project(layers, ids, tags, surfaces, clips, bound.maxDecodedBytes);
  return { format, polygonCount, dependencies: gltf.images?.map(image => image.uri!) ?? [], diagnostics: [...diagnostics], gltf };
}

function base64(bytes: Uint8Array) {
  let raw = "";
  for (let offset = 0; offset < bytes.length; offset += 16384) raw += String.fromCharCode(...bytes.subarray(offset, offset + 16384));
  return btoa(raw);
}

function project(layers: Layer[], ids: Map<number, number>, tags: string[], surfaces: Map<string, Surface>, clips: Map<number, string>, maxBytes: number): GLTFJson {
  const meshes: NonNullable<GLTFJson["meshes"]>[number][] = [];
  const materials: NonNullable<GLTFJson["materials"]>[number][] = [];
  const images: { uri: string }[] = [], materialIds = new Map<string, number>(), textureIds = new Map<string, number>();
  const extensionsUsed = new Set<string>();

  function resolveTexture(map: SurfaceMap | undefined, uvNames: readonly string[]): { index: number; texCoord?: number; scale?: number } | undefined {
    if (!map) return undefined;
    const uri = clips.get(map.clip);
    check(uri && uri === uri.trim() && !/^(?:[a-z][a-z0-9+.-]*:|\/)|[\x00-\x1f]/i.test(uri), "missing or non-relative still image");
    let index = textureIds.get(uri);
    if (index === undefined) {
      check(images.length < 256, "texture count limit");
      index = images.push({ uri }) - 1;
      textureIds.set(uri, index);
    }
    const texCoord = map.vmap ? uvNames.indexOf(map.vmap) : -1;
    return {
      index,
      ...(texCoord > 0 ? { texCoord } : {}),
      ...(map.scale !== undefined ? { scale: map.scale } : {}),
    };
  }

  function material(name: string, uvNames: readonly string[]) {
    const cacheKey = `${name}\0${uvNames.join("\0")}`;
    const existing = materialIds.get(cacheKey);
    if (existing !== undefined) return existing;
    const surface = surfaces.get(name);
    const baseColorTex = resolveTexture(surface?.baseColorMap, uvNames);
    const normalTex = resolveTexture(surface?.normalMap, uvNames);
    const emissiveTex = resolveTexture(surface?.emissiveMap, uvNames);
    const mrTex = resolveTexture(surface?.metallicRoughnessMap, uvNames);
    const occlusionTex = resolveTexture(surface?.occlusionMap, uvNames);

    const [r = 1, g = 1, b = 1] = surface?.color ?? [];
    const alpha = surface?.alpha ?? 1;
    const metallicFactor = surface?.metallic !== undefined
      ? surface.metallic
      : surface?.metallicMapped ? 1 : 0;
    const roughnessFactor = surface?.roughness !== undefined
      ? surface.roughness
      : surface?.glossiness !== undefined
        ? clamp01(1 - surface.glossiness)
        : 1;
    let emissiveFactor: [number, number, number] | undefined;
    if (surface?.emissiveColor) {
      const scale = surface.luminosity ?? 1;
      emissiveFactor = [
        surface.emissiveColor[0] * scale,
        surface.emissiveColor[1] * scale,
        surface.emissiveColor[2] * scale,
      ];
    } else if (surface?.luminosity && surface.luminosity > 0) {
      emissiveFactor = [r * surface.luminosity, g * surface.luminosity, b * surface.luminosity];
    } else if (emissiveTex) {
      emissiveFactor = [1, 1, 1];
    }

    if (surface?.specular !== undefined) {
      extensionsUsed.add("KHR_materials_specular");
    }
    const mat: NonNullable<GLTFJson["materials"]>[number] = {
      name,
      doubleSided: surface?.doubleSided,
      ...(alpha < 1 ? { alphaMode: "BLEND" } : {}),
      pbrMetallicRoughness: {
        metallicFactor,
        roughnessFactor,
        baseColorFactor: [r, g, b, alpha],
        ...(baseColorTex ? { baseColorTexture: { index: baseColorTex.index, ...(baseColorTex.texCoord ? { texCoord: baseColorTex.texCoord } : {}) } } : {}),
        ...(mrTex ? { metallicRoughnessTexture: { index: mrTex.index, ...(mrTex.texCoord ? { texCoord: mrTex.texCoord } : {}) } } : {}),
      },
      ...(normalTex ? { normalTexture: { index: normalTex.index, ...(normalTex.texCoord ? { texCoord: normalTex.texCoord } : {}), ...(normalTex.scale !== undefined ? { scale: normalTex.scale } : {}) } } : {}),
      ...(occlusionTex ? { occlusionTexture: { index: occlusionTex.index, ...(occlusionTex.texCoord ? { texCoord: occlusionTex.texCoord } : {}) } } : {}),
      ...(emissiveTex ? { emissiveTexture: { index: emissiveTex.index, ...(emissiveTex.texCoord ? { texCoord: emissiveTex.texCoord } : {}) } } : {}),
      ...(emissiveFactor ? { emissiveFactor } : {}),
      ...(surface?.specular !== undefined ? { extensions: { KHR_materials_specular: { specularFactor: surface.specular } } } : {}),
    };
    materialIds.set(cacheKey, materials.length);
    return materials.push(mat) - 1;
  }

  function polygonVertexCount(poly: LayerPolygon): number {
    if (poly.kind === "curve") return (poly.vertices.length - 1) * 2;
    if (poly.kind === "subpatch" && poly.vertices.length >= 4) return poly.vertices.length * 3;
    return (poly.vertices.length - 2) * 3;
  }

  const roots: number[] = [];
  const nodes = layers.map(l => ({
    name: l.name, children: [] as number[], mesh: undefined as number | undefined,
    translation: [0, 0, 0] as [number, number, number], extras: { layer: l.id, pivot: l.pivot, polygons: l.polygons.length }
  }));
  let total = 0;
  layers.forEach((l, i) => {
    let parent = l.parent, depth = 0;
    while (parent !== undefined) {
      const p = ids.get(parent);
      check(p !== undefined && ++depth <= 128, "missing parent, cycle or hierarchy depth limit");
      if (depth === 1) nodes[p]!.children.push(i);
      parent = layers[p]!.parent;
    }
    if (!depth) roots.push(i);
    const origin = l.parent === undefined ? [0, 0, 0] : layers[ids.get(l.parent)!]!.pivot;
    for (let axis = 0; axis < 3; axis++) nodes[i]!.translation[axis] = l.pivot[axis]! - origin[axis]!;
    for (const [polygon, tag] of l.tags) check(polygon < l.polygons.length && tag < tags.length, "bad surface reference");
    for (const map of [l.color, ...l.uvs]) {
      if (!map) continue;
      for (const p of map.points.keys()) check(p < l.points.length / 3, "bad map point");
      for (const [polygon, seam] of map.seams) {
        const poly = l.polygons[polygon];
        const points = new Set(poly?.vertices);
        for (const p of seam.keys()) check(points.has(p), "bad discontinuous map reference");
      }
    }
    const stride = 3 + l.uvs.length * 2 + (l.color ? 4 : 0);
    for (const poly of l.polygons) total += polygonVertexCount(poly) * stride * 4;
  });
  check(total <= maxBytes, "decoded byte limit");
  const buffer = new Float32Array(total / 4);
  const bufferViews: { buffer: number; byteOffset: number; byteLength: number }[] = [];
  const accessors: NonNullable<GLTFJson["accessors"]>[number][] = [];
  let offset = 0;
  layers.forEach((l, i) => {
    if (!l.polygons.length) return;
    const uvNames = l.uvs.map(uv => uv.name);
    const groups = new Map<string, { material: number; mode: 1 | 4; polygons: number[] }>();
    l.polygons.forEach((poly, polygon) => {
      const tag = l.tags.get(polygon);
      const matIndex = material(tag === undefined ? "Default" : tags[tag]!, uvNames);
      const mode: 1 | 4 = poly.kind === "curve" ? 1 : 4;
      const key = `${matIndex}:${mode}`;
      let group = groups.get(key);
      if (!group) {
        group = { material: matIndex, mode, polygons: [] };
        groups.set(key, group);
      }
      group.polygons.push(polygon);
    });
    const primitives = [];
    for (const group of groups.values()) {
      check(accessors.length < 65536, "surface group limit");
      const count = group.polygons.reduce((sum, p) => sum + polygonVertexCount(l.polygons[p]!), 0);
      const attributes: Record<string, number> = {};
      function channel(name: string, type: "VEC2" | "VEC3" | "VEC4", width: number) {
        const bufferView = bufferViews.push({ buffer: 0, byteOffset: offset * 4, byteLength: width * count * 4 }) - 1;
        attributes[name] = accessors.push({ bufferView, componentType: 5126, type, count }) - 1;
        const start = offset;
        offset += width * count;
        return start;
      }
      let position = channel("POSITION", "VEC3", 3);
      const uvOffsets = l.uvs.map((_, uvIndex) => channel(`TEXCOORD_${uvIndex}`, "VEC2", 2));
      let color = l.color ? channel("COLOR_0", "VEC4", 4) : 0;

      const writeCorner = (polygon: number, point: number) => {
        check(point < l.points.length / 3, "invalid vertex index");
        for (let axis = 0; axis < 3; axis++) {
          const v = Math.fround(l.points[point * 3 + axis]! - l.pivot[axis]!);
          check(Number.isFinite(v), "position overflow");
          buffer[position++] = v;
        }
        for (let uvIndex = 0; uvIndex < l.uvs.length; uvIndex++) {
          const uvMap = l.uvs[uvIndex]!;
          const value = uvMap.seams.get(polygon)?.get(point) ?? uvMap.points.get(point);
          const idx = uvOffsets[uvIndex]!;
          buffer[idx] = value?.[0] ?? 0;
          buffer[idx + 1] = 1 - (value?.[1] ?? 0);
          uvOffsets[uvIndex] = idx + 2;
        }
        if (l.color) {
          buffer.set(l.color.seams.get(polygon)?.get(point) ?? l.color.points.get(point) ?? [1, 1, 1, 1], color);
          color += 4;
        }
      };

      const writeCentroid = (polygon: number, face: number[]) => {
        const inv = 1 / face.length;
        const cx = [0, 0, 0];
        const uvSum = l.uvs.map(() => [0, 0]);
        const colSum = [0, 0, 0, 0];
        for (const point of face) {
          check(point < l.points.length / 3, "invalid vertex index");
          for (let axis = 0; axis < 3; axis++) {
            const v = Math.fround(l.points[point * 3 + axis]! - l.pivot[axis]!);
            check(Number.isFinite(v), "position overflow");
            cx[axis]! += v * inv;
          }
          for (let uvIndex = 0; uvIndex < l.uvs.length; uvIndex++) {
            const uvMap = l.uvs[uvIndex]!;
            const value = uvMap.seams.get(polygon)?.get(point) ?? uvMap.points.get(point);
            uvSum[uvIndex]![0]! += (value?.[0] ?? 0) * inv;
            uvSum[uvIndex]![1]! += (1 - (value?.[1] ?? 0)) * inv;
          }
          if (l.color) {
            const value = l.color.seams.get(polygon)?.get(point) ?? l.color.points.get(point) ?? [1, 1, 1, 1];
            for (let c = 0; c < 4; c++) colSum[c]! += (value[c] ?? 1) * inv;
          }
        }
        buffer[position++] = Math.fround(cx[0]!);
        buffer[position++] = Math.fround(cx[1]!);
        buffer[position++] = Math.fround(cx[2]!);
        for (let uvIndex = 0; uvIndex < l.uvs.length; uvIndex++) {
          const idx = uvOffsets[uvIndex]!;
          buffer[idx] = uvSum[uvIndex]![0]!;
          buffer[idx + 1] = uvSum[uvIndex]![1]!;
          uvOffsets[uvIndex] = idx + 2;
        }
        if (l.color) {
          buffer.set(colSum, color);
          color += 4;
        }
      };

      for (const polygon of group.polygons) {
        const poly = l.polygons[polygon]!;
        const face = poly.vertices;
        if (poly.kind === "curve") {
          for (let k = 0; k < face.length - 1; k++) {
            writeCorner(polygon, face[k]!);
            writeCorner(polygon, face[k + 1]!);
          }
        } else if (poly.kind === "subpatch" && face.length >= 4) {
          // Symmetric centroid subdivision for SubPatch/Catmull-Clark control polygons (reversed winding after Z flip).
          for (let k = 0; k < face.length; k++) {
            const next = (k + 1) % face.length;
            writeCentroid(polygon, face);
            writeCorner(polygon, face[next]!);
            writeCorner(polygon, face[k]!);
          }
        } else {
          // Reverse winding after reflection in Z. Each emitted triangle has
          // independent attribute slots, even at a shared source point.
          for (let k = 2; k < face.length; k++) {
            for (const point of [face[0]!, face[k]!, face[k - 1]!]) {
              writeCorner(polygon, point);
            }
          }
        }
      }
      primitives.push({ material: group.material, attributes, ...(group.mode !== 4 ? { mode: group.mode } : {}) });
    }
    nodes[i]!.mesh = meshes.push({ name: l.name, primitives }) - 1;
  });
  return {
    asset: { version: "2.0", generator: "Aura3D LightWave" }, scene: 0, scenes: [{ nodes: roots }], nodes, meshes, materials,
    ...(extensionsUsed.size ? { extensionsUsed: [...extensionsUsed] } : {}),
    images, textures: images.map((_, source) => ({ source })), accessors, bufferViews,
    buffers: [{ byteLength: total, uri: `data:application/octet-stream;base64,${base64(new Uint8Array(buffer.buffer))}` }]
  };
}

function imagePixels(data: ArrayBuffer, mime: string) {
  const view = new DataView(data);
  if (mime === "PNG") return view.getUint32(16) * view.getUint32(20);
  // The browser image validator has already checked the JPEG structure.
  let at = 2;
  while (at + 8 < data.byteLength) {
    while (at < data.byteLength && view.getUint8(at) === 255) at++;
    const marker = view.getUint8(at++);
    if (marker >= 0xc0 && marker <= 0xc3) return view.getUint16(at + 3) * view.getUint16(at + 5);
    const length = view.getUint16(at);
    check(length >= 2, "bad JPEG marker");
    at += length;
  }
  throw new Error("LWO_INVALID: unsupported JPEG");
}

/** Lazy built-in loader. Resolve only referenced color images after full object validation. */
export class LWOLoader implements AssetLoader<GLTFAsset> {
  readonly type = "lwo";
  private readonly inner = new GLTFLoader();
  private readonly assets = new WeakMap<GLTFAsset, GLTFAsset>();
  private readonly bounds: typeof caps;
  constructor(options: LWOImportOptions = {}) { this.bounds = limits(options); }
  canLoad(request: AssetLoadRequest) {
    return request.type === this.type || /\.lwo(?:[?#]|$)/i.test(request.url) || /^data:(?:model\/vnd\.lwo|application\/x-lwo)[;,]/i.test(request.url);
  }
  async load(request: AssetLoadRequest, context: LoadContext): Promise<GLTFAsset> {
    const resolvedUrl = context.resolve(request.url);
    const signal = context.signalFor(request.signal);
    signal?.throwIfAborted();
    const settings = mergeAssetRequestOptions(context.requestOptionsFor(resolvedUrl), request);
    const maxBytes = Math.min(this.bounds.maxFileBytes, settings.maxBytes ?? Infinity);
    const data = await fetchBytes(resolvedUrl, signal, p => request.onProgress?.({
      url: resolvedUrl, phase: "document", loadedBytes: p.loaded, totalBytes: p.total
    }), { ...settings, maxBytes });
    signal?.throwIfAborted();
    const parsed = parseLWO(data, this.bounds);
    const child = context.child(resolvedUrl, undefined, settings);
    const images = [];
    let remaining = this.bounds.maxFileBytes, pixels = 0;
    for (const path of parsed.dependencies) {
      signal?.throwIfAborted();
      const url = child.resolve(path), options = child.requestOptionsFor(url);
      check(remaining > 0, "image byte limit");
      const bytes = await fetchBytes(url, signal, undefined, { ...options, maxBytes: Math.min(remaining, options.maxBytes ?? Infinity) });
      remaining -= bytes.byteLength;
      const type = inspectBrowserImageDimensions(bytes, url);
      check(type === "PNG" || type === "JPEG", "expected PNG or JPEG");
      pixels += imagePixels(bytes, type);
      check(pixels <= this.bounds.maxPixels, "image pixel limit");
      images.push({ uri: `data:image/${type.toLowerCase()};base64,${base64(new Uint8Array(bytes))}` });
    }
    signal?.throwIfAborted();
    const url = `data:model/gltf+json,${encodeURIComponent(JSON.stringify({ ...parsed.gltf, images }))}`;
    const asset = await this.inner.load({ url, type: "gltf", signal }, new LoadContext({ signal }));
    const loaderDiagnostics = {
      ...asset.loaderDiagnostics, features: [...asset.loaderDiagnostics.features, "lwo-native-import"],
      unsupportedFeatures: [...asset.loaderDiagnostics.unsupportedFeatures, ...parsed.diagnostics]
    };
    const result: GLTFAsset = {
      ...asset, url: request.url, loaderDiagnostics, get disposed() { return asset.disposed; },
      createScene: opts => asset.createScene(opts), toJSON: () => ({ ...asset.toJSON(), url: request.url, loaderDiagnostics })
    };
    this.assets.set(result, asset);
    return result;
  }
  dispose(asset: GLTFAsset) { this.inner.dispose(this.assets.get(asset) ?? asset); }
}
