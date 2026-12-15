/**
 * C-13 — post graph and presets (engine side, CONTRACTS.md). Provider: PRD 03.
 * Flag: A3D_QR_POST.
 */

import type { PostInsertAt, PostGraphReport } from "@aura3d/rendering/contracts";
import type { AuraQualityTier } from "@aura3d/rendering/contracts";
import type { AuraNodeBuilder } from "../agent-api/nodes/builder.js";
import type { AuraEffectNode, AuraTextureRef } from "../agent-api/nodes/types.js";
import type { AuraOutputOptions } from "./output";

export type AuraAntiAliasMode = "auto" | "msaa" | "taa" | "smaa" | "ssaa" | "fxaa" | "off";
export type AuraPostPresetId = "product-studio" | "daylight-outdoor" | "neon-night" | "space" | "underwater" | "arena-fight" | "cinematic-film";
export interface AuraAutoExposureOptions { readonly minEv?: number; readonly maxEv?: number; readonly speedUp?: number; readonly speedDown?: number; readonly meteringMask?: "center-weighted" | "average"; readonly compensationEv?: number; }
export interface AuraPostPreset { readonly id: AuraPostPresetId; readonly output: AuraOutputOptions; readonly effects: readonly AuraNodeBuilder<AuraEffectNode>[]; readonly emissiveStrengthRange: readonly [number, number]; }

/**
 * The §6.8 cinematic presets — real data lives in `agent-api/postPresets.ts`
 * (`prd03PostPresets`); this re-export is the C-13 stable name. The named
 * re-export resolves after `postPresets.ts` finishes evaluating (ESM live
 * binding), which is safe because `postPresets` is only read at call time.
 */
export { prd03PostPresets as postPresets } from "../agent-api/postPresets.js";

/**
 * threejs-parity SH-03 (§5.0, task B-01): named order slots for custom passes.
 * A number is an absolute order key (sorted ascending); the named slots map to
 * fixed stages of the v2 post graph.
 */
export type AuraPostPassOrder = "before-bloom" | "after-bloom" | "before-tonemap" | "after-tonemap" | number;
/**
 * Custom pass inputs are borrowed for the duration of the pass. `color` is
 * the immediately preceding pass, `depth` is linear view depth, and
 * `velocity` stores unjittered current minus previous UV in XY (bottom-left
 * on WebGL and translated GLSL WebGPU), with expected previous view depth
 * in W on the object-motion path. `previousDepth` binds the view's last
 * linear depth as `u_previousDepth`, zero after reset. `normal` supplies
 * reconstructed view normals and coverage in `u_normal`. `reactive` binds
 * the current rejection mask as `u_reactive.r`. Use an HDR anchor for
 * these guides. Missing guides cause POSTPROCESS_INPUT_UNAVAILABLE.
 */
export type AuraPostPassInput = "color" | "depth" | "velocity" | "normal" | "reactive" | "previousDepth";
/**
 * Passes run at `insertAt` in ascending `order`, preserving registration
 * order for equal or absent keys. They render into a graph-owned target and
 * may not retain, dispose, or sample from that output while writing it. The
 * graph releases intermediate targets at the end of the frame; caller-owned
 * textures passed through effect options remain the caller's responsibility.
 * On WebGPU a pass without a WGSL fragment runs through WGSL generated from its GLSL; supply `fragment.wgsl` only
 * for a source the generator rejects (structs, `switch`, `#if`), which is otherwise skipped with a console warning.
 */
