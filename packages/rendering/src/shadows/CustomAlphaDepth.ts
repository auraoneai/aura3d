/**
 * Alpha-tested and alpha-hashed coverage for custom shader casters (`material.custom({ castShadow: true })`, shader
 * graphs, portable materials) whose shadow program is the engine's default opaque depth fragment.
 *
 * Such a caster has no depth-alpha contract of its own, so its shadow used to be a solid silhouette (and an alpha-tested
 * one failed the frame with `DEPTH_CUSTOM_ALPHA_UNSUPPORTED`). This module derives a depth program from the material's
 * own forward pair: the forward vertex stage (the same displacement the forward pass draws) and the forward fragment,
 * renamed and wrapped by a `main` that runs it, reads the alpha it wrote, discards below `u_a3dDepthAlphaCutoff`, applies
 * an alpha hash when `u_a3dDepthAlphaHash > 0.5`, and then writes the encoded depth the native depth programs write
 * (`gl_FragCoord.z` / `@builtin(position).z`). The hash is keyed on the shadow-map texel (`gl_FragCoord.xy`), not world
 * position, because an author fragment carries no guaranteed world-position varying: the stipple is stable while the
 * light is still, and the receiver filter averages it to the surface opacity.
 *
 * A caster with an author-supplied depth fragment (`shadowDepth`, graph depth stages) keeps that fragment: its author
 * owns the coverage. Several colour outputs wrap through output 0 (the one blending and coverage read); a WGSL output
 * struct wraps through its `@location(0)` member; an author depth write is kept; raw WGSL stages get the depth uniforms
 * appended to their own uniform block. What still returns a reason (reported once per caster): an integer colour
 * output 0, a GLSL fragment with several outputs and none at location 0, a fragment with no colour output, and raw
 * stages that declare no uniform block while the material has structured-data bindings.
 *
 * The logarithmic variant (`{ logarithmic: true }`, a logarithmic camera depth prepass) writes the same encoded log depth
 * the native depth programs write. The view distance is recovered from the fragment's window depth with
 * `u_a3dLogDepthParams` (`distance = -(x + y·d) / (z + w·d)`, from the camera projection and clip range, see
 * `logDepthParamsForProjection`; exact for perspective and orthographic projections) and encoded with
 * `u_a3dLogDepthRange`; it overrides any depth the forward fragment writes. The same wrapping serves forward programs that
 * have no depth program of their own at all (`deriveForwardAlphaDepth`: portable and library-registered legacy materials
 * that are alpha-tested or alpha-hashed).
 */

import { globalShaderSource, registerGlobalShaderSource, type ShaderSourcePair } from "../ShaderLibraryCore";
import type { PortableShaderBinding } from "../RenderDevice";

/** Default opaque custom depth fragment (`CUSTOM_DEPTH_FRAGMENT_GLSL` in the engine's custom-material compiler). */
const DEFAULT_CUSTOM_DEPTH_FRAGMENT = "a3dDepthColor = vec4(vec3(gl_FragCoord.z), 1.0);";

/** Uniforms the derived program adds to the material's own. */
export const CUSTOM_ALPHA_DEPTH_UNIFORMS = Object.freeze(["u_a3dDepthAlphaCutoff", "u_a3dDepthAlphaHash", "u_a3dLogDepthRange", "u_a3dLogDepthParams"] as const);

const ALPHA_DEPTH_BINDINGS: readonly PortableShaderBinding[] = [
  { name: "u_a3dDepthAlphaCutoff", kind: "float" },
  { name: "u_a3dDepthAlphaHash", kind: "float" }
];
const LOG_DEPTH_BINDINGS: readonly PortableShaderBinding[] = [{ name: "u_a3dLogDepthRange", kind: "vec2" }, { name: "u_a3dLogDepthParams", kind: "vec4" }];

/**
 * `u_a3dLogDepthParams` of the logarithmic derived program: `(x, y, z, w)` with view distance `-(x + y·d) / (z + w·d)`
 * for window depth `d`. `projection` is the column-major camera projection (view-projection times inverse view).
 * `zeroToOne` is the clip range the vertex stage rasterizes with (WebGPU native depth); otherwise window depth is
 * `(ndc + 1) / 2`.
 */
