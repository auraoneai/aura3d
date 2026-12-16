import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { build } from "esbuild";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  defaultProbeLoader,
  EnvironmentCache,
  registerEmbeddedEnvironmentLoader,
  unregisterEmbeddedEnvironmentLoader
} from "../../../packages/rendering/src/environment/EnvironmentCache.js";
import type { EnvironmentProbe, EnvironmentProbeFactory } from "../../../packages/rendering/src/contracts/environment.js";
import { bindPrd02EnvironmentProbe } from "../../../packages/engine/src/agent-api/compiler/environment.js";
import { resolveQrFlags } from "../../../packages/engine/src/contracts/flags.js";
import { MockRenderDevice } from "../../../packages/rendering/src/RenderDevice.js";
import { warmValleyActors } from "../../../apps/showcase-ramayan/src/valleyWarmup.js";
import { EmberbowCameraRig } from "../../../apps/showcase-ramayan/src/presentation.js";
import { EmberbowSim } from "../../../apps/showcase-ramayan/src/sim.js";

const REPO_ROOT = resolve(import.meta.dirname, "../../..");

function stubProbeFactory(): EnvironmentProbeFactory {
  return {
    createProbeFromDecoded: vi.fn((decoded: { prefiltered: { width: number; height: number }; sh9: Float32Array; exposure: number }) => ({
      prefilteredCube: { width: decoded.prefiltered.width, height: decoded.prefiltered.height } as never,
      sh9: decoded.sh9,
      exposure: decoded.exposure,
      dispose: vi.fn()
    }))
  } as unknown as EnvironmentProbeFactory;
}

describe("Wave-3 Bug 1: embedded neutral & softbox environment presets", () => {
  afterEach(() => {
    unregisterEmbeddedEnvironmentLoader("neutral");
    unregisterEmbeddedEnvironmentLoader("softbox");
  });

  it("loads embedded neutral and softbox via defaultProbeLoader with zero HTTP fetches when no loader is pre-registered", async () => {
    const fetchBytes = vi.fn(async (url: string) => {
      throw new Error(`Unexpected network fetch for ${url}`);
    });
    const loader = defaultProbeLoader(stubProbeFactory, { fetchBytes });

    const neutral = await loader({ preset: "neutral", tier: "high" });
    const softbox = await loader({ preset: "softbox", tier: "high" });

    expect(fetchBytes).not.toHaveBeenCalled();
    expect(neutral.sh9.length).toBe(27);
    expect(softbox.sh9.length).toBe(27);
    neutral.dispose();
    softbox.dispose();
  });

  it("still gives embeddedRegistry loaders precedence over the sibling dynamic import", async () => {
    const customProbe = {
      prefilteredCube: {} as never,
      sh9: new Float32Array(27).fill(0.42),
      exposure: 1.25,
      dispose: vi.fn()
    } as unknown as EnvironmentProbe;
    const customLoader = vi.fn(async () => customProbe);
    registerEmbeddedEnvironmentLoader("softbox", customLoader);

    const fetchBytes = vi.fn(async () => {
      throw new Error("Should not fetch");
    });
    const loader = defaultProbeLoader(stubProbeFactory, { fetchBytes });
    const resolved = await loader({ preset: "softbox", tier: "high" });

    expect(customLoader).toHaveBeenCalledOnce();
    expect(fetchBytes).not.toHaveBeenCalled();
    expect(resolved).toBe(customProbe);
  });

  it("routes both neutral and softbox through the local embedded path in bindPrd02EnvironmentProbe even when options.request and loadingScope are set", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      throw new Error(`Unexpected fetch for ${String(input)}`);
    });
    try {
      const flags = resolveQrFlags({ options: { A3D_QR_LIGHTING: true } });
      for (const preset of ["neutral", "softbox"] as const) {
        const device = new MockRenderDevice();
        const factory = stubProbeFactory();
        const cache = new EnvironmentCache(device, factory, defaultProbeLoader(factory));
        const binding = bindPrd02EnvironmentProbe(
          {
            kind: "explicit",
            probe: { preset },
            intensity: 1,
            diffuseIntensity: 1,
            specularIntensity: 1,
            rotation: [0, 0, 0],
            background: false,
            ambient: { color: "#ffffff", intensity: 0 }
          },
          {
            device,
            flags,
            cache,
            tier: "high",
            request: { credentials: "same-origin" }
          }
        );
        expect(binding.pending).not.toBeNull();
        const upgraded = await binding.pending;
        expect(upgraded).not.toBeNull();
        expect(upgraded!.sh9.length).toBe(27);
        expect(fetchSpy).not.toHaveBeenCalled();
        cache.dispose();
        device.dispose();
      }
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("emits bundler-visible async chunks for neutralEmbeddedLoader and softboxEmbeddedLoader when bundling EnvironmentCache", async () => {
    const outDir = mkdtempSync(join(tmpdir(), "aura-env-chunks-"));
    try {
      const result = await build({
        entryPoints: [join(REPO_ROOT, "packages/rendering/src/environment/EnvironmentCache.ts")],
        outdir: outDir,
        bundle: true,
        format: "esm",
        platform: "browser",
        target: "es2022",
        splitting: true,
        minify: true,
        treeShaking: true,
        metafile: true,
        tsconfig: join(REPO_ROOT, "tsconfig.base.json"),
        logLevel: "silent"
      });
      const allInputs = Object.values(result.metafile!.outputs).flatMap((o) => Object.keys(o.inputs));
      expect(allInputs.some((p) => p.endsWith("neutralEmbeddedLoader.ts"))).toBe(true);
      expect(allInputs.some((p) => p.endsWith("softboxEmbeddedLoader.ts"))).toBe(true);

      const entryOut = Object.keys(result.metafile!.outputs).find(
        (k) => result.metafile!.outputs[k]?.entryPoint?.endsWith("EnvironmentCache.ts")
      );
      expect(entryOut).toBeTruthy();
      const entryInputs = Object.keys(result.metafile!.outputs[entryOut!]?.inputs ?? {});
      // Embedded HDRIs must remain in async chunks, NOT inlined into the EnvironmentCache entry chunk.
      expect(entryInputs.some((p) => p.endsWith("neutralEmbeddedLoader.ts"))).toBe(false);
      expect(entryInputs.some((p) => p.endsWith("softboxEmbeddedLoader.ts"))).toBe(false);
    } finally {
      rmSync(outDir, { recursive: true, force: true });
    }
  }, 30_000);
});

