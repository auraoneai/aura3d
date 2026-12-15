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
  /** `diagnostics().post.antiAlias` and the renderer's reported passes, for the anti-aliasing cases. */
  readonly antiAlias?: string;
  readonly actualPasses?: readonly string[];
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
  /** Resize the canvas to this CSS size after the first frames, then capture at the new size. */
  readonly resizeTo?: readonly [number, number];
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

/* ------------------------------------------------------------------------------------------------------------ */
/* Composed chain and ready-made passes                                                                          */
/* ------------------------------------------------------------------------------------------------------------ */

/** Multiplies colour by a constant: two of these in a row prove each pass reads the previous pass's output. */
const scalePass = (name: string, factor: readonly [number, number, number]) => effects.shaderPass({
  name, glsl: "uniform vec3 u_k; void main() { vec4 c = texture(u_color, v_uv); outColor = vec4(c.rgb * u_k, c.a); }", uniforms: { u_k: factor }
});
const addChain = (app: AuraApp, options: Parameters<typeof effects.chain>[0]) => {
  const handle = app.post?.addChain?.(effects.chain(options));
  if (!handle) throw new Error("app.post.addChain is not available");
  return handle;
};
/** Left half white, right half black. */
const halves = (): AuraSceneBuilder => base().add(quad("left-white", flat("#ffffff"), 0, 2, -1, 0));
/** A white 0.5-unit square (16 px) in the centre of a black frame. */
const whiteSquare = (): AuraSceneBuilder => base().add(quad("square", flat("#ffffff"), 0, 0.5));
/** Left half red, right half green. */
const redGreen = (): AuraSceneBuilder => base().add(quad("left-red", flat("#ff0000"), 0, 2, -1, 0)).add(quad("right-green", flat("#00ff00"), 0, 2, 1, 0));
const greyFrame = (): AuraSceneBuilder => base().add(quad("grey", flat("#808080"), 0, 4));
const colourFrame = (hex: string): AuraSceneBuilder => base().add(quad("fill", flat(hex), 0, 4));
/** 1x2 mask: left texel 255 (apply), right texel 0. */
const leftMask = () => texture.data({ width: 2, height: 1, data: new Uint8Array([255, 0, 0, 255, 0, 0, 0, 255]) });
/** 2x2x2 3D LUT that inverts colour: texel (r, g, b) holds (1 - r, 1 - g, 1 - b). */
const invertLut3d = () => {
  const data = new Uint8Array(8 * 4);
  for (let b = 0; b < 2; b += 1) for (let g = 0; g < 2; g += 1) for (let r = 0; r < 2; r += 1) data.set([(1 - r) * 255, (1 - g) * 255, (1 - b) * 255, 255], (b * 4 + g * 2 + r) * 4);
  return texture.data3d({ width: 2, height: 2, depth: 2, data });
};
/** The same inverting LUT as a strip: 2 tiles of 2x2, red across a tile, green up it, blue across the tiles. */
const invertLutStrip = () => {
  const data = new Uint8Array(4 * 2 * 4);
  for (let g = 0; g < 2; g += 1) for (let b = 0; b < 2; b += 1) for (let r = 0; r < 2; r += 1) data.set([(1 - r) * 255, (1 - g) * 255, (1 - b) * 255, 255], (g * 4 + b * 2 + r) * 4);
  return texture.data({ width: 4, height: 2, data });
};