export function logDepthParamsForProjection(projection: ArrayLike<number>, zeroToOne: boolean): readonly [number, number, number, number] {
  const p10 = projection[10]!, p14 = projection[14]!, p11 = projection[11]!, p15 = projection[15]!;
  // ndc = zeroToOne ? d : 2d - 1; view z solves ndc·(p11·z + p15) = p10·z + p14.
  return zeroToOne ? [p14, -p15, -p10, p11] : [p14 + p15, -2 * p15, -p10 - p11, 2 * p11];
}

/** Options of a derived alpha depth program. */
export interface CustomAlphaDepthOptions {
  /** Write logarithmic depth (`u_a3dLogDepthRange`, perspective view distance) instead of `gl_FragCoord.z`. */
  readonly logarithmic?: boolean;
}

export type CustomAlphaDepthResult =
  | { readonly kind: "derived"; readonly key: string }
  | { readonly kind: "author" }
  | { readonly kind: "unsupported"; readonly reason: string };

const derived = new WeakMap<ShaderSourcePair, Map<string, string>>();
let derivedCounter = 0;

/**
 * The depth program a custom caster draws with when its coverage must be cut out.
 * `depthKey` is the caster's registered depth program (`customDepthShaderKey`), `forwardKey` its forward shader key.
 */
export function resolveCustomAlphaDepth(forwardKey: string, depthKey: string, options: CustomAlphaDepthOptions = {}): CustomAlphaDepthResult {
  const depthPair = globalShaderSource(depthKey);
  if (!depthPair) return { kind: "unsupported", reason: `depth program "${depthKey}" is not registered` };
  if (!isDefaultOpaqueDepth(depthPair)) return { kind: "author" };
  return deriveForwardAlphaDepth(forwardKey, undefined, options);
}

/**
 * A depth program derived from a forward pair (registered globally under a new key): the forward vertex stage and the
 * forward fragment wrapped to cut / hash its alpha and write encoded depth. `pair` defaults to the global source of
 * `forwardKey`; a library-registered legacy program passes its own pair.
 */
export function deriveForwardAlphaDepth(forwardKey: string, pair?: ShaderSourcePair, options: CustomAlphaDepthOptions = {}): CustomAlphaDepthResult {
  const forward = pair ?? globalShaderSource(forwardKey);
  if (!forward) return { kind: "unsupported", reason: `forward program "${forwardKey}" is not registered globally` };
  const logarithmic = options.logarithmic === true;
  const variant = logarithmic ? "log" : "plain";
  const known = derived.get(forward)?.get(variant);
  if (known) return { kind: "derived", key: known };
  const glsl = wrapGlslFragment(forward.fragment, options);
  if (typeof glsl !== "string") return { kind: "unsupported", reason: glsl.reason };
  let webgpu: ShaderSourcePair["webgpu"] | undefined;
  if (forward.webgpu) {
    const raw = (forward.webgpu as { raw?: boolean }).raw === true;
    const fragment = wrapWgslFragment(forward.webgpu.fragment, raw
      ? { ...options, raw: { vertex: forward.webgpu.vertex, bindings: (forward.portableBindings ?? []).filter((binding) => !CUSTOM_ALPHA_DEPTH_UNIFORMS.includes(binding.name as never)) } }
      : options);
    if (typeof fragment !== "string") return { kind: "unsupported", reason: fragment.reason };
    webgpu = { ...forward.webgpu, fragment };
  }
  derivedCounter += 1;
  const name = `${forwardKey}/alpha-depth${logarithmic ? "-log" : ""}-${derivedCounter}`;
  const marker = `@aura3d-portable:${name}`;
  const retag = (source: string): string => source.includes(`// ${forward.marker}\n`)
    ? source.replace(`// ${forward.marker}\n`, `// ${marker}\n`) : withMarker(source, marker);
  registerGlobalShaderSource({
    name,
    marker,
    vertex: retag(forward.vertex),
    fragment: retag(glsl),
    ...(webgpu && (forward.portableBindings || (forward.webgpu as { raw?: boolean } | undefined)?.raw) ? {
      webgpu: { ...webgpu, vertex: retag(webgpu.vertex), fragment: retag(webgpu.fragment) },
      portableBindings: [...(forward.portableBindings ?? []).filter((binding) => !CUSTOM_ALPHA_DEPTH_UNIFORMS.includes(binding.name as never)),
        ...ALPHA_DEPTH_BINDINGS, ...(logarithmic ? LOG_DEPTH_BINDINGS : [])]
    } : {})
  });
  let variants = derived.get(forward);
  if (!variants) { variants = new Map(); derived.set(forward, variants); }
  variants.set(variant, name);
  return { kind: "derived", key: name };
}

