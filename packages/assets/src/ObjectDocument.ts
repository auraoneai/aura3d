import { Geometry, type Material, type Texture } from "@aura3d/rendering";
import {
  DirectionalLight, Group, Light, Mesh, OrthographicCamera, PerspectiveCamera, PointLight, RectAreaLight,
  Scene, SpotLight, type Mat4, type SceneNode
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
function makeGeometry(data: RecordJSON): Geometry {
  const dimension = (key: string) => {
    const value = data[key] === undefined ? 1 : number(data[key], key);
    if (!(value > 0)) throw new RangeError(`Expected positive ${key}`);
    return value;
  };
  function segments(key: string, fallback: number) {
    const size = data[key] === undefined ? fallback : number(data[key], key);
    if (!Number.isInteger(size) || size < 1 || size > 256) throw new Error(`Invalid ${key}`);
    return size;
  }
  if (data.type === "BoxGeometry") {
    const width = dimension("width"), height = dimension("height"), depth = dimension("depth");
    return Geometry.box({ widthSegments: segments("widthSegments", 1), heightSegments: segments("heightSegments", 1),
      depthSegments: segments("depthSegments", 1) }).scale(width, height, depth);
  }
  if (data.type === "SphereGeometry") return Geometry.uvSphere(dimension("radius"), segments("widthSegments", 32), segments("heightSegments", 16));
  return parseGeometry(data);
}

const fields = ["type", "uuid", "name", "matrix", "matrixAutoUpdate", "position", "quaternion", "scale",
  "layers", "visible", "frustumCulled", "renderOrder", "userData", "children", "animations"];
function linear(channel: number): number {
  const value = (channel & 255) / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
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
  const animations = dictionary(doc.animations, "animations");
  const geometryLibrary = new Map<string, Geometry>();
  const materialLibrary = new Map<string, Material>();
  const animationLibrary = new Map<string, AnimationClip>();
  const unsupported = Object.keys(doc).filter(key => !["object", "metadata", "geometries", "materials", "animations"].includes(key));
  const links = new Map<SceneNode, string[]>();
  const scene = new Scene();
  function dispose() {
    scene.dispose();
    for (const item of geometryLibrary.values()) item.dispose();
    for (const item of materialLibrary.values()) item.dispose();
    geometryLibrary.clear();
    materialLibrary.clear();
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
    let node: SceneNode;
    switch (data.type) {
      case "Scene": case "Group": node = scene.createGroup({ id, name }); break;
      case "Object3D": node = scene.createObject3D({ id, name }); break;
      case "Mesh":
        accepted.add("material"); accepted.add("geometry");
        node = scene.createMesh({ id, name, renderable: {
          geometry: reference(data.geometry, geometryLibrary, path + ".geometry"),
          material: reference(data.material, materialLibrary, path + ".material")
        } });
        break;
      case "PerspectiveCamera":
        node = scene.createPerspectiveCamera({ id, name, near: numeric("near"), far: numeric("far"), zoom: numeric("zoom"),
          aspect: numeric("aspect"), fovYRadians: (numeric("fov") ?? 50) * Math.PI / 180, filmGauge: numeric("filmGauge"),
          filmOffset: numeric("filmOffset"), filmOffsetMode: "film", focus: numeric("focus") });
        break;
      case "OrthographicCamera":
        node = scene.createOrthographicCamera({ id, name, near: numeric("near"), far: numeric("far"), zoom: numeric("zoom"),
          left: numeric("left"), right: numeric("right"), top: numeric("top"), bottom: numeric("bottom") });
        break;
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
    if (data.userData !== undefined) node.userData = record(data.userData, path + ".userData");
    links.set(node, list(data.animations, path + ".animations").map(id => reference(id, animationLibrary, path + ".animations")));
    list(data.children, path + ".children").forEach((child, i) => node.addChild(read(child, `${path}.children[${i}]`, depth + 1)));
    return node;
  }
  try {
    for (const [id, data] of geometries) geometryLibrary.set(id, makeGeometry(data));
    for (const [id, data] of materialDefinitions) {
      const material = materials.parse(data, options);
      materialLibrary.set(id, material.createMaterial());
      for (const message of material.diagnostics) unsupported.push(`materials[${id}].${message}`);
    }
    for (const [id, data] of animations) animationLibrary.set(id, parseObjectClip(data));
    const object = read(doc.object, "object");
    scene.root.addChild(object);
    scene.update();
    return { scene, object, geometryLibrary, materialLibrary, animationLibrary, animations: [...animationLibrary.values()], unsupported, dispose,
      toJSON() {
        scene.update();
        const root = writeNode(object, "object", links, geometries, materialDefinitions);
        if (record(doc.object, "object").type === "Scene") root.type = "Scene";
        return { metadata: { version: 4.7, type: "Object", generator: "Aura3D" }, object: root,
          geometries: copyData([...geometries.values()], "geometries"), materials: copyData([...materialDefinitions.values()], "materials"),
          animations: copyData([...animations.values()], "animations") };
      } };
  } catch (error) { dispose(); throw error; }
}

function writeNode(node: SceneNode, path: string, links: Map<SceneNode, string[]>, geometries: Map<string, RecordJSON>, materials: Map<string, RecordJSON>): RecordJSON {
  for (const hook of ["onBeforeRender", "onAfterRender", "onBeforeShadow", "onAfterShadow"] as const) {
    if (node[hook]) throw new Error(`Unsupported callback at ${path}.${hook}`);
  }
  const data: RecordJSON = { uuid: node.id, name: node.name, type: node instanceof Group ? "Group" : "Object3D",
    visible: node.visible, layers: node.layerMask, renderOrder: node.renderOrder, frustumCulled: node.frustumCulled,
    matrix: [...node.transform.localMatrix], matrixAutoUpdate: node.transform.matrixAutoUpdate,
    userData: copyData(node.userData, path + ".userData"), animations: [...(links.get(node) ?? [])],
    children: node.children.map((child, i) => writeNode(child, `${path}.children[${i}]`, links, geometries, materials)) };
  if (node instanceof Mesh && node.renderable) Object.assign(data, { type: "Mesh",
    geometry: reference(node.renderable.geometry, geometries, path + ".geometry"),
    material: reference(node.renderable.material, materials, path + ".material") });
  if (node instanceof PerspectiveCamera || node instanceof OrthographicCamera) {
    Object.assign(data, { near: node.near, far: node.far, zoom: node.zoom });
    if (node instanceof PerspectiveCamera) Object.assign(data, { type: "PerspectiveCamera", aspect: node.aspect, fov: node.fovYRadians * 180 / Math.PI,
      filmGauge: node.filmGauge, filmOffset: node.filmOffset, focus: node.focus });
    else Object.assign(data, { type: "OrthographicCamera", left: node.left, right: node.right, top: node.top, bottom: node.bottom });
  }
  if (node instanceof Light) {
    const color = Array.isArray(node.color) ? node.color : [node.color.x, node.color.y, node.color.z];
    const hex = color.reduce((total, value) => total * 256 + Math.round(255 * Math.min(1, Math.max(0,
      value <= 0.0031308 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - 0.055))), 0);
    Object.assign(data, { type: ({ directional: "DirectionalLight", point: "PointLight", spot: "SpotLight", "rect-area": "RectAreaLight" })[node.kind],
      color: hex, intensity: node.intensity, castShadow: node.castsShadow });
    if (node instanceof PointLight || node instanceof SpotLight) Object.assign(data, { distance: node.range, decay: node.decay });
    if (node instanceof SpotLight) Object.assign(data, { angle: node.angle, penumbra: node.penumbra });
    if (node instanceof RectAreaLight) Object.assign(data, { width: node.width, height: node.height });
  }
  return data;
}

export const scene = { load: loadObjectDocument };

(globalThis as Record<symbol, typeof loadObjectDocument | undefined>)[Symbol.for("aura3d.assets.loadObjectDocument")] = loadObjectDocument;
