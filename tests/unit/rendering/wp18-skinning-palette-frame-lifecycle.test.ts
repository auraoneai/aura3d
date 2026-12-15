/**
 * WP18 Systemic Bug #1 — Skinning palette frame lifecycle & eager previous-texture priming.
 *
 * Verifies:
 * (a) `Renderer.render` advances `SkinningPaletteTextureCache.beginFrame()` ONCE per frame
 *     across shadow + opaque forward + interleaved transparent passes (never rotating
 *     `current <-> previous` multiple times within a single frame).
 * (b) Stationary skinned actors eagerly prime BOTH `palette.current` and `palette.previous`
 *     via `device.prepareTexture()` on frame 1 so later movement triggers 0 new GPU texture
 *     allocations (and device context-loss generation bumps cleanly re-prime both textures).
 */

import { describe, expect, it, vi } from "vitest";
import { DirectionalLight, PerspectiveCamera, type Mat4 } from "@aura3d/scene";
import { SkinningPaletteTextureCache } from "../../../packages/rendering/src/SkinningPaletteTextureCache";
import { applySkinningUniformsCached } from "../../../packages/rendering/src/SkinningUniforms";
import { Renderer } from "../../../packages/rendering/src/Renderer";
import { type RenderDevice, type RenderShaderProgram, type UniformValue } from "../../../packages/rendering/src/RenderDevice";
import type { CollectedLight } from "../../../packages/rendering/src/LightCollector";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { VertexBuffer } from "../../../packages/rendering/src/VertexBuffer";
import { VertexFormat } from "../../../packages/rendering/src/VertexFormat";
import { IndexBuffer } from "../../../packages/rendering/src/IndexBuffer";
import { PBRMaterial } from "../../../packages/rendering/src/PBRMaterial";
import { SkinnedLitMaterial } from "../../../packages/rendering/src/SkinnedLitMaterial";
import { Texture } from "../../../packages/rendering/src/Texture";
import type { RenderItem } from "../../../packages/rendering/src/contracts/renderItem";
import type { SkinningPaletteBinding } from "../../../packages/rendering/src/ForwardPass";
import "../../../packages/rendering/src/lanes/index";

const IDENTITY: Mat4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

function identityPalette(joints: number, tx = 0): Float32Array {
  const matrices = new Float32Array(joints * 16);
  for (let j = 0; j < joints; j += 1) {
    matrices[j * 16 + 0] = 1;
    matrices[j * 16 + 5] = 1;
    matrices[j * 16 + 10] = 1;
    matrices[j * 16 + 12] = tx;
    matrices[j * 16 + 15] = 1;
  }
  return matrices;
}

function makeSkinnedGeometry(): Geometry {
  const format = new VertexFormat([
    { semantic: "position", components: 3, type: "float32", offset: 0 },
    { semantic: "normal", components: 3, type: "float32", offset: 12 },
    { semantic: "joints", components: 4, type: "float32", offset: 24 },
    { semantic: "weights", components: 4, type: "float32", offset: 40 }
  ]);
  const verts = new Float32Array([
    0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0,
    1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0,
    0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0
  ]);
  const vertexBuffer = new VertexBuffer(format, 3);
  vertexBuffer.writeBytes(0, verts);
  const indexBuffer = new IndexBuffer(new Uint16Array([0, 1, 2]));
  return new Geometry(vertexBuffer, indexBuffer);
}

function fakeShader(uniforms: readonly string[]): RenderShaderProgram {
  return { reflection: { uniforms: new Set(uniforms) } } as unknown as RenderShaderProgram;
}

const SKINNING_UNIFORMS = [
  "u_jointMatrices",
  "u_jointCount",
  "u_jointPaletteTexture",
  "u_jointPaletteMode",
  "u_jointPaletteTextureSize"
];