/** True when `depthKey` is the engine's default opaque custom depth program (a masked caster then derives its own). */
export function customDepthIsDefaultOpaque(depthKey: string): boolean {
  const pair = globalShaderSource(depthKey);
  return pair !== undefined && isDefaultOpaqueDepth(pair);
}

/** The forward fragment of a custom caster discards (an author cutout such as `if (a < cutoff) discard;`). */
export function customForwardDiscards(forwardKey: string): boolean {
  const forward = globalShaderSource(forwardKey);
  return forward !== undefined && fragmentTraits(forward).discards;
}

/** Text facts of a registered pair (its sources never change), read for every custom caster of every shadow pass. */
const pairTraits = new WeakMap<ShaderSourcePair, { readonly discards: boolean; readonly opaqueDepth: boolean }>();
function fragmentTraits(pair: ShaderSourcePair): { readonly discards: boolean; readonly opaqueDepth: boolean } {
  let traits = pairTraits.get(pair);
  if (!traits) {
    const discards = /\bdiscard\b/.test(pair.fragment);
    pairTraits.set(pair, traits = { discards, opaqueDepth: !discards && pair.fragment.includes(DEFAULT_CUSTOM_DEPTH_FRAGMENT) });
  }
  return traits;
}

function isDefaultOpaqueDepth(pair: ShaderSourcePair): boolean {
  return fragmentTraits(pair).opaqueDepth;
}

