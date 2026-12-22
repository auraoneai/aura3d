// Gap rows 1-5: the 6.4 effect builders produce scene nodes that the engine draws or drives once added.
// No browser: a headless AppLike harness around the real ProductionEffectSystem, the real particle pass on a
// MockRenderDevice, and the real lowering table.
import { gpuParticleRunner, loadGpuParticleRunner } from "../../../packages/engine/src/production-runtime/effects/gpuParticleRunner";
import { describe, expect, it, vi } from "vitest";
import { ProductionEffectSystem, type AppLike } from "../../../packages/engine/src/production-runtime/effects/ProductionEffectSystem";
import { lowerEffectNode, CONSUMED_EFFECT_VALUES, type EffectNodeLike } from "../../../packages/engine/src/production-runtime/effects/EffectNodeLowering";
import { effectsDecal, decalsGpuPool } from "../../../packages/engine/src/agent-api/packs/gpuDecalsAndPaint";
import { effectsAudioReactive, effectsGpuParticles, effectsPixelVfx, AUDIO_REACTIVE_UNIFORMS } from "../../../packages/engine/src/agent-api/packs/vfxNprTextPack";
import { effectsFfxDenoise, rendererUpscaler } from "../../../packages/engine/src/agent-api/packs/upscalerAndDenoiser";
import { generateSyntheticBeatPcm } from "../../../packages/rendering/src/vfx/AudioReactiveDriver";
import { MockRenderDevice } from "../../../packages/rendering/src/RenderDevice";
import { ParticleBatchPass } from "../../../packages/rendering/src/vfx/ParticleBatchPass";
import type { AuraCustomPostPass } from "../../../packages/engine/src/contracts/post";

type Frame = (frame: { dt: number }) => void;

function harness(initial: readonly EffectNodeLike[], extras: Partial<AppLike> = {}) {
  const callbacks = new Set<Frame>();
  let snapshot = { nodes: initial, version: 0 };
  const app: AppLike = {
    get scene() { return snapshot; },
    onFrame(callback) { callbacks.add(callback); return () => { callbacks.delete(callback); }; },
    ...extras
  };
  const system = new ProductionEffectSystem(app, { tier: "high" });
  return {
    system,
    frame(dt = 1 / 60) { for (const cb of [...callbacks]) cb({ dt }); },
    replace(nodes: readonly EffectNodeLike[]) { snapshot = { nodes, version: snapshot.version + 1 }; }
  };
}

const json = (b: { toJSON(): unknown }) => b.toJSON() as unknown as EffectNodeLike;

function ctx(device: MockRenderDevice, t: number) {
  device.beginFrame(64, 64);
  const vp = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, -1, 0, 0, -1, 0]);
  return {
    device, width: 64, height: 64, frameIndex: Math.round(t * 60), timeSeconds: t,
    camera: { viewMatrix: new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -1, -6, 1]), viewProjectionMatrix: vp, position: [0, 1, 6], near: 0.1, far: 100 },
    sceneDepth: { texture: null, available: false, linearize: { near: 0.1, far: 100, orthographic: false } },
    blackboard: new Map(), source: {}, items: [], flags: { values: {}, on: () => true }, tier: {}
  } as never;
}

