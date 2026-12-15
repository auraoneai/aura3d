import type { AuraCustomMaterialSpec } from "../nodes/types.js";
import { AuraRuntimeError } from "../../contracts/runtimeError.js";

type StagePair = { readonly vertex: string; readonly fragment: string };
export type RawMaterialOptions = Pick<AuraCustomMaterialSpec, "uniforms" | "depthTest" | "depthWrite" | "side" | "transparent" | "blending"> & {
  /** Ordered mat4 fields preceding authored numeric bindings. */
  readonly transforms?: NonNullable<AuraCustomMaterialSpec["rawTransforms"]>;
  readonly glsl: StagePair;
  readonly wgsl: StagePair;
  /** Attribute name to explicit location, identical in both backends. */
  readonly attributes: Readonly<Record<string, number>>;
};

const types: Record<string, [string, string]> = {
  f32: ["float", "f32"], i32: ["int", "i32"], u32: ["uint", "u32"],
  vec2: ["vec2", "vec2<f32>"], vec3: ["vec3", "vec3<f32>"], vec4: ["vec4", "vec4<f32>"],
  color3: ["vec3", "vec3<f32>"], mat4: ["mat4", "mat4x4<f32>"]
};
const uncomment = (source: string) => source.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, " ");
function fail(reason: string): never {
  throw new AuraRuntimeError("invalid-material-spec", `material.raw: ${reason}`);
}

/** Inspect entry inputs only. A matching output location cannot satisfy a vertex input. */
function wgslVertexLayout(source: string): ReadonlyMap<number, string> {
  const parameters = /@vertex\s+fn\s+\w+\s*\(((?:[^()]|\([^()]*\))*)\)/.exec(source)?.[1];
  if (parameters === undefined) fail("missing WGSL vertex entry point");
  const inputs = new Map<number, string>();
  const collect = (fields: string) => {
    for (const match of fields.matchAll(/@location\s*\(\s*(\d+)\s*\)\s*\w+\s*:\s*([^,}]+)/g)) {
      const location = Number(match[1]);
      if (inputs.has(location)) fail("duplicate WGSL input location " + location);
      const type = match[2]!.replace(/\s/g, "").replace(/^vec([234])([fiu])$/, (_, width, kind) => "vec" + width + "<" + kind + "32>");
      inputs.set(location, type);
    }
  };
  collect(parameters);
  for (const arg of parameters.matchAll(/(?:^|,)\s*\w+\s*:\s*(\w+)/g)) {
    const fields = new RegExp("\\bstruct\\s+" + arg[1] + "\\s*\\{([^}]*)\\}").exec(source)?.[1];
    if (fields) collect(fields);
  }
  return inputs;
}

function wgslAttributeType(glsl: string): string | undefined {
  const vector = /^([iu]?)vec([234])$/.exec(glsl);
  if (vector) return "vec" + vector[2] + "<" + (vector[1] || "f") + "32>";
  return glsl === "float" ? "f32" : glsl === "int" ? "i32" : glsl === "uint" ? "u32" : undefined;
}