function withMarker(source: string, marker: string): string {
  const version = source.match(/^(\s*#version[^\n]*\n)/);
  return version ? `${version[1]}// ${marker}\n${source.slice(version[1]!.length)}` : `// ${marker}\n${source}`;
}

const GLSL_HASH = `float a3dDepthAlphaHashTexel(vec2 texel) {
  return fract(52.9829189 * fract(dot(floor(texel), vec2(0.06711056, 0.00583715))));
}`;

/**
 * @internal Exported for tests. Wraps a GLSL ES 3.00 forward fragment so it writes depth with alpha coverage.
 *
 * The coverage alpha is the alpha of colour output 0 (the only output, or the one at `layout(location = 0)`), the output
 * blending and alpha-to-coverage read. A `vec3` / `vec2` / `float` output 0 has alpha 1. Other outputs keep whatever the
 * author writes (the depth target has one attachment, so they are dropped). A fragment that writes `gl_FragDepth` keeps
 * that depth: the author's writes land in a private variable (initialised to `gl_FragCoord.z`), which the wrapper
 * writes to `gl_FragDepth` and encodes (or converts to log depth).
 */
export function wrapGlslFragment(source: string, options: CustomAlphaDepthOptions = {}): string | { readonly reason: string } {
  const logarithmic = options.logarithmic === true;
  const outputs = [...source.matchAll(/(?:^|(?<=[;{}]))\s*(?:layout\s*\(\s*location\s*=\s*(\d+)\s*\)\s*)?out\s+(?:(?:highp|mediump|lowp)\s+)?(\w+)\s+(\w+)\s*;/gm)]
    .map((match) => ({ location: match[1] !== undefined ? Number(match[1]) : undefined, type: match[2]!, name: match[3]! }));
  if (outputs.length === 0) return { reason: "the forward fragment declares no colour output" };
  const chosen = outputs.length === 1 ? outputs[0]! : outputs.find((output) => output.location === 0);
  if (!chosen) return { reason: "the forward fragment declares several colour outputs and none at layout(location = 0)" };
  const channels = ({ vec4: 4, vec3: 3, vec2: 2, float: 1 } as Record<string, number>)[chosen.type];
  if (!channels) return { reason: `colour output 0 is an integer ${chosen.type}, which carries no coverage alpha` };
  const output = chosen.name;
  const main = /\bvoid\s+main\s*\(\s*(?:void\s*)?\)/;
  if (!main.test(source)) return { reason: "the forward fragment has no main()" };
  const authorDepth = /\bgl_FragDepth\b/.test(source);
  let body = source.replace(main, "void a3dAuthorFragmentMain()");
  if (authorDepth) {
    body = body.replace(/\bgl_FragDepth\b/g, "a3dAuthorFragDepth");
    body = insertTopLevelDeclaration(body, body.indexOf("a3dAuthorFragDepth"), "highp float a3dAuthorFragDepth;\n");
  }
  const alpha = channels === 4 ? `${output}.a` : "1.0";
  const encode = (value: string): string => channels === 1 ? value : channels === 4 ? `vec4(vec3(${value}), 1.0)` : `vec${channels}(${value})`;
  const depth = authorDepth ? "a3dAuthorFragDepth" : "gl_FragCoord.z";
  return `${body}
uniform float u_a3dDepthAlphaCutoff;
uniform float u_a3dDepthAlphaHash;
${logarithmic ? "uniform vec2 u_a3dLogDepthRange;\nuniform vec4 u_a3dLogDepthParams;\n" : ""}${GLSL_HASH}
void main() {
${authorDepth ? "  a3dAuthorFragDepth = gl_FragCoord.z;\n" : ""}  a3dAuthorFragmentMain();
  float a3dDepthAlpha = ${alpha};
  if (a3dDepthAlpha < u_a3dDepthAlphaCutoff) discard;
  if (u_a3dDepthAlphaHash > 0.5 && a3dDepthAlpha <= a3dDepthAlphaHashTexel(gl_FragCoord.xy)) discard;
${logarithmic ? `  float a3dViewDistance = -(u_a3dLogDepthParams.x + u_a3dLogDepthParams.y * ${depth}) / (u_a3dLogDepthParams.z + u_a3dLogDepthParams.w * ${depth});
  float a3dLogNear = log(u_a3dLogDepthRange.x);
  float a3dLogDepth = clamp((log(max(a3dViewDistance, u_a3dLogDepthRange.x)) - a3dLogNear) / (log(u_a3dLogDepthRange.y) - a3dLogNear), 0.0, 1.0);
  gl_FragDepth = a3dLogDepth;
  ${output} = ${encode("a3dLogDepth")};` : `${authorDepth ? "  gl_FragDepth = a3dAuthorFragDepth;\n" : ""}  ${output} = ${encode(depth)};`}
}
`;
}

/**
 * Insert a global declaration before the top-level item that contains `use` (after the leading `#version` /
 * `#extension` / `precision` header), so a renamed built-in is declared before its first use.
 */
function insertTopLevelDeclaration(source: string, use: number, declaration: string): string {
  let insert = 0;
  const header = /^(?:[ \t]*(?:#[^\n]*|precision[^;\n]*;|\/\/[^\n]*)?\n)*/.exec(source);
  if (header) insert = header[0].length;
  let depth = 0;
  for (let i = insert; i < use && i < source.length; i += 1) {
    const c = source[i];
    if (c === "{") depth += 1;
    else if (c === "}") { depth -= 1; if (depth === 0) insert = i + 1; }
    else if (c === ";" && depth === 0) insert = i + 1;
  }
  return `${source.slice(0, insert)}\n${declaration}${source.slice(insert)}`;
}

/** Split a parameter list on top-level commas. */
function splitTopLevel(list: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < list.length; i += 1) {
    const c = list[i];
    if (c === "(" || c === "<") depth += 1;
    else if (c === ")" || c === ">") depth -= 1;
    else if (c === "," && depth === 0) { parts.push(list.slice(start, i)); start = i + 1; }
  }
  parts.push(list.slice(start));
  return parts.map((part) => part.trim()).filter((part) => part.length > 0);
}

/** Options of `wrapWgslFragment` beyond the depth encoding. */
export interface WgslAlphaWrapOptions extends CustomAlphaDepthOptions {
  /**
   * The fragment is a raw WGSL stage: it declares its own uniform block at `@group(0) @binding(0)` (laid out from the
   * material's portable bindings in order). The wrapper appends the depth uniforms to that block's struct (they are the
   * last portable bindings of the derived program) instead of reading the injected `aura` block. `vertex` is the raw
   * vertex stage, whose block declaration is copied when the fragment declares none; `bindings` are the material's own
   * portable bindings, used to declare the block when neither stage does.
   */
  readonly raw?: { readonly vertex: string; readonly bindings: readonly PortableShaderBinding[] };
}

const WGSL_SCALAR_TYPES: Readonly<Record<string, string>> = {
  float: "f32", i32: "i32", u32: "u32", bool: "u32", vec2: "vec2<f32>", vec3: "vec3<f32>", vec4: "vec4<f32>", mat4: "mat4x4<f32>"
};

/** Raw-stage uniform access: the block variable and the source with the depth uniform fields appended to its struct. */
function rawUniformBlock(source: string, raw: NonNullable<WgslAlphaWrapOptions["raw"]>, fields: readonly string[]):
  { readonly source: string; readonly prefix: string } | { readonly reason: string } {
  const declaration = /@group\s*\(\s*0\s*\)\s*@binding\s*\(\s*0\s*\)\s*var\s*<\s*uniform\s*>\s*(\w+)\s*:\s*(\w+)\s*;/;
  let text = source;
  let found = declaration.exec(text);
  const declared = found ?? declaration.exec(raw.vertex);
  if (declared && !raw.bindings.some((binding) => !binding.kind.startsWith("texture") && !binding.kind.startsWith("depth"))) {
    // The device lays group 0 binding 0 out from the portable bindings alone; a raw block there that is not one of them
    // (a passthrough block) leaves no slot for the depth uniforms.
    return { reason: "the raw WGSL stages bind their own non-portable uniform block at group 0 binding 0, the slot the depth uniforms need" };
  }
  if (!found) {
    const vertexDecl = declaration.exec(raw.vertex);
    const vertexStruct = vertexDecl ? new RegExp(`struct\\s+${vertexDecl[2]}\\s*\\{[^}]*\\}\\s*;?`).exec(raw.vertex) : null;
    if (vertexDecl && vertexStruct) {
      text = `${vertexStruct[0]}\n${vertexDecl[0]}\n${text}`;
    } else {
      const numeric = raw.bindings.filter((binding) => !binding.kind.startsWith("texture") && !binding.kind.startsWith("depth"));
      const members: string[] = [];
      for (const binding of numeric) {
        const type = WGSL_SCALAR_TYPES[binding.kind];
        if (!type) return { reason: `the raw WGSL stages declare no uniform block and binding "${binding.name}" is structured data whose WGSL layout the stages do not state` };
        members.push(`  ${binding.name}: ${binding.arrayLength ? `array<${type}, ${binding.arrayLength}>` : type},`);
      }
      text = `struct A3dRawDepthUniforms {\n${members.join("\n")}\n};\n@group(0) @binding(0) var<uniform> a3dRawDepthUniforms: A3dRawDepthUniforms;\n${text}`;
    }
    found = declaration.exec(text)!;
  }
  const struct = new RegExp(`(struct\\s+${found[2]}\\s*\\{)([^}]*)(\\})`).exec(text);
  if (!struct) return { reason: `the raw WGSL uniform block type "${found[2]}" is not a struct declared in the stage` };
  const members = struct[2]!.replace(/\s*$/, "");
  const separator = members.trim() === "" || members.trim().endsWith(",") ? "" : ",";
  const patched = `${struct[1]}${members}${separator}\n${fields.map((field) => `  ${field},`).join("\n")}\n${struct[3]}`;
  return { source: text.slice(0, struct.index) + patched + text.slice(struct.index + struct[0].length), prefix: `${found[1]}.` };
}

/**
 * @internal Exported for tests. Wraps a WGSL fragment entry so it writes depth with alpha coverage.
 *
 * The coverage alpha is colour output 0's: the entry's `@location(0)` return, or the `@location(0)` member of the struct
 * it returns (a `vec3` / `vec2` / scalar output 0 has alpha 1). An output struct's `@builtin(frag_depth)` member is kept
 * as the depth (and converted for logarithmic depth). Portable stages read the depth uniforms from the injected `aura`
 * block; raw stages (`options.raw`) get them appended to their own block.
 */
export function wrapWgslFragment(input: string, options: WgslAlphaWrapOptions = {}): string | { readonly reason: string } {
  const logarithmic = options.logarithmic === true;
  const fields = ["u_a3dDepthAlphaCutoff: f32", "u_a3dDepthAlphaHash: f32", ...(logarithmic ? ["u_a3dLogDepthRange: vec2<f32>", "u_a3dLogDepthParams: vec4<f32>"] : [])];
  let source = input;
  let u = "aura.";
  if (options.raw) {
    const block = rawUniformBlock(source, options.raw, fields);
    if ("reason" in block) return block;
    source = block.source;
    u = block.prefix;
  }
  const entry = /@fragment\s+fn\s+(\w+)\s*\(/.exec(source);
  if (!entry) return { reason: "the forward WGSL fragment has no @fragment entry" };
  const open = entry.index + entry[0].length;
  let depth = 1;
  let close = open;
  for (; close < source.length && depth > 0; close += 1) {
    if (source[close] === "(") depth += 1;
    else if (source[close] === ")") depth -= 1;
  }
  if (depth !== 0) return { reason: "the forward WGSL entry parameter list is unbalanced" };
  const params = source.slice(open, close - 1);
  const brace = source.indexOf("{", close);
  const returns = source.slice(close, brace);
  const returnText = returns.trim();
  const channelsOf = (type: string): number | undefined => {
    const t = type.replace(/\s+/g, "");
    if (/^vec4(<f32>|f|<f16>|h)$/.test(t)) return 4;
    if (/^vec3(<f32>|f|<f16>|h)$/.test(t)) return 3;
    if (/^vec2(<f32>|f|<f16>|h)$/.test(t)) return 2;
    if (t === "f32" || t === "f16") return 1;
    return undefined;
  };
  let color: string;
  let authorDepth: string | undefined;
  let structReturn = false;
  const direct = /^->\s*@location\s*\(\s*0\s*\)\s*([\w<>\s]+)$/.exec(returnText);
  const named = /^->\s*(\w+)$/.exec(returnText);
  if (direct) {
    const channels = channelsOf(direct[1]!);
    if (!channels) return { reason: `colour output 0 is ${direct[1]!.trim()}, which carries no coverage alpha` };
    color = channels === 4 ? "a3dAuthorOut.a" : "1.0";
  } else if (named) {
    const struct = new RegExp(`struct\\s+${named[1]}\\s*\\{([^}]*)\\}`).exec(source);
    if (!struct) return { reason: `the forward WGSL entry returns "${named[1]}", which is not a struct declared in the stage` };
    const members = splitTopLevel(struct[1]!).map((member) => /^((?:@\w+(?:\s*\([^)]*\))?\s*)*)(\w+)\s*:\s*([\w<>\s]+)$/.exec(member)).filter((match): match is RegExpExecArray => match !== null);
    const output0 = members.find((member) => /@location\s*\(\s*0\s*\)/.test(member[1]!));
    if (!output0) return { reason: `the forward WGSL output struct "${named[1]}" has no @location(0) member` };
    const channels = channelsOf(output0[3]!);
    if (!channels) return { reason: `colour output 0 is ${output0[3]!.trim()}, which carries no coverage alpha` };
    color = channels === 4 ? `a3dAuthorOut.${output0[2]}.a` : "1.0";
    const depthMember = members.find((member) => /@builtin\s*\(\s*frag_depth\s*\)/.test(member[1]!));
    if (depthMember) authorDepth = `a3dAuthorOut.${depthMember[2]}`;
    structReturn = true;
  } else {
    return { reason: "the forward WGSL entry returns neither @location(0) colour nor an output struct" };
  }
  const args: string[] = [];
  let position: string | undefined;
  for (const param of splitTopLevel(params)) {
    const match = /^((?:@\w+(?:\s*\([^)]*\))?\s*)*)(\w+)\s*:\s*([\w<>, ]+)$/.exec(param);
    if (!match) return { reason: `the forward WGSL entry parameter "${param}" is not wrappable` };
    const [, attributes, name, type] = match;
    args.push(name!);
    if (/@builtin\s*\(\s*position\s*\)/.test(attributes!)) position = `${name}.z`;
    else if (!attributes!.trim()) {
      const struct = new RegExp(`struct\\s+${type!.trim()}\\s*\\{([^}]*)\\}`).exec(source);
      const field = struct ? /@builtin\s*\(\s*position\s*\)\s*(\w+)\s*:/.exec(struct[1]!) : null;
      if (field) position = `${name}.${field[1]}.z`;
    }
  }
  const extra = position ? "" : `${params.trim() ? ", " : ""}@builtin(position) a3dDepthFragCoord: vec4<f32>`;
  const fragZ = position ?? "a3dDepthFragCoord.z";
  const depthValue = authorDepth ?? fragZ;
  const texel = position ? position.replace(/\.z$/, ".xy") : "a3dDepthFragCoord.xy";
  // IO attributes are entry-point only: the renamed author function takes the same parameters without them (a struct
  // with IO attributes is an ordinary type outside the entry point).
  const plainParams = splitTopLevel(params).map((param) => param.replace(/^(?:@\w+(?:\s*\([^)]*\))?\s*)*/, "")).join(", ");
  const plainReturn = structReturn ? returns : returns.replace(/@location\s*\(\s*0\s*\)\s*/, "");
  const renamed = source.slice(0, entry.index) + `fn a3dAuthorFragmentMain(${plainParams})${plainReturn}` + source.slice(brace);
  const writesDepth = logarithmic || authorDepth !== undefined;
  return `${renamed}
fn a3dDepthAlphaHashTexel(texel: vec2<f32>) -> f32 {
  return fract(52.9829189 * fract(dot(floor(texel), vec2<f32>(0.06711056, 0.00583715))));
}
${writesDepth ? "struct A3dAlphaLogDepthOutput { @location(0) color: vec4<f32>, @builtin(frag_depth) depth: f32, };\n" : ""}@fragment fn ${entry[1]}(${params}${extra}) -> ${writesDepth ? "A3dAlphaLogDepthOutput" : "@location(0) vec4<f32>"} {
  let a3dAuthorOut = a3dAuthorFragmentMain(${args.join(", ")});
  let a3dDepthAlpha = ${color};
  if (a3dDepthAlpha < ${u}u_a3dDepthAlphaCutoff) { discard; }
  if (${u}u_a3dDepthAlphaHash > 0.5 && a3dDepthAlpha <= a3dDepthAlphaHashTexel(${texel})) { discard; }
${logarithmic ? `  let a3dLogParams = ${u}u_a3dLogDepthParams;
  let a3dViewDistance = -(a3dLogParams.x + a3dLogParams.y * ${depthValue}) / (a3dLogParams.z + a3dLogParams.w * ${depthValue});
  let a3dLogNear = log(${u}u_a3dLogDepthRange.x);
  let a3dLogDepth = clamp((log(max(a3dViewDistance, ${u}u_a3dLogDepthRange.x)) - a3dLogNear) / (log(${u}u_a3dLogDepthRange.y) - a3dLogNear), 0.0, 1.0);
  return A3dAlphaLogDepthOutput(vec4<f32>(vec3<f32>(a3dLogDepth), 1.0), a3dLogDepth);`
    : writesDepth ? `  return A3dAlphaLogDepthOutput(vec4<f32>(vec3<f32>(${depthValue}), 1.0), ${depthValue});` : `  return vec4<f32>(vec3<f32>(${depthValue}), 1.0);`}
}
`;
}
