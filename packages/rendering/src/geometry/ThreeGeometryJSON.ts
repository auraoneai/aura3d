/**
 * Opt-in adapter between three.js `BufferGeometry.toJSON()` data (metadata version 4.x, type
 * `"BufferGeometry"`) and Aura3D's {@link GeometryJSON}. Typed attribute arrays are decoded by their declared
 * type, three's attribute names map to Aura3D semantics (`skinIndex` <-> `joints`, `skinWeight` <-> `weights`),
 * and absolute three morph attributes convert to Aura3D's relative morph deltas and back. Fields that cannot be
 * represented exactly (interleaved or instanced attributes, parameterized geometry types, `userData`, unknown
 * keys, unsupported array types) throw a `TypeError` naming the JSON path instead of being dropped. The derived
 * `boundingSphere` is recomputed rather than read, and `uuid`/`name` identify the three object only.
 *
 * @example
 * ```ts
 * const geometry = Geometry.fromJSON(geometryJSONFromThree(JSON.parse(threeText)));
 * const threeData = geometryJSONToThree(geometry.toJSON());
 * ```
 */
import type { GeometryGroup } from "../Geometry";
import type { GeometryJSON } from "./GeometryOps";

export type ThreeTypedArrayName = "Float32Array" | "Int8Array" | "Uint8Array" | "Int16Array" | "Uint16Array" | "Int32Array" | "Uint32Array";

export interface ThreeBufferAttributeJSON {
  readonly itemSize: number;
  readonly type: ThreeTypedArrayName;
  readonly array: readonly number[];
  readonly normalized?: boolean;
  readonly name?: string;
}

export interface ThreeBufferGeometryJSON {
  readonly metadata: { readonly version: number; readonly type: "BufferGeometry"; readonly generator?: string };
  readonly uuid?: string;
  readonly type: "BufferGeometry";
  readonly name?: string;
  readonly data: {
    readonly attributes: Readonly<Record<string, ThreeBufferAttributeJSON>>;
    readonly index?: { readonly type: "Uint16Array" | "Uint32Array"; readonly array: readonly number[] };
    readonly morphAttributes?: Readonly<Record<string, readonly ThreeBufferAttributeJSON[]>>;
    readonly morphTargetsRelative?: boolean;
    readonly groups?: readonly { readonly start: number; readonly count: number; readonly materialIndex?: number }[];
    readonly boundingSphere?: { readonly center: readonly number[]; readonly radius: number };
  };
}

export interface GeometryJSONToThreeOptions {
  /** Write morph attributes as deltas with `morphTargetsRelative: true`. Default false (absolute, three's default). */
  readonly morphTargetsRelative?: boolean;
  readonly uuid?: string;
  readonly name?: string;
}

type AuraType = GeometryJSON["attributes"][number]["type"];
type MutableAttribute = { -readonly [K in keyof GeometryJSON["attributes"][number]]: GeometryJSON["attributes"][number][K] };

const THREE_TO_AURA_TYPE: Readonly<Record<ThreeTypedArrayName, AuraType>> = {
  Float32Array: "float32", Int8Array: "int8", Uint8Array: "uint8", Int16Array: "int16", Uint16Array: "uint16", Int32Array: "int32", Uint32Array: "uint32"
};
const AURA_TO_THREE_TYPE = Object.fromEntries(Object.entries(THREE_TO_AURA_TYPE).map(([three, aura]) => [aura, three])) as Readonly<Record<AuraType, ThreeTypedArrayName>>;
const THREE_TO_AURA_NAME: Readonly<Record<string, string>> = { skinIndex: "joints", skinWeight: "weights" };
const AURA_TO_THREE_NAME: Readonly<Record<string, string>> = { joints: "skinIndex", weights: "skinWeight" };
const MORPH_NAMES: Readonly<Record<string, "positions" | "normals" | "tangents">> = { position: "positions", normal: "normals", tangent: "tangents" };

function fail(path: string, reason: string): never {
  throw new TypeError(`${path}: ${reason}`);
}

function record(value: unknown, path: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) fail(path, "must be an object");
  return value as Record<string, unknown>;
}

function onlyKeys(value: Record<string, unknown>, path: string, allowed: readonly string[]): void {
  for (const key of Object.keys(value)) if (!allowed.includes(key)) fail(`${path}.${key}`, "is not supported by the geometry JSON adapter");
}