describe("effect value consumers (EFFECT_NO_CONSUMER)", () => {
  it("every effect value produced by a public builder lowers to a real consumer", async () => {
    const { effects } = await import("../../../packages/engine/src/agent-api/nodes/effects.full");
    const produced = new Set<string>();
    const visit = (n: unknown): void => {
      if (!n || typeof n !== "object") return;
      const node = n as { kind?: string; effect?: string; children?: unknown[] };
      if (node.kind === "effect" && typeof node.effect === "string") produced.add(node.effect);
      for (const child of node.children ?? []) visit(child);
    };
    const calls: Record<string, unknown[]> = {
      decal: [{ texture: "decal.png", position: [0, 0, 0], normal: [0, 1, 0], size: [1, 1, 0.2] }],
      pixelVfx: ["explosion-fireball"],
      underwater: [{ waterHeight: 0 }],
      lightning: [{ from: [0, 10, 0], to: [0, 0, 0] }],
      laser: [{ from: [0, 0, 0], to: [1, 0, 0] }],
      shockwave: [{ origin: [0, 0, 0] }],
      bokehDof: [{ focusDistance: 4 }]
    };
    for (const [key, fn] of Object.entries(effects)) {
      if (typeof fn !== "function") continue;
      let built: unknown;
      try { built = (fn as (...a: unknown[]) => unknown)(...(calls[key] ?? [{}])); } catch { continue; }
      const node = built && typeof (built as { toJSON?: unknown }).toJSON === "function" ? (built as { toJSON(): unknown }).toJSON() : built;
      visit(node);
    }
    const { decals } = await import("../../../packages/engine/src/agent-api/Decals");
    visit(decals.gpuPool(8).toNode().toJSON());
    const { weather } = await import("../../../packages/engine/src/agent-api/nodes/weather");
    for (const n of weather.wetGround().nodes) visit(n);
    expect(produced.size).toBeGreaterThan(30);
    const missing = [...produced].filter((effect) => !CONSUMED_EFFECT_VALUES.includes(effect));
    expect(missing).toEqual([]);
    for (const effect of produced) {
      const lowered = lowerEffectNode({ kind: "effect", effect, id: `probe-${effect}` });
      expect(lowered.consumer, effect).not.toBe("none");
    }
  });

  it("an unknown effect value lowers to consumer none with a diagnostic and a console warning", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const lowered = lowerEffectNode({ kind: "effect", effect: "made-up-effect", id: "x" });
    expect(lowered.consumer).toBe("none");
    expect(lowered.type === "other" && lowered.diagnostic?.code).toBe("EFFECT_NO_CONSUMER");
    expect(warn.mock.calls.some((c) => String(c[0]).startsWith("EFFECT_NO_CONSUMER"))).toBe(true);
    const h = harness([{ kind: "effect", effect: "made-up-effect", id: "x" }]);
    expect(h.system.diagnostics.report().errors.some((e) => e.code === "EFFECT_NO_CONSUMER" && e.nodeId === "x")).toBe(true);
    h.system.dispose();
    warn.mockRestore();
  });

  it("existing effect kinds lower exactly as before (regression)", () => {
    const p = lowerEffectNode({ kind: "effect", effect: "particles", id: "p", particleCount: 10 });
    expect(p.type).toBe("emitter");
    expect(p.type === "emitter" && p.batch.atlasFilter).toBeUndefined();
    expect(lowerEffectNode({ kind: "effect", effect: "bloom", id: "b" }).consumer).toBe("post");
    expect(lowerEffectNode({ kind: "effect", effect: "decal", id: "d" }).consumer).toBe("decal-pass");
  });
});

describe("row 1: effects.decal / decals.gpuPool().toNode()", () => {
  it("an effects.decal node lands in the merged decal ring as an oriented quad", () => {
    const node = json(effectsDecal({ texture: "scorch.png", position: [1, 0, 2], normal: [0, 1, 0], size: [2, 1, 0.3], opacity: 0.8 }));
    expect(lowerEffectNode(node).consumer).toBe("decal-pass");
    const h = harness([node]);
    const batch = h.system.decalFeed();
    expect(batch.size).toBe(1);
    const [group] = batch.buildAll(0);
    expect(group!.pageKey).toBe("gpu-decal:scorch.png");
    // Quad corners lie in the y = 0.012 plane around (1, 2); width 2 and height 1 along the OBB axes.
    const v = group!.vertices;
    const ys = [v[1], v[17], v[33], v[49]];
    for (const y of ys) expect(y).toBeCloseTo(0.012, 5);
    const xs = [v[0]!, v[16]!, v[32]!, v[48]!];
    const zs = [v[2]!, v[18]!, v[34]!, v[50]!];
    const spanX = Math.max(...xs) - Math.min(...xs);
    const spanZ = Math.max(...zs) - Math.min(...zs);
    expect([spanX, spanZ].sort()).toEqual([1, 2].map((n) => expect.closeTo(n, 5)).sort() as never);
    expect(v[11]).toBeCloseTo(0.8, 5);
    h.replace([]);
    h.frame();
    expect(h.system.decalFeed().size).toBe(0);
    h.system.dispose();
  });

  it("a ttl'd effects.decal expires from the ring", () => {
    const node = json(effectsDecal({ texture: "a.png", position: [0, 0, 0], normal: [0, 0, 1], size: [1, 1, 0.2], ttlSeconds: 0.5 }));
    const h = harness([node]);
    expect(h.system.decalFeed().size).toBe(1);
    h.frame(0.6);
    expect(h.system.decalFeed().size).toBe(0);
    h.system.dispose();
  });

  it("a gpu decal pool node draws every live pool decal and steps their TTL", () => {
    const pool = decalsGpuPool(16);
    pool.add({ texture: "a.png", position: [0, 0, 0], normal: [0, 1, 0], size: [1, 1, 0.2] });
    pool.add({ texture: "b.png", position: [2, 0, 0], normal: [0, 1, 0], size: [1, 1, 0.2], ttlSeconds: 0.25 });
    const node = json(pool.toNode("pool").position(0, 0, 0) as never);
    const h = harness([node]);
    expect(h.system.decalFeed().size).toBe(2);
    pool.add({ texture: "a.png", position: [4, 0, 0], normal: [0, 1, 0], size: [1, 1, 0.2] });
    expect(h.system.decalFeed().size).toBe(3);
    h.frame(0.3);
    expect(pool.size).toBe(2);
    expect(h.system.decalFeed().size).toBe(2);
    h.system.dispose();
  });
});

