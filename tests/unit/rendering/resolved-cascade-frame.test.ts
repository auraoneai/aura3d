import { ForwardPass } from "../../../packages/rendering/src/ForwardPass";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { PBRMaterial } from "../../../packages/rendering/src/PBRMaterial";
import { MockRenderDevice } from "../../../packages/rendering/src/RenderDevice";
import { Texture } from "../../../packages/rendering/src/Texture";
import { TextureBinding } from "../../../packages/rendering/src/TextureBinding";
import { collectLight } from "../../../packages/rendering/src/LightCollector";
import { createTrustedQrFlags } from "../../../packages/rendering/src/contracts/core";
import { setRendererQrFlags } from "../../../packages/rendering/src/renderer/FrameGraph";
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { DirectionalLight, PerspectiveCamera } from "@aura3d/scene";
import { fitDirectionalCascades } from "../../../packages/rendering/src/shadows/DirectionalCascadeFitter";
import { cascadeSnapshot } from "../../../packages/rendering/src/shadows/Prd02ShadowDiagnostics";
import { helpers } from "../../../packages/engine/src/agent-api/nodes/helpers";
import { cascadeGlyph } from "../../../packages/engine/src/agent-api/nodes/cascadeGlyph";
import { tslLighting } from "../../../packages/engine/src/agent-api/nodes/tsl/lighting";
import { unusedCascadeIndices } from "../../../packages/rendering/src/shadows/CascadeUse";
import { generateProgramImpl } from "../../../packages/rendering/src/program/ProgramGenerator";
import { normalizeProgramFeatures } from "../../../packages/rendering/src/program/ProgramFeatures";
import "../../../packages/rendering/src/lanes/prd01";
import "../../../packages/rendering/src/lanes/prd02";