const CHAIN_CASES: readonly Case[] = [
  // Order: (white * 0.5) * (1, 0.5, 0.25). Each pass reads the one before it.
  { id: "chain-order", build: whiteFrame, setup: (app) => { addChain(app, { name: "c1", passes: [scalePass("half", [0.5, 0.5, 0.5]), scalePass("tint", [1, 0.5, 0.25])] }); } },
  // Per-pass enable: with the first pass off only the tint applies.
  { id: "chain-pass-disabled", build: whiteFrame, setup: (app) => {
    addChain(app, { name: "c2", passes: [scalePass("half", [0.5, 0.5, 0.5]), scalePass("tint", [1, 0.5, 0.25])] }).setEnabled("half", false);
  } },
  // Whole chain off: the frame is untouched.
  { id: "chain-disabled", build: whiteFrame, setup: (app) => {
    addChain(app, { name: "c3", passes: [scalePass("half", [0.5, 0.5, 0.5])] }).setChainEnabled(false);
  } },
  // Insert between two passes, change a uniform, then remove the first pass: white * 0.5 * (0.2, 1, 1).
  { id: "chain-edit", build: whiteFrame, setup: (app) => {
    const chain = addChain(app, { name: "c4", passes: [scalePass("first", [0, 0, 0]), scalePass("last", [0.5, 0.5, 0.5])] });
    chain.insert(scalePass("middle", [1, 1, 1]), { before: "last" });
    chain.setUniform("middle", "u_k", [0.2, 1, 1]);
    chain.remove("first");
  } },
  // A built-in effect and a chain together: pixelation in 6 px blocks moves the white edge from x = 32 to x = 30,
  // and the chain tints the result.
  { id: "chain-with-builtin", build: () => halves().add(effects.pixelation({ size: 6 })), setup: (app) => {
    addChain(app, { name: "c5", passes: [scalePass("tint", [1, 0.5, 0.25])] });
  } },
  // Save the frame, blur it heavily, then read the saved frame back: the result is the saved frame, not the blur.
  { id: "chain-save-read", build: halves, setup: (app) => {
    addChain(app, { name: "c6", passes: [
      effects.pass.save({ as: "scene" }), effects.pass.blur({ radius: 16, kernel: "box" }), effects.pass.blend({ buffer: "scene", mode: "mix", amount: 1 })
    ] });
  } },
  // Explicit write buffer: a pass that paints red into a side buffer (swap: false) leaves the frame white;
  // a later pass adds the side buffer's red to the blue-only frame.
  { id: "chain-side-buffer", build: whiteFrame, setup: (app) => {
    addChain(app, { name: "c7", passes: [
      effects.shaderPass({ name: "side", saveAs: "side", swap: false, glsl: "void main() { outColor = vec4(1.0, 0.0, 0.0, 1.0); }" }),
      scalePass("blue-only", [0, 0, 1]),
      effects.pass.blend({ buffer: "side", mode: "add" })
    ] });
  } },
  // Mask by texture: the invert applies on the left half only.
  { id: "chain-mask", build: whiteFrame, setup: (app) => {
    addChain(app, { name: "c8", passes: [effects.shaderPass({ name: "invert", mask: { texture: leftMask() }, glsl: "void main() { outColor = vec4(1.0 - texture(u_color, v_uv).rgb, 1.0); }" })] });
  } },
  // Render-to-screen control: the chain's last enabled pass is what reaches the canvas, at full size, after a half-size pass.
  { id: "chain-scale", build: halves, setup: (app) => {
    addChain(app, { name: "c9", passes: [effects.shaderPass({ name: "half-size", scale: 0.5, glsl: "void main() { outColor = texture(u_color, v_uv); }" }), effects.pass.copy()] });
  } },
  // Resize: the canvas goes from 64x64 to 96x48 while the chain (a half-size pass, a saved buffer, a blend) is live.
  { id: "chain-resize", build: halves, resizeTo: [96, 48], setup: (app) => {
    addChain(app, { name: "c11", passes: [
      effects.pass.save({ as: "scene" }),
      effects.shaderPass({ name: "half-size", scale: 0.5, glsl: "void main() { outColor = vec4(texture(u_color, v_uv).rgb * vec3(1.0, 0.5, 0.25), 1.0); }" }),
      effects.pass.blend({ buffer: "scene", mode: "multiply" })
    ] });
  } },
  // Multiple render targets: one pass writes three outputs. The frame is untouched by it (every output is a side
  // buffer); a later pass reads all three back: red from output 0 on the left half, green from output 1 on the
  // right half, blue from output 2 on the top half only (so an extra attachment is also read the right way up).
  { id: "chain-mrt", build: whiteFrame, setup: (app) => {
    addChain(app, { name: "c12", passes: [
      effects.shaderPass({ name: "split", saveAs: "a", outputs: ["b", "c"], glsl: `
        layout(location = 1) out vec4 outB;
        layout(location = 2) out vec4 outC;
        void main() {
          vec4 c = texture(u_color, v_uv);
          outColor = vec4(c.r * step(v_uv.x, 0.5), 0.0, 0.0, 1.0);
          outB = vec4(0.0, c.g * step(0.5, v_uv.x), 0.0, 1.0);
          outC = vec4(0.0, 0.0, c.b * step(0.5, v_uv.y), 1.0);
        }` }),
      effects.shaderPass({ name: "join", reads: { u_a: "a", u_b: "b", u_c: "c" }, glsl: `
        uniform sampler2D u_a; uniform sampler2D u_b; uniform sampler2D u_c;
        void main() { outColor = vec4(texture(u_a, v_uv).r, texture(u_b, v_uv).g, texture(u_c, v_uv).b, 1.0); }` })
    ] });
  } },
  // The multi-output pass alone: the frame that reaches the canvas is unchanged.
  { id: "chain-mrt-untouched", build: whiteFrame, setup: (app) => {
    addChain(app, { name: "c13", passes: [
      effects.shaderPass({ name: "split", saveAs: "a", outputs: ["b"], glsl: `
        layout(location = 1) out vec4 outB;
        void main() { outColor = vec4(1.0, 0.0, 0.0, 1.0); outB = vec4(0.0, 1.0, 0.0, 1.0); }` })
    ] });
  } },
  // Outputs in linear HDR with their own formats: an rgba16f output holds a value above 1 (2.0), which the reader
  // halves back to 1.0; an rgba8 output of the same pass clamps 2.0 to 1.0, which the reader halves to 0.5.
  { id: "chain-mrt-hdr", build: whiteFrame, setup: (app) => {
    addChain(app, { name: "c14", insertAt: "before-tonemap", passes: [
      effects.shaderPass({ name: "split", saveAs: "wide", outputs: [{ name: "narrow", format: "rgba8" }], glsl: `
        layout(location = 1) out vec4 outNarrow;
        void main() { outColor = vec4(2.0, 2.0, 2.0, 1.0); outNarrow = vec4(2.0, 2.0, 2.0, 1.0); }` }),
      effects.shaderPass({ name: "join", reads: { u_wide: "wide", u_narrow: "narrow" }, glsl: `
        uniform sampler2D u_wide; uniform sampler2D u_narrow;
        void main() { outColor = vec4(texture(u_wide, v_uv).r * 0.5, texture(u_narrow, v_uv).r * 0.5, 0.0, 1.0); }` })
    ] });
  } },
  // A fragment that declares fewer outputs than the pass lists is skipped with a named reason.
  { id: "chain-mrt-mismatch", build: whiteFrame, setup: (app) => {
    addChain(app, { name: "c15", passes: [effects.shaderPass({ name: "bad", saveAs: "a", outputs: ["b", "c"], glsl: `
      layout(location = 1) out vec4 outB;
      void main() { outColor = vec4(1.0, 0.0, 0.0, 1.0); outB = vec4(0.0); }` })] });
  } },
  // A chain in linear HDR (before tone mapping): white * 0.5 in linear light.
  { id: "chain-hdr", build: whiteFrame, setup: (app) => { addChain(app, { name: "c10", insertAt: "before-tonemap", passes: [scalePass("half", [0.5, 0.5, 0.5])] }); } },

  // Ready-made passes.
  { id: "pass-blur-off", build: whiteSquare },
  { id: "pass-blur", build: whiteSquare, setup: (app) => { addChain(app, { name: "p1", passes: [effects.pass.blur({ radius: 6 })] }); } },
  { id: "pass-blur-scaled", build: whiteSquare, setup: (app) => { addChain(app, { name: "p1s", passes: [effects.pass.blur({ radius: 3, scale: 0.5 })] }); } },
  // The three kernels on a step edge (white left of x = 32), radius 4: each has its own ramp.
  { id: "pass-blur-box", build: halves, setup: (app) => { addChain(app, { name: "p1b", passes: [effects.pass.blur({ radius: 4, kernel: "box" })] }); } },
  { id: "pass-blur-triangle", build: halves, setup: (app) => { addChain(app, { name: "p1t", passes: [effects.pass.blur({ radius: 4, kernel: "triangle" })] }); } },
  { id: "pass-blur-gaussian", build: halves, setup: (app) => { addChain(app, { name: "p1g", passes: [effects.pass.blur({ radius: 4, kernel: "gaussian" })] }); } },
  { id: "pass-hash-blur", build: whiteSquare, setup: (app) => { addChain(app, { name: "p1h", passes: [effects.pass.hashBlur({ radius: 8, samples: 32 })] }); } },
  { id: "pass-radial-blur", build: halves, setup: (app) => { addChain(app, { name: "p1r", passes: [effects.pass.radialBlur({ center: [1, 0.5], strength: 0.5, samples: 32 })] }); } },
  // Decay 0.5: the nearest taps dominate, so the left quarter stays almost white where the plain blur gives 167.
  { id: "pass-radial-blur-decay", build: halves, setup: (app) => { addChain(app, { name: "p1d", passes: [effects.pass.radialBlur({ center: [1, 0.5], strength: 0.5, samples: 32, decay: 0.5, exposure: 0.5 })] }); } },
  { id: "pass-sobel", build: whiteSquare, setup: (app) => { addChain(app, { name: "p2", passes: [effects.pass.sobel({ strength: 4 })] }); } },
  { id: "pass-frei-chen", build: whiteSquare, setup: (app) => { addChain(app, { name: "p2f", passes: [effects.pass.freiChen({ overlay: true, color: "#ff0000", strength: 4 })] }); } },
  { id: "pass-frei-chen-raw", build: whiteSquare, setup: (app) => { addChain(app, { name: "p2r", passes: [effects.pass.freiChen()] }); } },
  // A faint square (grey 0.2 on black) scores the same as the white one: the measure does not depend on contrast.
  { id: "pass-frei-chen-faint", build: () => base().add(quad("square", flat("#333333"), 0, 0.5)), setup: (app) => { addChain(app, { name: "p2q", passes: [effects.pass.freiChen()] }); } },
  { id: "pass-chromatic-aberration", build: whiteSquare, setup: (app) => { addChain(app, { name: "p3c", passes: [effects.pass.chromaticAberration({ strength: 0.25 })] }); } },
  // Scale 2 about the centre, no fringe: the 16 px square becomes 32 px.
  { id: "pass-chromatic-aberration-scale", build: whiteSquare, setup: (app) => { addChain(app, { name: "p3s", passes: [effects.pass.chromaticAberration({ strength: 0, scale: 2 })] }); } },
  { id: "pass-rgb-shift", build: whiteSquare, setup: (app) => { addChain(app, { name: "p3", passes: [effects.pass.rgbShift({ amount: 4 / 64, angle: 0 })] }); } },
  { id: "pass-sharpen", build: halves, setup: (app) => { addChain(app, { name: "p4", passes: [effects.pass.blur({ radius: 2 }), effects.pass.sharpen({ strength: 1 })] }); } },
  // On a hard edge the adaptive kernel has no room, so the image is unchanged (no ringing).
  { id: "pass-sharpen-hard-edge", build: halves, setup: (app) => { addChain(app, { name: "p4h", passes: [effects.pass.sharpen({ strength: 1 })] }); } },
  { id: "pass-sharpen-off", build: halves, setup: (app) => { addChain(app, { name: "p4o", passes: [effects.pass.blur({ radius: 2 })] }); } },
  { id: "pass-greyscale", build: redGreen, setup: (app) => { addChain(app, { name: "p5", passes: [effects.pass.greyscale()] }); } },
  { id: "pass-sepia", build: greyFrame, setup: (app) => { addChain(app, { name: "p6", passes: [effects.pass.sepia()] }); } },
  { id: "pass-technicolor", build: () => colourFrame("#00ff00"), setup: (app) => { addChain(app, { name: "p7", passes: [effects.pass.technicolor()] }); } },
  { id: "pass-bleach-bypass", build: () => colourFrame("#cc6633"), setup: (app) => { addChain(app, { name: "p8", passes: [effects.pass.bleachBypass()] }); } },
  { id: "pass-colorify", build: whiteFrame, setup: (app) => { addChain(app, { name: "p9", passes: [effects.pass.colorify({ color: [0.2, 1, 0.4] })] }); } },
  { id: "pass-hue", build: () => colourFrame("#ff0000"), setup: (app) => { addChain(app, { name: "p10", passes: [effects.pass.colorCorrection({ hue: (2 * Math.PI) / 3 })] }); } },
  { id: "pass-brightness", build: greyFrame, setup: (app) => { addChain(app, { name: "p11", passes: [effects.pass.colorCorrection({ brightness: 0.2 })] }); } },
  { id: "pass-contrast", build: () => colourFrame("#a0a0a0"), setup: (app) => { addChain(app, { name: "p11c", passes: [effects.pass.colorCorrection({ contrast: 0.5 })] }); } },
  { id: "pass-saturation", build: () => colourFrame("#cc6633"), setup: (app) => { addChain(app, { name: "p11s", passes: [effects.pass.colorCorrection({ saturation: 0 })] }); } },
  { id: "pass-pow-mul-add", build: greyFrame, setup: (app) => { addChain(app, { name: "p12p", passes: [effects.pass.colorCorrection({ addRgb: [0.1, 0, 0], powRgb: [1, 2, 1], mulRgb: [1, 1, 0.5] })] }); } },
  { id: "pass-exposure", build: greyFrame, setup: (app) => { addChain(app, { name: "p12e", passes: [effects.pass.colorCorrection({ exposure: 1.5 })] }); } },
  { id: "pass-cdl", build: greyFrame, setup: (app) => { addChain(app, { name: "p12", passes: [effects.pass.colorCorrection({ slope: [1.5, 1, 0.5], offset: [0, 0.1, 0], power: [1, 1, 2] })] }); } },
  { id: "pass-film", build: whiteFrame, setup: (app) => { addChain(app, { name: "p13", passes: [effects.pass.film({ noise: 0, scanlines: 1, scanlineCount: 4 })] }); } },
  { id: "pass-film-grain", build: greyFrame, setup: (app) => { addChain(app, { name: "p13g", passes: [effects.pass.film({ noise: 0.5, scanlines: 0, grayscale: true, animate: false })] }); } },
  { id: "pass-adaptive", build: whiteFrame, setup: app => {
    addChain(app, { name: "contrast", passes: [
      effects.shaderPass({ name: "ramp", glsl: `
        void main() {
          float x = floor(gl_FragCoord.x);
          vec3 lo = vec3(100.0, 0.0, 96.0);
          vec3 mid = vec3(120.0, 160.0, 96.0);
          vec3 hi = vec3(130.0, 255.0, 128.0);
          vec3 rgb = x < 32.0 ? lo : (x == 32.0 ? mid : hi);
          outColor = vec4(rgb / 255.0, 1.0);
          if (x == 48.0) { outColor = vec4(0.75, 0.0, 0.0, 0.0); }
          if (x == 50.0) { outColor = vec4(0.44, 1.0, 1.0, 1.0); }
        }` }),
      effects.pass.sharpen({ mode: "adaptive", strength: 0.5 })
    ] });
  } },
  { id: "pass-hash-nine", build: halves, setup: app => {
    addChain(app, { name: "disc", passes: [effects.pass.hashBlur({ radius: 4, samples: 9 })] });
  } },
  { id: "pass-four-mirrors", build: whiteFrame, setup: app => {
    addChain(app, { name: "reflections", passes: [
      effects.shaderPass({ name: "marker", glsl: `
        void main() {
          float marker = step(distance(gl_FragCoord.xy, vec2(10.5, 42.5)), 0.75);
          outColor = vec4(marker, 0.0, 0.0, 1.0);
        }` }),
      effects.pass.mirror({ name: "horizontal", side: "left" }),
      effects.pass.mirror({ name: "vertical", side: "top" })
    ] });
  } },
  { id: "pass-wedges", build: whiteFrame, resizeTo: [96, 48], setup: app => {
    addChain(app, { name: "wedges", passes: [
      effects.shaderPass({ name: "coordinates", glsl: "void main() { outColor = vec4(v_uv, 0.0, 1.0); }" }),
      effects.pass.kaleidoscope({ center: [0.375, 0.5], sides: 6, angle: 0.2 })
    ] });
  } },
  { id: "pass-vignette-tall", build: () => greyFrame().add(effects.vignette({ offset: 2, darkness: 0.75 })), resizeTo: [48, 96] },
  { id: "pass-vignette-wide", build: () => greyFrame().add(effects.vignette({ offset: 2, darkness: 0.75 })), resizeTo: [96, 48] },
  { id: "pass-mirror", build: redGreen, setup: (app) => { addChain(app, { name: "p14", passes: [effects.pass.mirror({ side: "left" })] }); } },
  { id: "pass-kaleidoscope", build: redGreen, setup: (app) => { addChain(app, { name: "p15", passes: [effects.pass.kaleidoscope({ sides: 4 })] }); } },
  { id: "pass-crt", build: whiteFrame, setup: (app) => { addChain(app, { name: "p16", passes: [effects.pass.crt({ curvature: 0.3, scanlines: 0, vignette: 0, aberration: 0 })] }); } },
  { id: "pass-lut-3d", build: () => colourFrame("#ff0000"), setup: (app) => { addChain(app, { name: "p17", passes: [effects.pass.lut({ texture: invertLut3d() })] }); } },
  { id: "pass-lut-strip", build: () => colourFrame("#ff0000"), setup: (app) => { addChain(app, { name: "p18", passes: [effects.pass.lut({ texture: invertLutStrip(), layout: "strip", size: 2 })] }); } },
  { id: "pass-texture", build: whiteFrame, setup: (app) => { addChain(app, { name: "p19", passes: [effects.pass.texture({ texture: quadrants(), opacity: 1 })] }); } },
  { id: "pass-blend-texture", build: greyFrame, setup: (app) => { addChain(app, { name: "p20", passes: [effects.pass.blend({ texture: solid(255, 0, 0), mode: "multiply" })] }); } },
  // Two app textures blended: the first is drawn into the chain, the second mixed over it at 0.25, at opacity 0.5.
  { id: "pass-blend-two-textures", build: whiteFrame, setup: (app) => {
    addChain(app, { name: "p20b", passes: [effects.pass.texture({ texture: solid(255, 0, 0) }), effects.pass.blend({ texture: solid(0, 0, 255), mode: "mix", amount: 0.25, opacity: 0.5 })] });
  } },
  // Custom tone-mapping operator in linear HDR: Reinhard maps linear 1.0 to 0.5.
  { id: "pass-tone-map", build: whiteFrame, setup: (app) => { addChain(app, { name: "p21", insertAt: "before-tonemap", passes: [effects.pass.toneMap({ glsl: "vec3 toneMap(vec3 color) { return color / (1.0 + color); }" })] }); } },
  { id: "pass-bloom", build: whiteSquare, setup: (app) => { addChain(app, { name: "p22", passes: [effects.pass.bloom({ threshold: 0.8, intensity: 2, radius: 6, levels: 2 })] }); } }
];