describe("Wave-3 Bug 2: defineStage / baseline tree-shaking", () => {
  it("bundles tools/bench-vs-threejs/baseline/aura/scene.ts without fullSurface, rapier, rendering, or embedded HDRI chunks", async () => {
    const outDir = mkdtempSync(join(tmpdir(), "aura-baseline-treeshake-"));
    try {
      const result = await build({
        entryPoints: [join(REPO_ROOT, "tools/bench-vs-threejs/baseline/aura/scene.ts")],
        outdir: outDir,
        bundle: true,
        format: "esm",
        platform: "browser",
        target: "es2022",
        splitting: true,
        minify: true,
        treeShaking: true,
        metafile: true,
        tsconfig: join(REPO_ROOT, "tsconfig.base.json"),
        external: ["@dimforge/rapier3d-compat", "recast-navigation", "recast-navigation/*"],
        logLevel: "silent"
      });
      const outputs = result.metafile!.outputs;
      const entryPath = Object.keys(outputs).find(
        (key) => outputs[key]?.entryPoint === "tools/bench-vs-threejs/baseline/aura/scene.ts"
      );
      expect(entryPath).toBeTruthy();

      const startupPaths = new Set<string>();
      const queue = [entryPath!];
      while (queue.length > 0) {
        const current = queue.pop()!;
        if (startupPaths.has(current)) continue;
        startupPaths.add(current);
        for (const imp of outputs[current]?.imports ?? []) {
          if (imp.kind !== "dynamic-import" && !imp.external) queue.push(imp.path);
        }
      }

      let startupJsGzip = 0;
      const startupInputs: string[] = [];
      for (const outPath of startupPaths) {
        startupJsGzip += gzipSync(readFileSync(outPath), { level: 9 }).length;
        startupInputs.push(...Object.keys(outputs[outPath]?.inputs ?? {}));
      }

      expect(startupInputs.some((p) => p.includes("fullSurface"))).toBe(false);
      expect(startupInputs.some((p) => p.includes("rapier") || p.includes("physics"))).toBe(false);
      expect(startupInputs.some((p) => p.startsWith("packages/rendering/"))).toBe(false);
      expect(startupInputs.some((p) => p.includes("neutralEmbedded") || p.includes("softboxEmbedded"))).toBe(false);
      expect(startupJsGzip).toBeLessThanOrEqual(40 * 1024);
    } finally {
      rmSync(outDir, { recursive: true, force: true });
    }
  }, 30_000);
});

