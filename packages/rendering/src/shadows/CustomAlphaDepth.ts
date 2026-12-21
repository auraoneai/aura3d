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
 * owns the coverage. A forward pair that cannot be wrapped (several colour outputs, a WGSL entry that does not return
 * `@location(0) vec4`, a raw WGSL stage) returns a reason the caller reports once per caster.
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
    if ((forward.webgpu as { raw?: boolean }).raw) return { kind: "unsupported", reason: "raw WGSL stages cannot be wrapped" };
    const fragment = wrapWgslFragment(forward.webgpu.fragment, options);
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
    ...(webgpu && forward.portableBindings ? {
      webgpu: { ...webgpu, vertex: retag(webgpu.vertex), fragment: retag(webgpu.fragment) },
      portableBindings: [...forward.portableBindings.filter((binding) => !CUSTOM_ALPHA_DEPTH_UNIFORMS.includes(binding.name as never)),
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
  return forward !== undefined && /\bdiscard\b/.test(forward.fragment);
}

function isDefaultOpaqueDepth(pair: ShaderSourcePair): boolean {
  return pair.fragment.includes(DEFAULT_CUSTOM_DEPTH_FRAGMENT) && !/\bdiscard\b/.test(pair.fragment);
}

function withMarker(source: string, marker: string): string {
  const version = source.match(/^(\s*#version[^\n]*\n)/);
  return version ? `${version[1]}// ${marker}\n${source.slice(version[1]!.length)}` : `// ${marker}\n${source}`;
}

const GLSL_HASH = `float a3dDepthAlphaHashTexel(vec2 texel) {
  return fract(52.9829189 * fract(dot(floor(texel), vec2(0.06711056, 0.00583715))));
}`;

/** @internal Exported for tests. Wraps a GLSL ES 3.00 forward fragment so it writes depth with alpha coverage. */
export function wrapGlslFragment(source: string, options: CustomAlphaDepthOptions = {}): string | { readonly reason: string } {
  const logarithmic = options.logarithmic === true;
  // A logarithmic variant overrides any depth the forward writes; a plain one must not inherit a forward depth write.
  if (!logarithmic && /\bgl_FragDepth\b/.test(source)) return { reason: "the forward fragment writes gl_FragDepth" };
  const outputs = [...source.matchAll(/(?:^|(?<=[;{}]))\s*(?:layout\s*\([^)]*\)\s*)?out\s+(?:(?:highp|mediump|lowp)\s+)?vec4\s+(\w+)\s*;/gm)];
  if (outputs.length !== 1) return { reason: `the forward fragment declares ${outputs.length} colour outputs (exactly one vec4 is wrappable)` };
  const output = outputs[0]![1]!;
  const main = /\bvoid\s+main\s*\(\s*(?:void\s*)?\)/;
  if (!main.test(source)) return { reason: "the forward fragment has no main()" };
  return `${source.replace(main, "void a3dAuthorFragmentMain()")}
uniform float u_a3dDepthAlphaCutoff;
uniform float u_a3dDepthAlphaHash;
${logarithmic ? "uniform vec2 u_a3dLogDepthRange;\nuniform vec4 u_a3dLogDepthParams;\n" : ""}${GLSL_HASH}
void main() {
  a3dAuthorFragmentMain();
  float a3dDepthAlpha = ${output}.a;
  if (a3dDepthAlpha < u_a3dDepthAlphaCutoff) discard;
  if (u_a3dDepthAlphaHash > 0.5 && a3dDepthAlpha <= a3dDepthAlphaHashTexel(gl_FragCoord.xy)) discard;
${logarithmic ? `  float a3dViewDistance = -(u_a3dLogDepthParams.x + u_a3dLogDepthParams.y * gl_FragCoord.z) / (u_a3dLogDepthParams.z + u_a3dLogDepthParams.w * gl_FragCoord.z);
  float a3dLogNear = log(u_a3dLogDepthRange.x);
  float a3dLogDepth = clamp((log(max(a3dViewDistance, u_a3dLogDepthRange.x)) - a3dLogNear) / (log(u_a3dLogDepthRange.y) - a3dLogNear), 0.0, 1.0);
  gl_FragDepth = a3dLogDepth;
  ${output} = vec4(vec3(a3dLogDepth), 1.0);` : `  ${output} = vec4(vec3(gl_FragCoord.z), 1.0);`}
}
`;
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

/** @internal Exported for tests. Wraps a portable WGSL fragment (entry returning `@location(0) vec4`). */
export function wrapWgslFragment(source: string, options: CustomAlphaDepthOptions = {}): string | { readonly reason: string } {
  const logarithmic = options.logarithmic === true;
  if (/@builtin\s*\(\s*frag_depth\s*\)/.test(source)) return { reason: "the forward WGSL fragment writes frag_depth" };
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
  if (!/->\s*@location\s*\(\s*0\s*\)\s*vec4\s*(?:<\s*f32\s*>|f)\s*$/.test(returns.trim())) {
    return { reason: "the forward WGSL entry does not return @location(0) vec4<f32>" };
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
      if (field) position = `${name}.${field[1]}`;
    }
  }
  const extra = position ? "" : `${params.trim() ? ", " : ""}@builtin(position) a3dDepthFragCoord: vec4<f32>`;
  const depthZ = position ?? "a3dDepthFragCoord.z";
  const texel = position ? position.replace(/\.z$/, ".xy") : "a3dDepthFragCoord.xy";
  // IO attributes are entry-point only: the renamed author function takes the same parameters without them.
  const plainParams = splitTopLevel(params).map((param) => param.replace(/^(?:@\w+(?:\s*\([^)]*\))?\s*)*/, "")).join(", ");
  const plainReturn = returns.replace(/@location\s*\(\s*0\s*\)\s*/, "");
  const renamed = source.slice(0, entry.index) + `fn a3dAuthorFragmentMain(${plainParams})${plainReturn}` + source.slice(brace);
  return `${renamed}
fn a3dDepthAlphaHashTexel(texel: vec2<f32>) -> f32 {
  return fract(52.9829189 * fract(dot(floor(texel), vec2<f32>(0.06711056, 0.00583715))));
}
${logarithmic ? "struct A3dAlphaLogDepthOutput { @location(0) color: vec4<f32>, @builtin(frag_depth) depth: f32, };\n" : ""}@fragment fn ${entry[1]}(${params}${extra}) -> ${logarithmic ? "A3dAlphaLogDepthOutput" : "@location(0) vec4<f32>"} {
  let a3dDepthAlpha = a3dAuthorFragmentMain(${args.join(", ")}).a;
  if (a3dDepthAlpha < aura.u_a3dDepthAlphaCutoff) { discard; }
  if (aura.u_a3dDepthAlphaHash > 0.5 && a3dDepthAlpha <= a3dDepthAlphaHashTexel(${texel})) { discard; }
${logarithmic ? `  let a3dLogParams = aura.u_a3dLogDepthParams;
  let a3dViewDistance = -(a3dLogParams.x + a3dLogParams.y * ${depthZ}) / (a3dLogParams.z + a3dLogParams.w * ${depthZ});
  let a3dLogNear = log(aura.u_a3dLogDepthRange.x);
  let a3dLogDepth = clamp((log(max(a3dViewDistance, aura.u_a3dLogDepthRange.x)) - a3dLogNear) / (log(aura.u_a3dLogDepthRange.y) - a3dLogNear), 0.0, 1.0);
  return A3dAlphaLogDepthOutput(vec4<f32>(vec3<f32>(a3dLogDepth), 1.0), a3dLogDepth);` : `  return vec4<f32>(vec3<f32>(${depthZ}), 1.0);`}
}
`;
}