export interface AuraCustomPostPass {
  /** Bind the current directional visibility as u_contactShadowMask. */
  readonly contactMask?: boolean;
  readonly reconstruction?: { readonly mode: "spatial" | "temporal" | "reproject"; readonly confidence: number };
  /** Preserved when a chain renames a built-in pass. */
  readonly outputRole?: "tone-map" | "film";
  readonly previous?: Readonly<Record<string, NonNullable<AuraCustomPostPass["destination"]>>>;
  readonly sceneTransition?: import("../agent-api/post/sceneTransition.js").SceneTransitionOptions;
  readonly sceneDraw?: import("../agent-api/post/scenePass.js").ScenePassOptions;
  readonly maskCost?: { readonly method: "texture" | "stencil"; readonly sceneDraws: 1 | 2; readonly fullscreenDraws: 1; readonly readsPerFragment: 1 };
  /** Optional paired vertex programs, with main / vs_post entry points. */
  readonly vertex?: { readonly glsl: string; readonly wgsl: string };
  /** A caller-owned frame or history target. A resolver may return its replacement after resize. */
  readonly destination?: import("@aura3d/rendering").RenderTarget | (() => import("@aura3d/rendering").RenderTarget);
  readonly viewport?: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
  readonly loadOp?: "load" | "clear";
  readonly storeOp?: "store";
  readonly name: string; readonly insertAt: PostInsertAt; readonly fragment: { readonly glsl: string; readonly wgsl?: string }; readonly uniforms?: Readonly<Record<string, number | readonly number[]>>; readonly inputs?: readonly AuraPostPassInput[];
  /** threejs-parity SH-03: ordering inside the chosen insertAt stage; omitted = registration order (today's behavior). */
  readonly order?: AuraPostPassOrder;
  /** threejs-parity SH-03: `false` keeps the pass registered but skips execution. */
  readonly enabled?: boolean;
  /**
   * App-supplied textures, keyed by the sampler uniform that reads each one. Declare the uniform in the fragment
   * (`uniform sampler2D u_noise;`, or `sampler3D` for a 3D texture) and pass a live texture handle
   * (`texture.data(...)`, `texture.canvas(...)`, a loaded texture). Sampled with linear filtering and clamp-to-edge
   * on both back ends. Replace one at runtime with `app.post.setPassTexture(passName, key, texture)`.
   *
   * @example
   * import { createAuraApp, effects, scene, texture } from "@aura3d/engine";
   *
   * const app = createAuraApp(document.querySelector("canvas")!, { scene: scene() });
   * const noise = texture.data({ width: 2, height: 2, data: new Uint8Array([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255]) });
   * app.post?.addPostPass(effects.shaderPass({
   *   name: "tint",
   *   glsl: "uniform sampler2D u_noise; void main() { outColor = vec4(texture(u_color, v_uv).rgb * texture(u_noise, v_uv).rgb, 1.0); }",
   *   textures: { u_noise: noise }
   * }));
   */
  readonly textures?: Readonly<Record<string, AuraTextureRef>>;
  /**
   * Keep this pass's output under one or more names for later passes of the same anchor in this frame, which
   * list the name in `reads` or `source`. With `swap: false` this is a save pass.
   *
   * @example
   * import { effects } from "@aura3d/engine";
   *
   * effects.shaderPass({ name: "keep", glsl: "void main() { outColor = texture(u_color, v_uv); }", saveAs: "scene", swap: false });
   */
  readonly saveAs?: string | readonly string[];
  /**
   * Read this saved output as `u_color` instead of the previous pass's output (an explicit read buffer).
   *
   * @example
   * import { effects } from "@aura3d/engine";
   *
   * effects.shaderPass({ name: "blur-side", source: "bright", saveAs: "glow", swap: false, glsl: "void main() { outColor = texture(u_color, v_uv) * 0.5; }" });
   */
  readonly source?: string;
  /**
   * Saved outputs this pass samples: sampler uniform name to the `saveAs` name of an earlier pass.
   *
   * @example
   * import { effects } from "@aura3d/engine";
   *
   * effects.shaderPass({ name: "add", reads: { u_scene: "scene" }, glsl: "uniform sampler2D u_scene; void main() { outColor = texture(u_scene, v_uv) + texture(u_color, v_uv); }" });
   */
  readonly reads?: Readonly<Record<string, string>>;
  /**
   * `false`: the output does not become the next pass's input; the next pass reads what this pass read. Default
   * `true`.
   *
   * @example
   * import { effects } from "@aura3d/engine";
   *
   * effects.shaderPass({ name: "side", saveAs: "side", swap: false, glsl: "void main() { outColor = vec4(1.0); }" });
   */
  readonly swap?: boolean;
  /**
   * Size of this pass's target as a fraction of the frame, 0.0625 to 1 (default 1). The last pass of a chain must
   * be full size.
   *
   * @example
   * import { effects } from "@aura3d/engine";
   *
   * effects.shaderPass({ name: "half", scale: 0.5, glsl: "void main() { outColor = texture(u_color, v_uv); }" });
   */
  readonly scale?: number;
  /**
   * Limit the pass to a region: its output is blended over its input by the red channel of a texture or of a saved
   * output (1 = pass output, 0 = input unchanged). Needs a pass without an authored `wgsl` fragment.
   *
   * @example
   * import { effects, texture } from "@aura3d/engine";
   *
   * const maskTexture = texture.data({ width: 1, height: 1, data: new Uint8Array(4) });
   * effects.shaderPass({ name: "invert-left", mask: { texture: maskTexture }, glsl: "void main() { outColor = vec4(1.0 - texture(u_color, v_uv).rgb, 1.0); }" });
   */
  readonly mask?: AuraPostPassMask;
  /**
   * Extra colour outputs of the pass (multiple render targets), up to 3. The fragment writes `outColor` and
   * declares one `layout(location = N) out vec4 name;` per entry, in this order from location 1. Every output of
   * such a pass is a side buffer: `outColor` is kept under `saveAs`, each entry under its own name, and the next
   * pass still reads what this pass read. Later passes sample them through `reads`, `source` or `mask.buffer`.
   *
   * @example
   * import { effects } from "@aura3d/engine";
   *
   * effects.shaderPass({
   *   name: "split", saveAs: "warm", outputs: ["cool", { name: "luma", format: "rgba8" }],
   *   glsl: `
   *     layout(location = 1) out vec4 outCool;
   *     layout(location = 2) out vec4 outLuma;
   *     void main() {
   *       vec4 c = texture(u_color, v_uv);
   *       outColor = vec4(c.r, 0.0, 0.0, 1.0);
   *       outCool = vec4(0.0, 0.0, c.b, 1.0);
   *       outLuma = vec4(vec3(dot(c.rgb, vec3(0.2126, 0.7152, 0.0722))), 1.0);
   *     }`
   * });
   */
  readonly outputs?: readonly AuraPostPassOutput[];
}
/**
 * One extra colour output of a pass: its name, or its name with a format. The default format is the one of the
 * pass's anchor (`rgba16f` before tone mapping, `rgba8` after).
 *
 * @example
 * import type { AuraPostPassOutput } from "@aura3d/engine";
 *
 * const outputs: AuraPostPassOutput[] = ["normals", { name: "ids", format: "rgba8" }];
 */