function readAttribute(value: unknown, path: string): { readonly itemSize: 1 | 2 | 3 | 4; readonly type: AuraType; readonly array: number[]; readonly normalized: boolean; readonly name?: string } {
  const attribute = record(value, path);
  if (attribute.isInterleavedBufferAttribute === true) fail(path, "interleaved attributes are not supported");
  if (attribute.isInstancedBufferAttribute === true) fail(path, "instanced attributes are not supported");
  onlyKeys(attribute, path, ["itemSize", "type", "array", "normalized", "name"]);
  const itemSize = attribute.itemSize;
  if (itemSize !== 1 && itemSize !== 2 && itemSize !== 3 && itemSize !== 4) fail(`${path}.itemSize`, "must be 1, 2, 3 or 4");
  const type = THREE_TO_AURA_TYPE[attribute.type as ThreeTypedArrayName];
  if (!type) fail(`${path}.type`, `unsupported array type ${JSON.stringify(attribute.type)}`);
  if (!Array.isArray(attribute.array) || attribute.array.length % itemSize !== 0) fail(`${path}.array`, `must be a number array whose length is a multiple of ${itemSize}`);
  const array = attribute.array as unknown[];
  array.forEach((component, index) => { if (typeof component !== "number" || !Number.isFinite(component)) fail(`${path}.array[${index}]`, "must be a finite number"); });
  if (attribute.normalized !== undefined && typeof attribute.normalized !== "boolean") fail(`${path}.normalized`, "must be a boolean");
  if (attribute.name !== undefined && typeof attribute.name !== "string") fail(`${path}.name`, "must be a string");
  return { itemSize, type, array: array as number[], normalized: attribute.normalized === true, ...(attribute.name ? { name: attribute.name as string } : {}) };
}

/** Convert three.js `BufferGeometry.toJSON()` data to Aura3D {@link GeometryJSON} for `Geometry.fromJSON`. */
export function geometryJSONFromThree(input: unknown): GeometryJSON {
  const json = record(input, "$");
  onlyKeys(json, "$", ["metadata", "uuid", "type", "name", "data"]);
  const metadata = record(json.metadata, "$.metadata");
  if (metadata.type !== "BufferGeometry") fail("$.metadata.type", `expected "BufferGeometry", received ${JSON.stringify(metadata.type)}`);
  if (typeof metadata.version !== "number" || metadata.version < 4 || metadata.version >= 5) fail("$.metadata.version", "must be a 4.x three.js JSON version");
  if (json.type !== "BufferGeometry") fail("$.type", `parameterized geometry ${JSON.stringify(json.type)} is not supported; export it as BufferGeometry`);
  const data = record(json.data, "$.data");
  onlyKeys(data, "$.data", ["attributes", "index", "morphAttributes", "morphTargetsRelative", "groups", "boundingSphere"]);
  const attributes = Object.entries(record(data.attributes, "$.data.attributes")).map(([name, value]) => {
    const attribute = readAttribute(value, `$.data.attributes.${name}`);
    const out: MutableAttribute = { name: THREE_TO_AURA_NAME[name] ?? name, itemSize: attribute.itemSize, type: attribute.type, array: attribute.array };
    if (attribute.normalized) out.normalized = true;
    return out as GeometryJSON["attributes"][number];
  });
  const position = attributes.find((attribute) => attribute.name === "position");
  if (!position) fail("$.data.attributes.position", "is required");
  const vertexCount = position.array.length / position.itemSize;
  let index: number[] | undefined;
  if (data.index !== undefined) {
    const value = record(data.index, "$.data.index");
    onlyKeys(value, "$.data.index", ["type", "array"]);
    if (value.type !== "Uint16Array" && value.type !== "Uint32Array") fail("$.data.index.type", `unsupported index type ${JSON.stringify(value.type)}`);
    if (!Array.isArray(value.array)) fail("$.data.index.array", "must be a number array");
    (value.array as unknown[]).forEach((entry, i) => { if (!Number.isInteger(entry) || (entry as number) < 0 || (entry as number) >= vertexCount) fail(`$.data.index.array[${i}]`, `must address one of ${vertexCount} vertices`); });
    index = value.array as number[];
  }
  let groups: GeometryGroup[] | undefined;
  if (data.groups !== undefined) {
    if (!Array.isArray(data.groups)) fail("$.data.groups", "must be an array");
    groups = (data.groups as unknown[]).map((entry, i) => {
      const group = record(entry, `$.data.groups[${i}]`);
      onlyKeys(group, `$.data.groups[${i}]`, ["start", "count", "materialIndex"]);
      for (const key of ["start", "count"] as const) if (!Number.isInteger(group[key]) || (group[key] as number) < 0) fail(`$.data.groups[${i}].${key}`, "must be a non-negative integer");
      if (group.materialIndex !== undefined && (!Number.isInteger(group.materialIndex) || (group.materialIndex as number) < 0)) fail(`$.data.groups[${i}].materialIndex`, "must be a non-negative integer");
      return { start: group.start as number, count: group.count as number, ...(group.materialIndex !== undefined ? { materialIndex: group.materialIndex as number } : {}) };
    });
  }
  if (data.morphTargetsRelative !== undefined && typeof data.morphTargetsRelative !== "boolean") fail("$.data.morphTargetsRelative", "must be a boolean");
  const relative = data.morphTargetsRelative === true;
  let morphTargets: { name?: string; positions: number[]; normals?: number[]; tangents?: number[] }[] | undefined;
  if (data.morphAttributes !== undefined) {
    const morphs = record(data.morphAttributes, "$.data.morphAttributes");
    for (const [name, list] of Object.entries(morphs)) {
      const path = `$.data.morphAttributes.${name}`;
      const field = MORPH_NAMES[name];
      if (!field) fail(path, "only position, normal and tangent morph attributes are supported");
      if (!Array.isArray(list)) fail(path, "must be an array");
      const base = attributes.find((attribute) => attribute.name === name);
      if (!base || base.type !== "float32" || base.normalized) fail(path, `requires a float32 ${name} attribute`);
      morphTargets ??= (list as unknown[]).map(() => ({ positions: [] as number[] }));
      if (morphTargets.length !== list.length) fail(path, "must have one entry per morph target");
      (list as unknown[]).forEach((entry, i) => {
        const morph = readAttribute(entry, `${path}[${i}]`);
        if (morph.type !== "float32" || morph.itemSize !== base.itemSize || morph.array.length !== base.array.length) fail(`${path}[${i}]`, `must be float32 with the ${name} attribute's layout`);
        const target = morphTargets![i]!;
        target[field] = relative ? morph.array.slice() : morph.array.map((value, k) => value - base.array[k]!);
        if (morph.name !== undefined) target.name = morph.name;
      });
    }
    if (morphTargets && !morphs.position) fail("$.data.morphAttributes.position", "is required when other morph attributes are present");
  }
  return {
    kind: "aura-geometry", version: 1, topology: "triangles", attributes,
    ...(index ? { index } : {}), ...(groups ? { groups } : {}), ...(morphTargets?.length ? { morphTargets } : {})
  };
}

