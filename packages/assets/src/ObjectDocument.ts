import { Geometry, IndexBuffer, Texture, VertexBuffer, VertexFormat } from "@aura3d/rendering/asset-runtime";
import type { Material } from "@aura3d/rendering";
import {
  DirectionalLight, Group, HemisphereLight, InstancedMesh, Light, Mesh, OrthographicCamera, PerspectiveCamera, PointLight, RectAreaLight,
  Scene, SkinnedMesh, SpotLight, type Mat4, type SceneNode
} from "@aura3d/scene";
import type { AnimationClip } from "@aura3d/animation";
import { parseGeometry } from "./GeometryJSONParser.js";
import { materials } from "./MaterialLoader.js";

type ObjectDocumentClipParser = (entry: unknown) => AnimationClip;
const OBJECT_DOCUMENT_CLIP_PARSER_KEY = Symbol.for("aura3d.assets.objectDocumentClipParser");

/** Register the full `@aura3d/animation` clip parser when `JSONAssetLoaders` is loaded. */
export function registerObjectDocumentClipParser(parser: ObjectDocumentClipParser): void {
  (globalThis as Record<symbol, ObjectDocumentClipParser | undefined>)[OBJECT_DOCUMENT_CLIP_PARSER_KEY] = parser;
}

function normalizeQuat4(q: readonly number[]): [number, number, number, number] {
  const len = Math.hypot(q[0]!, q[1]!, q[2]!, q[3]!);
  return len > 1e-12 ? [q[0]! / len, q[1]! / len, q[2]! / len, q[3]! / len] : [0, 0, 0, 1];
}

function slerpQuat4(a: readonly number[], b: readonly number[], t: number): [number, number, number, number] {
  const qa = normalizeQuat4(a);
  let qb = normalizeQuat4(b);
  let dot = qa[0] * qb[0] + qa[1] * qb[1] + qa[2] * qb[2] + qa[3] * qb[3];
  if (dot < 0) { dot = -dot; qb = [-qb[0], -qb[1], -qb[2], -qb[3]]; }
  if (dot > 0.9995) {
    return normalizeQuat4([qa[0] + (qb[0] - qa[0]) * t, qa[1] + (qb[1] - qa[1]) * t, qa[2] + (qb[2] - qa[2]) * t, qa[3] + (qb[3] - qa[3]) * t]);
  }
  const theta = Math.acos(Math.min(1, Math.max(-1, dot)));
  const sinTheta = Math.sin(theta);
  const w1 = Math.sin((1 - t) * theta) / sinTheta;
  const w2 = Math.sin(t * theta) / sinTheta;
  return [qa[0] * w1 + qb[0] * w2, qa[1] * w1 + qb[1] * w2, qa[2] * w1 + qb[2] * w2, qa[3] * w1 + qb[3] * w2];
}