export type AuraPostPassOutput = string | { readonly name: string; readonly format?: "rgba8" | "rgba16f" };
/**
 * Region of a masked pass: the red channel of an app texture, or of an earlier pass's saved output.
 *
 * @example
 * import type { AuraPostPassMask } from "@aura3d/engine";
 *
 * const mask: AuraPostPassMask = { buffer: "near-objects", invert: true, opacity: 0.8 };
 */
export interface AuraPostPassMask {
  readonly reference?: number;
  /** A live texture whose red channel is the mask. */
  readonly texture?: AuraTextureRef;
  /** The `saveAs` name of an earlier pass whose red channel is the mask. */
  readonly buffer?: string;
  /** Apply the pass where the mask is 0 instead of 1. Default `false`. */
  readonly invert?: boolean;
  /** Strength of the masked pass, 0 to 1. Default 1. */
  readonly opacity?: number;
}
export interface AuraPostSurface { addPostPass(p: AuraCustomPostPass): () => void; setQualityTier(t: AuraQualityTier | "auto"): void;
  /** SH-03: mutate one numeric uniform of a registered custom pass by name; staged onto the live descriptor — no re-registration or shader rebuild. Optional on stub surfaces. */
  setPassUniform?(passName: string, key: string, value: number | readonly number[]): void;
  /**
   * Replace (or, with `null`, remove) one texture of a registered custom pass by its sampler uniform name. Applied
   * on the next frame with no re-registration or shader rebuild. Optional on surfaces without a GPU post chain.
   *
   * @example
   * import { createAuraApp, scene, texture } from "@aura3d/engine";
   *
   * const app = createAuraApp(document.querySelector("canvas")!, { scene: scene() });
   * app.post?.setPassTexture?.("tint", "u_noise", texture.data({ width: 1, height: 1, data: new Uint8Array([255, 128, 0, 255]) }));
   */
  setPassTexture?(passName: string, key: string, texture: AuraTextureRef | null): void;
  /** Atomically replace the app's ordered stack. Passing null removes it. Independent addChain handles stay live. */
  setChain?(chain: import("../agent-api/post/postChain.js").AuraPostChain | null): void;
  /**
   * Add an ordered chain of passes built with `effects.chain(...)`. The returned handle enables, reorders, inserts
   * and removes passes and changes their uniforms and textures while the app runs. Optional on surfaces without a
   * GPU post chain.
   *
   * @example
   * import { createAuraApp, effects, scene } from "@aura3d/engine";
   *
   * const app = createAuraApp(document.querySelector("canvas")!, { scene: scene() });
   * const chain = app.post?.addChain?.(effects.chain({ name: "fx", passes: [effects.pass.sepia(), effects.pass.sharpen()] }));
   * chain?.setEnabled("sepia", false);
   */
  addChain?(chain: import("../agent-api/post/postChain.js").AuraPostChain): import("../agent-api/post/postChain.js").AuraPostChainHandle;
  /**
   * Resolves when every pass added so far can draw on this app's back end. On WebGPU a pass that supplies GLSL
   * only is drawn through generated WGSL that is checked asynchronously, and is skipped until the check finishes;
   * await this after adding passes or chains to be sure the next frame includes them. Resolves at once on WebGL2.
   * `app.ready()` already waits for passes added before it is awaited. Optional on surfaces without a GPU post
   * chain.
   *
   * @example
   * import { createAuraApp, effects, scene } from "@aura3d/engine";
   *
   * const app = createAuraApp(document.querySelector("canvas")!, { scene: scene() });
   * await app.ready();
   * app.post?.addPostPass(effects.shaderPass({ name: "invert", glsl: "void main() { outColor = vec4(1.0 - texture(u_color, v_uv).rgb, 1.0); }" }));
   * await app.post?.whenReady?.();
   */
  whenReady?(): Promise<void>;
  /**
   * GU47 E-C: patch one post effect at runtime — `bloom`, `colorGrade`, `depthOfField`, `motionBlur`,
   * `chromaticAberration`, `volumetricFog`, `vignette`, `ambientOcclusion`, `filmGrain` or `outline` (`{ targets: [nodeName] }`
   * retargets the outline, GU47 E-E) (the factory name; the effect id such as
   * `"color-grade"` works too). `patch` keys are the effect's node fields (`app.post.setEffect("bloom",
   * { intensity: 1.4 })`); later calls merge over earlier ones. Applied on the next frame, no scene
   * rebuild. An effect the scene does not declare is added with the patch over its defaults. Unknown
   * names, fields or non-finite values throw `AuraRuntimeError("POST_FIELD_UNSUPPORTED")`.
   */
  setEffect(name: string, patch: Record<string, number | string | boolean | number[] | readonly string[]>): void;
  /** GU47 E-C: switch one of the `setEffect` effects off (dropped from the chain) or back on (authored node plus patches, or the defaults when the scene declares none). Next frame, no scene rebuild. */
  setEffectEnabled(name: string, enabled: boolean): void;
}
/** The engine always implements stack replacement on a mounted post surface. */
export interface MountedPostSurface extends AuraPostSurface {
  setChain(chain: import("../agent-api/post/postChain.js").AuraPostChain | null): void;
}