describe("WP18 skinning palette frame lifecycle & eager priming", () => {
  it("eagerly primes BOTH current and previous textures on frame 1 so later motion creates 0 new GPU textures", () => {
    const cache = new SkinningPaletteTextureCache();
    const preparedTextures = new Set<Texture>();
    let generation = 1;
    const device = {
      disposed: false,
      contextLost: false,
      get generation() { return generation; },
      prepareTexture(texture: Texture) {
        preparedTextures.add(texture);
      }
    } as unknown as RenderDevice;

    const paletteKey = { actor: "idle-hero" };
    const idlePose = identityPalette(140, 0);
    const movingPose = identityPalette(140, 0.75);
    const material = new PBRMaterial({ name: "hero-mat", baseColor: [0.8, 0.6, 0.5, 1] });
    const shader = fakeShader(SKINNING_UNIFORMS);

    // Frame 1: stationary actor binds for the first time — BOTH current and previous must be primed on GPU.
    cache.beginFrame(device);
    const uniformsFrame1 = new Map<string, UniformValue>();
    const path1 = applySkinningUniformsCached(
      { jointCount: 140, matrices: idlePose, paletteKey } as SkinningPaletteBinding,
      material,
      shader,
      uniformsFrame1,
      cache,
      device
    );
    expect(path1).toBe("data-texture");
    const pair = cache.acquire(device, paletteKey, 140);
    expect(preparedTextures.has(pair.current)).toBe(true);
    expect(preparedTextures.has(pair.previous)).toBe(true);
    expect(preparedTextures.size).toBe(2);

    // Frames 2..4: actor remains stationary, then starts moving on frame 5..8.
    const prepareSpy = vi.spyOn(device, "prepareTexture");
    for (let frame = 2; frame <= 8; frame += 1) {
      cache.beginFrame(device);
      const pose = frame < 5 ? idlePose : identityPalette(140, (frame - 4) * 0.25);
      applySkinningUniformsCached(
        { jointCount: 140, matrices: pose, paletteKey } as SkinningPaletteBinding,
        material,
        shader,
        new Map<string, UniformValue>(),
        cache,
        device
      );
      expect(cache.diagnostics().createdThisFrame).toBe(0);
    }
    // Zero new GPU texture allocations or prepareTexture uploads after frame 1.
    expect(prepareSpy).not.toHaveBeenCalled();
    expect(preparedTextures.size).toBe(2);

    // Context-loss recovery (device generation bump) re-primes both textures cleanly.
    generation = 2;
    cache.beginFrame(device);
    applySkinningUniformsCached(
      { jointCount: 140, matrices: movingPose, paletteKey } as SkinningPaletteBinding,
      material,
      shader,
      new Map<string, UniformValue>(),
      cache,
      device
    );
    expect(prepareSpy).toHaveBeenCalledTimes(2);
    expect(prepareSpy).toHaveBeenCalledWith(pair.current);
    expect(prepareSpy).toHaveBeenCalledWith(pair.previous);

    cache.release(paletteKey);
  });

  it("calls skinningPaletteCache.beginFrame() ONCE per Renderer.render frame across shadow + opaque + transparent passes", async () => {
    const renderer = await Renderer.create({ backend: "mock", width: 128, height: 128 });
    const beginSpy = vi.spyOn(SkinningPaletteTextureCache.prototype, "beginFrame");

    const geometry = makeSkinnedGeometry();
    const paletteKey = { actor: "multi-pass-actor" };
    type CachedSkinningPaletteBinding = SkinningPaletteBinding & { readonly paletteKey: object };
    const skinning: CachedSkinningPaletteBinding = {
      jointCount: 120,
      matrices: identityPalette(120, 0),
      paletteKey
    };
    const opaqueMat = new SkinnedLitMaterial({ name: "opaque-skinned", baseColor: [0.9, 0.7, 0.5, 1] });
    const transparentMat = new SkinnedLitMaterial({
      name: "transparent-skinned",
      baseColor: [0.3, 0.6, 0.9, 0.5],
      renderState: { blend: true, depthWrite: false }
    });
    const camera = new PerspectiveCamera({ fovYRadians: Math.PI / 4, aspect: 1, near: 0.1, far: 100 });
    camera.transform.setPosition(0, 1, 5);
    camera.lookAt([0, 0, 0]);
    camera.updateCameraMatrices();

    const items: RenderItem[] = [
      {
        label: "skinned-opaque",
        geometry,
        material: opaqueMat,
        modelMatrix: IDENTITY,
        castShadow: true,
        receiveShadow: true,
        skinning
      },
      {
        label: "skinned-transparent",
        geometry,
        material: transparentMat,
        modelMatrix: IDENTITY,
        renderOrder: 10,
        skinning
      }
    ];

    const sun = new DirectionalLight("sun");
    sun.transform.setPosition(2, 5, 1.5);
    sun.lookAt([0, 0, 0]);
    sun.castsShadow = true;
    sun.intensity = 2;

    const lights: readonly CollectedLight[] = [{
      kind: "directional",
      color: [1, 1, 1],
      intensity: 2,
      position: [2, 5, 1.5],
      direction: [-0.4, -1, -0.3],
      range: 0,
      spotAngle: 0,
      penumbra: 0,
      castsShadow: true,
      layerMask: 1,
      source: sun
    }];

    beginSpy.mockClear();
    renderer.render({ source: { renderItems: items, collectedLights: lights, shadow: { enabled: true, size: 256 } }, camera });
    expect(beginSpy).toHaveBeenCalledTimes(1);

    // Second frame with updated joint pose: still exactly 1 beginFrame() call.
    const nextSkinning: CachedSkinningPaletteBinding = {
      jointCount: 120,
      matrices: identityPalette(120, 0.5),
      paletteKey
    };
    const nextItems: RenderItem[] = items.map((item) => ({
      ...item,
      skinning: nextSkinning
    }));
    renderer.render({ source: { renderItems: nextItems, collectedLights: lights, shadow: { enabled: true, size: 256 } }, camera });
    expect(beginSpy).toHaveBeenCalledTimes(2);

    beginSpy.mockRestore();
    renderer.dispose();
  });
});
