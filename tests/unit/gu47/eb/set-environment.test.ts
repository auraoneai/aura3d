/**
 * GU47 E-B (WP-2): `app.lighting.setEnvironment(texture, { intensity, background, rotationDeg, crossfadeSeconds })`
 * swaps the scene environment at runtime, and `setEnvironmentRotation(radians)` (bookkeeping only before) reaches the
 * frame: the mounted scene's update puts the yaw on the render source as `environmentProbeRotation`, as it does for an
 * environment node's authored `rotation` (E-A's `environmentRotationDeg` look override).
 */
import { describe, expect, it } from "vitest";
import "@aura3d/engine";
import "../../../../packages/engine/src/lanes/prd02";
import { compileScene, updateCompiledScene } from "@aura3d/engine-runtime/contracts";
import type { MountSceneCompileContext } from "../../../../packages/engine/src/agent-api/compiler/compileScene";
import {
  requestRuntimeEnvironmentSwap,
  runtimeEnvironmentIntensity,
  runtimeEnvironmentRotation,
  runtimeEnvironmentSwapState,
  stepRuntimeEnvironment
} from "../../../../packages/engine/src/agent-api/compiler/environment";
import { Prd02LightingRuntime, RUNTIME_ENVIRONMENT_NODE_ID } from "../../../../packages/engine/src/lanes/prd02";
import { StubLightingRuntime } from "../../../../packages/engine/src/contracts/lighting";
import { resolveEnvironment } from "../../../../packages/engine/src/contracts/environment";
import { resolveQrFlags } from "../../../../packages/engine/src/contracts/flags";
import type { AuraAssetRef, AuraSceneNode, AuraSceneSnapshot } from "../../../../packages/engine/src/agent-api/nodes/types";
import type { CollectedLight, RenderSource } from "@aura3d/rendering";
import { resolvePrd02EnvironmentBackground, resolvePrd02EnvironmentLighting } from "../../../../packages/rendering/src/renderer/Background";

const FLAGS = resolveQrFlags({ options: ["compiler", "lighting"] });

function hdr(url: string): AuraAssetRef<"texture"> {
  return { kind: "aura-asset-ref", type: "texture", id: url, url } as unknown as AuraAssetRef<"texture">;
}

function snapshotWith(nodes: readonly unknown[]): AuraSceneSnapshot {
  return {
    schema: "aura3d-scene-snapshot/1.0",
    background: "#000000",
    camera: { mode: "orbit", position: [0, 2, 5], target: [0, 0, 0] },
    diagnostics: { enabled: false },
    nodes: [{ kind: "primitive", primitive: "box", name: "b", size: 1 }, ...structuredClone(nodes)]
  } as unknown as AuraSceneSnapshot;
}

async function mount(snapshot: AuraSceneSnapshot, owner: object) {
  const { MockRenderDevice } = await import("../../../../packages/rendering/src/RenderDevice");
  const ctx: MountSceneCompileContext = {
    renderer: { device: new MockRenderDevice() } as MountSceneCompileContext["renderer"],
    assets: undefined,
    quality: { tier: "high" } as MountSceneCompileContext["quality"],
    strict: false,
    flags: FLAGS,
    degrade: () => undefined,
    canvas: { width: 800, height: 600 } as unknown as HTMLCanvasElement,
    environmentLighting: () => ({ color: [1, 1, 1], intensity: 1, environmentMapIntensity: 1, environmentMapSpecularIntensity: 1 }),
    collectedLights: [] as readonly CollectedLight[],
    runtimeWarnings: new Set<string>(),
    runtimeNodes: owner as MountSceneCompileContext["runtimeNodes"]
  };
  return compileScene(snapshot, ctx);
}

type FrameSource = { environmentProbeRotation?: number; environmentProbeDiffuseIntensity?: number };

const registryLike = (): object => ({ get: () => undefined });

describe("GU47 E-B setEnvironment crossfade state", () => {
  it("preloads before an explicit fade through black", () => {
    const owner = {};
    requestRuntimeEnvironmentSwap(owner, hdr("/new.hdr"), { crossfadeMode: "through-black", crossfadeSeconds: 2 });
    stepRuntimeEnvironment(owner, 0);
    expect(runtimeEnvironmentIntensity(owner)).toBe(1);
    stepRuntimeEnvironment(owner, 12, () => "ready");
    stepRuntimeEnvironment(owner, 12.5);
    expect(runtimeEnvironmentIntensity(owner)).toBe(0.5);
    stepRuntimeEnvironment(owner, 13);
    expect(runtimeEnvironmentIntensity(owner)).toBe(0);
    stepRuntimeEnvironment(owner, 14);
    expect(runtimeEnvironmentSwapState(owner)).toMatchObject({ phase: "idle", crossfade: 1, url: "/new.hdr" });
  });

  it("applies intensity and rotation only on success and preserves the active source on failure", () => {
    const owner = {};
    requestRuntimeEnvironmentSwap(owner, hdr("/old.hdr"), { intensity: 0.6, rotationDeg: 90 });
    stepRuntimeEnvironment(owner, 0, () => "ready");
    requestRuntimeEnvironmentSwap(owner, hdr("/missing.hdr"), { intensity: 0, rotationDeg: 0, crossfadeSeconds: 1 });
    stepRuntimeEnvironment(owner, 11);
    expect(runtimeEnvironmentSwapState(owner).phase).toBe("loading");
    stepRuntimeEnvironment(owner, 12, () => "failed");
    expect(runtimeEnvironmentSwapState(owner)).toMatchObject({ phase: "idle", failedUrl: "/missing.hdr", url: "/old.hdr" });
    expect(runtimeEnvironmentIntensity(owner)).toBe(0.6);
    expect(runtimeEnvironmentRotation(owner)).toBeCloseTo(Math.PI / 2, 9);
  });

  it("validates its input", () => {
    const owner = {};
    expect(() => requestRuntimeEnvironmentSwap(owner, {} as AuraAssetRef<"texture">)).toThrow(TypeError);
    expect(() => requestRuntimeEnvironmentSwap(owner, hdr("/a.hdr"), { crossfadeSeconds: -1 })).toThrow(RangeError);
    expect(() => requestRuntimeEnvironmentSwap(owner, hdr("/a.hdr"), { intensity: Number.NaN })).toThrow(RangeError);
    expect(() => new Prd02LightingRuntime(undefined, owner).setEnvironmentRotation(Number.POSITIVE_INFINITY)).toThrow(RangeError);
  });
});