/** Pure fallback clip parser keeping `ObjectDocument` free of `@aura3d/animation` runtime imports. */
function parseFallbackClip(input: unknown): AnimationClip {
  const clip = record(input, "clip");
  if (!Array.isArray(clip.tracks)) throw new TypeError("Expected clip tracks");
  const fps = clip.fps ?? 1;
  if (typeof fps !== "number" || !Number.isFinite(fps) || fps <= 0) throw new RangeError("Expected positive fps");
  if (clip.duration !== undefined && typeof clip.duration !== "number") throw new TypeError("Expected numeric duration");
  if (clip.events !== undefined && !Array.isArray(clip.events)) throw new TypeError("Expected clip events");
  const modeOf = (mode: unknown): "linear" | "step" | "smooth" => {
    switch (mode) {
      case undefined: case 2301: case "linear": return "linear";
      case 2300: case "discrete": case "step": return "step";
      case 2302: case "smooth": return "smooth";
      default: throw new TypeError("Unsupported track interpolation");
    }
  };
  const tracks = clip.tracks.map((rawTrack) => {
    const tr = record(rawTrack, "track");
    let target: string;
    let valueType: string;
    let valueSize: number;
    let keyframes: Array<{ readonly time: number; readonly value: unknown; readonly interpolation: string }>;
    if (Array.isArray(tr.keyframes)) {
      if (typeof tr.target !== "string" || typeof tr.valueType !== "string") throw new TypeError("Expected track target and valueType");
      target = tr.target;
      valueType = tr.valueType;
      keyframes = tr.keyframes.map((entry, idx) => {
        const kf = record(entry, `keyframes[${idx}]`);
        return { time: number(kf.time, `keyframes[${idx}].time`), value: kf.value, interpolation: typeof kf.interpolation === "string" ? kf.interpolation : "linear" };
      });
      valueSize = typeof tr.valueSize === "number" ? tr.valueSize : valueType === "scalar" ? 1 : valueType === "quaternion" ? 4 : valueType === "vector3" || valueType === "color" ? 3 : 0;
    } else {
      if (typeof tr.name !== "string" || typeof tr.type !== "string") throw new TypeError("Expected track name and type");
      target = tr.name.replace(/^(?:.*\.)?bones\[([^\]]+)\]\./, "$1.").replace(/\.quaternion$/, ".rotation").replace(/\.position$/, ".translation");
      const rawTimes = tr.times;
      if (!Array.isArray(rawTimes) || !rawTimes.every(Number.isFinite)) throw new TypeError("Expected finite numbers for times");
      const times = rawTimes.map((t: number) => t / fps);
      const mode = modeOf(tr.interpolation);
      const lower = tr.type.toLowerCase();
      if (lower === "bool" || lower === "boolean" || lower === "string") {
        if (tr.interpolation !== undefined && mode !== "step") throw new TypeError("Boolean and string tracks require step interpolation");
        if (!Array.isArray(tr.values)) throw new TypeError("Expected track values");
        const discreteValues = tr.values;
        valueType = lower === "string" ? "string" : "boolean";
        valueSize = 0;
        keyframes = times.map((time, idx) => ({ time, value: discreteValues[idx], interpolation: "step" }));
      } else {
        const vals = tr.values;
        if (!Array.isArray(vals) || !vals.every(Number.isFinite)) throw new TypeError("Expected finite numbers for values");
        valueType = lower === "float" || lower === "number" || lower === "scalar" ? "scalar"
          : lower === "quaternion" ? "quaternion"
          : lower === "color" ? "color"
          : lower === "vector2" || lower === "vector4" ? "number-array"
          : lower === "vector" || lower === "vector3" ? "vector3"
          : (() => { throw new TypeError(`Unsupported track type ${lower}`); })();
        valueSize = valueType === "scalar" ? 1 : valueType === "quaternion" || lower === "vector4" ? 4 : lower === "vector2" ? 2 : 3;
        keyframes = times.map((time, idx) => ({
          time,
          value: valueSize === 1 ? vals[idx]! : vals.slice(idx * valueSize, idx * valueSize + valueSize),
          interpolation: mode
        }));
      }
    }
    const cloneValue = (v: unknown): unknown => (Array.isArray(v) ? [...v] : v);
    const duration = keyframes.length ? keyframes[keyframes.length - 1]!.time : 0;
    return {
      target,
      valueType,
      valueSize,
      keyframes,
      duration,
      sample(time: number): unknown {
        if (!Number.isFinite(time)) throw new Error("AnimationTrack sample time must be finite.");
        if (!keyframes.length) return undefined;
        if (time <= keyframes[0]!.time) return valueType === "quaternion" ? normalizeQuat4(keyframes[0]!.value as number[]) : cloneValue(keyframes[0]!.value);
        const last = keyframes[keyframes.length - 1]!;
        if (time >= last.time) return valueType === "quaternion" ? normalizeQuat4(last.value as number[]) : cloneValue(last.value);
        for (let i = 0; i < keyframes.length - 1; i += 1) {
          const a = keyframes[i]!;
          const b = keyframes[i + 1]!;
          if (time >= a.time && time <= b.time) {
            if (a.interpolation === "step" || b.time === a.time) return cloneValue(a.interpolation === "step" && b.time !== a.time && time >= b.time ? b.value : a.value);
            const t = (time - a.time) / (b.time - a.time);
            if (valueType === "scalar") return (a.value as number) + ((b.value as number) - (a.value as number)) * t;
            if (valueType === "quaternion") return slerpQuat4(a.value as number[], b.value as number[], t);
            if (Array.isArray(a.value) && Array.isArray(b.value)) {
              return (a.value as number[]).map((av, idx) => av + ((b.value as number[])[idx]! - av) * t);
            }
            return t < 1 ? cloneValue(a.value) : cloneValue(b.value);
          }
        }
        return cloneValue(last.value);
      },
      toJSON() {
        return { target, valueType, ...(valueType === "number-array" ? { valueSize } : {}), keyframes: keyframes.map((k) => ({ ...k, value: cloneValue(k.value) })) };
      }
    };
  });
  const trackDuration = tracks.reduce((max, t) => Math.max(max, t.duration), 0);
  const duration = clip.duration === undefined || clip.duration === -1 ? trackDuration : clip.duration;
  const name = typeof clip.name === "string" && clip.name.trim() ? clip.name : "clip-0";
  const events = Array.isArray(clip.events) ? clip.events.map((e) => ({ ...(e as Record<string, unknown>) })) : [];
  return {
    name,
    duration,
    tracks,
    events,
    toJSON() { return { name, duration, tracks: tracks.map((t) => t.toJSON()), events: events.map((e) => ({ ...e })) }; }
  } as unknown as AnimationClip;
}

function parseObjectClip(entry: unknown): AnimationClip {
  const parser = (globalThis as Record<symbol, ObjectDocumentClipParser | undefined>)[OBJECT_DOCUMENT_CLIP_PARSER_KEY];
  return parser ? parser(entry) : parseFallbackClip(entry);
}

type RecordJSON = Record<string, unknown>;
export interface ObjectSceneAsset {
  readonly scene: Scene;
  readonly object: SceneNode;
  readonly geometryLibrary: ReadonlyMap<string, Geometry>;
  readonly materialLibrary: ReadonlyMap<string, Material>;
  readonly textureLibrary: ReadonlyMap<string, Texture>;
  readonly animations: readonly AnimationClip[];
  readonly animationLibrary: ReadonlyMap<string, AnimationClip>;
  readonly unsupported: readonly string[];
  /** Snapshot the current hierarchy and the original resource descriptors. */
  toJSON(): RecordJSON;
  dispose(): void;
}

