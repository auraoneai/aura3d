import { afterEach, describe, expect, it } from "vitest";
import {
  MB_NEIGHBOR_WGSL,
  MB_RECONSTRUCT_WGSL,
  MB_TILE_MAX_WGSL
} from "../../../packages/rendering/src/post/shaders/motionBlur.wgsl";
import {
  MB_NEIGHBOR_GLSL,
  MB_RECONSTRUCT_GLSL,
  MB_TILE_MAX_GLSL
} from "../../../packages/rendering/src/post/shaders/motionBlur.glsl";
import {
  PostGlslTranslationError,
  translatePostFragmentToWgsl
} from "../../../packages/rendering/src/post/PostGlslToWgsl";
import {
  validateWebGPUTemporalInputs,
  webgpuTaaResolveUniforms,
  type WebGPUTemporalInputs
} from "../../../packages/rendering/src/webgpu/WebGPUTemporal";
import { OutlineOutput } from "../../../packages/addons/src/effects/OutlineOutput";
import {
  Geometry,
  IndexBuffer,
  MorphUnlitMaterial,
  SkinnedLitMaterial,
  VertexBuffer,
  VertexFormat
} from "../../../packages/rendering/src";
import { createProductionRuntimePostprocess } from "../../../packages/engine/src/agent-api/compiler/postprocess";
import { effects, scene } from "../../../packages/engine/src/agent-api/index";
import {
  createRootPostPipeline,
  Prd03PostSurface,
  recordAuthoredPostContext,
  resetAuthoredPostContext
} from "../../../packages/engine/src/agent-api/postBridge";
import { createTrustedQrFlags } from "../../../packages/rendering/src/contracts/core";
import { QUALITY_TIERS } from "../../../packages/rendering/src/contracts/quality";
import { webgpuNativeDepthPostStages } from "../../../packages/rendering/src/post/WebGPUScreenSpaceReflections";
import { hasDuplicateSrgbTransfer, PostGraph } from "../../../packages/rendering/src/post/PostGraph";
import type { PostPassDescriptor, PostPipelineOptions } from "../../../packages/rendering/src/contracts/post";
import { tsl } from "../../../packages/engine/src/agent-api/nodes/tsl/index";

describe("WP09 R187-691: motionBlur WGSL/GLSL parity", () => {
  it("weights every tap by the motion of the nearer surface in both GLSL and WGSL", () => {
    expect(MB_NEIGHBOR_GLSL).toContain("float m = dot(v.xy, v.xy);");
    expect(MB_NEIGHBOR_WGSL).toContain("let m = dot(v.xy, v.xy);");
    expect(MB_NEIGHBOR_WGSL).toContain("return best;");
    const weight = (source: string): string => source.slice(source.indexOf("coverage * (clamp("), source.indexOf("));", source.indexOf("coverage * (clamp(")))
      .replace(/\s+/g, " ").replaceAll("mb_cone", "mbCone").replaceAll("mb_cylinder", "mbCylinder").replaceAll("reach_tap", "reachTap").replaceAll("reach_self", "reachSelf");
    expect(weight(MB_RECONSTRUCT_GLSL)).toBe(weight(MB_RECONSTRUCT_WGSL));
    // A mover in front reaches over a still pixel by its own motion; a still tap behind a mover shows by the mover's.
    expect(weight(MB_RECONSTRUCT_GLSL)).toContain("clamp(1.0 + ahead, 0.0, 1.0) * mbCone(d, reachTap)");
    expect(weight(MB_RECONSTRUCT_GLSL)).toContain("clamp(1.0 - ahead, 0.0, 1.0) * mbCone(d, reachSelf)");
  });
});

