/** Statements operating on mutable RGBA variable `color` after encoding, before the location-zero write.
 * Keep alpha unchanged for tagged HDR outputs. Depth, coverage and SSR attachments are independent. */
export interface ShaderOutputHook {
  readonly glsl: string;
  readonly wgsl: string;
}

export const OUTPUT_HOOK_FEATURE = "a3d.fragmentOutput.v1";

export function requireShaderTwin(glsl: string, wgsl: string): void {
  if (typeof glsl !== "string" || !glsl.trim() || typeof wgsl !== "string" || !wgsl.trim()) {
    throw new TypeError("Shader extension requires non-empty GLSL and WGSL sources");
  }
}

/** Both halves participate in programKey, even when generating reflection GLSL for a WGSL program. */
export function outputHookSource(value: unknown, backend: keyof ShaderOutputHook): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string") throw new TypeError("Invalid shader output feature");
  const pair: ShaderOutputHook = JSON.parse(value);
  requireShaderTwin(pair.glsl, pair.wgsl);
  return pair[backend];
}

export function applyOutputGlsl(fragment: string, statements?: string): string {
  if (!statements) return fragment;
  const main = /\bvoid\s+main\s*\(\s*(?:void)?\s*\)/;
  if (!main.test(fragment) || !/\bout\s+vec4\s+outColor\s*;/.test(fragment)) throw new Error("Unsupported GLSL output hook");
  return fragment.replace(main, "void a3dTemplateMain()") + `
void main() {
  a3dTemplateMain();
  vec4 color = outColor;
  ${statements}
  outColor = color;
}`;
}

/** Built-in fragment entry points return either a vec4 or an MRT struct whose first field is color. */
export function applyOutputWgsl(fragment: string, statements?: string, world?: string): string {
  if (!statements) return fragment;
  const entry = fragment.indexOf("@fragment");
  const start = fragment.indexOf("{", entry);
  const end = fragment.lastIndexOf("}");
  if (entry < 0 || start < 0 || end <= start) throw new Error("Unsupported WGSL output hook");
  const signature = fragment.slice(entry, start);
  const field = /->\s*Generated(?:Ssr|DepthCoverage|LogDepth)Output\b/.test(signature) ? ".color" : "";
  if (!field && !/->\s*@location\(0\)\s*vec4(?:f|<f32>)/.test(signature)) throw new Error("Unsupported WGSL output type");
  const body = fragment.slice(start, end);
  const worldArg = world && statements.includes("a3dWorld") ? world : undefined;
  const patched = body.replace(/\breturn\s+([^;]+);/g, (_, result: string) =>
    `{ var a3dResult = ${result}; a3dResult${field} = a3dTemplateColor(a3dResult${field}${worldArg ? ", " + worldArg : ""}); return a3dResult; }`);
  if (body === patched) throw new Error("Missing WGSL output return");
  return fragment.slice(0, start) + patched + fragment.slice(end) + `
fn a3dTemplateColor(inputColor: vec4f${worldArg ? ", a3dWorld: vec3f" : ""}) -> vec4f {
  var color = inputColor;
  ${statements}
  return color;
}`;
}
