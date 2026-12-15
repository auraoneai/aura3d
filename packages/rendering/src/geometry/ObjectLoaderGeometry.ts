import type { Geometry, GeometryGroup } from "../Geometry";
import { decodeComponent, TYPED_ARRAYS } from "./GeometryAttribute";
import type { GeometryJSON } from "./GeometryOps";

type Attribute = GeometryJSON["attributes"][number];
type Morph = NonNullable<GeometryJSON["morphTargets"]>[number];
const channels = { position: "positions", normal: "normals", tangent: "tangents", color: "colors" } as const;
type Channel = keyof typeof channels;

interface LoaderAttribute {
  readonly type: string;
  readonly array: readonly number[];
  readonly itemSize: number;
  readonly normalized: boolean;
  readonly name?: string;
}

/** Standalone ObjectLoader BufferGeometry payload. Morph data is exported as relative deltas. */
export interface ObjectLoaderGeometryJSON {
  readonly metadata: { readonly version: 4.7; readonly type: "BufferGeometry"; readonly generator: string };
  readonly type: "BufferGeometry";
  readonly data: {
    readonly attributes: Readonly<Record<string, LoaderAttribute>>;
    readonly index?: { readonly type: "Uint16Array" | "Uint32Array"; readonly array: readonly number[] };
    readonly groups?: readonly GeometryGroup[];
    readonly morphAttributes?: Partial<Record<Channel, LoaderAttribute[]>>;
    readonly morphTargetsRelative?: true;
  };
}

function fail(path: string, reason: string): never {
  throw new TypeError(`ObjectLoader geometry ${path}: ${reason}`);
}

function object(value: unknown, path: string, keys?: string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail(path, "expected object");
  if (keys) for (const key of Object.keys(value)) if (!keys.includes(key)) fail(`${path}.${key}`, "unsupported field");
  return value as Record<string, unknown>;
}

function list(value: unknown, path: string): unknown[] {
  if (!Array.isArray(value)) fail(path, "expected array");
  return value;
}

function readAttribute(value: unknown, path: string, name: string, index = false): Attribute {
  const entry = object(value, path, index ? ["type", "array"] : ["type", "array", "itemSize", "normalized", "name"]);
  const type = (Object.keys(TYPED_ARRAYS) as Attribute["type"][])
    .find((key) => key !== "float16" && TYPED_ARRAYS[key].name === entry.type);
  if (!type || index && type !== "uint16" && type !== "uint32") fail(path + ".type", "unsupported storage");
  const itemSize = index ? 1 : entry.itemSize;
  if (itemSize !== 1 && itemSize !== 2 && itemSize !== 3 && itemSize !== 4) fail(path + ".itemSize", "expected 1 to 4");
  if (entry.normalized !== undefined && typeof entry.normalized !== "boolean") fail(path + ".normalized", "expected boolean");
  if (entry.normalized && type === "float32") fail(path + ".normalized", "requires integer storage");
  if (entry.name !== undefined && typeof entry.name !== "string") fail(path + ".name", "expected string");
  const values = list(entry.array, path + ".array");
  if (!values.length || values.length % itemSize) fail(path + ".array", "expected complete elements");
  const probe = new TYPED_ARRAYS[type](1);
  const array = values.map((n, i) => {
    if (typeof n !== "number" || !Number.isFinite(n)) fail(`${path}.array[${i}]`, "expected finite number");
    probe[0] = n;
    if (!Number.isFinite(probe[0]) || (type !== "float32" && probe[0] !== n)) fail(`${path}.array[${i}]`, "outside storage range");
    return probe[0];
  });
  return { name, type, array, itemSize, normalized: entry.normalized === true };
}

function decoded(attribute: Attribute, i: number): number {
  return decodeComponent(attribute.array[i]!, attribute.type, attribute.normalized === true);
}

function readMorphs(data: Record<string, unknown>, attributes: Attribute[], count: number): Morph[] {
  const channelsJSON = object(data.morphAttributes, "data.morphAttributes", Object.keys(channels));
  const result: { name?: string; positions: number[]; normals?: number[]; tangents?: number[]; colors?: number[] }[] = [];
  let targetCount: number | undefined;
  for (const channel of Object.keys(channelsJSON) as Channel[]) {
    const path = "data.morphAttributes." + channel;
    const base = attributes.find((a) => a.name === channel);
    if (!base) fail(path, "missing base attribute");
    const entries = list(channelsJSON[channel], path);
    targetCount ??= entries.length;
    if (entries.length !== targetCount) fail(path, "unequal target counts");
    entries.forEach((entry, i) => {
      const key = `${path}[${i}]`;
      const attribute = readAttribute(entry, key, channel);
      const width = attribute.itemSize;
      if ((width !== 3 && !(channel === "color" && width === 4)) || width > base.itemSize) fail(key + ".itemSize", "incompatible channel");
      if (attribute.array.length !== count * width) fail(key + ".array", "vertex count mismatch");
      const target = result[i] ??= { positions: new Array<number>(count * 3).fill(0) };
      const name = (entry as LoaderAttribute).name;
      if (name) {
        if (target.name && target.name !== name) fail(key + ".name", "inconsistent target name");
        target.name = name;
      }
      target[channels[channel]] = attribute.array.map((_, j) => {
        const baseIndex = Math.floor(j / width) * base.itemSize + j % width;
        const delta = decoded(attribute, j) - (data.morphTargetsRelative ? 0 : decoded(base, baseIndex));
        if (!Number.isFinite(Math.fround(delta))) fail(`${key}.array[${j}]`, "delta exceeds Float32 range");
        return delta;
      });
    });
  }
  return result;
}

