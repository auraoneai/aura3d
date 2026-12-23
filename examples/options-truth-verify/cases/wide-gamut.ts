// Display-P3 output with colours outside sRGB (future engine work, section 3): five unlit panels, left to right P3 red,
// P3 green, P3 blue, sRGB red, mid grey. `?gamut=p3` requests the P3 canvas; `?post=<list>` adds display stages to the
// chain (grade, vignette, grain, smaa, fxaa, custom); `?surface=emissive` draws the panels as emissive PBR,
// `?tone=` picks the tone curve (default none). Read the canvas back through a `display-p3` 2D context.
import { camera, effects, primitives, scene, type AuraSceneBuilder } from "@aura3d/engine";

export const WIDE_GAMUT_COLORS = ["color(display-p3 1 0 0)", "color(display-p3 0 1 0)", "color(display-p3 0 0 1)", "#ff0000", "#808080"] as const;

const PASS_GLSL = "void main() { outColor = texture(u_color, v_uv); }";
const PASS_WGSL = `@group(0) @binding(1) var passSampler: sampler;
@group(0) @binding(2) var u_color: texture_2d<f32>;
@fragment fn fs_main(@location(0) uv: vec2<f32>) -> @location(0) vec4<f32> { return textureSample(u_color, passSampler, uv); }`;

export function buildWideGamutCase(params: URLSearchParams): { readonly scene: AuraSceneBuilder; readonly appOptions: Record<string, unknown> } {
  const post = new Set((params.get("post") ?? "").split(",").filter(Boolean));
  const emissive = params.get("surface") === "emissive";
  const world = scene().background("#000000").camera(camera.perspective({ position: [0, 0, 6], target: [0, 0, 0], fov: 40 }));
  WIDE_GAMUT_COLORS.forEach((color, index) => world.add(primitives.box({
    name: `panel ${index}`, size: [1.2, 2.4, 0.1], position: [(index - 2) * 1.4, 0, 0], material: (emissive ? { color: "#000000", emissive: color, emissiveIntensity: 1, roughness: 1 } : { color, unlit: true }) as never
  })));
  if (post.has("grade")) world.add(effects.colorGrade({ contrast: 1.05, saturation: 1.1, temperature: 0.05 }));
  if (post.has("vignette")) world.add(effects.vignette({ intensity: 0.35 }));
  if (post.has("grain")) world.add(effects.filmGrain({ intensity: 0.05 }));
  if (post.has("smaa")) world.add(effects.antiAlias({ mode: "smaa" }));
  if (post.has("fxaa")) world.add(effects.antiAlias({ mode: "fxaa" }));
  if (post.has("custom")) world.add(effects.shaderPass({ name: "wide-gamut-copy", order: "after-tonemap", inputs: ["color"], glsl: PASS_GLSL, wgsl: PASS_WGSL }));
  return {
    scene: world,
    appOptions: { output: { toneMapping: params.get("tone") ?? "none", dither: false, ...(params.get("gamut") === "p3" ? { outputColorSpace: "display-p3" } : {}) } }
  };
}
