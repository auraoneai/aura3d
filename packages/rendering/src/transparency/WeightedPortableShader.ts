/**
 * Weighted blended transparency for custom (portable) shaders. The user's fragment stage is kept intact and wrapped:
 * its `main` / `@fragment` entry is renamed, its final colour (the single location-0 output) is captured, and a new
 * entry tests the fragment against the opaque depth and writes the weighted accumulation (premultiplied by the
 * depth weight) or revealage output, exactly as the generated programs do. One variant is compiled per phase.
 * A stage this cannot rewrite safely (several colour outputs, a struct return, a depth write) is refused with a
 * `WeightedPortableShaderError` naming why, and the group keeps sorted transparency.
 */
import { WEIGHTED_TRANSPARENCY_GLSL } from "./WeightedShaderChunks";
import { WEIGHTED_ACCUMULATION_WGSL, WEIGHTED_DEPTH_WGSL, WEIGHTED_REVEALAGE_WGSL } from "../program/WeightedTransparency.wgsl";
import type { WeightedTransparencyPhase } from "./WeightedTransparency";
import type { ShaderLibrary, ShaderSourcePair } from "../ShaderLibraryCore";

export class WeightedPortableShaderError extends Error {
  constructor(message: string) { super(`WEIGHTED_TRANSPARENCY_CUSTOM_SHADER_UNSUPPORTED: ${message}`); this.name = "WeightedPortableShaderError"; }
}

const fail = (message: string): never => { throw new WeightedPortableShaderError(message); };

/** Rewrite a GLSL ES 3.00 fragment stage into its weighted `phase` variant. */
export function weightedPortableGlslFragment(fragment: string, phase: WeightedTransparencyPhase): string {
  if (phase !== "accumulation" && phase !== "revealage") fail("unknown phase");
  if (/\bgl_FragDepth\b/.test(fragment)) fail("the fragment writes gl_FragDepth");
  if (/\ba3dWeighted|\bu_a3dOpaqueDepth\b|\ba3dUserMain\b|\ba3dTestOpaqueDepth\b/.test(fragment)) fail("the fragment already uses reserved weighted identifiers");
  const outputs = [...fragment.matchAll(/^[ \t]*(?:layout\s*\(\s*location\s*=\s*(\d+)\s*\)\s*)?out\s+(?:(?:highp|mediump|lowp)\s+)?vec4\s+(\w+)\s*;/gm)];
  if (outputs.length !== 1) fail(`expected exactly one vec4 colour output, found ${outputs.length}`);
  const [declaration, location, name] = outputs[0]!;
  if (location !== undefined && location !== "0") fail("the colour output is not at location 0");
  if (/^\s*(?:layout\s*\([^)]*\)\s*)?out\s/m.test(fragment.replace(declaration, ""))) fail("the fragment declares other outputs");
  const mains = fragment.match(/\bvoid\s+main\s*\(\s*(?:void\s*)?\)/g) ?? [];
  if (mains.length !== 1) fail("expected one void main()");
  const body = fragment
    .replace(declaration, `vec4 ${name};`)
    .replace(/\bvoid\s+main\s*\(\s*(?:void\s*)?\)/, "void a3dUserMain()");
  const output = phase === "accumulation"
    ? `  a3dWeightedOutput = a3dWeightedAccumulation(${name}.rgb, ${name}.a, gl_FragCoord.z);`
    : `  a3dWeightedOutput = vec4(0.0, 0.0, 0.0, clamp(${name}.a, 0.0, 1.0));`;
  return `${body}
// a3d weighted transparency (${phase})
layout(location = 0) out vec4 a3dWeightedOutput;
${WEIGHTED_TRANSPARENCY_GLSL}
void main() {
  ${name} = vec4(0.0);
  a3dUserMain();
  a3dTestOpaqueDepth(gl_FragCoord.z);
${output}
}
`;
}

interface WgslParam { readonly text: string; readonly name: string; readonly type: string; readonly position: boolean }

function splitParams(list: string): string[] {
  const parts: string[] = [];
  let depth = 0, start = 0;
  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    if (c === "(" || c === "<") depth++;
    else if (c === ")" || c === ">") depth--;
    else if (c === "," && depth === 0) { parts.push(list.slice(start, i)); start = i + 1; }
  }
  if (list.slice(start).trim()) parts.push(list.slice(start));
  return parts.map((part) => part.trim()).filter(Boolean);
}

