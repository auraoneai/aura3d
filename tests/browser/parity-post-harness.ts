/**
 * three.js r187 parity (s10) harness: one small scene per post-processing capability, drawn through the public
 * `@aura3d/engine` entry on the back end named in the query string (`?backend=webgl2` or `?backend=webgpu`).
 *
 * Every scene uses unlit materials with tone mapping off and an orthographic camera looking down -Z, so the frame
 * before post-processing is known exactly and the assertions in `parity-post-cases.ts` can name the pixel values a
 * pass must produce. The whole 64x64 frame is returned so the spec can measure it.
 */
import { camera, createAuraApp, effects, material, primitives, scene, texture, type AuraApp, type AuraMaterialSpec, type AuraSceneBuilder } from "@aura3d/engine";

const SIZE = 64;

interface CaseResult {
  readonly id: string;
  readonly backend: string;
  readonly width: number;
  readonly height: number;
  /** RGBA bytes of the presented frame, row 0 at the top, base64. */
  readonly pixels: string;
  readonly dataUrl: string;
  readonly errors: readonly string[];
  readonly shaderFailures: readonly string[];
  /** `diagnostics().post.stagesRan` and `.skipped` of the last frame. */
  readonly stages: readonly string[];
  readonly skipped: readonly string[];
  readonly consoleWarnings: readonly string[];
  readonly failure?: string;
}

declare global {
  interface Window {
    __PARITY_S10__?: { readonly status: "ready"; readonly requested: string; readonly cases: readonly CaseResult[] } | { readonly status: "error"; readonly error: string };
  }
}

const requested = new URLSearchParams(location.search).get("backend") === "webgpu" ? "webgpu" : "webgl2";

const quad = (name: string, spec: AuraMaterialSpec, z: number, size: number, x = 0, y = 0) =>
  primitives.plane({ name, size: [size, 1, size], material: spec }).rotate(Math.PI / 2, 0, 0).position(x, y, z);
const flat = (color: string): AuraMaterialSpec => material.pbr({ color, unlit: true });

/** A black frame, 2 world units across, with a camera 5 units from the origin. */
const base = (): AuraSceneBuilder => scene()
  .background("#000000")
  .camera(camera.orthographic({ position: [0, 0, 5], target: [0, 0, 0], orthographicSize: 1, near: 0.1, far: 20 }));
const whiteFrame = (): AuraSceneBuilder => base().add(quad("white", flat("#ffffff"), 0, 4));

/** 2x2 texture: bottom row red, green; top row blue, yellow (row 0 of the data is the bottom row, as on WebGL). */
const quadrants = () => texture.data({ width: 2, height: 2, data: new Uint8Array([
  255, 0, 0, 255, 0, 255, 0, 255,
  0, 0, 255, 255, 255, 255, 0, 255
]) });
const solid = (r: number, g: number, b: number) => texture.data({ width: 1, height: 1, data: new Uint8Array([r, g, b, 255]) });

const TEXTURE_PASS_GLSL = `
uniform sampler2D u_tex;
void main() {
  outColor = vec4(texture(u_color, v_uv).rgb * texture(u_tex, v_uv).rgb, 1.0);
}`;

/** Exercises functions, an overload, a loop, a macro, a const array, swizzle writes and the ternary operator. */
const AUTO_WGSL_GLSL = `
#define HALF 0.5
uniform vec3 u_tint;
uniform float u_gain;
uniform int u_swap;
const float WEIGHTS[3] = float[3](0.25, 0.5, 0.25);
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
vec3 luma(vec3 c, float k) { return c * k; }
void main() {
  vec3 acc = vec3(0.0);
  for (int i = 0; i < 3; i++) {
    acc += texture(u_color, v_uv + u_texelSize * vec2(float(i - 1), 0.0)).rgb * WEIGHTS[i];
  }
  vec4 c = vec4(luma(acc, u_gain) * u_tint, 1.0);
  if (v_uv.x > HALF) {
    c.rg = u_swap == 1 ? c.gr : c.rg;
  }
  c.b = luma(acc) > 0.5 ? c.b : 0.0;
  outColor = c;
}`;

const ORIENTATION_GLSL = `
void main() {
  outColor = vec4(step(0.5, v_uv.x), step(0.5, v_uv.y), step(32.0, gl_FragCoord.y), 1.0);
}`;

const DEPTH_GLSL = `
void main() {
  float z = texture(u_depthLinear, v_uv).r;
  outColor = vec4(vec3(z / 10.0), 1.0);
}`;

