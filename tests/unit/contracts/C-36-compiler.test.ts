import { describe, expect, it, vi } from "vitest";
import "@aura3d/engine";
// The lean public `@aura3d/engine` entry defers lane registration to the first app mount (6.1 Phase A), so bind the
// core lanes `createAuraApp` loads before compiling: PRD-15 compilerSlot.provide and the PRD-02 environment sources.
import "../../../packages/engine/src/lanes/core";
import { environments, sky } from "@aura3d/engine";
import { DIAGNOSTIC_ONLY_FIELDS, compileScene, updateCompiledScene } from "@aura3d/engine-runtime/contracts";
import type { MountSceneCompileContext } from "../../../packages/engine/src/agent-api/compiler/compileScene";
import { asRuntimeImpl } from "../../../packages/engine/src/agent-api/compiler/compileScene";
import { createProductionRuntimeCollectedLights } from "../../../packages/engine/src/agent-api/compiler/observations";
import { createProductionRuntimeRendererInput } from "../../../packages/engine/src/agent-api/compiler/renderInput";
import { resolveQrFlags } from "../../../packages/engine/src/contracts/flags";
import { registerNodeHandler } from "../../../packages/engine/src/contracts/compiler";
import { scene } from "../../../packages/engine/src/agent-api/nodes/scene";
import { primitive } from "../../../packages/engine/src/agent-api/nodes/primitives";
import type { AuraSceneSnapshot, AuraRuntimeNodeRegistry } from "../../../packages/engine/src/agent-api/nodes/types";
import { LightUniforms } from "@aura3d/rendering";
import type { CollectedLight, EnvironmentLightingOptions } from "@aura3d/rendering";
import {
  environmentProbeFactorySlot,
  type EnvironmentCaptureRequest,
  type EnvironmentProbe,
  type EnvironmentProbeFactory
} from "../../../packages/rendering/src/contracts/environment";
import { createEnvironmentProbeFactory } from "../../../packages/rendering/src/environment/EnvironmentProbeFactory";

const stubCanvas = () => ({ width: 800, height: 600 }) as unknown as HTMLCanvasElement;
const stubLighting = () => ({}) as EnvironmentLightingOptions;
const stubQuality = { tier: "high" } as MountSceneCompileContext["quality"];

function mountCtx(flags: ReturnType<typeof resolveQrFlags>, extra: Partial<MountSceneCompileContext> = {}): MountSceneCompileContext {
  const runtimeWarnings = new Set<string>();
  return {
    renderer: undefined,
    assets: undefined,
    quality: stubQuality,
    strict: flags.on("A3D_QR_STRICT"),
    flags,
    degrade: (d) => { runtimeWarnings.add(`${d.code}:${d.nodeId ?? ""}`); },
    canvas: stubCanvas(),
    environmentLighting: stubLighting,
    collectedLights: [] as readonly CollectedLight[],
    runtimeWarnings,
    ...extra
  };
}

const litScene = (): AuraSceneSnapshot =>
  scene().add(primitive("box", { name: "box-1", position: [0, 0.5, 0], size: 1 })).toJSON() as AuraSceneSnapshot;

