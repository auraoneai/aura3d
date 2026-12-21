/**
 * Audit row 31 (a, b): `effects.flipbook({ atlas, frameStagger })`.
 *  - atlas JSON (grid / manifest sequence / per-frame rects) → lowered sprite → particle batch `atlasRect` /
 *    `frameRects` → `u_atlasRect` / `u_frameRects` on both backends (GLSL compiled with glslangValidator, WGSL
 *    through the real WebGPUDevice program path and validated with naga when installed);
 *  - frameStagger → per-sprite start frame from the seeded per-particle random;
 *  - regression: a flipbook without the new fields lowers and draws exactly as before.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { effects } from "../../../packages/engine/src/agent-api/nodes/effects.composite";
import { lowerEffectNode } from "../../../packages/engine/src/production-runtime/effects/EffectNodeLowering";
import { createEmitter, flipbookFrame, stepEmitter, writeEmitterInstances } from "../../../packages/engine/src/production-runtime/effects/CpuEmitter";
import { flipbookFrameStagger, resolveFlipbookAtlas } from "../../../packages/engine/src/production-runtime/effects/FlipbookAtlasLayout";
import { PRD07_DIAGNOSTIC_ONLY_FIELDS } from "../../../packages/engine/src/agent-api/compiler/diagnosticOnly.prd07";
import { MockRenderDevice, type DrawCommand } from "../../../packages/rendering/src/RenderDevice";
import { ParticleBatchPass } from "../../../packages/rendering/src/vfx/ParticleBatchPass";
import { particleFragmentSource, particleProgramKey, particleVertexSource, type ParticleProgramDefines } from "../../../packages/rendering/src/vfx/shaders/particle.glsl";
import { particlePortableBindings, particleWgsl } from "../../../packages/rendering/src/vfx/shaders/particle.wgsl";
import { QUALITY_TIERS } from "../../../packages/rendering/src/contracts/quality";
import type { FrameContributorContext } from "../../../packages/rendering/src/contracts/frameGraph";
import type { ParticleBatchDescriptor } from "../../../packages/rendering/src/contracts/particles";
import { Texture } from "../../../packages/rendering/src/Texture";
import { RibbonBatch } from "../../../packages/rendering/src/vfx/RibbonBatch";
import { WebGPUDevice, type WebGPUDeviceLike } from "../../../packages/rendering/src/WebGPUDevice";

const glslang = spawnSync("glslangValidator", ["--version"]).status === 0;
const naga = spawnSync("naga", ["--version"]).status === 0;

function validateGlsl(vertex: string, fragment: string, label: string): void {
  if (!glslang) return;
  const dir = mkdtempSync(join(tmpdir(), "a3d-flipbook-"));
  try {
    writeFileSync(join(dir, "s.vert"), vertex);
    writeFileSync(join(dir, "s.frag"), fragment);
    const res = spawnSync("glslangValidator", [join(dir, "s.vert"), join(dir, "s.frag")], { encoding: "utf8" });
    expect(res.status, `${label}: ${res.stdout}${res.stderr}`).toBe(0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

function validateWgsl(code: string, label: string): void {
  if (!naga) return;
  const dir = mkdtempSync(join(tmpdir(), "a3d-flipbook-wgsl-"));
  try {
    const file = join(dir, "m.wgsl");
    writeFileSync(file, code);
    const res = spawnSync("naga", [file], { encoding: "utf8" });
    expect(res.status, `${label}: ${res.stdout}${res.stderr}`).toBe(0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

const MANIFEST = {
  version: 1 as const,
  pages: [{ id: "p0", uri: "/vfx/page0.png", size: 1024, premultiplied: true as const, colorSpace: "srgb" as const }],
  sequences: { boom: { page: "p0", rect: [256, 512, 512, 256] as const, columns: 4, rows: 2, frames: 7, fps: 30, loop: false } }
};
const FRAMES = { width: 256, height: 128, frames: [[0, 0, 64, 64], [64, 0, 64, 64], [128, 0, 128, 128]] as const, fps: 12 };

describe("flipbook atlas JSON", () => {
  it("resolves a grid, a manifest sequence and a per-frame rect list into the particle UV convention", () => {
    expect(resolveFlipbookAtlas({ columns: 8, rows: 4, frames: 30 })).toMatchObject({ columns: 8, rows: 4, frames: 30 });
    const seq = resolveFlipbookAtlas({ manifest: MANIFEST, sequence: "boom" });
    // pixel rect (256, 512, 512, 256) on 1024: u = .25, v = 1 - (512 + 256) / 1024 = .25, w = .5, h = .25
    expect(seq).toMatchObject({ columns: 4, rows: 2, frames: 7, fps: 30, loop: false, rect: [0.25, 0.25, 0.5, 0.25], pageUri: "/vfx/page0.png" });
    const list = resolveFlipbookAtlas(FRAMES);
    expect(list.frames).toBe(3);
    expect(list.frameRects).toEqual([0, 0.5, 0.25, 0.5, 0.25, 0.5, 0.25, 0.5, 0.5, 0, 0.5, 1]);
    expect(list.fps).toBe(12);
  });

  it("fails loud on malformed atlases instead of drawing a wrong grid", () => {
    expect(() => resolveFlipbookAtlas({ columns: 0, rows: 2 })).toThrow(/FLIPBOOK_ATLAS_INVALID/);
    expect(() => resolveFlipbookAtlas({ columns: 2, rows: 2, frames: 5 })).toThrow(/exceed/);
    expect(() => resolveFlipbookAtlas({ manifest: MANIFEST, sequence: "missing" })).toThrow(/not in the manifest/);
    expect(() => resolveFlipbookAtlas({ width: 64, height: 64, frames: [[0, 0, 128, 64]] })).toThrow(/outside/);
    expect(() => resolveFlipbookAtlas({ width: 64, height: 64, frames: Array.from({ length: 65 }, () => [0, 0, 1, 1]) })).toThrow(/1\.\.64/);
    expect(() => effects.flipbook({ atlas: { columns: -1, rows: 1 } })).toThrow(/FLIPBOOK_ATLAS_INVALID/);
  });

  it("lowers an atlas onto the texture sprite (rect / frame rects / page texture) and the batch key", () => {
    const grid = lowerEffectNode({ ...effects.flipbook({ texture: "/sheet.png", atlas: { columns: 8, rows: 4, frames: 30, fps: 20 } }).toJSON(), id: "fb" } as never);
    if (grid.type !== "emitter") throw new Error("not an emitter");
    expect(grid.sprite).toMatchObject({ kind: "texture", url: "/sheet.png", columns: 8, rows: 4, frames: 30 });
    expect(grid.emitter.flipbook).toMatchObject({ frames: 30, frameRate: 24 }); // builder default frameRate wins over atlas fps
    const seq = lowerEffectNode({ kind: "effect", effect: "flipbook-sprite", id: "seq", atlas: { manifest: MANIFEST, sequence: "boom" } } as never);
    if (seq.type !== "emitter") throw new Error("not an emitter");
    expect(seq.sprite).toMatchObject({ kind: "texture", url: "/vfx/page0.png", columns: 4, rows: 2, frames: 7, rect: [0.25, 0.25, 0.5, 0.25], premultiplied: true });
    expect(seq.emitter.flipbook).toMatchObject({ frames: 7, frameRate: 30, loop: false });
    const list = lowerEffectNode({ kind: "effect", effect: "flipbook-sprite", id: "list", texture: "/frames.png", atlas: FRAMES } as never);
    if (list.type !== "emitter" || list.sprite?.kind !== "texture") throw new Error("not a texture sprite");
    expect(list.sprite.frameRects).toHaveLength(12);
    expect(list.batch.atlasKey).toContain("f:256x128");
    expect(list.emitter.key).not.toBe(seq.emitter.key);
  });

  it("leaves a flipbook without atlas / frameStagger lowering exactly as before", () => {
    const node = { kind: "effect", name: "fb", effect: "flipbook-sprite", spriteColumns: 4, spriteRows: 2, frameRate: 16, seed: 9021, size: 1.6, blend: "additive" } as const;
    const lowered = lowerEffectNode(node);
    if (lowered.type !== "emitter") throw new Error("not an emitter");
    expect(lowered.sprite).toBeUndefined();
    expect(lowered.batch.atlasKey).toBe("flipbook.4x2.9021");
    expect(lowered.emitter.flipbook).toEqual({ frames: 8, frameRate: 16, loop: true, columns: 4, rows: 2, seed: 9021 });
    const tex = lowerEffectNode({ kind: "effect", effect: "flipbook-sprite", id: "t", texture: "/s.png", spriteColumns: 2, spriteRows: 2 } as never);
    if (tex.type !== "emitter") throw new Error("not an emitter");
    expect(tex.sprite).toEqual({ kind: "texture", url: "/s.png", columns: 2, rows: 2, frames: 4, frame: 0 });
    expect(tex.batch.atlasKey).toBe("tex:/s.png:2x2");
  });
});

describe("flipbook frameStagger", () => {
  it("offsets each sprite's start frame by stagger · frames · seedA, deterministically", () => {
    expect(flipbookFrameStagger(true)).toBe(1);
    expect(flipbookFrameStagger(2)).toBe(1);
    expect(flipbookFrameStagger(undefined)).toBe(0);
    const fb = { frames: 16, frameRate: 0, loop: true, stagger: 1 };
    expect(flipbookFrame(fb, 0, 0.5)).toBe(8);
    expect(flipbookFrame({ ...fb, stagger: 0.5 }, 0, 0.5)).toBe(4);
    expect(flipbookFrame({ frames: 16, frameRate: 0, loop: true }, 0, 0.9)).toBe(0);
    // A non-looping staggered sprite holds its last frame.
    expect(flipbookFrame({ frames: 8, frameRate: 10, loop: false, stagger: 1 }, 5, 0.9)).toBe(7);
  });

  it("breaks lockstep between sprites of one flipbook", () => {
    const build = (frameStagger?: number) => {
      const lowered = lowerEffectNode({ ...effects.flipbook({ particleCount: 6, seed: 7, spriteColumns: 4, spriteRows: 4, ...(frameStagger !== undefined ? { frameStagger } : {}) }).toJSON(), id: "fb" } as never);
      if (lowered.type !== "emitter") throw new Error("not an emitter");
      const state = createEmitter(lowered.emitter);
      stepEmitter(state, 1 / 60);
      const out = new Float32Array(6 * 16);
      const live = writeEmitterInstances(state, out);
      return Array.from({ length: live }, (_, i) => out[i * 16 + 13]!);
    };
    const lockstep = build();
    expect(new Set(lockstep.map((f) => f.toFixed(4))).size).toBe(1);
    const staggered = build(1);
    expect(new Set(staggered.map((f) => Math.floor(f))).size).toBeGreaterThan(2);
    expect(build(1)).toEqual(staggered); // seeded
  });

  it("records the stagger on the emitter only when authored", () => {
    const a = lowerEffectNode({ ...effects.flipbook({ frameStagger: 0.25 }).toJSON(), id: "a" } as never);
    const b = lowerEffectNode({ ...effects.flipbook({}).toJSON(), id: "b" } as never);
    if (a.type !== "emitter" || b.type !== "emitter") throw new Error("not an emitter");
    expect(a.emitter.flipbook?.stagger).toBe(0.25);
    expect(b.emitter.flipbook).not.toHaveProperty("stagger");
  });
});

const IDENTITY = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
const atlas = new Texture({ width: 4, height: 4, label: "sheet", data: new Uint8Array(64).fill(255) });
const RECTS = [0, 0.5, 0.25, 0.5, 0.25, 0.5, 0.25, 0.5, 0.5, 0, 0.5, 1];

function batch(key: string, overrides: Partial<ParticleBatchDescriptor> = {}): ParticleBatchDescriptor {
  return { key, capacity: 4, source: "cpu", atlas, blend: "alpha", shading: "unlit", softDepth: false, stretch: false, frameBlend: true, atlasGrid: [3, 1], ...overrides };
}
function one(): Float32Array {
  const data = new Float32Array(16);
  data[2] = -5; data[3] = 1; data[8] = 1; data[9] = 1; data[10] = 1; data[11] = 1; data[13] = 1.5;
  return data;
}
function ctx(device: unknown): FrameContributorContext {
  return {
    device, width: 8, height: 8, camera: { viewMatrix: IDENTITY, viewProjectionMatrix: IDENTITY, near: 0.1 },
    sceneDepth: { texture: null, available: false, linearize: { near: 0.1, far: 100, orthographic: false } },
    blackboard: new Map(), tier: QUALITY_TIERS.high
  } as never as FrameContributorContext;
}

describe("particle pass: atlas rect + frame rects", () => {
  it("binds u_atlasRect and u_frameRects (WebGL2 mock device) and selects the R program variant", () => {
    const device = new MockRenderDevice();
    const pass = new ParticleBatchPass(device);
    pass.writeInstances(pass.upsertBatch(batch("rects", { frameRects: RECTS })), one(), 1);
    pass.writeInstances(pass.upsertBatch(batch("rect", { atlasRect: [0.25, 0.25, 0.5, 0.25], atlasGrid: [4, 2] })), one(), 1);
    pass.writeInstances(pass.upsertBatch(batch("plain")), one(), 1);
    const c = ctx(device);
    const queue = pass.transparentItems(c);
    device.beginFrame(8, 8);
    for (const item of queue) item.draw(c);
    device.endFrame();
    const draws = device.drawCommands as DrawCommand[];
    const byLabel = (label: string) => draws.find((d) => d.label === `prd07.particles.${label}`)!;
    const rects = byLabel("rects").uniforms!.get("u_frameRects") as Float32Array;
    expect(rects).toBeInstanceOf(Float32Array);
    expect(rects.length).toBe(256);
    expect([...rects.slice(0, 12)]).toEqual(RECTS.map(Math.fround));
    expect(byLabel("rects").shader!.label).toContain("R");
    expect(byLabel("rect").uniforms!.get("u_atlasRect")).toEqual([0.25, 0.25, 0.5, 0.25]);
    expect(byLabel("rect").uniforms!.has("u_frameRects")).toBe(false);
    // Regression: a plain batch binds the whole-texture rect and the old program key.
    expect(byLabel("plain").uniforms!.get("u_atlasRect")).toEqual([0, 0, 1, 1]);
    expect(byLabel("plain").shader!.label.endsWith("R")).toBe(false);
    pass.dispose();
  });

  it("compiles both GLSL variants (glslangValidator)", () => {
    const base: ParticleProgramDefines = { stretch: false, frameBlend: true, softParticles: false, blendAdditive: false, blendAdditiveFallback: false, unpremultiplyOutput: false, proceduralSoftDot: false, fogAnalytic: false, straightAlpha: true };
    for (const defines of [base, { ...base, frameRects: true }, { ...base, frameRects: true, softParticles: true, stretch: true }]) {
      validateGlsl(particleVertexSource(defines), particleFragmentSource(defines), particleProgramKey(defines));
    }
    expect(particleVertexSource({ ...base, frameRects: true })).toContain("#define FRAME_RECTS 1");
    expect(particleVertexSource(base)).not.toContain("FRAME_RECTS 1");
    expect(particleProgramKey({ ...base, frameRects: true })).toBe(`${particleProgramKey(base)}R`);
  });

  it("emits and binds the WGSL twin on the WebGPU device path", async () => {
    const modules: { label: string; code: string }[] = [];
    const draws: { pipeline?: { descriptor: { vertex: { module: { code: string } } } }; vertices?: number }[] = [];
    const native = {
      features: new Set<string>(),
      limits: { maxColorAttachments: 4, maxColorAttachmentBytesPerSample: 32, maxTextureDimension2D: 1024, maxBufferSize: 8_000_000, maxVertexBuffers: 8 },
      queue: { writeBuffer() {}, writeTexture() {}, submit(commands: readonly { passes: typeof draws }[]) { draws.push(...commands.flatMap((c) => c.passes)); }, onSubmittedWorkDone: async () => {} },
      createBuffer: () => ({ destroy() {} }),
      createTexture: ({ label }: { label?: string }) => { const texture = { label, createView: () => ({ texture }), destroy() {} }; return texture; },
      createSampler: (d: object) => ({ ...d }),
      createShaderModule(d: { label: string; code: string }) { modules.push(d); return d; },
      createBindGroupLayout: (d: object) => d,
      createPipelineLayout: (d: object) => d,
      createRenderPipeline(descriptor: object) { return { descriptor, getBindGroupLayout: () => ({}) }; },
      createBindGroup: () => ({}),
      createCommandEncoder() {
        const passes: typeof draws = [];
        return {
          beginRenderPass() {
            const p: (typeof draws)[number] = {};
            passes.push(p);
            return { setPipeline(pl: never) { p.pipeline = pl; }, setBindGroup() {}, setVertexBuffer() {}, setViewport() {}, setScissorRect() {}, setBlendConstant() {}, setStencilReference() {},
              draw(n: number) { p.vertices = n; }, setIndexBuffer() {}, drawIndexed(n: number) { p.vertices = n; }, end() {} };
          },
          finish: () => ({ passes })
        };
      },
      destroy() {}
    } as unknown as WebGPUDeviceLike;
    const device = await WebGPUDevice.create({ adapter: { requestDevice: async () => native }, device: native });
    const target = device.createRenderTarget({ width: 8, height: 8, format: "rgba16f", depth: true });
    const pass = new ParticleBatchPass(device);
    try {
      pass.writeInstances(pass.upsertBatch(batch("rects", { frameRects: RECTS })), one(), 1);
      const c = ctx(device);
      const queue = pass.transparentItems(c);
      device.beginFrame(8, 8);
      device.setRenderTarget(target);
      for (const item of queue) item.draw(c);
      device.endFrame();
      expect(pass.diagnostics.drawCalls).toBe(1);
      const vertex = draws.find((d) => d.vertices !== undefined)!.pipeline!.descriptor.vertex.module.code;
      expect(vertex).toContain("u_frameRects: array<vec4<f32>, 64>");
      expect(vertex).toContain("aura.u_frameRects[u32(f0)]");
      for (const module of modules.filter((m) => m.code.includes("aura3d.prd07.particle"))) validateWgsl(module.code, module.label);
    } finally {
      pass.dispose();
      device.dispose();
    }
    expect(particlePortableBindings({ stretch: false, frameBlend: true, softParticles: true, blendAdditive: false, blendAdditiveFallback: false, unpremultiplyOutput: false, proceduralSoftDot: false, fogAnalytic: false, frameRects: true })
      .map((b) => b.name)).toContain("u_frameRects");
    expect(particleWgsl({ stretch: false, frameBlend: false, softParticles: false, blendAdditive: false, blendAdditiveFallback: false, unpremultiplyOutput: false, proceduralSoftDot: false, fogAnalytic: false }).vertex)
      .not.toContain("u_frameRects");
  });
});

describe("diagnostic-only table (PRD-07 rows)", () => {
  it("lists none of the consumed fields, and trail width reaches the ribbon", () => {
    expect(Object.keys(PRD07_DIAGNOSTIC_ONLY_FIELDS)).toEqual([]);
    const ribbons = new RibbonBatch();
    const trail = ribbons.upsertTrail({ id: "t", width: 0.8 });
    trail.push([0, 0, 0], 0);
    trail.push([1, 0, 0], 0.1);
    expect((trail as unknown as { points: { width: number }[] }).points?.[0]?.width ?? (trail as unknown as { options: { width: number } }).options.width).toBe(0.8);
  });
});
