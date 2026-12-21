import { describe, expect, it } from "vitest";
import { PerspectiveCamera, identityMat4 } from "@aura3d/scene";
import "../../../packages/rendering/src/lanes/prd01";
import "../../../packages/rendering/src/lanes/prd02";
import { resolveQrFlags } from "../../../packages/engine/src/contracts/flags";
import { resolveHdriSource } from "../../../packages/engine/src/agent-api/nodes/hdriSource";
import { defineAuraAssets } from "../../../packages/engine/src/agent-api/nodes/assets";
import { lights } from "../../../packages/engine/src/agent-api/nodes/lights";
import { texture } from "../../../packages/engine/src/agent-api/nodes/texture";
import type { AuraLightNode, AuraSceneNode, AuraSceneSnapshot } from "../../../packages/engine/src/agent-api/nodes/types";
import { createAuraRuntimeNodeRegistry } from "../../../packages/engine/src/agent-api/app/runtimeNodes";
import {
  bindAuthoredLight,
  createProductionRuntimeCollectedLight,
  physicalLightDescriptor,
  queueRuntimeLightPatch,
  updateRuntimeLight,
  updateRuntimePhotometricLights
} from "../../../packages/engine/src/agent-api/compiler/lights";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { Material } from "../../../packages/rendering/src/Material";
import { MockRenderDevice } from "../../../packages/rendering/src/RenderDevice";
import { QUALITY_TIERS } from "../../../packages/rendering/src/contracts/quality";
import type { RenderItem } from "../../../packages/rendering/src/contracts/renderItem";
import type { CollectedLight } from "../../../packages/rendering/src/LightCollector";
import { fitFixedDirectionalShadow } from "../../../packages/rendering/src/shadows/DirectionalCascadeFitter";
import { LocalShadowUpdates } from "../../../packages/rendering/src/shadows/LocalShadowUpdates";
import {
  prd02BridgeShadowFilterKernel,
  prd02LocalShadowLights,
  prd02ShadowConfig
} from "../../../packages/rendering/src/shadows/Prd02ShadowBridge";
import { prd02ShadowSystemDiagnostics } from "../../../packages/rendering/src/shadows/Prd02ShadowDiagnostics";
import { pointShadowFaceMatrix, spotShadowMatrix, type AtlasTile } from "../../../packages/rendering/src/shadows/ShadowAtlas";
import { bindShadowFrameUniforms } from "../../../packages/rendering/src/shadows/ShadowFrameBinding";
import { Prd02ShadowSystem, type ShadowSystemLocalLight } from "../../../packages/rendering/src/shadows/ShadowSystem";
import { DEFAULT_VARIANCE_SETTINGS } from "../../../packages/rendering/src/shadows/VarianceShadow";

const FLAGS_ON = resolveQrFlags({ options: { A3D_QR_LIGHTING: true, A3D_QR_CORE: true } });

const makeSnapshot = (nodes: readonly AuraSceneNode[]): AuraSceneSnapshot => ({
  schema: "aura3d-scene-snapshot/1.0",
  background: "#000000",
  camera: { mode: "orbit", position: [0, 2, 5], target: [0, 0, 0] },
  nodes,
  diagnostics: { enabled: false }
});

function mountLight(node: AuraLightNode): CollectedLight {
  const descriptor = physicalLightDescriptor(node, node.runtime?.id ?? "lamp")!;
  return bindAuthoredLight(createProductionRuntimeCollectedLight(descriptor, true), node, 0, () => descriptor.direction);
}