/** Validate declarations on scratch strings. Only the original sources reach the renderer. */
export function assertRawShader(spec: AuraCustomMaterialSpec): void {
  if (spec.defines || spec.patch || spec.wgslPatch || spec.fog || spec.receiveShadow || spec.castShadow ||
      "graphDepth" in spec || "graphStorage" in spec || "graphSkinning" in spec) fail("raw stages cannot request source generation");
  const attributes = spec.rawAttributes;
  if (!attributes || typeof attributes !== "object" || Array.isArray(attributes) || !("a_position" in attributes)) fail("provide an explicit a_position layout");
  if (!spec.glsl?.vertex || !spec.glsl.fragment || !spec.wgsl?.vertex || !spec.wgsl.fragment) fail("both backends require vertex and fragment stages");
  const vertex = uncomment(spec.glsl.vertex), fragment = uncomment(spec.glsl.fragment);
  const gpu = { vertex: uncomment(spec.wgsl.vertex), fragment: uncomment(spec.wgsl.fragment) };
  for (const stage of [vertex, fragment]) {
    if (!/^\s*#version\s+300\s+es\b/.test(stage) || stage.match(/\bvoid\s+main\s*\(/g)?.length !== 1) fail("each GLSL stage needs a GLSL ES 3.00 version directive and one main");
  }
  if (!/@fragment\s+fn\s+\w+\s*\(/.test(gpu.fragment)) fail("missing WGSL fragment entry point");
  const inputs = wgslVertexLayout(gpu.vertex);
  const locations = new Set<number>();
  const declarations = [...vertex.matchAll(/layout\s*\(\s*location\s*=\s*(\d+)\s*\)\s*in\s+(?:(?:highp|mediump|lowp)\s+)?(\w+)\s+(\w+)\s*;/g)];
  if (declarations.length !== Object.keys(attributes).length) fail("GLSL input count differs from attributes");
  for (const [name, location] of Object.entries(attributes)) {
    if (!Number.isSafeInteger(location) || location < 0 || locations.has(location)) fail(`invalid or duplicate location for ${name}`);
    locations.add(location);
    const declaration = declarations.find(match => match[3] === name && Number(match[1]) === location);
    if (!declaration || !inputs.has(location)) fail(`missing input ${name} at location ${location}`);
    if (inputs.get(location) !== wgslAttributeType(declaration[2]!)) fail("WGSL input type differs for " + name);
  }
  if (inputs.size !== locations.size) fail("WGSL input count differs from attributes");
  const declaredUniforms = new Map<string, string>();
  for (const source of [vertex, fragment]) {
    const seen = new Set<string>();
    const declarations = [...source.matchAll(/\buniform\s+(?:(?:highp|mediump|lowp)\s+)?(\w+)\s+(\w+)\s*;/g)];
    if (declarations.length !== (source.match(/\buniform\b/g)?.length ?? 0)) fail("unsupported GLSL uniform declaration");
    for (const match of declarations) {
      const name = match[2]!, type = match[1]!;
      if (seen.has(name) || (declaredUniforms.has(name) && declaredUniforms.get(name) !== type)) fail(`conflicting GLSL uniform ${name}`);
      seen.add(name);
      declaredUniforms.set(name, type);
    }
  }
  const members: string[] = [];
  const transforms = spec.rawTransforms ?? [];
  if (!Array.isArray(transforms) || new Set(transforms).size !== transforms.length) fail("invalid or duplicate engine transform");
  for (const name of transforms) {
    if (!["u_modelViewProjection", "u_modelMatrix", "u_normalMatrix", "u_geometryMatrix"].includes(name)
      || declaredUniforms.get(name) !== "mat4" || Object.hasOwn(spec.uniforms ?? {}, name)) fail("invalid engine transform " + name);
    members.push(name + ":mat4x4<f32>");
  }
  for (const [name, uniform] of Object.entries(spec.uniforms ?? {})) {
    const type = typeof uniform === "string" ? uniform : uniform.type;
    const pair = types[type];
    if (!pair || !/^[A-Za-z_]\w*$/.test(name) || /^(gl_|__|_$)/.test(name)) fail("use valid identifiers and numeric scalar, vector or mat4 uniforms");
    if (declaredUniforms.get(name) !== pair[0]) fail(`missing GLSL uniform ${name}`);
    members.push(name + ":" + pair[1]);
  }
  if (declaredUniforms.size !== members.length) fail("GLSL declarations differ from the explicit uniform block");
  // The portable uploader packs numeric fields in declaration order at group 0 binding 0.
  let found = false;
  for (const source of Object.values(gpu)) {
    const compact = source.replace(/\s/g, "");
    if (!compact.includes("@binding(")) continue;
    const block = compact.match(/@group\(0\)@binding\(0\)var<uniform>\w+:(\w+);/);
    if (!members.length || !block || compact.match(/@binding\(/g)?.length !== 1 ||
        !compact.replace(/,}/g, "}").includes(`struct${block[1]}{${members.join(",")}}`)) fail("WGSL uniform block must match the explicit group 0 binding 0 layout");
    found = true;
  }
  if (members.length && !found) fail("missing WGSL uniform block");
}