function record(value: unknown, path: string): RecordJSON {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${path} must be an object`);
  return value as RecordJSON;
}
function list(value: unknown, path: string): unknown[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error(`${path} must be an array`);
  return value;
}
function identifier(value: unknown, path: string): string {
  if (typeof value !== "string" || !value.trim()) throw new Error(`${path} requires a nonempty ID`);
  return value;
}
function number(value: unknown, path: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`${path} must be finite`);
  return value;
}
function vector(value: unknown, length: number, path: string): number[] {
  const elements = list(value, path);
  if (elements.length !== length) throw new Error(`${path} requires ${length} components`);
  return Array.from(elements, component => number(component, path));
}
function bool(value: unknown, path: string): boolean {
  if (typeof value !== "boolean") throw new Error(`${path} must be boolean`);
  return value;
}
function dictionary(value: unknown, path: string): Map<string, RecordJSON> {
  const result = new Map<string, RecordJSON>();
  for (const [index, entry] of list(value, path).entries()) {
    const descriptor = record(entry, `${path}[${index}]`);
    const key = identifier(descriptor.uuid, `${path}[${index}].uuid`);
    if (result.has(key)) throw new Error(`Duplicate ${path} UUID ${key}`);
    result.set(key, descriptor);
  }
  return result;
}
function reference(value: unknown, table: ReadonlyMap<string, unknown>, path: string): string {
  const id = identifier(value, path);
  if (!table.has(id)) throw new Error(`Unresolved reference ${path}: ${id}`);
  return id;
}
function copyData(value: unknown, path: string, depth = 0): unknown {
  if (depth > 512) throw new Error(`Excessive nesting at ${path}`);
  if (value === null || typeof value === "boolean" || typeof value === "string") return value;
  if (typeof value === "number") return number(value, path);
  if (Array.isArray(value)) return value.map((entry, i) => copyData(entry, `${path}[${i}]`, depth + 1));
  if (typeof value !== "object" || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) {
    throw new Error(`Unsupported ${typeof value} at ${path}`);
  }
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, copyData(v, `${path}.${k}`, depth + 1)]));
}
function buildCircleRingGeometry(innerRadius: number, outerRadius: number, segments: number, thetaStart: number, thetaLength: number): Geometry {
  const isCircle = innerRadius <= 0;
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  if (isCircle) {
    positions.push(0, 0, 0); normals.push(0, 0, 1); uvs.push(0.5, 0.5);
    for (let s = 0; s <= segments; s++) {
      const angle = thetaStart + (s / segments) * thetaLength;
      const x = outerRadius * Math.cos(angle), y = outerRadius * Math.sin(angle);
      positions.push(x, y, 0); normals.push(0, 0, 1);
      uvs.push((x / outerRadius + 1) * 0.5, (y / outerRadius + 1) * 0.5);
    }
    for (let s = 1; s <= segments; s++) indices.push(0, s, s + 1);
  } else {
    for (let r = 0; r <= 1; r++) {
      const rad = r === 0 ? innerRadius : outerRadius;
      for (let s = 0; s <= segments; s++) {
        const angle = thetaStart + (s / segments) * thetaLength;
        const x = rad * Math.cos(angle), y = rad * Math.sin(angle);
        positions.push(x, y, 0); normals.push(0, 0, 1);
        uvs.push((x / outerRadius + 1) * 0.5, (y / outerRadius + 1) * 0.5);
      }
    }
    const stride = segments + 1;
    for (let s = 0; s < segments; s++) {
      const a = s, b = s + 1, c = stride + s, d = stride + s + 1;
      indices.push(a, c, b, b, c, d);
    }
  }
  const vertexCount = positions.length / 3;
  const vb = new VertexBuffer(VertexFormat.P3N3T2, vertexCount);
  for (let i = 0; i < vertexCount; i++) {
    vb.setAttribute(i, "position", [positions[i * 3]!, positions[i * 3 + 1]!, positions[i * 3 + 2]!]);
    vb.setAttribute(i, "normal", [normals[i * 3]!, normals[i * 3 + 1]!, normals[i * 3 + 2]!]);
    vb.setAttribute(i, "uv", [uvs[i * 2]!, uvs[i * 2 + 1]!]);
  }
  return new Geometry(vb, new IndexBuffer(new Uint32Array(indices), vertexCount));
}

function buildPolyhedronGeometry(kind: "tetra" | "octa" | "icosa" | "dodeca", radius: number): Geometry {
  const phi = (1 + Math.sqrt(5)) / 2;
  const rawVerts: number[][] = kind === "tetra"
    ? [[1, 1, 1], [-1, -1, 1], [-1, 1, -1], [1, -1, -1]]
    : kind === "octa"
      ? [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]
      : kind === "icosa"
        ? [[-1, phi, 0], [1, phi, 0], [-1, -phi, 0], [1, -phi, 0], [0, -1, phi], [0, 1, phi], [0, -1, -phi], [0, 1, -phi], [phi, 0, -1], [phi, 0, 1], [-phi, 0, -1], [-phi, 0, 1]]
        : [
          [-1, -1, -1], [-1, -1, 1], [-1, 1, -1], [-1, 1, 1], [1, -1, -1], [1, -1, 1], [1, 1, -1], [1, 1, 1],
          [0, -1 / phi, -phi], [0, -1 / phi, phi], [0, 1 / phi, -phi], [0, 1 / phi, phi],
          [-1 / phi, -phi, 0], [-1 / phi, phi, 0], [1 / phi, -phi, 0], [1 / phi, phi, 0],
          [-phi, 0, -1 / phi], [phi, 0, -1 / phi], [-phi, 0, 1 / phi], [phi, 0, 1 / phi]
        ];
  const rawFaces: number[] = kind === "tetra"
    ? [2, 1, 0, 0, 3, 2, 1, 3, 0, 2, 3, 1]
    : kind === "octa"
      ? [0, 2, 4, 0, 4, 3, 0, 3, 5, 0, 5, 2, 1, 2, 5, 1, 5, 3, 1, 3, 4, 1, 4, 2]
      : kind === "icosa"
        ? [0,11,5, 0,5,1, 0,1,7, 0,7,10, 0,10,11, 1,5,9, 5,11,4, 11,10,2, 10,7,6, 7,1,8, 3,9,4, 3,4,2, 3,2,6, 3,6,8, 3,8,9, 4,9,5, 2,4,11, 6,2,10, 8,6,7, 9,8,1]
        : [
          3,11,7, 3,7,15, 3,15,13, 7,19,17, 7,17,6, 7,6,15, 17,4,8, 17,8,10, 17,10,6,
          8,0,16, 8,16,2, 8,2,10, 0,12,1, 0,1,18, 0,18,16, 6,10,2, 6,2,13, 6,13,15,
          2,16,18, 2,18,3, 2,3,13, 18,1,9, 18,9,11, 18,11,3, 4,14,12, 4,12,0, 4,0,8,
          11,9,5, 11,5,19, 11,19,7, 19,5,14, 19,14,4, 19,4,17, 1,12,14, 1,14,5, 1,5,9
        ];
  const vb = new VertexBuffer(VertexFormat.P3N3T2, rawFaces.length);
  for (let i = 0; i < rawFaces.length; i++) {
    const v = rawVerts[rawFaces[i]!]!;
    const len = Math.hypot(v[0]!, v[1]!, v[2]!) || 1;
    const nx = v[0]! / len, ny = v[1]! / len, nz = v[2]! / len;
    vb.setAttribute(i, "position", [nx * radius, ny * radius, nz * radius]);
    vb.setAttribute(i, "normal", [nx, ny, nz]);
    vb.setAttribute(i, "uv", [Math.atan2(nz, nx) / (2 * Math.PI) + 0.5, Math.asin(Math.max(-1, Math.min(1, ny))) / Math.PI + 0.5]);
  }
  return new Geometry(vb);
}

function makeGeometry(data: RecordJSON): Geometry {
  const dimension = (key: string, fallback = 1) => {
    const value = data[key] === undefined ? fallback : number(data[key], key);
    if (!(value > 0)) throw new RangeError(`Expected positive ${key}`);
    return value;
  };
  const nonNeg = (key: string, fallback = 0) => {
    const value = data[key] === undefined ? fallback : number(data[key], key);
    if (value < 0) throw new RangeError(`Expected non-negative ${key}`);
    return value;
  };
  function segments(key: string, fallback: number) {
    const size = data[key] === undefined ? fallback : number(data[key], key);
    if (!Number.isInteger(size) || size < 1 || size > 256) throw new Error(`Invalid ${key}`);
    return size;
  }
  const type = typeof data.type === "string" ? data.type.replace(/BufferGeometry$/, "Geometry") : "";
  if (type === "BoxGeometry") {
    const width = dimension("width"), height = dimension("height"), depth = dimension("depth");
    return Geometry.box({ widthSegments: segments("widthSegments", 1), heightSegments: segments("heightSegments", 1),
      depthSegments: segments("depthSegments", 1) }).scale(width, height, depth);
  }
  if (type === "SphereGeometry") return Geometry.uvSphere(dimension("radius"), segments("widthSegments", 32), segments("heightSegments", 16));
  if (type === "PlaneGeometry") {
    const width = dimension("width"), height = dimension("height");
    return Geometry.litPlane({ orientation: "xy", textured: true, widthSegments: segments("widthSegments", 1), heightSegments: segments("heightSegments", 1) }).scale(width, height, 1);
  }
  if (type === "CylinderGeometry") {
    return Geometry.cylinder({
      radiusTop: nonNeg("radiusTop", 1),
      radiusBottom: nonNeg("radiusBottom", 1),
      height: dimension("height"),
      segments: segments("radialSegments", 32)
    });
  }
  if (type === "ConeGeometry") {
    return Geometry.cone({
      radiusBottom: dimension("radius"),
      height: dimension("height"),
      segments: segments("radialSegments", 32)
    });
  }
  if (type === "CapsuleGeometry") {
    return Geometry.capsule({
      radius: dimension("radius"),
      bodyHeight: nonNeg("length", 1),
      segments: segments("radialSegments", 16)
    });
  }
  if (type === "TorusGeometry") {
    return Geometry.torus({
      radius: dimension("radius"),
      tube: dimension("tube", 0.4),
      arc: data.arc === undefined ? Math.PI * 2 : number(data.arc, "arc")
    });
  }
  if (type === "CircleGeometry") {
    return buildCircleRingGeometry(0, dimension("radius"), segments("segments", 32), data.thetaStart === undefined ? 0 : number(data.thetaStart, "thetaStart"), data.thetaLength === undefined ? Math.PI * 2 : number(data.thetaLength, "thetaLength"));
  }
  if (type === "RingGeometry") {
    return buildCircleRingGeometry(nonNeg("innerRadius", 0.5), dimension("outerRadius", 1), segments("thetaSegments", 32), data.thetaStart === undefined ? 0 : number(data.thetaStart, "thetaStart"), data.thetaLength === undefined ? Math.PI * 2 : number(data.thetaLength, "thetaLength"));
  }
  if (type === "TetrahedronGeometry") return buildPolyhedronGeometry("tetra", dimension("radius"));
  if (type === "OctahedronGeometry") return buildPolyhedronGeometry("octa", dimension("radius"));
  if (type === "IcosahedronGeometry") return buildPolyhedronGeometry("icosa", dimension("radius"));
  if (type === "DodecahedronGeometry") return buildPolyhedronGeometry("dodeca", dimension("radius"));
  return parseGeometry(data);
}

const fields = ["type", "uuid", "name", "matrix", "matrixAutoUpdate", "position", "quaternion", "scale",
  "layers", "visible", "frustumCulled", "renderOrder", "userData", "children", "animations"];
function linear(channel: number): number {
  const value = (channel & 255) / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function buildDocumentTextures(
  images: ReadonlyMap<string, RecordJSON>,
  textures: ReadonlyMap<string, RecordJSON>,
  provided: ReadonlyMap<string, Texture> | undefined
): { readonly library: Map<string, Texture>; readonly owned: Texture[] } {
  const library = new Map<string, Texture>();
  const owned: Texture[] = [];
  if (provided) for (const [id, tex] of provided) library.set(id, tex);
  for (const [id, texDef] of textures) {
    if (library.has(id)) continue;
    const imageId = texDef.image;
    const imageDef = typeof imageId === "string" ? images.get(imageId) : undefined;
    if (imageId !== undefined && !imageDef) throw new Error(`Unresolved reference textures[${id}].image: ${String(imageId)}`);
    const url = imageDef?.url;
    let width = 1;
    let height = 1;
    let data: Uint8Array = new Uint8Array([255, 255, 255, 255]);
    if (isRecord(url) && typeof url.width === "number" && typeof url.height === "number" && Array.isArray(url.data)) {
      width = url.width;
      height = url.height;
      data = Uint8Array.from(url.data.map((v) => Math.max(0, Math.min(255, Number(v) || 0))));
    }
    const colorSpace = texDef.colorSpace === "srgb" || texDef.encoding === 3001 ? "srgb" : "linear";
    const label = typeof texDef.name === "string" && texDef.name
      ? texDef.name
      : typeof url === "string"
        ? url
        : id;
    const texture = new Texture({ width, height, data, colorSpace, label });
    library.set(id, texture);
    owned.push(texture);
  }
  return { library, owned };
}

function isRecord(value: unknown): value is RecordJSON {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Object metadata versions 4.0–4.9. Resource arrays are indexed once by UUID before linking nodes. */
export function loadObjectDocument(input: unknown, options: { textures?: ReadonlyMap<string, Texture> } = {}): ObjectSceneAsset {
  const doc = record(copyData(typeof input === "string" ? JSON.parse(input) : input, "$"), "$");
  const meta = record(doc.metadata, "metadata");
  if (meta.type !== "Object" || number(meta.version, "metadata.version") < 4 || Number(meta.version) >= 5) {
    throw new Error("Unsupported object document metadata type or version");
  }
  const geometries = dictionary(doc.geometries, "geometries");
  const materialDefinitions = dictionary(doc.materials, "materials");
  const imageDefinitions = dictionary(doc.images, "images");
  const textureDefinitions = dictionary(doc.textures, "textures");
  const skeletonDefinitions = dictionary(doc.skeletons, "skeletons");
  const animations = dictionary(doc.animations, "animations");
  const geometryLibrary = new Map<string, Geometry>();
  const materialLibrary = new Map<string, Material>();
  const animationLibrary = new Map<string, AnimationClip>();
  const { library: textureLibrary, owned: ownedTextures } = buildDocumentTextures(imageDefinitions, textureDefinitions, options.textures);
  const unsupported = Object.keys(doc).filter(key => !["object", "metadata", "geometries", "materials", "images", "textures", "skeletons", "animations"].includes(key));
  const links = new Map<SceneNode, string[]>();
  const scene = new Scene();
  function dispose() {
    scene.dispose();
    for (const item of geometryLibrary.values()) item.dispose();
    for (const item of materialLibrary.values()) item.dispose();
    for (const item of ownedTextures) item.dispose();
    geometryLibrary.clear();
    materialLibrary.clear();
    textureLibrary.clear();
  }
  function read(entry: unknown, path: string, depth = 0): SceneNode {
    if (depth > 256) throw new Error(`Node depth exceeds 256 at ${path}`);
    const data = record(entry, path);
    const id = identifier(data.uuid, path + ".uuid");
    if (scene.getNodeById(id)) throw new Error(`Duplicate object UUID ${id}`);
    if (data.name !== undefined && typeof data.name !== "string") throw new Error(`Invalid ${path}.name`);
    const name = data.name ?? "";
    const accepted = new Set(fields);
    const numeric = (key: string) => {
      accepted.add(key);
      return data[key] === undefined ? undefined : number(data[key], path + "." + key);
    };
    const resolveMaterialRef = () => {
      if (Array.isArray(data.material)) {
        if (!data.material.length) throw new Error(`Empty material list at ${path}.material`);
        return reference(data.material[0], materialLibrary, path + ".material[0]");
      }
      return reference(data.material, materialLibrary, path + ".material");
    };
    let node: SceneNode;
    switch (data.type) {
      case "Scene": case "Group": node = scene.createGroup({ id, name }); break;
      case "Object3D": node = scene.createObject3D({ id, name }); break;
      case "Bone":
        node = scene.createObject3D({ id, name });
        node.userData = { ...node.userData, objectDocumentType: "Bone" };
        break;
      case "Mesh":
        accepted.add("material"); accepted.add("geometry");
        node = scene.createMesh({ id, name, renderable: {
          geometry: reference(data.geometry, geometryLibrary, path + ".geometry"),
          material: resolveMaterialRef()
        } });
        break;
      case "SkinnedMesh": {
        accepted.add("material"); accepted.add("geometry"); accepted.add("bindMode"); accepted.add("bindMatrix"); accepted.add("skeleton");
        const skinned = scene.createSkinnedMesh({ id, name, renderable: {
          geometry: reference(data.geometry, geometryLibrary, path + ".geometry"),
          material: resolveMaterialRef()
        } });
        const skinMeta: RecordJSON = { objectDocumentType: "SkinnedMesh" };
        if (typeof data.bindMode === "string") skinMeta.bindMode = data.bindMode;
        if (data.bindMatrix !== undefined) skinMeta.bindMatrix = vector(data.bindMatrix, 16, path + ".bindMatrix");
        if (typeof data.skeleton === "string") {
          skinMeta.skeleton = data.skeleton;
          const skelDef = skeletonDefinitions.get(data.skeleton);
          if (skelDef) skinMeta.skeletonDefinition = copyData(skelDef, path + ".skeleton");
        }
        skinned.userData = { ...skinned.userData, ...skinMeta };
        node = skinned;
        break;
      }
      case "InstancedMesh": {
        accepted.add("material"); accepted.add("geometry"); accepted.add("count"); accepted.add("instanceMatrix"); accepted.add("instanceColor");
        const count = data.count === undefined ? 0 : number(data.count, path + ".count");
        if (!Number.isInteger(count) || count < 0) throw new Error(`Invalid ${path}.count`);
        const rawMatrices = isRecord(data.instanceMatrix) && Array.isArray(data.instanceMatrix.array)
          ? data.instanceMatrix.array.map((v, idx) => number(v, `${path}.instanceMatrix.array[${idx}]`))
          : undefined;
        const rawColors = isRecord(data.instanceColor) && Array.isArray(data.instanceColor.array)
          ? data.instanceColor.array.map((v, idx) => number(v, `${path}.instanceColor.array[${idx}]`))
          : undefined;
        const instanced = scene.createInstancedMesh({ id, name, renderable: {
          geometry: reference(data.geometry, geometryLibrary, path + ".geometry"),
          material: resolveMaterialRef(),
          ...(rawMatrices ? { instanceTransforms: Float32Array.from(rawMatrices) } : {}),
          ...(rawColors ? { instanceColors: Float32Array.from(rawColors) } : {})
        } });
        instanced.userData = { ...instanced.userData, objectDocumentType: "InstancedMesh", count };
        node = instanced;
        break;
      }
      case "Line": case "LineSegments": case "LineLoop": case "Points": {
        accepted.add("material"); accepted.add("geometry");
        node = scene.createMesh({ id, name, renderable: {
          geometry: reference(data.geometry, geometryLibrary, path + ".geometry"),
          material: resolveMaterialRef()
        } });
        node.userData = { ...node.userData, objectDocumentType: data.type };
        break;
      }
      case "Sprite": {
        accepted.add("material"); accepted.add("center");
        const spriteMat = data.material !== undefined ? resolveMaterialRef() : undefined;
        const spriteGeoId = "__sprite_quad__" + id;
        if (spriteMat && !geometryLibrary.has(spriteGeoId)) {
          geometryLibrary.set(spriteGeoId, Geometry.litPlane({ orientation: "xy", textured: true }));
        }
        node = spriteMat
          ? scene.createMesh({ id, name, renderable: { geometry: spriteGeoId, material: spriteMat } })
          : scene.createObject3D({ id, name });
        const center = data.center !== undefined ? vector(data.center, 2, path + ".center") : [0.5, 0.5];
        node.userData = { ...node.userData, objectDocumentType: "Sprite", center, ...(spriteMat ? { spriteMaterial: spriteMat } : {}) };
        break;
      }
      case "LOD": {
        accepted.add("autoUpdate"); accepted.add("levels");
        node = scene.createGroup({ id, name });
        const levels = list(data.levels, path + ".levels").map((entry, idx) => {
          const item = record(entry, `${path}.levels[${idx}]`);
          return {
            object: identifier(item.object, `${path}.levels[${idx}].object`),
            distance: number(item.distance ?? 0, `${path}.levels[${idx}].distance`),
            ...(item.hysteresis !== undefined ? { hysteresis: number(item.hysteresis, `${path}.levels[${idx}].hysteresis`) } : {})
          };
        });
        node.userData = {
          ...node.userData,
          objectDocumentType: "LOD",
          autoUpdate: data.autoUpdate === undefined ? true : bool(data.autoUpdate, path + ".autoUpdate"),
          levels
        };
        break;
      }
      case "PerspectiveCamera":
        node = scene.createPerspectiveCamera({ id, name, near: numeric("near"), far: numeric("far"), zoom: numeric("zoom"),
          aspect: numeric("aspect"), fovYRadians: (numeric("fov") ?? 50) * Math.PI / 180, filmGauge: numeric("filmGauge"),
          filmOffset: numeric("filmOffset"), filmOffsetMode: "film", focus: numeric("focus") });
        break;
      case "OrthographicCamera":
        node = scene.createOrthographicCamera({ id, name, near: numeric("near"), far: numeric("far"), zoom: numeric("zoom"),
          left: numeric("left"), right: numeric("right"), top: numeric("top"), bottom: numeric("bottom") });
        break;
      case "AmbientLight": {
        const hex = numeric("color") ?? 0xffffff;
        if (!Number.isInteger(hex) || hex < 0 || hex > 0xffffff) throw new Error(`Invalid ${path}.color`);
        const intensity = numeric("intensity") ?? 1;
        node = scene.createObject3D({ id, name });
        node.userData = { ...node.userData, objectDocumentType: "AmbientLight", color: hex, intensity };
        break;
      }
      case "HemisphereLight": {
        const light = new HemisphereLight(name, id);
        scene.registerNode(light);
        light.intensity = numeric("intensity") ?? 1;
        const hex = numeric("color") ?? 0xffffff;
        if (!Number.isInteger(hex) || hex < 0 || hex > 0xffffff) throw new Error(`Invalid ${path}.color`);
        light.color = [linear(hex >> 16), linear(hex >> 8), linear(hex)];
        const groundHex = numeric("groundColor") ?? 0xffffff;
        if (!Number.isInteger(groundHex) || groundHex < 0 || groundHex > 0xffffff) throw new Error(`Invalid ${path}.groundColor`);
        light.groundColor = [linear(groundHex >> 16), linear(groundHex >> 8), linear(groundHex)];
        node = light;
        break;
      }
      case "PointLight": case "DirectionalLight": case "SpotLight": case "RectAreaLight": {
        const light = new ({ PointLight, DirectionalLight, SpotLight, RectAreaLight })[data.type](name, id);
        scene.registerNode(light);
        light.intensity = numeric("intensity") ?? 1;
        const hex = numeric("color") ?? 0xffffff;
        if (!Number.isInteger(hex) || hex < 0 || hex > 0xffffff) throw new Error(`Invalid ${path}.color`);
        light.color = [linear(hex >> 16), linear(hex >> 8), linear(hex)];
        accepted.add("castShadow");
        if (data.castShadow !== undefined) light.castsShadow = bool(data.castShadow, path + ".castShadow");
        if (light instanceof PointLight || light instanceof SpotLight) {
          const distance = numeric("distance");
          if (distance === 0) unsupported.push(path + ".distance");
          else if (distance !== undefined) light.range = distance;
          light.decay = numeric("decay") ?? 2;
        }
        if (light instanceof SpotLight) {
          light.angle = numeric("angle") ?? Math.PI / 3;
          light.penumbra = numeric("penumbra") ?? 0;
        }
        if (light instanceof RectAreaLight) {
          light.width = numeric("width") ?? 10;
          light.height = numeric("height") ?? 10;
        }
        node = light;
        break;
      }
      default: throw new Error(`Unsupported object type at ${path}.type`);
    }
    for (const key of Object.keys(data)) if (!accepted.has(key)) unsupported.push(path + "." + key);
    if (data.matrix !== undefined) {
      node.transform.setLocalMatrix(vector(data.matrix, 16, path + ".matrix") as Mat4,
        { matrixAutoUpdate: data.matrixAutoUpdate === undefined || bool(data.matrixAutoUpdate, path + ".matrixAutoUpdate") });
    } else {
      if (data.position !== undefined) node.transform.setPosition(...vector(data.position, 3, path + ".position") as [number, number, number]);
      if (data.scale !== undefined) node.transform.setScale(...vector(data.scale, 3, path + ".scale") as [number, number, number]);
      if (data.quaternion !== undefined) node.transform.setRotation(...vector(data.quaternion, 4, path + ".quaternion") as [number, number, number, number]);
    }
    if (data.visible !== undefined) node.visible = bool(data.visible, path + ".visible");
    if (data.frustumCulled !== undefined) node.frustumCulled = bool(data.frustumCulled, path + ".frustumCulled");
    if (data.layers !== undefined) {
      const mask = number(data.layers, path + ".layers");
      if (!Number.isInteger(mask) || mask < -2147483648 || mask > 4294967295) throw new Error(`Invalid ${path}.layers`);
      node.layerMask = mask >>> 0;
    }
    if (data.renderOrder !== undefined) node.renderOrder = number(data.renderOrder, path + ".renderOrder");
    if (data.userData !== undefined) node.userData = { ...node.userData, ...record(data.userData, path + ".userData") };
    links.set(node, list(data.animations, path + ".animations").map(id => reference(id, animationLibrary, path + ".animations")));
    list(data.children, path + ".children").forEach((child, i) => node.addChild(read(child, `${path}.children[${i}]`, depth + 1)));
    return node;
  }
  try {
    for (const [id, data] of geometries) geometryLibrary.set(id, makeGeometry(data));
    for (const [id, data] of materialDefinitions) {
      const material = materials.parse(data, { textures: textureLibrary });
      materialLibrary.set(id, material.createMaterial());
      for (const message of material.diagnostics) unsupported.push(`materials[${id}].${message}`);
    }
    for (const [id, data] of animations) animationLibrary.set(id, parseObjectClip(data));
    const object = read(doc.object, "object");
    scene.root.addChild(object);
    scene.update();
    return { scene, object, geometryLibrary, materialLibrary, textureLibrary, animationLibrary, animations: [...animationLibrary.values()], unsupported, dispose,
      toJSON() {
        scene.update();
        const root = writeNode(object, "object", links, geometries, materialDefinitions);
        if (record(doc.object, "object").type === "Scene") root.type = "Scene";
        return { metadata: { version: 4.7, type: "Object", generator: "Aura3D" }, object: root,
          geometries: copyData([...geometries.values()], "geometries"), materials: copyData([...materialDefinitions.values()], "materials"),
          ...(imageDefinitions.size ? { images: copyData([...imageDefinitions.values()], "images") } : {}),
          ...(textureDefinitions.size ? { textures: copyData([...textureDefinitions.values()], "textures") } : {}),
          ...(skeletonDefinitions.size ? { skeletons: copyData([...skeletonDefinitions.values()], "skeletons") } : {}),
          animations: copyData([...animations.values()], "animations") };
      } };
  } catch (error) { dispose(); throw error; }
}

function writeNode(node: SceneNode, path: string, links: Map<SceneNode, string[]>, geometries: Map<string, RecordJSON>, materials: Map<string, RecordJSON>): RecordJSON {
  for (const hook of ["onBeforeRender", "onAfterRender", "onBeforeShadow", "onAfterShadow"] as const) {
    if (node[hook]) throw new Error(`Unsupported callback at ${path}.${hook}`);
  }
  const docType = typeof node.userData?.objectDocumentType === "string" ? node.userData.objectDocumentType : undefined;
  const cleanUserData = { ...node.userData };
  delete cleanUserData.objectDocumentType;
  const data: RecordJSON = { uuid: node.id, name: node.name, type: docType ?? (node instanceof Group ? "Group" : "Object3D"),
    visible: node.visible, layers: node.layerMask, renderOrder: node.renderOrder, frustumCulled: node.frustumCulled,
    matrix: [...node.transform.localMatrix], matrixAutoUpdate: node.transform.matrixAutoUpdate,
    userData: copyData(cleanUserData, path + ".userData"), animations: [...(links.get(node) ?? [])],
    children: node.children.map((child, i) => writeNode(child, `${path}.children[${i}]`, links, geometries, materials)) };
  if (docType === "Sprite") {
    data.type = "Sprite";
    if (Array.isArray(cleanUserData.center)) data.center = [...cleanUserData.center];
    if (typeof cleanUserData.spriteMaterial === "string") data.material = reference(cleanUserData.spriteMaterial, materials, path + ".material");
    delete (data.userData as RecordJSON).center;
    delete (data.userData as RecordJSON).spriteMaterial;
  } else if (docType === "LOD") {
    data.type = "LOD";
    data.autoUpdate = cleanUserData.autoUpdate ?? true;
    data.levels = copyData(cleanUserData.levels ?? [], path + ".levels");
    delete (data.userData as RecordJSON).autoUpdate;
    delete (data.userData as RecordJSON).levels;
  } else if (docType === "AmbientLight") {
    data.type = "AmbientLight";
    data.color = cleanUserData.color ?? 0xffffff;
    data.intensity = cleanUserData.intensity ?? 1;
    delete (data.userData as RecordJSON).color;
    delete (data.userData as RecordJSON).intensity;
  } else if (node instanceof SkinnedMesh && node.renderable) {
    Object.assign(data, {
      type: "SkinnedMesh",
      geometry: reference(node.renderable.geometry, geometries, path + ".geometry"),
      material: reference(node.renderable.material, materials, path + ".material"),
      ...(cleanUserData.bindMode ? { bindMode: cleanUserData.bindMode } : {}),
      ...(cleanUserData.bindMatrix ? { bindMatrix: cleanUserData.bindMatrix } : {}),
      ...(cleanUserData.skeleton ? { skeleton: cleanUserData.skeleton } : {})
    });
    delete (data.userData as RecordJSON).bindMode;
    delete (data.userData as RecordJSON).bindMatrix;
    delete (data.userData as RecordJSON).skeleton;
    delete (data.userData as RecordJSON).skeletonDefinition;
  } else if (node instanceof InstancedMesh && node.renderable) {
    Object.assign(data, {
      type: "InstancedMesh",
      geometry: reference(node.renderable.geometry, geometries, path + ".geometry"),
      material: reference(node.renderable.material, materials, path + ".material"),
      count: typeof cleanUserData.count === "number" ? cleanUserData.count : Math.floor((node.renderable.instanceTransforms?.length ?? 0) / 16),
      ...(node.renderable.instanceTransforms ? { instanceMatrix: { itemSize: 16, type: "Float32Array", array: [...node.renderable.instanceTransforms], normalized: false } } : {}),
      ...(node.renderable.instanceColors ? { instanceColor: { itemSize: 3, type: "Float32Array", array: [...node.renderable.instanceColors], normalized: false } } : {})
    });
    delete (data.userData as RecordJSON).count;
  } else if (node instanceof Mesh && node.renderable) {
    Object.assign(data, {
      type: docType && ["Line", "LineSegments", "LineLoop", "Points"].includes(docType) ? docType : "Mesh",
      geometry: reference(node.renderable.geometry, geometries, path + ".geometry"),
      material: reference(node.renderable.material, materials, path + ".material")
    });
  }
  if (node instanceof PerspectiveCamera || node instanceof OrthographicCamera) {
    Object.assign(data, { near: node.near, far: node.far, zoom: node.zoom });
    if (node instanceof PerspectiveCamera) Object.assign(data, { type: "PerspectiveCamera", aspect: node.aspect, fov: node.fovYRadians * 180 / Math.PI,
      filmGauge: node.filmGauge, filmOffset: node.filmOffset, focus: node.focus });
    else Object.assign(data, { type: "OrthographicCamera", left: node.left, right: node.right, top: node.top, bottom: node.bottom });
  }
  if (node instanceof Light) {
    const toHex = (raw: typeof node.color) => {
      const c = Array.isArray(raw) ? raw : [raw.x, raw.y, raw.z];
      return c.reduce((total, value) => total * 256 + Math.round(255 * Math.min(1, Math.max(0,
        value <= 0.0031308 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - 0.055))), 0);
    };
    const hex = toHex(node.color);
    Object.assign(data, {
      type: ({ directional: "DirectionalLight", point: "PointLight", spot: "SpotLight", "rect-area": "RectAreaLight", hemisphere: "HemisphereLight" })[node.kind],
      color: hex, intensity: node.intensity,
      ...(node instanceof HemisphereLight ? { groundColor: toHex(node.groundColor) } : { castShadow: node.castsShadow })
    });
    if (node instanceof PointLight || node instanceof SpotLight) Object.assign(data, { distance: node.range, decay: node.decay });
    if (node instanceof SpotLight) Object.assign(data, { angle: node.angle, penumbra: node.penumbra });
    if (node instanceof RectAreaLight) Object.assign(data, { width: node.width, height: node.height });
  }
  return data;
}

export const scene = { load: loadObjectDocument };

(globalThis as Record<symbol, typeof loadObjectDocument | undefined>)[Symbol.for("aura3d.assets.loadObjectDocument")] = loadObjectDocument;