describe("Wave-3 Bug 3: createDeferredFullAuraApp proxy + PRD07 revocation safety", () => {
  it("supports synchronous app.input(), handle.setInstances() (with deep copy), mutators, and app namespaces before ready()", async () => {
    vi.resetModules();
    const { createAuraApp } = await import("../../../packages/engine/src/agent-api/app/createAuraApp.js");
    const { scene } = await import("../../../packages/engine/src/agent-api/nodes/scene.js");
    const { primitives } = await import("../../../packages/engine/src/agent-api/nodes/primitives.js");
    const { lights } = await import("../../../packages/engine/src/agent-api/nodes/lights.js");

    const world = scene()
      .add(primitives.box({ name: "hero" }).runtime({ id: "hero" }))
      .add(lights.directional({ name: "sun", position: [3, 5, 2], intensity: 2 }).runtime({ id: "sun" }))
      .add({
        kind: "instanced-mesh",
        name: "traffic",
        shape: "box",
        instances: [{ position: [0, 0, 0] }],
        runtime: { id: "traffic" }
      } as never);

    // Passing undefined target exercises createDeferredFullAuraApp headless path on a fresh module load.
    const app = createAuraApp(undefined, { scene: world, autoStart: false });

    // 1. Synchronous app.input() before ready() (diamond-3d crash regression)
    expect(typeof app.input).toBe("function");
    const input = app.input({ actions: { swing: ["Space"], moveLeft: ["KeyA"] }, bufferMs: 120 });
    expect(input.kind).toBe("aura-game-input-plan");
    expect(input.pressed("swing")).toBe(false);
    expect(input.axis("move")).toBe(0);
    input.setAction("swing", true);
    input.touch.press("Space");
    expect(input.update(1 / 60).frame).toBeGreaterThanOrEqual(1);

    // 2. Synchronous handle.setInstances() with in-place mutated spec array (roadster-rush regression)
    const traffic = app.nodes.require("traffic");
    expect(typeof traffic.setInstances).toBe("function");
    const reusableSpec = { position: [1, 2, 3] as [number, number, number], rotation: [0, 0.5, 0] as [number, number, number], scale: [2, 2, 2] as [number, number, number] };
    const view = [reusableSpec];
    traffic.setInstances(view, ["#ff0000"]);
    // Mutate in place immediately after setInstances(), just like InstancePool.commit() does!
    reusableSpec.position[0] = 999;
    reusableSpec.position[1] = 888;
    reusableSpec.position[2] = 777;

    // 3. Additional handle mutators before ready()
    const hero = app.nodes.require("hero");
    hero
      .setPosition(4, 5, 6)
      .setAnimation({ clip: "idle", loop: true })
      .setAnimationBinding({ clipId: "idle", assetId: "hero" } as never)
      .setMorphTarget("smile", 0.75)
      .attachEffect({ id: "aura", kind: "spark" } as never);
    (hero as unknown as { setMorphWeights(w: Record<string, number>): void }).setMorphWeights({ smile: 0.5, blink: 0.25 });
    (hero as unknown as { setCastShadow(v: boolean): void; setReceiveShadow(v: boolean): void; setColors(c: string[]): void; setInstanceColor(i: number, c: string): void; detachEffect(id: string): void })
      .setCastShadow(true);
    (hero as unknown as { setReceiveShadow(v: boolean): void }).setReceiveShadow(true);
    (hero as unknown as { setColors(c: string[]): void }).setColors(["#00ff00"]);
    (hero as unknown as { setInstanceColor(i: number, c: string): void }).setInstanceColor(0, "#0000ff");
    (hero as unknown as { detachEffect(id: string): void }).detachEffect("aura");

    const sun = app.nodes.require("sun");
    sun.setLight?.({ intensity: 3.5, direction: [0, -1, 0] });

    // 4. Synchronous namespaces & app methods before ready()
    app.post?.setEffect("bloom", { intensity: 0.9 });
    app.post?.setEffectEnabled("bloom", true);
    app.output?.setOutput({ exposure: 1.1 });
    expect(app.setOutputOverlay?.({ flash: [1, 1, 1, 0.2] })).toEqual({ applied: true });
    const unsubQuality = app.quality?.onChange?.(() => {});
    expect(typeof unsubQuality).toBe("function");
    expect(typeof app.quality?.tier).toBe("string");
    app.camera?.setPose({ position: [0, 3, 8], target: [0, 1, 0], fov: 55 }, { cut: true });
    app.camera?.fovKick.set("speed", 6, 0.2);
    app.camera?.setRoll(0.1, { halflife: 0.14 });
    const seq = app.camera?.play({ shots: [] } as never);
    expect(typeof seq?.skip).toBe("function");
    app.effects?.registerPreset("custom-spark", { name: "custom-spark" } as never);
    const burst = app.effects?.burst("spark", [0, 1, 0]);
    expect(burst).toBeDefined();
    app.atmosphere?.setFog({ mode: "linear", color: "#112233", near: 5, far: 60 });
    app.lighting?.setEnvironmentIntensity(1.3);
    app.setPixelRatio?.(1.5);
    app.setClearColor?.("#101018", 1);
    app.cutCamera?.();

    // Wait for deferred boot to finish mounting & replaying
    await app.ready();

    // Verify replayed deep-copied setInstances (position must be [1,2,3], NOT [999,888,777])
    const mountedTraffic = app.nodes.require("traffic");
    const snapInstances = mountedTraffic.snapshot().instances;
    expect(snapInstances).toBeDefined();
    expect(snapInstances?.[0]?.position).toEqual([1, 2, 3]);

    // Verify replayed transform + morphs on hero
    const mountedHero = app.nodes.require("hero");
    expect(mountedHero.position).toEqual([4, 5, 6]);
    expect(mountedHero.morphTargets()).toEqual({ smile: 0.5, blink: 0.25 });

    // Verify replayed input is live and wired to the mounted app
    input.update(1 / 60);
    expect(input.held("swing")).toBe(true);
    expect(typeof app.precompile).toBe("function");
    await expect(app.precompile!()).resolves.toBeDefined();

    unsubQuality?.();
    input.dispose();
    await app.disposeAsync();
  }, 30_000);

  it("stops warmValleyActors cleanly on device-lost or failed renderTermination while restoring camera pose", async () => {
    const sim = new EmberbowSim(20261122);
    const rig = new EmberbowCameraRig();
    rig.snap(sim);
    const setPose = vi.fn();
    const present = vi.fn();
    const precompile = vi.fn(async () => {});
    let state: string | undefined;

    await warmValleyActors(
      {
        camera: { setPose },
        stepAsync: async () => { state = "device-lost"; },
        precompile,
        renderTermination: () => (state ? { state } : undefined)
      },
      rig.cur,
      16 / 9,
      present
    );

    expect(precompile).not.toHaveBeenCalled();
    // Should still restore the opening pose and camera since state !== "disposed"
    expect(present).toHaveBeenCalledWith(0);
    expect(setPose).toHaveBeenLastCalledWith(
      {
        position: [rig.cur.posX, rig.cur.posY, rig.cur.posZ],
        target: [rig.cur.lookX, rig.cur.lookY, rig.cur.lookZ],
        fov: rig.cur.fov
      },
      { cut: true }
    );
  });
});