describe("GU47 E-B runtime environment reaches the frame", () => {
  it("renders the probe background with independent brightness, blur, and rotation", async () => {
    const owner = registryLike();
    const snapshot = snapshotWith([{
      kind: "environment", environment: "neutral", intensity: 1,
      rotation: Math.PI, background: { visible: true, intensity: 0, blurriness: 0.65, rotation: 0 }
    }]);
    const compiled = await mount(snapshot, owner);
    try {
      const source = updateCompiledScene(compiled, snapshot, owner as never, 0) as RenderSource;
      expect(resolvePrd02EnvironmentBackground(source)).toMatchObject({
        projection: "cubemap", intensity: 0, blurriness: 0.65, rotation: 0
      });
      expect(resolvePrd02EnvironmentLighting(source)?.environmentMapRotation).toBe(0.5);
    } finally {
      compiled.dispose();
    }
  });

  it("setEnvironmentRotation puts the yaw on the render source every frame", async () => {
    const owner = registryLike();
    const snapshot = snapshotWith([{ kind: "environment", environment: "hdri", name: "sky", intensity: 1, texture: hdr("/hdri/venice_sunset_1k.hdr"), background: true }]);
    const compiled = await mount(snapshot, owner);
    const before = updateCompiledScene(compiled, snapshot, owner as never, 0) as FrameSource;
    expect(before.environmentProbeRotation).toBeUndefined();
    new Prd02LightingRuntime(FLAGS, owner).setEnvironmentRotation(Math.PI / 2);
    const after = updateCompiledScene(compiled, snapshot, owner as never, 1000 / 60) as FrameSource;
    expect(after.environmentProbeRotation).toBeCloseTo(Math.PI / 2, 9);
    expect(resolvePrd02EnvironmentBackground(after as RenderSource)?.rotation).toBe(0.25);
    compiled.dispose();
  });

  it("an environment node's authored rotation (E-A environmentRotationDeg) reaches the source", async () => {
    const owner = registryLike();
    const snapshot = snapshotWith([{ kind: "environment", environment: "hdri", name: "look hdri", intensity: 1, rotation: 0.75, texture: hdr("/hdri/venice_sunset_1k.hdr") }]);
    const compiled = await mount(snapshot, owner);
    const source = updateCompiledScene(compiled, snapshot, owner as never, 0) as FrameSource;
    expect(source.environmentProbeRotation).toBeCloseTo(0.75, 9);
    compiled.dispose();
  });

  it("keeps the mounted probe and full gain while a replacement is pending", async () => {
    const owner = registryLike();
    const snapshot = snapshotWith([{ kind: "environment", environment: "hdri", name: "sky", intensity: 1, texture: hdr("/old.hdr"), background: true }]);
    const compiled = await mount(snapshot, owner);
    try {
      updateCompiledScene(compiled, snapshot, owner as never, 0);
      const runtime = new Prd02LightingRuntime(FLAGS, owner);
      runtime.setEnvironment(hdr("/new.hdr"), { crossfadeSeconds: 1, background: false });
      for (const t of [1000, 1250, 1500, 1600]) {
        const source = updateCompiledScene(compiled, snapshot, owner as never, t) as FrameSource;
        expect(source.environmentProbeDiffuseIntensity).toBe(1);
        expect(resolveEnvironment(snapshot, "high", FLAGS).probe).toEqual({ hdri: "/old.hdr" });
      }
    } finally { compiled.dispose(); }
  });

  it("a scene without an environment node gets an hdri node added", () => {
    const added: AuraSceneNode[] = [];
    const runtime = new Prd02LightingRuntime(FLAGS, {}, { scene: { nodes: [] }, nodes: { add: (node) => added.push(node) } });
    runtime.setEnvironment(hdr("/hdri/warm_bar_1k.hdr"), { rotationDeg: 180 });
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({ kind: "environment", environment: "hdri", background: false, runtime: { id: RUNTIME_ENVIRONMENT_NODE_ID } });
    expect((added[0] as { rotation?: number }).rotation).toBeCloseTo(Math.PI, 9);
  });

  it("the stub keeps bookkeeping for flag-off apps", () => {
    const stub = new StubLightingRuntime();
    stub.setEnvironment(hdr("/hdri/warm_bar_1k.hdr"), { intensity: 2, rotationDeg: 45 });
    const diagnostics = stub.diagnostics();
    expect(diagnostics.punctualLights).toBe(0);
    expect(diagnostics.localShadowLights).toBe(0);
  });
});