describe("WP09/WP10 R187-685/020: PostGlslToWgsl line-numbered diagnostics", () => {
  it("attaches 1-based source line numbers for preprocessor, syntax, and semantic translation errors", () => {
    const capture = (glsl: string): PostGlslTranslationError => {
      try {
        translatePostFragmentToWgsl(glsl);
      } catch (error) {
        expect(error).toBeInstanceOf(PostGlslTranslationError);
        return error as PostGlslTranslationError;
      }
      throw new Error("Expected PostGlslTranslationError");
    };
    const e1 = capture("\n\n#ifdef FOO\n#endif\nvoid main() { outColor = vec4(1.0); }");
    expect(e1.line).toBe(3);
    expect(e1.message).toMatch(/#ifdef is not supported/);
    const e2 = capture("void main() {\n  float x = 1.0;\n  outColor = vec4(noise1(x));\n}");
    expect(e2.line).toBe(3);
    expect(e2.message).toMatch(/function noise1 is not supported/);
    const e3 = capture("void main() {\n  vec4 c = texture(u_color, v_uv);\n  outColor = c + u_missing;\n}");
    expect(e3.line).toBe(3);
    expect(e3.message).toMatch(/unknown identifier u_missing/);
    const e4 = capture("/* line 1\n line 2 */\nstruct Bad { float x; };\nvoid main() { outColor = vec4(1.0); }");
    expect(e4.line).toBe(3);
    expect(e4.message).toMatch(/structs are not supported/);
  });
});

describe("WP09 R187-660: WebGPU public TAA contract", () => {
  afterEach(() => resetAuthoredPostContext());

  const makeTarget = (id: string, width: number, height: number, disposed = false) => ({
    id,
    width,
    height,
    disposed,
    colorTexture: { id: `${id}-color`, width, height, mipLevelCount: 1, disposed, usage: ["render-attachment", "sampled"] }
  }) as never;

  const makeInputs = (overrides: Partial<WebGPUTemporalInputs> = {}, v2Overrides: Record<string, unknown> = {}): WebGPUTemporalInputs => ({
    velocity: makeTarget("vel", 64, 32),
    history: makeTarget("hist", 64, 32),
    historyOutput: makeTarget("histOut", 64, 32),
    historyValid: true,
    historyFrames: 4,
    hasExpectedDepth: true,
    feedbackMin: 0.85,
    feedbackMax: 0.96,
    varianceGamma: 1.25,
    v2: {
      jittered: new Float32Array(16),
      unjittered: new Float32Array(16),
      previous: new Float32Array(16),
      linZ: makeTarget("linZ", 64, 32),
      linZOutput: makeTarget("linZOut", 64, 32),
      jitterClip: [0.02, -0.04],
      previousJitterClip: [-0.02, 0.04],
      frameTime: 1 / 60,
      depthNear: 0.1,
      motionSource: "camera",
      unsupportedMotion: [],
      reconstruction: "spatial",
      coverage: { items: 0, withVelocity: 0, moving: 0, movingWithHistory: 0 },
      ...v2Overrides
    } as NonNullable<WebGPUTemporalInputs["v2"]>,
    ...overrides
  });

  it("validates spatial and temporal inputs, rejects aliasing/disposed/mismatched targets, and packs uniform bytes accurately", () => {
    const source = makeTarget("src", 64, 32);
    const valid = makeInputs();
    expect(() => validateWebGPUTemporalInputs(source, valid)).not.toThrow();

    // Aliasing rejected
    expect(() => validateWebGPUTemporalInputs(source, makeInputs({ history: valid.history, historyOutput: valid.history }))).toThrow(/alias/);
    // Disposed rejected
    expect(() => validateWebGPUTemporalInputs(source, makeInputs({ velocity: makeTarget("dead", 64, 32, true) }))).toThrow(/live/);
    // Spatial history size mismatch rejected
    expect(() => validateWebGPUTemporalInputs(source, makeInputs({ history: makeTarget("h", 128, 64), historyOutput: makeTarget("ho", 128, 64) }))).toThrow(/render size/);
    // Temporal reconstruction requires reactive + object motion
    expect(() => validateWebGPUTemporalInputs(source, makeInputs({ history: makeTarget("h", 128, 64), historyOutput: makeTarget("ho", 128, 64) }, { reconstruction: "temporal" }))).toThrow(/real velocity and reactive/);
    expect(() => validateWebGPUTemporalInputs(source, makeInputs(
      { history: makeTarget("h", 128, 64), historyOutput: makeTarget("ho", 128, 64) },
      { reconstruction: "temporal", motionSource: "object", reactive: makeTarget("react", 64, 32) }
    ))).not.toThrow();

    // Uniform packing: top-left UV jitter flips clip Y, cameraGuide flag stored at byte 44.
    const packed = webgpuTaaResolveUniforms(valid, true);
    expect(packed.byteLength).toBe(48);
    const view = new DataView(packed.buffer, packed.byteOffset, packed.byteLength);
    expect(view.getInt32(0, true)).toBe(0); // has_reactive
    expect(view.getInt32(4, true)).toBe(1); // has_history
    expect(view.getFloat32(8, true)).toBeCloseTo(0.85);
    expect(view.getFloat32(12, true)).toBeCloseTo(0.96);
    expect(view.getFloat32(16, true)).toBeCloseTo(1.25);
    expect(view.getInt32(20, true)).toBe(1); // has_expected_depth
    expect(view.getFloat32(24, true)).toBeCloseTo(0.01);
    expect(view.getFloat32(28, true)).toBeCloseTo(0.02);
    expect(view.getFloat32(32, true)).toBeCloseTo(-0.01);
    expect(view.getFloat32(36, true)).toBeCloseTo(-0.02);
    expect(view.getFloat32(40, true)).toBeCloseTo(0.1);
    expect(view.getInt32(44, true)).toBe(1); // camera_guide

    // Invalid feedback rejected
    expect(() => webgpuTaaResolveUniforms(makeInputs({ feedbackMin: 0.98, feedbackMax: 0.9 }))).toThrow(/Invalid WebGPU temporal/);
  });

  it("clears webgpuDepthStagesMissing for native TAA while retaining missing report when device lacks native TAA", () => {
    const canvas = { width: 640, height: 360 } as HTMLCanvasElement;
    recordAuthoredPostContext({ flags: createTrustedQrFlags({ A3D_QR_POST: true }), options: {} }, { canvas } as never);
    const snapshot = scene().add(effects.antiAlias({ mode: "taa", sharpness: 0.3 })).toJSON();
    const rootPipeline = createRootPostPipeline(snapshot, undefined, undefined, QUALITY_TIERS.high);
    expect(rootPipeline.options.antiAliasing).toBe("off"); // AA resolved by compiler/postprocess.ts
    const gap = (createProductionRuntimePostprocess as unknown as Record<symbol, (...args: unknown[]) => unknown>)[
      Symbol.for("@aura3d/root-postprocess/webgpu-post-gap/v1")]!;
    expect(gap(snapshot, canvas, undefined, ["ssr"])).toMatchObject({ missing: ["depth-textures", "taa"] });
    expect(gap(snapshot, canvas, undefined, webgpuNativeDepthPostStages(true))).toBeUndefined();
  });
});

describe("WP09 R187-695: OutlineOutput strict MorphUnlitMaterial & uint32 IndexBuffer support", () => {
  it("accepts MorphUnlitMaterial in strict mode and preserves uint32 index buffer type over 30 deformation frames", () => {
    const vertices = new VertexBuffer(VertexFormat.P3N3J4W4, 3);
    for (let i = 0; i < 3; i++) {
      vertices.setAttribute(i, "position", [i === 1 ? 1 : 0, i === 2 ? 1 : 0, 0]);
      vertices.setAttribute(i, "normal", [0, 0, 1]);
      vertices.setAttribute(i, "joints", [0, 0, 0, 0]);
      vertices.setAttribute(i, "weights", [1, 0, 0, 0]);
    }
    const indexBuffer = new IndexBuffer([0, 1, 2], 3, "uint32");
    const geometry = new Geometry(vertices, indexBuffer);
    const morphMat = new MorphUnlitMaterial();
    const skinnedMat = new SkinnedLitMaterial();
    const output = new OutlineOutput({ width: 0.05, alphaMode: "strict" });

    const morphTargets = [{ name: "puff", positions: [[0, 0, 0.2], [0, 0, 0.2], [0, 0, 0.2]] }] as const;
    for (let frame = 0; frame < 30; frame++) {
      const weight = (frame + 1) / 30;
      const shells = output.items([
        { geometry, material: morphMat, morphTargets, morphWeights: [weight] },
        { geometry, material: skinnedMat, morphTargets, morphWeights: [weight], skinning: { jointCount: 1, matrices: new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]) } }
      ]);
      expect(shells).toHaveLength(2);
      for (const shell of shells) {
        expect(shell.geometry.indexBuffer?.type).toBe("uint32");
        expect(shell.geometry.vertexBuffer.getAttribute(0, "position")[2]).toBeCloseTo(0.2 * weight + 0.05, 4);
      }
    }
    output.dispose();
    morphMat.dispose();
    skinnedMat.dispose();
    geometry.dispose();
  });
});

