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
interface Layer {
  id: number;
  name: string;
  pivot: number[];
  parent?: number;
  points: number[];
  polygons: number[][];
  tags: Map<number, number>;
  uv?: Channel;
  color?: Channel;
}
interface Surface { color: number[]; clip?: number; doubleSided?: boolean }

function surfaceFields(reader: Reader, surface: Surface, wide: boolean, diagnostics: Set<string>, depth = 0) {
  check(depth < 12, "surface nesting limit");
  for (const [tag, chunk] of reader.chunks(!wide)) {
    const id = tag === "FORM" ? chunk.tag() : tag;
    if (id === "COLR") surface.color = [chunk.float(), chunk.float(), chunk.float(), 1];
    else if (id === "SIDE") surface.doubleSided = chunk.u16() === 3;
    else if (id === "IMAG") surface.clip = chunk.vx();
    else if (id === "BLOK" || id === "IMAP") {
      if (id === "IMAP") {
        if (wide) chunk.skip(10);
        else chunk.string();
      }
      surfaceFields(chunk, surface, wide, diagnostics, depth + 1);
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
    current = { id, name, pivot, points: [], polygons: [], tags: new Map() };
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
      check(current && c.tag() === "FACE", "expected FACE polygons in layer");
      while (c.left) {
        const count = c.u16() & 1023;
        corners += (count - 2) * 3;
        check(count >= 3 && corners <= bound.maxElements, "invalid polygon or vertex limit");
        const face = Array.from({ length: count }, () => c.vx());
        current.polygons.push(face);
        polygonCount++;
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
      const key = width === 2 ? "uv" : "color";
      const channel: Channel = current[key] ??= { name, points: new Map(), seams: new Map() };
      if (channel.name !== name) { diagnostics.add("LWO secondary maps omitted"); continue; }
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
  function material(name: string) {
    const existing = materialIds.get(name);
    if (existing !== undefined) return existing;
    const surface = surfaces.get(name);
    let index: number | undefined;
    if (surface?.clip !== undefined) {
      const uri = clips.get(surface.clip);
      check(uri && uri === uri.trim() && !/^(?:[a-z][a-z0-9+.-]*:|\/)|[\x00-\x1f]/i.test(uri), "missing or non-relative still image");
      index = textureIds.get(uri);
      if (index === undefined) {
        check(images.length < 256, "texture count limit");
        index = images.push({ uri }) - 1;
        textureIds.set(uri, index);
      }
    }
    materialIds.set(name, materials.length);
    const [r = 1, g = 1, b = 1] = surface?.color ?? [];
    return materials.push({ name, doubleSided: surface?.doubleSided, pbrMetallicRoughness: {
      metallicFactor: 0, roughnessFactor: 1, baseColorFactor: [r, g, b, 1],
      ...(index === undefined ? {} : { baseColorTexture: { index } })
    } }) - 1;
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
    for (const map of [l.color, l.uv]) {
      if (!map) continue;
      for (const p of map.points.keys()) check(p < l.points.length / 3, "bad map point");
      for (const [polygon, seam] of map.seams) {
        const points = new Set(l.polygons[polygon]);
        for (const p of seam.keys()) check(points.has(p), "bad discontinuous map reference");
      }
    }
    const stride = 3 + (l.uv ? 2 : 0) + (l.color ? 4 : 0);
    for (const face of l.polygons) total += (face.length - 2) * 3 * stride * 4;
  });
  check(total <= maxBytes, "decoded byte limit");
  const buffer = new Float32Array(total / 4);
  const bufferViews: { buffer: number; byteOffset: number; byteLength: number }[] = [];
  const accessors: NonNullable<GLTFJson["accessors"]>[number][] = [];
  let offset = 0;
  layers.forEach((l, i) => {
    if (!l.polygons.length) return;
    const groups = new Map<number, number[]>();
    l.polygons.forEach((_, polygon) => {
      const tag = l.tags.get(polygon);
      const index = material(tag === undefined ? "Default" : tags[tag]!);
      const group = groups.get(index) ?? [];
      group.push(polygon);
      groups.set(index, group);
    });
    const primitives = [];
    for (const [material, polygons] of groups) {
      check(accessors.length < 65536, "surface group limit");
      const count = polygons.reduce((sum, p) => sum + (l.polygons[p]!.length - 2) * 3, 0);
      const attributes: Record<string, number> = {};
      function channel(name: string, type: "VEC2" | "VEC3" | "VEC4", width: number) {
        const bufferView = bufferViews.push({ buffer: 0, byteOffset: offset * 4, byteLength: width * count * 4 }) - 1;
        attributes[name] = accessors.push({ bufferView, componentType: 5126, type, count }) - 1;
        const start = offset;
        offset += width * count;
        return start;
      }
      let position = channel("POSITION", "VEC3", 3);
      let uv = l.uv ? channel("TEXCOORD_0", "VEC2", 2) : 0;
      let color = l.color ? channel("COLOR_0", "VEC4", 4) : 0;
      for (const polygon of polygons) {
        const face = l.polygons[polygon]!;
        // Reverse winding after reflection in Z. Each emitted triangle has
        // independent attribute slots, even at a shared source point.
        for (let k = 2; k < face.length; k++) {
          for (const point of [face[0]!, face[k]!, face[k - 1]!]) {
            check(point < l.points.length / 3, "invalid vertex index");
            for (let axis = 0; axis < 3; axis++) {
              const v = Math.fround(l.points[point * 3 + axis]! - l.pivot[axis]!);
              check(Number.isFinite(v), "position overflow");
              buffer[position++] = v;
            }
            if (l.uv) {
              const value = l.uv.seams.get(polygon)?.get(point) ?? l.uv.points.get(point);
              buffer[uv++] = value?.[0] ?? 0;
              buffer[uv++] = 1 - (value?.[1] ?? 0);
            }
            if (l.color) {
              buffer.set(l.color.seams.get(polygon)?.get(point) ?? l.color.points.get(point) ?? [1, 1, 1, 1], color);
              color += 4;
            }
          }
        }
      }
      primitives.push({ material, attributes });
    }
    nodes[i]!.mesh = meshes.push({ name: l.name, primitives }) - 1;
  });
  return {
    asset: { version: "2.0", generator: "Aura3D LightWave" }, scene: 0, scenes: [{ nodes: roots }], nodes, meshes, materials,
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