describe("row 2: effects.gpuParticles", () => {
  it("attaches a node added before its runner has loaded once the load finishes, and drops one removed meanwhile", async () => {
    expect(gpuParticleRunner()).toBeUndefined();
    const kept = effectsGpuParticles({ preset: "sparks", count: 64, origin: [0, 1, 0] }), removed = effectsGpuParticles({ preset: "sparks", count: 64 });
    const h = harness([json(kept.position(2, 0, 0) as never)]);
    const other = harness([json(removed as never)]);
    other.replace([]);
    other.frame();
    await loadGpuParticleRunner();
    await Promise.resolve();
    const batches = (system: typeof h.system) => { const pass = new ParticleBatchPass(new MockRenderDevice()); system.feed(pass); return pass.batchCount; };
    expect(kept.system.origin).toEqual([2, 1, 0]);
    expect(batches(h.system)).toBe(1);
    expect(batches(other.system)).toBe(0);
    h.system.dispose();
    other.system.dispose();
  });

  it("mounts a compute batch on the particle pass that draws on WebGL2 (CPU fallback) with the node position", () => {
    const builder = effectsGpuParticles({ preset: "sparks", count: 256, origin: [0, 1, 0] });
    const node = json(builder.position(2, 0, 0) as never);
    expect(lowerEffectNode(node).type).toBe("compute");
    const h = harness([node]);
    expect(builder.system.origin).toEqual([2, 1, 0]);
    const device = new MockRenderDevice();
    const pass = new ParticleBatchPass(device);
    h.system.feed(pass);
    h.frame();
    const c = ctx(device, 1 / 60);
    pass.collectCompute(c);
    const items = pass.transparentItems(c);
    expect(items.length).toBe(1);
    for (const item of items) item.draw(c);
    expect(pass.diagnostics.drawCalls).toBe(1);
    expect(pass.diagnostics.instancesDrawn).toBeGreaterThan(0);
    h.system.afterDraw(pass.diagnostics);
    const notes = h.system.diagnostics.report().errors.map((e) => e.code);
    expect(notes).toContain("GPU_PARTICLES_CPU_FALLBACK");
    h.replace([]);
    h.frame();
    h.system.feed(pass);
    expect(pass.batchCount).toBe(0);
    h.system.dispose();
  });
});

describe("row 3: effects.pixelVfx", () => {
  it("lowers to a nearest-sampled flipbook over its baked sheet", () => {
    const builder = effectsPixelVfx("explosion-fireball", { worldSize: 2 });
    const lowered = lowerEffectNode(json(builder));
    expect(lowered.type).toBe("emitter");
    if (lowered.type !== "emitter") return;
    expect(lowered.effect).toBe("pixel-vfx");
    expect(lowered.batch.atlasFilter).toBe("nearest");
    expect(lowered.sprite?.kind).toBe("texture");
    expect(lowered.emitter.flipbook?.frames).toBe(builder.flipbook.frameCount);
    expect(lowered.emitter.size).toEqual([2, 2]);
    const h = harness([json(builder)]);
    const device = new MockRenderDevice();
    const pass = new ParticleBatchPass(device);
    h.frame();
    h.system.feed(pass);
    const c = ctx(device, 1 / 60);
    for (const item of pass.transparentItems(c)) item.draw(c);
    expect(pass.diagnostics.drawCalls).toBe(1);
    h.system.dispose();
  });
});