/**
 * The shape of the engine's own GLSL-only screen-feel pass (a helper with an early return, a weighted loop, a
 * vignette): radial blur of a white frame stays white, and the vignette darkens by a known amount.
 */
const FEEL_GLSL = `
uniform float u_chroma;
uniform float u_blur;
uniform float u_vignette;
uniform vec2 u_center;
vec3 feelSample(vec2 uv) {
  if (u_chroma <= 0.0) return texture(u_color, uv).rgb;
  vec2 d = (uv - 0.5) * (0.006 * u_chroma);
  return vec3(texture(u_color, uv + d).r, texture(u_color, uv).g, texture(u_color, uv - d).b);
}
void main() {
  vec2 uv = v_uv;
  vec3 col;
  if (u_blur > 0.0) {
    vec2 stepUv = (uv - (u_center * 0.5 + 0.5)) * (0.012 * u_blur);
    vec3 sum = vec3(0.0);
    float wsum = 0.0;
    for (int i = 0; i < 8; i += 1) {
      float w = 1.0 - float(i) / 8.0;
      sum += feelSample(uv - stepUv * float(i)) * w;
      wsum += w;
    }
    col = sum / wsum;
  } else {
    col = feelSample(uv);
  }
  if (u_vignette > 0.0) col *= 1.0 - u_vignette * smoothstep(0.35, 0.9, length(uv - 0.5));
  outColor = vec4(col, texture(u_color, uv).a);
}`;

interface Case {
  readonly id: string;
  readonly build: () => AuraSceneBuilder;
  /** Runs after the app is ready and before the frames that are captured. */
  readonly setup?: (app: AuraApp) => void | Promise<void>;
}

const CASES: readonly Case[] = [
  { id: "plain", build: whiteFrame },
  // An app texture as an input of a custom pass: each quadrant takes the colour of its texel.
  { id: "texture-uniform", build: whiteFrame, setup: (app) => {
    app.addPostPass?.(effects.shaderPass({ name: "s10-texture", insertAt: "after-tonemap", glsl: TEXTURE_PASS_GLSL, textures: { u_tex: quadrants() } }));
  } },
  { id: "texture-uniform-disabled", build: whiteFrame, setup: (app) => {
    app.addPostPass?.(effects.shaderPass({ name: "s10-texture-off", insertAt: "after-tonemap", glsl: TEXTURE_PASS_GLSL, textures: { u_tex: quadrants() }, enabled: false }));
  } },
  // The texture is replaced after the pass is registered: the whole frame takes the new colour.
  { id: "texture-uniform-replaced", build: whiteFrame, setup: (app) => {
    app.addPostPass?.(effects.shaderPass({ name: "s10-texture-swap", insertAt: "after-tonemap", glsl: TEXTURE_PASS_GLSL, textures: { u_tex: quadrants() } }));
    app.post?.setPassTexture?.("s10-texture-swap", "u_tex", solid(255, 0, 255));
  } },
  // A disposed texture: the pass is skipped for the frame and the frame passes through unchanged.
  { id: "texture-uniform-disposed", build: whiteFrame, setup: (app) => {
    const dead = quadrants();
    app.addPostPass?.(effects.shaderPass({ name: "s10-texture-dead", insertAt: "after-tonemap", glsl: TEXTURE_PASS_GLSL, textures: { u_tex: dead } }));
    dead.dispose();
  } },
  // GLSL only, with uniforms: WebGPU runs it through generated WGSL.
  { id: "auto-wgsl", build: whiteFrame, setup: (app) => {
    app.addPostPass?.(effects.shaderPass({ name: "s10-auto", insertAt: "after-tonemap", glsl: AUTO_WGSL_GLSL, uniforms: { u_tint: [1, 0.5, 0.25], u_gain: 0.8, u_swap: 1 } }));
  } },
  // The same pass in linear HDR, before tone mapping.
  { id: "auto-wgsl-hdr", build: whiteFrame, setup: (app) => {
    app.addPostPass?.(effects.shaderPass({ name: "s10-auto-hdr", insertAt: "before-tonemap", glsl: TEXTURE_PASS_GLSL, textures: { u_tex: solid(128, 255, 0) } }));
  } },
  { id: "feel-shape", build: whiteFrame, setup: (app) => {
    app.addPostPass?.(effects.shaderPass({ name: "s10-feel", insertAt: "after-tonemap", glsl: FEEL_GLSL, uniforms: { u_chroma: 1, u_blur: 1, u_vignette: 0.5, u_center: [0, 0] } }));
  } },
  // v_uv and gl_FragCoord have their origin at the bottom left on both back ends.
  { id: "orientation", build: whiteFrame, setup: (app) => {
    app.addPostPass?.(effects.shaderPass({ name: "s10-orientation", insertAt: "after-tonemap", glsl: ORIENTATION_GLSL }));
  } },
  // Scene depth as an input: a near quad on the left (2 units away) and a far one on the right (5 units away).
  { id: "depth-input", build: () => base().add(quad("far", flat("#ffffff"), 0, 4)).add(quad("near", flat("#ffffff"), 3, 1, -0.5, 0)), setup: (app) => {
    app.addPostPass?.(effects.shaderPass({ name: "s10-depth", insertAt: "after-tonemap", glsl: DEPTH_GLSL, inputs: ["color", "depth"] }));
  } }
];