describe("WP09 R187-677: graph-level rejection of a second authored sRGB transfer", () => {
  const srgbOetfGlsl = `
    void main() {
      vec4 c = texture(u_color, v_uv);
      vec3 encoded = mix(c.rgb * 12.92, 1.055 * pow(max(c.rgb, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c.rgb));
      outColor = vec4(encoded, c.a);
    }
  `;
  const srgbRoundTripGlsl = `
    void main() {
      vec4 c = texture(u_color, v_uv);
      vec3 lin = mix(c.rgb / 12.92, pow((c.rgb + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c.rgb));
      lin *= 0.9;
      vec3 enc = mix(lin * 12.92, 1.055 * pow(lin, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), lin));
      outColor = vec4(enc, c.a);
    }
  `;
  const basePipeline: PostPipelineOptions = {
    antiAliasing: "off",
    depthRange: { near: 0.1, far: 100, projection: "perspective" },
    exposure: 1,
    toneMapping: "linear",
    dither: false
  };

  it("exposes OUT-output-pass as the single display transfer and rejects duplicate authored sRGB transfers in PostGraph", () => {
    const graph = new PostGraph();
    const clean = graph.execute(basePipeline, { width: 320, height: 180 });
    expect(clean.stages.filter(stage => stage.name === "OUT-output-pass")).toHaveLength(1);

    // Pre-tonemap authored sRGB OETF is rejected (would double-encode at OUT-output-pass).
    const prePass: PostPassDescriptor = {
      id: "test.gamma-pre",
      owner: "prd03",
      flag: "A3D_QR_POST",
      insertAt: "before-tonemap",
      space: "linear-hdr",
      inputs: ["color"],
      fragment: { glsl: srgbOetfGlsl },
      gpuOnly: true
    };
    expect(() => graph.execute({ ...basePipeline, customPasses: [prePass] }, { width: 320, height: 180 }))
      .toThrow(/POSTPROCESS_DOUBLE_TRANSFER:test\.gamma-pre/);

    // Post-tonemap authored sRGB OETF without decode is also rejected (u_color is already sRGB).
    const postPass: PostPassDescriptor = {
      id: "test.gamma-post",
      owner: "prd03",
      flag: "A3D_QR_POST",
      insertAt: "after-tonemap",
      space: "display",
      inputs: ["color"],
      fragment: { glsl: srgbOetfGlsl },
      gpuOnly: true
    };
    expect(() => graph.execute({ ...basePipeline, customPasses: [postPass] }, { width: 320, height: 180 }))
      .toThrow(/POSTPROCESS_DOUBLE_TRANSFER:test\.gamma-post/);

    // Post-tonemap decode->linear->re-encode round-trip is valid and allowed.
    const roundTripPass: PostPassDescriptor = {
      id: "test.roundtrip",
      owner: "prd03",
      flag: "A3D_QR_POST",
      insertAt: "after-tonemap",
      space: "display",
      inputs: ["color"],
      fragment: { glsl: srgbRoundTripGlsl },
      gpuOnly: true
    };
    expect(hasDuplicateSrgbTransfer(srgbRoundTripGlsl, "display")).toBe(false);
    expect(() => graph.execute({ ...basePipeline, customPasses: [roundTripPass] }, { width: 320, height: 180 }))
      .not.toThrow();

    // Two active custom tone-map passes are rejected at graph plan time.
    const toneA: PostPassDescriptor = {
      id: "test.tone-a",
      owner: "prd03",
      flag: "A3D_QR_POST",
      insertAt: "before-tonemap",
      space: "linear-hdr",
      inputs: ["color"],
      fragment: { glsl: "void main() { outColor = texture(u_color, v_uv); }" },
      activeOutputRole: () => "tone-map",
      gpuOnly: true
    };
    const toneB: PostPassDescriptor = { ...toneA, id: "test.tone-b" };
    expect(() => graph.execute({ ...basePipeline, customPasses: [toneA, toneB] }, { width: 320, height: 180 }))
      .toThrow(/POSTPROCESS_OUTPUT_ROLE_CONFLICT:test\.tone-b/);
  });

  it("rejects duplicate sRGB transfers on Prd03PostSurface chains/DAGs and matches 0.18 linear -> sRGB 118", () => {
    const surface = new Prd03PostSurface(createTrustedQrFlags({ A3D_QR_POST: true }));
    try {
      const badPass = effects.shaderPass({ name: "double-gamma", insertAt: "before-tonemap", glsl: srgbOetfGlsl });
      expect(() => surface.addPostPass(badPass)).toThrow(/POSTPROCESS_DOUBLE_TRANSFER:double-gamma/);

      const badGraph = effects.graph({
        output: "bad",
        insertAt: "after-tonemap",
        nodes: [{ id: "bad", pass: "gamma" }]
      }, {
        passes: { gamma: effects.shaderPass({ name: "gamma", insertAt: "after-tonemap", glsl: srgbOetfGlsl }) }
      });
      expect(() => surface.addChain(badGraph)).toThrow(/POSTPROCESS_DOUBLE_TRANSFER/);

      // TSL pass rejects any sRGB transfer; 0.18 linear grey encodes to sRGB code 118 with alpha untouched.
      expect(() => tsl.pass("double-tsl", ({ color }) => tsl.sRGBTransferOETF(color.rgb))).toThrow(/transfer/);
      const encoded = tsl.evaluate(tsl.vec4(tsl.sRGBTransferOETF([0.18, 0.18, 0.18]), 0.65)).value;
      expect(Math.round(encoded[0]! * 255)).toBe(118);
      expect(Math.round(encoded[1]! * 255)).toBe(118);
      expect(Math.round(encoded[2]! * 255)).toBe(118);
      expect(encoded[3]).toBeCloseTo(0.65, 6);
    } finally {
      surface.dispose();
    }
  });
});