/* ------------------------------------------------------------------------------------------------------------ */
/* Anti-aliasing                                                                                                 */
/* ------------------------------------------------------------------------------------------------------------ */

/** A white quad turned 20 degrees about the view axis on black: four slanted edges with stair steps. */
const slantedQuad = (): AuraSceneBuilder => base().add(
  primitives.plane({ name: "slanted", size: [1.1, 1, 1.1], material: flat("#ffffff") }).rotate(Math.PI / 2, 0, Math.PI / 9).position(0, 0, 0));

const AA_CASES: readonly Case[] = [
  { id: "aa-off", build: () => slantedQuad().add(effects.antiAlias({ mode: "off" })) },
  { id: "aa-smaa", build: () => slantedQuad().add(effects.antiAlias({ mode: "smaa" })) },
  // At the default quality tier an FXAA request is answered with 4x MSAA (reported as FXAA_OVERRIDDEN_BY_MSAA).
  { id: "aa-fxaa-request", build: () => slantedQuad().add(effects.antiAlias({ mode: "fxaa" })) },
  // A quad whose edges lie on pixel boundaries: there is nothing to smooth, so SMAA must leave it alone.
  { id: "aa-smaa-axis-aligned", build: () => whiteSquare().add(effects.antiAlias({ mode: "smaa" })) }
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
    scene: entry.build(), autoStart: false, pixelRatio: 1, resize: entry.resizeTo !== undefined, preserveDrawingBuffer: true,
    renderer: {
      qualityProfile: "production",
      ...(requested === "webgpu" ? { backend: "webgpu" as const, allowFallback: false } : {}),
      output: { toneMapping: "none", exposure: 1, dither: false }
    }
  });
  try {
    await app.ready();
    await entry.setup?.(app);
    // Passes are added after the app is ready, so wait for them: on WebGPU a GLSL-only pass draws only once its
    // generated WGSL has been checked, and on WebGL2 the post stages load on demand.
    await app.post?.whenReady?.();
    for (let frame = 0; frame < 3; frame += 1) await app.stepAsync(1 / 60);
    if (entry.resizeTo) {
      Object.assign(stage.style, { width: `${entry.resizeTo[0]}px`, height: `${entry.resizeTo[1]}px` });
      // The app follows the canvas's CSS size through its resize observer, which the browser delivers with a
      // rendering frame: wait frame by frame until the backing store has the new size, then draw.
      for (let waited = 0; waited < 600 && (stage.width !== entry.resizeTo[0] || stage.height !== entry.resizeTo[1]); waited += 1) {
        await new Promise((resolve) => requestAnimationFrame(resolve));
        await app.stepAsync(1 / 60);
      }
      if (stage.width !== entry.resizeTo[0] || stage.height !== entry.resizeTo[1]) throw new Error(`the canvas did not resize to ${entry.resizeTo.join("x")}`);
      for (let frame = 0; frame < 3; frame += 1) await app.stepAsync(1 / 60);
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
      consoleWarnings: warnings.filter((line) => line.includes("custom post pass")).slice(0, 6),
      antiAlias: JSON.stringify((diagnostics as unknown as { post?: { antiAlias?: unknown } }).post?.antiAlias ?? null),
      actualPasses: [...((diagnostics as unknown as { renderer?: { postprocess?: { actualPasses?: readonly string[] } } }).renderer?.postprocess?.actualPasses ?? [])]
    };
  } finally {
    await app.disposeAsync();
    stage.remove();
  }
}

