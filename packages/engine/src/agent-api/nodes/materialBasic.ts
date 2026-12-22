// material.basic and the installed material extensions, for apps that use no lit material: split from materialTslBridge.ts.
import type { material as FullMaterialNamespace } from "./material.js";
import type { AuraCustomMaterialSpec, AuraMaterialSpec } from "./types.js";
import { assertPureCustomMaterialSpec, parsePureAuraColorLinear } from "../sceneMathCore.js";

export type MaterialFullExtensions = {
  readonly [K in keyof typeof FullMaterialNamespace]: (typeof FullMaterialNamespace)[K];
};

export const MATERIAL_EXTENSIONS_KEY = Symbol.for("aura3d.material.extensions");

export function getExtensions(): MaterialFullExtensions | undefined {
  return (globalThis as Record<symbol, MaterialFullExtensions | undefined>)[MATERIAL_EXTENSIONS_KEY];
}

export function requireExt<K extends keyof MaterialFullExtensions>(key: K): MaterialFullExtensions[K] {
  const ext = getExtensions();
  const fn = ext?.[key];
  if (!fn) {
    throw new Error(
      `material.${String(key)} requires the full @aura3d/engine material surface.`
    );
  }
  return fn;
}

const SIMPLE_BASIC_KEYS = new Set(["color", "opacity", "transparent", "side", "shadowSide", "fog", "flatShading", "wireframe", "depthWrite", "depthTest", "toneMapped", "dithering"]);

const BASIC_VERTEX_GLSL = "out vec3 vClWorld;\nvoid main() {\n  vec4 worldPosition = modelMatrix * instanceMatrix * vec4(position, 1.0);\n  vClWorld = worldPosition.xyz;\n  gl_Position = projectionMatrix * viewMatrix * worldPosition;\n}";

const BASIC_DEPTH_GLSL = "in vec3 vClWorld;\nout vec4 outColor;\nvoid main() {\n  outColor = vec4(vec3(gl_FragCoord.z), 1.0);\n}";

const BASIC_VERTEX_WGSL = "/* @aura3d-bindings */\noverride a3dZeroToOneProjection: bool = false;\nstruct ClVertexOutput {\n  @builtin(position) position: vec4<f32>,\n  @location(0) vClWorld: vec3<f32>,\n};\n@vertex fn vs_main(@location(0) a_position: vec3<f32>, @location(8) m0: vec4<f32>, @location(9) m1: vec4<f32>, @location(10) m2: vec4<f32>, @location(11) m3: vec4<f32>) -> ClVertexOutput {\n  var out: ClVertexOutput;\n  let worldPosition = aura.u_modelMatrix * mat4x4<f32>(m0, m1, m2, m3) * vec4<f32>(a_position, 1.0);\n  out.vClWorld = worldPosition.xyz;\n  let clip = aura.u_projectionMatrix * aura.u_viewMatrix * worldPosition;\n  out.position = vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);\n  return out;\n}";

const BASIC_DEPTH_WGSL = "/* @aura3d-bindings */\n@fragment fn fs_main(@builtin(front_facing) f: bool, @builtin(position) p: vec4<f32>, @location(0) vClWorld: vec3<f32>) -> @location(0) vec4<f32> {\n  return vec4<f32>(p.z, p.z, p.z, 1.0);\n}";

function simpleBasicFallback(options: Record<string, unknown> = {}): AuraMaterialSpec {
  if (options === null || typeof options !== "object" || Array.isArray(options)) throw new TypeError("material.basic: options must be an object");
  for (const key of Object.keys(options)) {
    if (!SIMPLE_BASIC_KEYS.has(key) && options[key] !== undefined) return requireExt("basic")(options as never);
  }
  if (options.flatShading === true) return requireExt("basic")(options as never);
  const opacity = options.opacity === undefined ? 1 : Number(options.opacity);
  if (!Number.isFinite(opacity) || opacity < 0 || opacity > 1) throw new RangeError("material.basic: opacity must be in [0, 1]");
  const [r, g, b] = parsePureAuraColorLinear((options.color ?? "#ffffff") as string | number);
  const blended = options.transparent === true || opacity < 1;
  const fog = options.fog !== false;
  const glsl = {
    vertex: BASIC_VERTEX_GLSL,
    fragment: `in vec3 vClWorld;\nout vec4 outColor;\nvoid main() {\n  outColor = vec4(u_clColor, ${blended ? "u_clOpacity" : "1.0"});\n}`
  };
  const wgsl = {
    vertex: BASIC_VERTEX_WGSL,
    fragment: `/* @aura3d-bindings */\n@fragment fn fs_main(@builtin(front_facing) f: bool, @builtin(position) p: vec4<f32>, @location(0) vClWorld: vec3<f32>) -> @location(0) vec4<f32> {\n  return vec4<f32>(aura.u_clColor, ${blended ? "aura.u_clOpacity" : "1.0"});\n}`
  };
  const custom: AuraCustomMaterialSpec = {
    glsl,
    wgsl,
    depthStages: {
      glsl: { vertex: BASIC_VERTEX_GLSL, fragment: BASIC_DEPTH_GLSL },
      wgsl: { vertex: BASIC_VERTEX_WGSL, fragment: BASIC_DEPTH_WGSL }
    },
    uniforms: { clColor: { type: "vec3", value: [r, g, b] }, clOpacity: { type: "f32", value: opacity } },
    uniformAliases: { color: "clColor", opacity: "clOpacity" },
    ...(blended ? { transparent: true } : {}),
    ...(options.side !== undefined ? { side: options.side as "front" | "back" | "double" } : {}),
    ...(options.shadowSide !== undefined ? { shadowSide: options.shadowSide as "front" | "back" | "double" } : {}),
    ...(options.wireframe !== undefined ? { wireframe: options.wireframe as boolean } : {}),
    ...(options.depthWrite !== undefined ? { depthWrite: options.depthWrite as boolean } : {}),
    ...(options.depthTest !== undefined ? { depthTest: options.depthTest as boolean } : {}),
    ...(options.toneMapped !== undefined ? { toneMapped: options.toneMapped as boolean } : {}),
    ...(options.dithering !== undefined ? { dithering: options.dithering as boolean } : {}),
    ...(fog ? { fog: true } : {}),
    castShadow: true
  };
  assertPureCustomMaterialSpec(custom, "material.basic");
  return { kind: "custom", custom };
}

export function basic(options: Parameters<typeof FullMaterialNamespace["basic"]>[0] = {}): AuraMaterialSpec {
  const ext = getExtensions();
  if (ext?.basic) return ext.basic(options);
  return simpleBasicFallback(options as Record<string, unknown>);
}