/** Rewrite a WGSL fragment stage into its weighted `phase` variant (bindings at `@group(2)`). */
export function weightedPortableWgslFragment(fragment: string, phase: WeightedTransparencyPhase): string {
  if (phase !== "accumulation" && phase !== "revealage") fail("unknown phase");
  if (/@builtin\s*\(\s*frag_depth\s*\)/.test(fragment)) fail("the fragment writes frag_depth");
  if (/@group\s*\(\s*2\s*\)/.test(fragment)) fail("the fragment already uses bind group 2, which weighted variants reserve");
  if (/\ba3dWeighted|\bu_a3dOpaqueDepth\b|\ba3dUserFragment\b/.test(fragment)) fail("the fragment already uses reserved weighted identifiers");
  // Parameters may carry attributes with their own parentheses, `@builtin(position)`.
  const entries = [...fragment.matchAll(/@fragment\s+fn\s+(\w+)\s*\(((?:[^()]|\([^()]*\))*)\)\s*->\s*([^{]+)\{/g)];
  if (entries.length !== 1) fail("expected one @fragment entry");
  const [header, entryName, paramList, returnType] = entries[0]!;
  const ret = returnType!.trim();
  const colour = /^@location\s*\(\s*0\s*\)\s*(vec4\s*<\s*f32\s*>|vec4f)$/.exec(ret);
  if (!colour) fail(`the @fragment entry must return one @location(0) vec4 colour (found "${ret}")`);
  const params: WgslParam[] = splitParams(paramList!).map((text) => {
    const match = /^((?:@\w+(?:\s*\([^)]*\))?\s+)*)(\w+)\s*:\s*(.+)$/.exec(text);
    if (!match) return fail(`cannot parse fragment parameter "${text}"`);
    return { text, name: match[2]!, type: match[3]!.trim(), position: /@builtin\s*\(\s*position\s*\)/.test(match[1]!) };
  });
  // The fragment position: a position builtin parameter, a position builtin field of a struct parameter, or a new one.
  let position = params.find((param) => param.position)?.name;
  for (const param of params) {
    if (position) break;
    const struct = new RegExp(`struct\\s+${param.type.replace(/[^\w]/g, "")}\\s*\\{([^}]*)\\}`).exec(fragment);
    const field = struct ? /@builtin\s*\(\s*position\s*\)\s*(\w+)\s*:/.exec(struct[1]!) : null;
    if (field) position = `${param.name}.${field[1]}`;
  }
  const extraPosition = position ? "" : "@builtin(position) a3dWeightedPosition: vec4f";
  position ??= "a3dWeightedPosition";
  // IO attributes belong to entry points only: the author's function takes the same parameters without them.
  const userHeader = `fn a3dUserFragment(${params.map((param) => `${param.name}: ${param.type}`).join(", ")}) -> vec4f {`;
  const rewritten = fragment.replace(header, userHeader);
  const entryParams = [...params.map((param) => param.text), ...(extraPosition ? [extraPosition] : [])].join(", ");
  const call = `a3dUserFragment(${params.map((param) => param.name).join(", ")})`;
  const output = phase === "accumulation"
    ? `  return a3dWeightedAccumulation(a3dColor.rgb, a3dColor.a, ${position}.z);`
    : `  return a3dWeightedRevealage(a3dColor.a);`;
  return `${WEIGHTED_DEPTH_WGSL}${phase === "accumulation" ? WEIGHTED_ACCUMULATION_WGSL : WEIGHTED_REVEALAGE_WGSL}
${rewritten}
// a3d weighted transparency (${phase})
@fragment fn ${entryName}(${entryParams}) -> @location(0) vec4f {
  let a3dColor = ${call};
  if (!a3dWeightedDepthRetains(${position})) { discard; }
${output}
}
`;
}

const variants = new WeakMap<ShaderLibrary, Map<string, { readonly source: ShaderSourcePair; readonly key: string }>>();

/**
 * Register (once per source revision) and return the shader-library key of the weighted `phase` variant of the
 * custom shader registered as `key`: the same vertex stage, variants and portable bindings, with the fragment stages
 * rewritten by `weightedPortableGlslFragment` / `weightedPortableWgslFragment`. Any key works, including the shader
 * graph's lighting, skinning and SSR variants. Throws `WeightedPortableShaderError` when a stage cannot be wrapped.
 */
export function weightedShaderVariantKey(library: ShaderLibrary, key: string, phase: WeightedTransparencyPhase): string {
  const source = library.get(key);
  if (source.webgpu?.raw) fail("raw WGSL stages own their bind-group layout");
  if (source.webgpu?.storageBindings?.length) fail("WGSL storage bindings occupy bind group 2");
  let cache = variants.get(library);
  if (!cache) { cache = new Map(); variants.set(library, cache); }
  const id = `${key}#a3d-weighted-${phase}`;
  const cached = cache.get(id);
  if (cached?.source === source) return cached.key;
  const pair: ShaderSourcePair = {
    ...source,
    name: id,
    fragment: weightedPortableGlslFragment(source.fragment, phase),
    ...(source.webgpu ? { webgpu: { ...source.webgpu, fragment: weightedPortableWgslFragment(source.webgpu.fragment, phase), weighted: true } } : {})
  };
  if (library.has(id)) library.replace(pair); else library.register(pair);
  cache.set(id, { source, key: id });
  return id;
}