/** Convert Aura3D {@link GeometryJSON} (from `geometry.toJSON()`) to three.js `BufferGeometryLoader` data. */
export function geometryJSONToThree(json: GeometryJSON, options: GeometryJSONToThreeOptions = {}): ThreeBufferGeometryJSON {
  if (!json || json.kind !== "aura-geometry" || json.version !== 1) fail("$", 'expected Aura3D GeometryJSON (kind "aura-geometry", version 1)');
  if (json.topology !== "triangles") fail("$.topology", `${json.topology} topology belongs to the three.js object, not BufferGeometry`);
  if (json.drawRange) fail("$.drawRange", "three.js BufferGeometry JSON does not serialize drawRange");
  const attributes: Record<string, ThreeBufferAttributeJSON> = {};
  json.attributes.forEach((attribute, i) => {
    const path = `$.attributes[${i}]`;
    if (attribute.meshPerAttribute) fail(`${path}.meshPerAttribute`, "instanced attributes are not supported");
    if (attribute.integer) fail(`${path}.integer`, "integer vertex fetch has no BufferGeometry JSON field");
    attributes[AURA_TO_THREE_NAME[attribute.name] ?? attribute.name] = {
      itemSize: attribute.itemSize, type: AURA_TO_THREE_TYPE[attribute.type], array: attribute.array.slice(),
      ...(attribute.normalized ? { normalized: true } : { normalized: false })
    };
  });
  const relative = options.morphTargetsRelative === true;
  let morphAttributes: Record<string, ThreeBufferAttributeJSON[]> | undefined;
  if (json.morphTargets?.length) {
    morphAttributes = {};
    for (const [name, field] of Object.entries(MORPH_NAMES)) {
      const present = json.morphTargets.map((target) => target[field] !== undefined);
      if (!present.some(Boolean)) continue;
      const missing = present.indexOf(false);
      if (missing >= 0) fail(`$.morphTargets[${missing}].${field}`, "three.js requires every morph target to carry the same attributes");
      const base = json.attributes.find((attribute) => attribute.name === name);
      if (!base || base.type !== "float32" || base.normalized) fail(`$.morphTargets[0].${field}`, `requires a float32 ${name} attribute`);
      morphAttributes[name] = json.morphTargets.map((target) => {
        const deltas = target[field]!;
        return {
          itemSize: base.itemSize, type: "Float32Array" as const, normalized: false,
          array: relative ? deltas.slice() : deltas.map((delta, k) => base.array[k]! + delta),
          ...(target.name !== undefined ? { name: target.name } : {})
        };
      });
    }
  }
  return {
    metadata: { version: 4.7, type: "BufferGeometry", generator: "Aura3D geometryJSONToThree" },
    ...(options.uuid !== undefined ? { uuid: options.uuid } : {}),
    type: "BufferGeometry",
    ...(options.name !== undefined ? { name: options.name } : {}),
    data: {
      attributes,
      ...(json.index ? { index: { type: json.index.some((value) => value > 65535) ? "Uint32Array" as const : "Uint16Array" as const, array: json.index.slice() } } : {}),
      ...(morphAttributes ? { morphAttributes, morphTargetsRelative: relative } : {}),
      ...(json.groups ? { groups: json.groups.map((group) => ({ ...group })) } : {})
    }
  };
}