const warnings: string[] = [];
const originalWarn = console.warn;
console.warn = (...args: unknown[]) => { warnings.push(args.map(String).join(" ").slice(0, 300)); originalWarn(...args); };

async function readPresented(app: AuraApp): Promise<{ pixels: string; width: number; height: number; dataUrl: string }> {
  const shot = await app.screenshotAsync();
  const image = new Image();
  image.src = shot.dataUrl;
  await image.decode();
  const copy = document.createElement("canvas");
  copy.width = shot.width;
  copy.height = shot.height;
  const context = copy.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("2D context is required to read the presented frame");
  context.drawImage(image, 0, 0);
  const data = context.getImageData(0, 0, shot.width, shot.height).data;
  let binary = "";
  for (let i = 0; i < data.length; i += 1) binary += String.fromCharCode(data[i]!);
  return { pixels: btoa(binary), width: shot.width, height: shot.height, dataUrl: shot.dataUrl };
}

async function renderCase(entry: Case): Promise<CaseResult> {
  warnings.length = 0;
  const stage = document.createElement("canvas");
  stage.width = SIZE;
  stage.height = SIZE;
  Object.assign(stage.style, { width: `${SIZE}px`, height: `${SIZE}px`, display: "block" });
  document.body.append(stage);
  const app = createAuraApp(stage, {
    scene: entry.build(), autoStart: false, pixelRatio: 1, resize: false, preserveDrawingBuffer: true,
    renderer: {
      qualityProfile: "production",
      ...(requested === "webgpu" ? { backend: "webgpu" as const, allowFallback: false } : {}),
      output: { toneMapping: "none", exposure: 1, dither: false }
    }
  });
  try {
    await app.ready();
    await entry.setup?.(app);
    // A pass translated to WGSL is checked asynchronously before it may draw: give it frames to settle.
    for (let frame = 0; frame < 6; frame += 1) {
      await app.stepAsync(1 / 60);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    const frame = await readPresented(app);
    const diagnostics = app.diagnostics();
    const post = (diagnostics as unknown as { post?: { stagesRan?: readonly string[]; skipped?: readonly string[] } }).post;
    return {
      id: entry.id,
      backend: String(app.backend),
      width: frame.width,
      height: frame.height,
      pixels: frame.pixels,
      dataUrl: frame.dataUrl,
      errors: [...diagnostics.errors],
      shaderFailures: (diagnostics.shaderFailures ?? []).map((failure) => JSON.stringify(failure).slice(0, 600)),
      stages: [...(post?.stagesRan ?? [])],
      skipped: [...(post?.skipped ?? [])],
      consoleWarnings: warnings.filter((line) => line.includes("custom post pass")).slice(0, 6)
    };
  } finally {
    await app.disposeAsync();
    stage.remove();
  }
}

async function main(): Promise<void> {
  const only = new URLSearchParams(location.search).get("case");
  const cases: CaseResult[] = [];
  for (const entry of CASES) {
    if (only && entry.id !== only) continue;
    try {
      cases.push(await renderCase(entry));
    } catch (error) {
      // One case that cannot mount must not hide the results of the others.
      cases.push({
        id: entry.id, backend: requested, width: 0, height: 0, pixels: "", dataUrl: "", errors: [], shaderFailures: [], stages: [], skipped: [], consoleWarnings: [],
        failure: error instanceof Error ? `${error.message}\n${error.stack ?? ""}` : String(error)
      });
    }
  }
  window.__PARITY_S10__ = { status: "ready", requested, cases };
}

void main().catch((error: unknown) => {
  window.__PARITY_S10__ = { status: "error", error: error instanceof Error ? `${error.message}\n${error.stack ?? ""}` : String(error) };
});