export function readObjectLoaderGeometry(value: unknown): GeometryJSON {
  const root = object(value, "$", ["metadata", "type", "uuid", "name", "data"]);
  const metadata = object(root.metadata, "metadata", ["version", "type", "generator"]);
  if (metadata.version !== 4.7 && metadata.version !== 4.6 && metadata.version !== 4.5) fail("metadata.version", "expected 4.5, 4.6 or 4.7");
  if (metadata.type !== "BufferGeometry") fail("metadata.type", "expected BufferGeometry");
  if (root.type !== "BufferGeometry") fail("type", "expected BufferGeometry");
  const data = object(root.data, "data", ["attributes", "index", "groups", "morphAttributes", "morphTargetsRelative"]);
  const attributes = Object.entries(object(data.attributes, "data.attributes"))
    .map(([key, entry]) => {
      if (!key || key.startsWith("custom:")) fail("data.attributes." + key, "invalid attribute name");
      return readAttribute(entry, "data.attributes." + key, key);
    });
  const position = attributes.find((a) => a.name === "position");
  if (!position || position.itemSize !== 3) fail("data.attributes.position", "expected vec3 positions");
  const count = position.array.length / 3;
  for (const a of attributes) if (a.array.length !== count * a.itemSize) fail("data.attributes." + a.name + ".array", "vertex count mismatch");
  const indices = data.index === undefined ? undefined : readAttribute(data.index, "data.index", "index", true);
  const index = indices?.array;
  const indexType = indices?.type === "uint32" ? "uint32" : undefined;
  index?.forEach((n, i) => { if (n >= count) fail(`data.index.array[${i}]`, "vertex out of range"); });
  const groups = data.groups === undefined ? undefined : list(data.groups, "data.groups").map((value, i) => {
    const path = `data.groups[${i}]`;
    const group = object(value, path, ["start", "count", "materialIndex"]);
    const integer = (field: string) => {
      const n = group[field];
      if (typeof n !== "number" || !Number.isSafeInteger(n) || n < 0) fail(path + "." + field, "expected nonnegative integer");
      return n;
    };
    const start = integer("start"), length = integer("count");
    if (start + length > (index?.length ?? count)) fail(path + ".count", "group exceeds geometry");
    return { start, count: length, ...(group.materialIndex === undefined ? {} : { materialIndex: integer("materialIndex") }) };
  });
  if (data.morphTargetsRelative !== undefined && typeof data.morphTargetsRelative !== "boolean") fail("data.morphTargetsRelative", "expected boolean");
  const morphTargets = data.morphAttributes === undefined ? undefined : readMorphs(data, attributes, count);
  return { kind: "aura-geometry", version: 1, topology: "triangles", attributes, index, indexType, groups, morphTargets };
}

export function writeObjectLoaderGeometry(geometry: Geometry): ObjectLoaderGeometryJSON {
  const json = geometry.toJSON();
  if (json.topology !== "triangles") fail("topology", "only triangles are supported");
  if (json.drawRange) fail("drawRange", "not representable in BufferGeometry JSON");
  const attributes = Object.fromEntries(json.attributes.map((a) => {
    const path = "data.attributes." + a.name;
    if (a.meshPerAttribute) fail(path + ".meshPerAttribute", "instancing is unsupported");
    if (a.integer) fail(path + ".integer", "integer shader input is unsupported");
    if (a.type === "float16") fail(path + ".type", "binary16 storage is unsupported");
    return [a.name, { type: TYPED_ARRAYS[a.type].name, array: a.array, itemSize: a.itemSize, normalized: !!a.normalized }];
  }));
  const morphAttributes: Partial<Record<Channel, LoaderAttribute[]>> = {};
  for (const channel of Object.keys(channels) as Channel[]) {
    const targets = json.morphTargets;
    const field = channels[channel];
    if (!targets?.some((t) => t[field])) continue;
    morphAttributes[channel] = targets.map((target, i) => {
      const array = target[field];
      if (!array) fail(`data.morphAttributes.${channel}[${i}]`, "missing channel");
      return { type: "Float32Array", array, itemSize: array.length / geometry.vertexBuffer.vertexCount, normalized: false,
        ...(target.name === undefined ? {} : { name: target.name }) };
    });
  }
  const result: ObjectLoaderGeometryJSON = {
    metadata: { version: 4.7, type: "BufferGeometry", generator: "Aura3D" },
    type: "BufferGeometry",
    data: {
      attributes,
      ...(json.index ? { index: { type: geometry.indexBuffer!.type === "uint32" ? "Uint32Array" : "Uint16Array", array: json.index } } : {}),
      ...(json.groups ? { groups: json.groups } : {}),
      ...(json.morphTargets?.length ? { morphAttributes, morphTargetsRelative: true } : {})
    }
  };
  readObjectLoaderGeometry(result);
  return result;
}