describe("WP06 lighting, HDRI & shadows parity regressions", () => {
  it("R187-216 (F1): resolveHdriSource preserves reflectionUrl extension over primary format and rejects malformed / mixed inputs", () => {
    const tex = texture.data({ width: 1, height: 1, data: new Uint8Array([255, 255, 255, 255]) });

    // Primary .hdr + reflectionUrl .exr must not clobber reflection format to "hdr".
    const mixedExt = resolveHdriSource({
      url: "/env/bunker.hdr",
      format: "hdr",
      reflectionUrl: "/env/heatsink.exr"
    });
    expect(mixedExt.texture.format).toBe("hdr");
    expect(mixedExt.reflectionTexture?.format).toBe("exr");

    // Undefined optional `texture: undefined` alongside valid url succeeds.
    const optionalUndefined = resolveHdriSource({ url: "/env/studio.hdr", texture: undefined } as never);
    expect(optionalUndefined.texture.url).toBe("/env/studio.hdr");

    // Explicit `{ url: undefined }` still rejects with HDRI_URL_INVALID.
    expect(() => resolveHdriSource({ url: undefined } as never)).toThrow(/HDRI_URL_INVALID/);

    // Empty / whitespace URL rejects cleanly.
    expect(() => resolveHdriSource({ url: "   " })).toThrow(/HDRI_URL_INVALID/);

    // Mixed typed + URL / format / exr / reflectionExr without reflectionUrl reject cleanly.
    expect(() => resolveHdriSource({ url: "/a.hdr", texture: tex } as never)).toThrow(/HDRI_SOURCE_INVALID/);
    expect(() => resolveHdriSource({ texture: tex, format: "hdr" } as never)).toThrow(/HDRI_SOURCE_INVALID/);
    // `{ texture, exr }` selects an EXR part/layer/level on the typed asset; a non-object selection is rejected.
    const exrAsset = defineAuraAssets({ sky: { type: "texture", format: "exr", url: "/sky.exr" } }).sky;
    expect(resolveHdriSource({ texture: exrAsset, exr: { part: 1 } } as never).texture).toMatchObject({ url: "/sky.exr", exr: { part: 1 } });
    expect(() => resolveHdriSource({ texture: exrAsset, exr: 3 } as never)).toThrow(/HDRI_SOURCE_INVALID/);
    expect(() => resolveHdriSource({ texture: tex, reflectionExr: { part: 1 } } as never)).toThrow(/HDRI_SOURCE_INVALID/);
    expect(() => resolveHdriSource({ url: "/a.hdr", reflectionExr: { maxBytes: 1024 } } as never)).toThrow(/HDRI_REFLECTION_URL_REQUIRED|HDRI_SOURCE_INVALID/);
    expect(() => resolveHdriSource({ texture: { url: "/not-a-handle.hdr" } } as never)).toThrow();
  });

  it("R187-196: lamp targeting another lamp flushes pending setLight({ position }) on the target with 0-frame lag", () => {
    const targetLamp = lights.point({ position: [0, 0, -5], intensity: 2 }).runtime({ id: "beacon" }).toJSON();
    const spotLamp = lights.spot({ position: [0, 0, 0], targetHandle: { id: "beacon" }, intensity: 3 }).runtime({ id: "tracker" }).toJSON();
    const nodes = [spotLamp, targetLamp];
    const runtime = createAuraRuntimeNodeRegistry(makeSnapshot(nodes));
    const collected = nodes.map(mountLight);

    queueRuntimeLightPatch(runtime.require("beacon"), { position: [10, 0, 0] });
    updateRuntimePhotometricLights(nodes, runtime, collected, 1 / 60);

    expect(collected[0]!.direction[0]).toBeCloseTo(1, 5);
    expect(Math.abs(collected[0]!.direction[1])).toBeLessThan(1e-5);
    expect(Math.abs(collected[0]!.direction[2])).toBeLessThan(1e-5);
  });

  it("R187-227: invalid setLight({ shadow }) throws once and drains pending queue so future frames are not poisoned", () => {
    const pointNode = lights.point({ position: [0, 4, 0], shadow: true }).runtime({ id: "point1" }).toJSON();
    const runtime = createAuraRuntimeNodeRegistry(makeSnapshot([pointNode]));
    const handle = runtime.require("point1");
    const collected = [mountLight(pointNode)];

    // `camera.focus` is valid on queueRuntimeLightPatch, but updateRuntimeLight rejects it on non-spot lights.
    queueRuntimeLightPatch(handle, { shadow: { camera: { focus: 0.5 } } as never });
    expect(() => updateRuntimeLight(pointNode, handle, collected, 0)).toThrow(/Shadow focus requires a spot light/);

    // Subsequent frame without a new patch succeeds cleanly because pending queue was drained.
    expect(() => updateRuntimeLight(pointNode, handle, collected, 1 / 60)).not.toThrow();
  });

  it("R187-226/229: unbounded range === 0 point & spot legacy shadow matrices use 500m far plane instead of 2 cm", () => {
    const ptMatrix = pointShadowFaceMatrix([0, 0, 0], 0, 4);
    const spotMatrix = spotShadowMatrix([0, 0, 0], [0, 0, -1], 0, Math.PI / 4);

    const projectZ = (m: Float32Array, p: readonly [number, number, number]): number => {
      const z = m[2]! * p[0] + m[6]! * p[1] + m[10]! * p[2] + m[14]!;
      const w = m[3]! * p[0] + m[7]! * p[1] + m[11]! * p[2] + m[15]!;
      return z / w;
    };
    const ptNdcZ = projectZ(ptMatrix, [0, 0, 5]);
    const spotNdcZ = projectZ(spotMatrix, [0, 0, -5]);
    expect(ptNdcZ).toBeGreaterThan(-1);
    expect(ptNdcZ).toBeLessThan(1);
    expect(spotNdcZ).toBeGreaterThan(-1);
    expect(spotNdcZ).toBeLessThan(1);
  });

  it("R187-230/242: VSM local atlas runs 0 blur passes on clean static frames and blurs only the dirty VSM spot on partial updates", () => {
    const device = new MockRenderDevice();
    const cam = new PerspectiveCamera({ fovYRadians: Math.PI / 4, aspect: 16 / 9, near: 0.1, far: 80 });
    cam.transform.setPosition(0, 3, 12);
    cam.updateCameraMatrices();
    const caster = { geometry: Geometry.box(), modelMatrix: identityMat4(), label: "box" } as RenderItem;

    const spotA: ShadowSystemLocalLight = {
      shadowIndex: 0, kind: "spot", position: [-3, 5, 0], direction: [0, -1, 0], range: 20, outerAngleRadians: Math.PI / 5,
      size: 256, variance: { ...DEFAULT_VARIANCE_SETTINGS, blurSamples: 5 }
    };
    const spotB: ShadowSystemLocalLight = {
      shadowIndex: 1, kind: "spot", position: [3, 5, 0], direction: [0, -1, 0], range: 20, outerAngleRadians: Math.PI / 5,
      size: 256, variance: { ...DEFAULT_VARIANCE_SETTINGS, blurSamples: 5 }
    };

    const system = new Prd02ShadowSystem(device, {
      enabled: true, mapSize: 512, cascades: 1, maxDistance: 50, splitLambda: 0.5, blend: 0, filter: "pcf", strength: 1, bias: 0, normalBias: 1
    });

    const step = (localLights: readonly ShadowSystemLocalLight[]) => {
      device.beginFrame(256, 256);
      system.update({
        automaticLocalUpdates: true,
        camera: { viewProjectionMatrix: cam.viewProjectionMatrix, near: 0.1, far: 80 },
        sun: null,
        casters: [caster],
        localLights,
        flags: FLAGS_ON,
        tier: QUALITY_TIERS.high
      });
      device.endFrame();
      return system.diagnostics();
    };

    // Frame 1: cold render blurs both VSM spots (2 passes each = 4).
    expect(step([spotA, spotB]).variancePassCount).toBe(4);
    // Frame 2: clean static frame runs 0 blur passes (cached filtered atlas preserved).
    expect(step([spotA, spotB]).variancePassCount).toBe(0);
    // Frame 3: only spotA moves → only spotA blurs (2 passes), spotB stays cached.
    expect(step([{ ...spotA, position: [-3, 6, 0] }, spotB]).variancePassCount).toBe(2);

    system.dispose();
  });

  it("R187-227/233: LocalShadowUpdates ignores receiver-only overrides, and ShadowFrameBinding invalidates on receiver edits and defaults bias to 0.001", () => {
    const updater = new LocalShadowUpdates();
    const lightBase: ShadowSystemLocalLight & { receiverOnly?: number } = {
      shadowIndex: 0, kind: "spot", position: [0, 4, 0], direction: [0, -1, 0], range: 15, outerAngleRadians: Math.PI / 5, size: 256,
      receiverOnly: 1
    };
    const tiles: readonly AtlasTile[] = [{
      lightIndex: 0,
      face: 0,
      allocation: { id: "spot-0", size: 256, x: 0, y: 0, width: 256, height: 256 },
      viewProjection: new Float32Array(identityMat4()),
      drawViewProjection: new Float32Array(identityMat4()),
      scissor: { x: 0, y: 0, width: 256, height: 256 }
    }];
    const resolve = () => ({ skinning: 0 as const, skinningTexture: false, morphTargets: false, instanced: false, batched: false, alphaTest: false, alphaHash: false, doubleSided: false, features: {} });

    expect(updater.dirty(1, 256, tiles, [lightBase], [[]], resolve)).toBeUndefined();
    const lightEdited: ShadowSystemLocalLight & { receiverOnly?: number } = { ...lightBase, receiverOnly: 2 };
    const afterReceiverOnly = updater.dirty(1, 256, tiles, [lightEdited], [[]], resolve);
    expect(afterReceiverOnly?.size).toBe(0);

    const mat = new Material({ shaderKey: "test-shadow-binding" });
    const fakeUniforms = {
      cascadeTextures: [null, null, null, null],
      cascadeTexture: null,
      atlasTexture: null,
      cascadeMatrices: new Float32Array(64),
      cascadeSplits: new Float32Array(8),
      cascadeTexelWorld: new Float32Array(4),
      mapSize: 512,
      localShadowData: new Float32Array([0, 0, 1, 1]),
      localShadowMatrices: new Float32Array(16),
      localShadowIndexData: new Float32Array(4),
      perLightShadowIndex: [0, 0]
    } as never;
    const cfg = { normalBias: 1, strength: 1, softness: 1 };

    bindShadowFrameUniforms(mat, fakeUniforms, cfg, undefined, [{ intensity: 0.8, normalBias: 1.5 }]);
    const firstReceiver = mat.getParameter("u_prd02LocalReceiver") as Float32Array;
    expect(firstReceiver[0]).toBeCloseTo(0.8, 5);
    expect(firstReceiver[1]).toBeCloseTo(0.001, 6);

    bindShadowFrameUniforms(mat, fakeUniforms, cfg, undefined, [{ intensity: 0.4, bias: 0, normalBias: 2 }]);
    const updatedReceiver = mat.getParameter("u_prd02LocalReceiver") as Float32Array;
    expect(updatedReceiver[0]).toBeCloseTo(0.4, 5);
    expect(updatedReceiver[1]).toBe(0);
    expect(updatedReceiver[2]).toBe(2);
  });

  it("R187-227/236/237/240: Prd02ShadowBridge honors direct balanced/economy contactHardening, clears contactHardening on hard/vsm/softness=0, and forwards sharedTile VSM variance", () => {
    const cfgBalanced = prd02ShadowConfig(
      { shadow: { prd02Shadows: { enabled: true, mapSize: 1024, cascades: 2, filter: "pcss", contactHardening: { lightSize: 0.05, balanced: true } } } } as never,
      FLAGS_ON,
      QUALITY_TIERS.high,
      100
    );
    expect(cfgBalanced.contactHardening?.balanced).toBe(true);

    const cfgEconomy = prd02ShadowConfig(
      { shadow: { prd02Shadows: { enabled: true, mapSize: 1024, cascades: 2, filter: "pcss", contactHardening: { lightSize: 0.05, economy: true } } } } as never,
      FLAGS_ON,
      QUALITY_TIERS.high,
      100
    );
    expect(cfgEconomy.contactHardening?.economy).toBe(true);

    const cfgHard = prd02ShadowConfig(
      { shadow: { prd02Shadows: { enabled: true, mapSize: 1024, cascades: 2, filter: "hard", softness: 0, contactHardening: { lightSize: 0.05 } } } } as never,
      FLAGS_ON,
      QUALITY_TIERS.high,
      100
    );
    expect(cfgHard.contactHardening).toBeUndefined();

    // Shared-tile VSM spot forwards its variance settings into prd02LocalShadowLights.
    const sharedVsmSpot = {
      kind: "spot", color: [1, 1, 1], intensity: 4, position: [0, 5, 0], direction: [0, -1, 0],
      range: 20, spotAngle: Math.PI / 5, penumbra: 0.1, castsShadow: true, layerMask: 1,
      source: { id: "vsm-spot", name: "vsm-spot", visible: true },
      localShadow: { sharedTile: true, filter: "vsm" as const, variance: { ...DEFAULT_VARIANCE_SETTINGS, blurSamples: 5 } }
    } as unknown as CollectedLight;
    const localEntries = prd02LocalShadowLights({ collectedLights: [sharedVsmSpot] } as never);
    expect(localEntries).toHaveLength(1);
    expect(localEntries[0]?.input.variance?.blurSamples).toBe(5);
  });

  it("R187-223/225/238: reports cascadeReductionReason, rejects invalid fitFixedDirectionalShadow inputs, and clamps filterQuality kernels", () => {
    expect(() => fitFixedDirectionalShadow({ box: { center: [0, 0, 0], halfExtents: [0, 6], depth: 20 }, lightDirection: [0, -1, 0], mapSize: 1024 })).toThrow(/SHADOW_FIT_INVALID/);
    expect(() => fitFixedDirectionalShadow({ box: { center: [0, Number.NaN, 0], halfExtents: [8, 6], depth: 20 }, lightDirection: [0, -1, 0], mapSize: 1024 })).toThrow(/SHADOW_FIT_INVALID/);
    expect(() => fitFixedDirectionalShadow({ box: { center: [0, 0, 0], halfExtents: [8, 6], depth: -5 }, lightDirection: [0, -1, 0], mapSize: 1024 })).toThrow(/SHADOW_FIT_INVALID/);

    const device = new MockRenderDevice();
    const cam = new PerspectiveCamera({ fovYRadians: Math.PI / 4, aspect: 16 / 9, near: 0.1, far: 80 });
    cam.transform.setPosition(0, 3, 12);
    cam.updateCameraMatrices();
    const system = new Prd02ShadowSystem(device, {
      enabled: true, mapSize: 512, cascades: 1, maxDistance: 50, splitLambda: 0.5, blend: 0, filter: "pcf", strength: 1, bias: 0, normalBias: 1
    });
    device.beginFrame(128, 128);
    system.update({
      camera: { viewProjectionMatrix: cam.viewProjectionMatrix, near: 0.1, far: 80 },
      sun: null,
      casters: [],
      localLights: [],
      flags: FLAGS_ON,
      tier: QUALITY_TIERS.high
    });
    device.endFrame();
    const noSunDiag = prd02ShadowSystemDiagnostics(
      { enabled: true, mapSize: 512, cascades: 3, maxDistance: 50, splitLambda: 0.5, blend: 0, filter: "pcf", strength: 1, bias: 0, normalBias: 1 },
      system,
      false
    );
    expect(noSunDiag.shadows[0]?.cascadeReductionReason).toBe("no-sun");

    const fixedFitDiag = prd02ShadowSystemDiagnostics(
      {
        enabled: true, mapSize: 512, cascades: 1, requestedCascadeCount: 3, cascadeReductionReason: "fixed-fit",
        maxDistance: 50, splitLambda: 0.5, blend: 0, filter: "pcf", strength: 1, bias: 0, normalBias: 1
      },
      system,
      false
    );
    expect(fixedFitDiag.shadows[0]?.requestedCascadeCount).toBe(3);
    system.dispose();

    // R187-238: tap tiers (0 = hard 1-tap, 1 = economy >=4 taps, 3 = quality >= economy).
    expect(prd02BridgeShadowFilterKernel("hard", 3).samples).toHaveLength(1);
    expect(prd02BridgeShadowFilterKernel("vsm", 3).samples).toHaveLength(1);
    expect(prd02BridgeShadowFilterKernel("pcf", 0).samples).toHaveLength(1);
    expect(prd02BridgeShadowFilterKernel("pcf", 1).samples.length).toBeGreaterThanOrEqual(4);
    expect(prd02BridgeShadowFilterKernel("pcss", 3).samples.length).toBeGreaterThanOrEqual(prd02BridgeShadowFilterKernel("pcf", 1).samples.length);
  });
});