describe("resolved directional shadow frames", () => {
  it("retains an immutable split snapshot with fitted boxes and overlapping bands over a camera orbit", () => {
    for (const yaw of [0, 0.4, 1.8, 3]) {
      const camera = new PerspectiveCamera({ fovYRadians: 1, aspect: 1.5, near: 0.5, far: 100 });
      camera.transform.setRotation(0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2));
      camera.transform.setPosition(Math.sin(yaw) * 8, 2, Math.cos(yaw) * 8);
      camera.updateCameraMatrices();
      const fits = fitDirectionalCascades({ camera, lightDirection: [0.2, -1, 0.5], casters: [], mapSize: 1024,
        cascadeCount: 4, blend: 0.15, maxDistance: 70 });
      const frame = cascadeSnapshot(fits)!;
      expect(Object.isFrozen(frame.fits[0]!.drawViewProjection)).toBe(true);
      fits[0]!.drawViewProjection.fill(0);
      const glyph = cascadeGlyph(frame);
      expect(glyph.positions.length).toBe((4 * 29 + 3 * 12) * 2);
      let offset = 0;
      for (const [i, fit] of frame.fits.entries()) {
        expect(fit.atlas).toEqual([0, 0, 1, 1]);
        const m = fit.drawViewProjection;
        const project = ([x, y, z]: readonly number[], row: number) =>
          x! * m[row]! + y! * m[row + 4]! + z! * m[row + 8]! + m[row + 12]!;
        for (let p = 0; p < 48; p++) for (let row = 0; row < 3; row++) {
          const coordinate = Math.abs(project(glyph.positions[offset + p]!, row));
          expect(coordinate).toBeLessThanOrEqual(1 + 2 / 1024);
          if (p < 24) expect(coordinate).toBeGreaterThan(1 - 2 / 1024);
        }
        if (i < 3) expect(fit.blendStart).toBeCloseTo(fit.splitFar - (fit.splitFar - fit.splitNear) * 0.15);
        offset += (i < 3 ? 41 : 29) * 2;
      }
    }
    expect(cascadeSnapshot([])).toBeUndefined();
    expect(cascadeGlyph().positions).toEqual([]);
  });

  it("follows only the mounted lighting frame and clears the line node on disposal", () => {
    const camera = new PerspectiveCamera({ fovYRadians: 1, aspect: 1, near: 0.1, far: 50 });
    camera.updateCameraMatrices();
    const fits = fitDirectionalCascades({ camera, lightDirection: [1, -1, 0], casters: [], mapSize: 512,
      cascadeCount: 2, blend: 0.2 });
    let frame: ReturnType<typeof cascadeSnapshot>;
    let mounted: { visible: boolean; positions: unknown[]; runtime: { tags: string[] } } | undefined;
    let refresh: (() => void) | undefined;
    const app = {
      lighting: { diagnostics: () => ({ shadows: [{ light: "sun", cascadeFrame: frame }] }) },
      onFrame(callback: () => void) { refresh = callback; return () => { refresh = undefined; }; },
      nodes: {
        has: () => !!mounted,
        get: () => mounted ? { tags: mounted.runtime.tags } : undefined,
        add(value: typeof mounted) { mounted = value; return this.get(); },
        remove() { mounted = undefined; }
      }
    };
    const helper = helpers.cascades(app as never);
    expect(mounted?.positions).toHaveLength(0);
    frame = cascadeSnapshot(fits);
    refresh!();
    expect(mounted?.positions.length).toBeGreaterThan(0);
    helper.setVisible(false);
    expect(mounted?.visible).toBe(false);
    helper.dispose();
    expect(refresh).toBeUndefined();
    expect(mounted).toBeUndefined();
  });

  it("keeps both maps if even part of a receiver enters the transition", () => {
    const fits = [10, 20, 30].map((splitFar, index) => ({ index, splitNear: splitFar - 10, splitFar, blendStart: splitFar - 1 }));
    const receiver = { geometry: { bounds: { min: [-1, -1, -9.5], max: [1, 1, -7] } } };
    expect(unusedCascadeIndices(fits, [receiver as never], { eye: [0, 0, 0] })).toEqual(new Set([2]));
  });

  it("uses the same typed shader input as direct lighting and rejects invalid slots", () => {
    expect(tslLighting.cascadeVisibility(3).data).toEqual(tslLighting.sceneLight(3).visibility.data);
    expect(tslLighting.cascadeVisibility().type).toBe("float");
    expect(() => tslLighting.cascadeVisibility(-1)).toThrow();
  });

  it("binds every generated receiver map, light transform and transition before drawing", () => {
    const device = new MockRenderDevice();
    setRendererQrFlags(createTrustedQrFlags({ A3D_QR_CORE: true, A3D_QR_CORE_GENERATOR: true }), device);
    const light = new DirectionalLight("test-sun");
    light.castsShadow = true;
    const identity = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    const cascades = [1, 2, 3, 4].map((n, index) => {
      const texture = new Texture({ width: 2, height: 2, data: new Uint8Array(16) });
      const lightMatrix = identity.slice();
      lightMatrix[12] = n;
      const shadowMap = { texture: new TextureBinding({ name: "u_shadowMapTexture", texture }), lightMatrix, normalBias: n / 8 };
      return { index, near: index * 10, far: n * 10, blendStart: n * 10 - 1, shadowMap };
    });
    const geometry = Geometry.litCube(1);
    const material = new PBRMaterial({ name: "csm" });
    try {
      device.beginFrame(4, 4);
      new ForwardPass({ items: [{ geometry, material, modelMatrix: identity, label: "csm" }],
        cameraViewMatrix: identity, lights: [collectLight(light)], shadowMap: { ...cascades[0]!.shadowMap, cascades }
      }).execute({ device, width: 4, height: 4 });
      const uniforms = device.drawCommands[0]!.uniforms!;
      expect(uniforms.get("u_csmStart")).toEqual(new Float32Array([9, 19, 29, 39]));
      expect(uniforms.get("u_csmNormal")).toEqual(new Float32Array([0.125, 0.25, 0.375, 0.5]));
      for (const { index, shadowMap } of cascades) {
        expect(uniforms.get(index ? `u_csmMap${index}` : "u_shadowMapTexture")).toBe(shadowMap.texture);
        expect((uniforms.get("u_csmMatrices") as Float32Array)[index * 16 + 12]).toBe(index + 1);
      }
      device.endFrame();
    } finally {
      for (const split of cascades) split.shadowMap.texture.texture?.dispose();
      geometry.dispose();
      material.dispose();
      device.dispose();
    }
  });

  it.each(["glsl300es", "wgsl"] as const)("generates four-map fragment selection and crossfade on %s", target => {
    for (const pcss of [true, false]) {
      const spec = normalizeProgramFeatures({
        target, lighting: "lit", features: pcss ? { "a3d.shadowContactHardening": true } : {},
        lights: { clustered: false, dir: 1, hemisphere: false, point: 0, rect: 0, spot: 0 },
        shadows: { cascades: 4, contact: false, localShadows: 0, pcfTaps: 4 }
      });
      const { fragment } = generateProgramImpl(spec, { flags: { values: {}, on: () => true } });
      if (target === "glsl300es") {
        const result = spawnSync("glslangValidator", ["--stdin", "-S", "frag"], { input: fragment, encoding: "utf8" });
        if (!result.error) expect(result.status, result.stdout + result.stderr).toBe(0);
      }
      expect(fragment).toContain("a3dCascadeIndex");
      expect(fragment).toContain("a3dCascadeWeight");
      expect(fragment).toContain("u_csmMap3");
      expect(fragment).toContain("a3dCascadeSample(");
      if (pcss) expect(fragment).toContain(target === "wgsl" ? "generatedForwardShadowPcss" : "a3dForwardLightShadowPcss");
      expect(fragment).not.toContain("textureSampleLevel(u_shadowMapTextureTexture, u_shadowMapTextureSampler, vec2f(uv.x + offset.x");
    }
  });
});