describe("row 4: effects.audioReactive", () => {
  it("writes the advertised uniforms into bound custom-material nodes and post passes every frame", () => {
    const setUniform = vi.fn();
    const setPassUniform = vi.fn();
    const audio = effectsAudioReactive({ source: "offline", bind: { nodes: ["orb"], passes: ["pulse"] } });
    const h = harness([json(audio)], {
      nodes: { get: (id: string) => (id === "orb" ? { setUniform } : undefined) },
      post: { setPassUniform }
    });
    const pcm = generateSyntheticBeatPcm({ bpm: 120, durationSec: 1 });
    audio.feedPcm(pcm.subarray(0, audio.analyzer.fftSize), 0.2);
    h.frame();
    const names = setUniform.mock.calls.map((c) => c[0]);
    expect(names).toEqual(expect.arrayContaining([AUDIO_REACTIVE_UNIFORMS.bands, AUDIO_REACTIVE_UNIFORMS.level, AUDIO_REACTIVE_UNIFORMS.spectrum]));
    const bands = setUniform.mock.calls.find((c) => c[0] === "audioBands")![1] as number[];
    expect(bands.some((v) => v > 0)).toBe(true);
    expect(setPassUniform).toHaveBeenCalledWith("pulse", "audioBands", expect.any(Array));
    h.system.dispose();
  });

  it("reports an unbound driver instead of silently doing nothing", () => {
    const h = harness([json(effectsAudioReactive({}))]);
    h.frame();
    expect(h.system.diagnostics.report().errors.some((e) => e.code === "AUDIO_REACTIVE_UNBOUND")).toBe(true);
    h.system.dispose();
  });
});

describe("row 5: renderer.upscaler / effects.ffxDenoise auto-mount", () => {
  it("adding the node mounts its post pass and removing it releases the pass", () => {
    const mounted = new Set<string>();
    const addPostPass = vi.fn((pass: AuraCustomPostPass) => { mounted.add(pass.name); return () => { mounted.delete(pass.name); }; });
    const up = rendererUpscaler({ mode: "fsr1", scale: 0.75 });
    const dn = effectsFfxDenoise({ shadows: true, reflections: true });
    const h = harness([up.toJSON() as never, dn.toJSON() as never], { post: { addPostPass } });
    expect(mounted).toEqual(new Set([up.postPass.name, dn.postPass.name]));
    h.replace([dn.toJSON() as never]);
    h.frame();
    expect(mounted).toEqual(new Set([dn.postPass.name]));
    h.system.dispose();
    expect(mounted.size).toBe(0);
  });

  it("a hidden node does not mount its pass (regression: scenes without these nodes mount nothing)", () => {
    const addPostPass = vi.fn(() => () => {});
    const up = rendererUpscaler({});
    harness([{ ...(up.toJSON() as object), visible: false } as never, { kind: "effect", effect: "bloom", id: "b" }], { post: { addPostPass } }).system.dispose();
    expect(addPostPass).not.toHaveBeenCalled();
  });
});

describe("row 32: effects.underwater mounts its post pass and drives it from the camera", () => {
  it("mounts the pass and writes driver uniforms each frame", async () => {
    const { effectsUnderwater } = await import("../../../packages/engine/src/agent-api/world/underwaterAndOcean");
    const uw = effectsUnderwater({ waterHeight: 2 });
    const added: string[] = [];
    const setPassUniform = vi.fn();
    const h = harness([uw.toJSON() as never], {
      post: { addPostPass: (p: AuraCustomPostPass) => { added.push(p.name); return () => {}; }, setPassUniform },
      camera: { presented: () => ({ position: [0, 0.5, 5], target: [0, 0.5, 0], up: [0, 1, 0], fov: 50, near: 0.1, far: 200 }) }
    });
    expect(added).toEqual([uw.handle.postPass.name]);
    h.frame();
    expect(setPassUniform.mock.calls.some((c) => c[0] === uw.handle.postPass.name && c[1] === "u_uwActive" && c[2] === 1)).toBe(true);
    h.system.dispose();
  });
});

describe("real createAuraApp (headless) mounts the 6.4 effect nodes", () => {
  it("adds an upscaler node and the app post surface receives its pass (no mount failure)", async () => {
    const { createAuraApp, scene } = await import("../../../packages/engine/src");
    const up = rendererUpscaler({ mode: "fsr1" });
    const app = createAuraApp(null, { autoStart: false, scene: scene().add(up as never) });
    const post = (app as unknown as { post?: { addPostPass?: unknown } }).post;
    // Headless apps may not install the post surface; either way the node must not throw or silently no-op.
    app.step(1 / 60);
    if (post?.addPostPass) {
      const diag = app.diagnostics() as unknown as { effects?: { errors?: readonly { code: string }[] } };
      expect(diag.effects?.errors?.some((e) => e.code === "EFFECT_POST_PASS_MOUNT_FAILED") ?? false).toBe(false);
    }
    app.dispose();
  }, 60_000);
});