/** One frame of the pending-window probe: did the pass draw, and what the frame reported when it did not. */
interface PendingFrame { readonly frame: number; readonly ran: boolean; readonly reasons: readonly string[] }

/**
 * What an app sees when it adds a GLSL-only pass and draws frames without waiting for `app.post.whenReady()`:
 * steps frames right after `addPostPass`, recording per frame whether the pass drew, then waits for readiness and
 * records the next frame.
 */
async function probePendingWindow(): Promise<{ readonly backend: string; readonly before: readonly PendingFrame[]; readonly after: PendingFrame }> {
  const stage = document.createElement("canvas");
  stage.width = SIZE;
  stage.height = SIZE;
  Object.assign(stage.style, { width: `${SIZE}px`, height: `${SIZE}px`, display: "block" });
  document.body.append(stage);
  const app = createAuraApp(stage, {
    scene: whiteFrame(), autoStart: false, pixelRatio: 1, resize: false, preserveDrawingBuffer: true,
    renderer: { qualityProfile: "production", ...(requested === "webgpu" ? { backend: "webgpu" as const, allowFallback: false } : {}), output: { toneMapping: "none", exposure: 1, dither: false } }
  });
  try {
    await app.ready();
    const read = (frame: number): PendingFrame => {
      const post = (app.diagnostics() as unknown as { post?: { stagesRan?: readonly string[]; skipped?: readonly string[] } }).post;
      return {
        frame,
        ran: (post?.stagesRan ?? []).some((name) => name.includes("s10-pending")),
        reasons: (post?.skipped ?? []).filter((reason) => !reason.startsWith("POSTPROCESS_LEGACY_ROUTE"))
      };
    };
    // A source no other case uses, so its program is not already checked on any device.
    app.addPostPass?.(effects.shaderPass({ name: "s10-pending", insertAt: "after-tonemap", glsl: "void main() { outColor = vec4(texture(u_color, v_uv).rgb * vec3(0.31, 0.62, 0.93), 1.0); }" }));
    const before: PendingFrame[] = [];
    for (let frame = 0; frame < 8; frame += 1) {
      await app.stepAsync(1 / 60);
      before.push(read(frame));
    }
    await app.post?.whenReady?.();
    await app.stepAsync(1 / 60);
    return { backend: String(app.backend), before, after: read(before.length) };
  } finally {
    await app.disposeAsync();
    stage.remove();
  }
}

async function main(): Promise<void> {
  if (new URLSearchParams(location.search).get("set") === "pending") {
    (window as unknown as { __PARITY_S10_PENDING__?: unknown }).__PARITY_S10_PENDING__ = await probePendingWindow();
    return;
  }
  const only = new URLSearchParams(location.search).get("case");
  const cases: CaseResult[] = [];
  const set = new URLSearchParams(location.search).get("set");
  for (const entry of set === "chain" ? CHAIN_CASES : set === "aa" ? AA_CASES : CASES) {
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
  const failure = { status: "error" as const, error: error instanceof Error ? `${error.message}\n${error.stack ?? ""}` : String(error) };
  window.__PARITY_S10__ = failure;
  (window as unknown as { __PARITY_S10_PENDING__?: unknown }).__PARITY_S10_PENDING__ = failure;
});