export interface AuraPostDiagnostics { readonly tier: AuraQualityTier; readonly antiAlias: AuraAntiAliasMode; readonly renderPixels: number; readonly pixelRatio: number; readonly renderScale: number; readonly stages: PostGraphReport["stages"]; readonly skipped: PostGraphReport["skipped"]; readonly velocityCoverage: { readonly items: number; readonly withVelocity: number }; }
// effects factories (bloom, ambientOcclusion, antiAlias, colorGrade, vignette, filmGrain, chromaticAberration, depthOfField, motionBlur): field lists frozen in PRD 03 §APIs; unknown fields throw AuraRuntimeError("POST_FIELD_UNSUPPORTED") before first frame when A3D_QR_POST is on, warn (option-ignored) when off.

/** PR 0a stub surface: addPostPass maps to registerPostPass; setQualityTier records. */
export class StubPostSurface implements MountedPostSurface {
  setChain(_chain: import("../agent-api/post/postChain.js").AuraPostChain | null): void { /* legacy renderer has no programmable post stack */ }
  addPostPass(p: AuraCustomPostPass): () => void {
    return () => { /* pass release on the stub chain is a no-op */ void p; };
  }
  setQualityTier(_t: AuraQualityTier | "auto"): void { /* recorded; the legacy chain does not retier */ }
  setEffect(_name: string, _patch: Record<string, number | string | boolean | number[]>): void { /* the stub chain has no runtime post control */ }
  setEffectEnabled(_name: string, _enabled: boolean): void { /* the stub chain has no runtime post control */ }
}