describe("C-36 compiler", () => {
  it("compileScene stub resolves a compilable shape", async () => {
    const scene = await compileScene({} as never, { flags: resolveQrFlags({ options: "none" }) } as never);
    expect(typeof scene.snapshotVersion).toBe("number");
    expect(Array.isArray(scene.actors)).toBe(true);
    expect(typeof scene.dispose).toBe("function");
  });

  it("DIAGNOSTIC_ONLY_FIELDS carries none of the consumed PR 0a seeds and any remaining rows are well-formed", () => {
    // Row 30: every seed was consumed; tests/unit/contracts/diagnostic-only-drift.test.ts proves each one.
    for (const key of ["light.power", "material.doubleSided", "model.materialOverrides", "model.variant", "animation.layer", "animation.mask"]) {
      expect(DIAGNOSTIC_ONLY_FIELDS[key], key).toBeUndefined();
    }
    // Lanes delete their entries as they wire the field, so the table may be empty; any row left must be well-formed.
    for (const [field, row] of Object.entries(DIAGNOSTIC_ONLY_FIELDS)) {
      expect(field).toMatch(/^[a-zA-Z]+(\.[A-Za-z0-9]+)+$/);
      expect(row.reason.length).toBeGreaterThan(0);
      expect(Number.isInteger(row.ownerPrd)).toBe(true);
    }
  });

  it("flag off: contract stub returns source:null and no real compiled", async () => {
    const compiled = await compileScene(litScene(), mountCtx(resolveQrFlags({ options: "none" })));
    expect(compiled.source).toBeNull();
    expect(compiled.actors).toEqual([]);
    expect(compiled.degradations[0]?.code).toBe("capability-degraded");
    expect(asRuntimeImpl(compiled)).toBeNull();
  });

  it("flag on: real impl compiles entries and produces a RenderSource", async () => {
    const flags = resolveQrFlags({ options: ["compiler"] });
    const compiled = await compileScene(litScene(), mountCtx(flags));
    const impl = asRuntimeImpl(compiled);
    expect(impl).not.toBeNull();
    expect(impl!.primitiveEntries.length).toBe(1);
    expect(compiled.source).toBeTruthy();
    expect(compiled.degradations).toEqual([]);
    // per-frame update returns a RenderSource carrying items
    const source = updateCompiledScene(compiled, litScene(), undefined as never, 0.5) as { renderItems?: unknown[]; collectRenderItems?: () => Iterable<unknown> };
    expect(source).toBeTruthy();
    const items = source.collectRenderItems ? [...source.collectRenderItems()] : (source.renderItems ?? []);
    expect([...items].length).toBeGreaterThan(0);
    expect(asRuntimeImpl(compiled)!.lastInput).not.toBeNull();
    compiled.dispose();
  });

  it("real update is a no-op on stub-compiled scenes (mixed flag states)", async () => {
    const stubCompiled = await compileScene({} as never, { flags: resolveQrFlags({ options: "none" }) } as never);
    const out = updateCompiledScene(stubCompiled, {} as never, {} as never, 1);
    expect(out).toBe(stubCompiled.source);
  });

  it("unknown node kind degrades (non-strict) and throws (strict)", async () => {
    const snapshot = litScene();
    const mutated = { ...snapshot, nodes: [...snapshot.nodes, { kind: "hologram", name: "holo-1" }] } as AuraSceneSnapshot;

    const flagsCompiler = resolveQrFlags({ options: ["compiler"] });
    const compiled = await compileScene(mutated, mountCtx(flagsCompiler));
    expect(compiled.degradations.some((d) => d.code === "option-ignored")).toBe(true);
    compiled.dispose();

    const flagsStrict = resolveQrFlags({ options: ["compiler", "strict"] });
    await expect(compileScene(mutated, mountCtx(flagsStrict))).rejects.toMatchObject({
      name: "AuraRuntimeError",
      code: "unknown-node-kind"
    });
  });

  it("a registered lane handler runs compile/update and contributes to the source", async () => {
    const calls: string[] = [];
    const unregister = registerNodeHandler({
      kind: "primitive",
      owner: "prd04",
      flag: "A3D_QR_MATERIALS",
      compile(node, _ctx, out) {
        calls.push(`compile:${node.kind}`);
        out.feature("world.materials-test");
      },
      update(node, _handle, _ctx, out, t) {
        calls.push(`update:${node.kind}:${t}`);
        out.set("postprocess", { override: "handler-set" } as never);
      }
    });
    try {
      const flags = resolveQrFlags({ options: ["compiler", "materials"] });
      const compiled = await compileScene(litScene(), mountCtx(flags));
      expect(compiled.features.has("world.materials-test")).toBe(true);
      expect(calls).toContain("compile:primitive");
      const source = updateCompiledScene(compiled, litScene(), undefined as never, 1) as Record<string, unknown>;
      expect(calls).toContain("update:primitive:1");
      expect(source.postprocess).toEqual({ override: "handler-set" });
      compiled.dispose();
    } finally {
      unregister();
    }
  });

  it("real update output deep-equals the legacy frame builder on the same scene", async () => {
    const snapshot = litScene();
    const flags = resolveQrFlags({ options: ["compiler"] });
    const warnings = new Set<string>();
    const compiled = await compileScene(snapshot, mountCtx(flags, { runtimeWarnings: warnings }));
    const impl = asRuntimeImpl(compiled)!;
    updateCompiledScene(compiled, snapshot, undefined as never, 0);

    const legacyWarnings = new Set<string>();
    const legacy = createProductionRuntimeRendererInput(
      snapshot,
      stubCanvas(),
      impl.actorEntries,
      impl.primitiveEntries,
      0,
      undefined as unknown as AuraRuntimeNodeRegistry,
      legacyWarnings,
      stubLighting(),
      []
    );
    const lastInput = asRuntimeImpl(compiled)!.lastInput!;
    const a = JSON.parse(JSON.stringify({ source: lastInput.source, camera: lastInput.camera }));
    const b = JSON.parse(JSON.stringify({ source: legacy.source, camera: legacy.camera }));
    expect(a).toEqual(b);
    compiled.dispose();
  });

  it("T0-09: authored lights are collected once — finite layerMask, no NaN in u_lightData", async () => {
    const snapshot = litScene();
    const lit = {
      ...snapshot,
      nodes: [
        ...snapshot.nodes,
        { kind: "light", light: "directional", name: "key", intensity: 2, position: [3, 4, 3], shadow: true },
        { kind: "light", light: "point", name: "fill", intensity: 10, position: [0, 3, 0] }
      ]
    } as AuraSceneSnapshot;
    // Mirror the production mount: the mount's ctx carries the legacy
    // collection (createProductionRuntimeCollectedLights); the C-36 handler
    // must not add the same lights again.
    const flags = resolveQrFlags({ options: ["compiler", "lighting"] });
    const compiled = await compileScene(lit, mountCtx(flags, { collectedLights: createProductionRuntimeCollectedLights(lit) }));
    const lights = [...((compiled.source as { collectedLights?: readonly CollectedLight[] } | undefined)?.collectedLights ?? [])];
    expect(lights).toHaveLength(2);
    for (const light of lights) {
      expect(Number.isFinite(light.layerMask)).toBe(true);
    }
    const packed = LightUniforms.pack(lights);
    expect([...packed.data].every(Number.isFinite)).toBe(true);
    compiled.dispose();
  });


  it("wires authored scene captures through the renderer and owns their private probes", async () => {
    const { MockRenderDevice } = await import("../../../packages/rendering/src/RenderDevice");
    const device = new MockRenderDevice();
    const disposeFirst = vi.fn();
    const disposeSecond = vi.fn();
    const firstProbe = { kind: "environment-probe", source: "capture", dispose: disposeFirst } as unknown as EnvironmentProbe;
    const secondProbe = { kind: "environment-probe", source: "capture", dispose: disposeSecond } as unknown as EnvironmentProbe;
    const probes = [firstProbe, secondProbe];
    const probeDraws: { face: number; options: unknown }[] = [];
    const renderProbeFace = vi.fn((_source: unknown, face: number, _target: unknown, _viewProjection: unknown, options: unknown) => {
      probeDraws.push({ face, options });
    });
    const fromScene = vi.fn((request: EnvironmentCaptureRequest) => {
      for (let face = 0; face < 6; face += 1) {
        request.renderFace(face as 0 | 1 | 2 | 3 | 4 | 5, {} as never, new Float32Array(16));
      }
      const probe = probes.shift();
      if (!probe) throw new Error("Unexpected environment capture");
      return probe;
    });
    const factory: EnvironmentProbeFactory = { ...createEnvironmentProbeFactory(device), fromScene };
    const getFactory = vi.spyOn(environmentProbeFactorySlot, "get").mockReturnValue(() => factory);
    const captureNode = (position: [number, number, number]) => environments.capture({
      name: "capture-fill",
      intensity: 1,
      background: false,
      resolution: 128,
      near: 0.1,
      far: 5000,
      update: "once",
      include: "all",
      position
    }).runtime({ id: "capture-fill" });
    const makeSnapshot = (position: [number, number, number]): AuraSceneSnapshot => scene()
      .add(primitive("box", { name: "capture-box", size: 1 }))
      .add(captureNode(position))
      .add(sky.gradient({
        name: "capture-sky",
        zenith: "#01030a",
        horizon: "#12363c",
        ground: "#05080f",
        captureEnvironment: false,
        affectsFog: false
      }))
      .toJSON() as AuraSceneSnapshot;
    let compiled: Awaited<ReturnType<typeof compileScene>> | undefined;
    try {
      const snapshot = makeSnapshot([0, 30, 0]);
      compiled = await compileScene(snapshot, mountCtx(resolveQrFlags({ options: ["compiler", "lighting"] }), {
        renderer: { device, renderProbeFace } as unknown as MountSceneCompileContext["renderer"]
      }));
      expect(fromScene).toHaveBeenCalledTimes(1);
      expect(fromScene).toHaveBeenCalledWith(expect.objectContaining({
        resolution: 128,
        position: [0, 30, 0],
        near: 0.1,
        far: 5000
      }), { faceSize: 128 });
      expect(probeDraws.map((draw) => draw.face)).toEqual([0, 1, 2, 3, 4, 5]);
      for (const draw of probeDraws) {
        expect(draw.options).toMatchObject({
          sky: { model: "gradient", zenith: "#01030a", horizon: "#12363c", ground: "#05080f" },
          skyOnly: false,
          cameraPosition: [0, 30, 0]
        });
      }
      expect((compiled.source as { environmentProbe?: EnvironmentProbe | null }).environmentProbe).toBe(firstProbe);
      expect(asRuntimeImpl(compiled)!.environmentProbeStatus).toBe("ready");
      expect(asRuntimeImpl(compiled)!.environmentProbeCaptureOwned).toBe(true);

      updateCompiledScene(compiled, snapshot, undefined as never, 1 / 60);
      expect(fromScene).toHaveBeenCalledTimes(1);

      const impl = asRuntimeImpl(compiled)!;
      expect(impl.removeSubtree("capture-fill")).toBe(true);
      impl.addSubtree(captureNode([1, 30, 0]).toJSON());
      const moved = updateCompiledScene(compiled, snapshot, undefined as never, 2 / 60) as {
        environmentProbe?: EnvironmentProbe | null;
      };
      expect(fromScene).toHaveBeenCalledTimes(2);
      expect(disposeFirst).toHaveBeenCalledTimes(1);
      expect(moved.environmentProbe).toBe(secondProbe);
      expect(probeDraws).toHaveLength(12);
      expect(probeDraws[6]!.options).toMatchObject({ cameraPosition: [1, 30, 0] });

      compiled.dispose();
      expect(disposeSecond).toHaveBeenCalledTimes(1);
    } finally {
      compiled?.dispose();
      getFactory.mockRestore();
    }
  });

  it("a biome sky capture with no authored sky renders the rig's own sky (world default-on, environments.outdoor)", async () => {
    await import("../../../packages/engine/src/lanes/prd10");
    const { worldEnvBuilders } = await import("../../../packages/engine/src/agent-api/nodes/environments.world");
    const { describeBiome } = await import("../../../packages/engine/src/agent-api/world/biomes");
    const { MockRenderDevice } = await import("../../../packages/rendering/src/RenderDevice");
    const device = new MockRenderDevice();
    const probeDraws: { options: unknown }[] = [];
    const renderProbeFace = vi.fn((_s: unknown, _f: number, _t: unknown, _vp: unknown, options: unknown) => { probeDraws.push({ options }); });
    const probe = { kind: "environment-probe", source: "capture", dispose: vi.fn() } as unknown as EnvironmentProbe;
    const fromScene = vi.fn((request: EnvironmentCaptureRequest) => {
      for (let face = 0; face < 6; face += 1) request.renderFace(face as 0 | 1 | 2 | 3 | 4 | 5, {} as never, new Float32Array(16));
      return probe;
    });
    const factory: EnvironmentProbeFactory = { ...createEnvironmentProbeFactory(device), fromScene };
    const getFactory = vi.spyOn(environmentProbeFactorySlot, "get").mockReturnValue(() => factory);
    let compiled: Awaited<ReturnType<typeof compileScene>> | undefined;
    try {
      const snapshot = scene()
        .add(worldEnvBuilders.outdoor({ biome: "golden-hour" } as never) as never)
        .add(primitive("box", { name: "lit-box", size: 1 }))
        .toJSON() as AuraSceneSnapshot;
      compiled = await compileScene(snapshot, mountCtx(resolveQrFlags({ options: ["compiler", "lighting"] }), {
        renderer: { device, renderProbeFace } as unknown as MountSceneCompileContext["renderer"]
      }));
      expect(fromScene).toHaveBeenCalledTimes(1);
      expect(probeDraws).toHaveLength(6);
      for (const draw of probeDraws) {
        expect(draw.options).toMatchObject({ sky: describeBiome("golden-hour").sky, skyOnly: true });
      }
      // scope "environment" lights only: the capture is not painted over the scene background.
      expect((compiled.source as { environmentProbeBackground?: boolean }).environmentProbeBackground).toBe(false);
    } finally {
      compiled?.dispose();
      getFactory.mockRestore();
    }
  });

  it("rejects invalid capture geometry before invoking the renderer", async () => {
    const { MockRenderDevice } = await import("../../../packages/rendering/src/RenderDevice");
    const renderProbeFace = vi.fn();
    const renderer = {
      device: new MockRenderDevice(),
      renderProbeFace
    } as unknown as MountSceneCompileContext["renderer"];
    const flags = resolveQrFlags({ options: ["compiler", "lighting"] });
    const invalidPosition = scene()
      .add(environments.capture({ position: [Number.NaN, 0, 0] }))
      .toJSON() as AuraSceneSnapshot;
    await expect(compileScene(invalidPosition, mountCtx(flags, { renderer })))
      .rejects.toThrow("environments.capture position must contain three finite numbers");

    const invalidRange = scene()
      .add(environments.capture({ near: 10, far: 10 }))
      .toJSON() as AuraSceneSnapshot;
    await expect(compileScene(invalidRange, mountCtx(flags, { renderer })))
      .rejects.toThrow("environments.capture expects finite near > 0 and far > near");
    expect(renderProbeFace).not.toHaveBeenCalled();
  });

  it("binds the C-09 neutral probe on an ambient-only scene under compiler+lighting (T0-24)", async () => {
    const { MockRenderDevice } = await import("../../../packages/rendering/src/RenderDevice");
    const flags = resolveQrFlags({ options: ["compiler", "lighting"] });
    const snapshot = {
      schema: "aura3d-scene-snapshot/1.0",
      background: "#000000",
      camera: { mode: "orbit", position: [0, 2, 5], target: [0, 0, 0] },
      diagnostics: { enabled: false },
      nodes: [
        { kind: "primitive", primitive: "box", name: "b", size: 1 },
        { kind: "light", light: "ambient", name: "amb", intensity: 0.5, color: "#ffffff" }
      ]
    } as unknown as AuraSceneSnapshot;
    const compiled = await compileScene(
      snapshot,
      mountCtx(flags, { renderer: { device: new MockRenderDevice() } as MountSceneCompileContext["renderer"] })
    );
    const source = compiled.source as unknown as {
      environmentProbe?: { source?: string } | null;
      environmentProbeDiffuseIntensity?: number;
      environmentProbeSpecularIntensity?: number;
      environmentProbeAmbient?: { color: readonly number[]; intensity: number } | null;
      environmentLighting?: unknown;
    };
    expect(source.environmentProbe?.source).toBe("neutral");
    expect(source.environmentProbeDiffuseIntensity).toBe(1);
    expect(source.environmentProbeSpecularIntensity).toBe(1);
    expect(source.environmentProbeAmbient?.intensity).toBe(0.5);
    expect(source.environmentLighting).toBeUndefined();
    compiled.dispose();
  });

});
