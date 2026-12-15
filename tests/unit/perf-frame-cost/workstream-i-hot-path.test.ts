/**
 * Workstream I hot-path verification (P1 / P2 / WP03 / Workstream H coordination).
 *
 * Verifies:
 * - P1: zero-IBL neutral-room probe skip, `prd02IblEnvironmentAvailable` zero-intensity gate,
 *   `hasActiveSpecularResponse` SPECULAR_AA omission when unlit by direct lights & specular IBL,
 *   and `WebGL2ContextLifecycle` skipping `STENCIL_BUFFER_BIT` clear on default canvas until dirtied.
 * - P2 / WP03: `ProgramCache` immutable-features WeakMap fast path, `packA3DEnvironmentUniforms`
 *   cache reuse, `writeNormalMatrixFromModel` scratch-buffer equivalence (including mirrored negative
 *   scale), `FrameUniforms.update()` direct UBO writes, and `WebGL2Device.counters()` bypassing
 *   `getDiagnostics()`.
 * - Workstream H coordination: `PortableShaderMaterial.graphLightingMode: "visibility-only"` support.
 */

import { describe, expect, it, vi } from "vitest";
import type { Mat4 } from "@aura3d/scene";
import { WebGL2ContextLifecycle } from "../../../packages/rendering/src/webgl2/ContextLifecycle";
import { packA3DEnvironmentUniforms } from "../../../packages/rendering/src/environment/EnvUniforms";
import {
  hasActiveSpecularResponse,
  normalMatrixFromModel,
  prd02IblEnvironmentAvailable,
  writeNormalMatrixFromModel
} from "../../../packages/rendering/src/ForwardPass";
import { markImmutableProgramFeatures, ProgramCache } from "../../../packages/rendering/src/program/ProgramCache";
import { FrameUniforms } from "../../../packages/rendering/src/resources/UniformBlock";
import { MockRenderDevice } from "../../../packages/rendering/src/RenderDevice";
import { ShaderLibrary } from "../../../packages/rendering/src/ShaderLibraryCore";
import { Texture } from "../../../packages/rendering/src/Texture";
import { WebGL2Device } from "../../../packages/rendering/src/WebGL2Device";
import { PortableShaderMaterial } from "../../../packages/rendering/src/PortableShaderMaterial";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { VertexBuffer } from "../../../packages/rendering/src/VertexBuffer";
import { VertexFormat } from "../../../packages/rendering/src/VertexFormat";
import { IndexBuffer } from "../../../packages/rendering/src/IndexBuffer";
import { Renderer } from "../../../packages/rendering/src/Renderer";
import { PerspectiveCamera } from "@aura3d/scene";
import type { EnvironmentProbe } from "../../../packages/rendering/src/contracts/environment";
import type { ProgramFeatures } from "../../../packages/rendering/src/contracts/program";
import "../../../packages/rendering/src/lanes/index";

describe("Workstream I P1/P2/WP03 hot-path invariants", () => {
  it("P1: prd02IblEnvironmentAvailable returns false when diffuse & specular intensities are both 0", () => {
    const specularCube = new Texture({ width: 16, height: 16, format: "rgba8", data: new Uint8Array(16 * 16 * 4) });
    const probe: EnvironmentProbe = {
      kind: "environment-probe",
      specularCube,
      sh9: new Float32Array(27),
      shTexture: null,
      background: null,
      mipCount: 1,
      faceSize: 64,
      source: "neutral",
      dispose() { specularCube.dispose(); }
    };

    expect(prd02IblEnvironmentAvailable({
      color: [0, 0, 0],
      intensity: 0,
      environmentProbe: probe,
      environmentMapIntensity: 0,
      environmentMapSpecularIntensity: 0
    })).toBe(false);

    expect(prd02IblEnvironmentAvailable({
      color: [0, 0, 0],
      intensity: 0,
      environmentProbe: probe,
      environmentMapIntensity: 0.5,
      environmentMapSpecularIntensity: 0
    })).toBe(true);

    expect(prd02IblEnvironmentAvailable({
      color: [0, 0, 0],
      intensity: 0,
      environmentProbe: probe,
      environmentMapIntensity: 0,
      environmentMapSpecularIntensity: 0.8
    })).toBe(true);

    // Legacy tests that attach a probe with both intensity fields omitted keep IBL enabled.
    expect(prd02IblEnvironmentAvailable({ color: [0, 0, 0], intensity: 0, environmentProbe: probe })).toBe(true);
    probe.specularCube.dispose();
  });

  it("P1: hasActiveSpecularResponse omits SPECULAR_AA when no direct lights or specular IBL are active", () => {
    const baseRecord: Pick<ProgramFeatures, "lighting" | "extensions" | "features"> = {
      lighting: "lit",
      extensions: [],
      features: {}
    };
    const zeroLights = { dir: 0, point: 0, spot: 0, rect: 0, clustered: false, hemisphere: false } as const;

    expect(hasActiveSpecularResponse(
      baseRecord,
      { lights: zeroLights, environment: "none" },
      { color: [0, 0, 0], intensity: 0, environmentMapIntensity: 0, environmentMapSpecularIntensity: 0 }
    )).toBe(false);

    expect(hasActiveSpecularResponse(
      baseRecord,
      { lights: { ...zeroLights, dir: 1 }, environment: "none" },
      { color: [0, 0, 0], intensity: 0, environmentMapIntensity: 0, environmentMapSpecularIntensity: 0 }
    )).toBe(true);

    expect(hasActiveSpecularResponse(
      baseRecord,
      { lights: zeroLights, environment: "pmrem-cube" },
      { color: [0, 0, 0], intensity: 0, environmentMapIntensity: 0, environmentMapSpecularIntensity: 0.5 }
    )).toBe(true);

    expect(hasActiveSpecularResponse(
      { ...baseRecord, lighting: "unlit" },
      { lights: { ...zeroLights, dir: 2 }, environment: "pmrem-cube" }
    )).toBe(false);
  });

  it("P1: WebGL2ContextLifecycle skips STENCIL_BUFFER_BIT clear on default canvas until stencil is dirtied", () => {
    const clearCalls: number[] = [];
    let clearStencilCalls = 0;
    const fakeGl = {
      COLOR_BUFFER_BIT: 0x4000,
      DEPTH_BUFFER_BIT: 0x0100,
      STENCIL_BUFFER_BIT: 0x0400,
      COLOR_ATTACHMENT0: 0x8ce0,
      DEPTH_STENCIL_ATTACHMENT: 0x821a,
      FRAMEBUFFER: 0x8d40,
      VIEWPORT: 0x0ba2,
      SCISSOR_TEST: 0x0c11,
      STENCIL_TEST: 0x0b90,
      BLEND: 0x0be2,
      DEPTH_TEST: 0x0b71,
      LEQUAL: 0x0203,
      CULL_FACE: 0x0b44,
      NO_ERROR: 0,
      bindFramebuffer: vi.fn(),
      viewport: vi.fn(),
      scissor: vi.fn(),
      disable: vi.fn(),
      enable: vi.fn(),
      depthFunc: vi.fn(),
      colorMask: vi.fn(),
      depthMask: vi.fn(),
      stencilMask: vi.fn(),
      clearColor: vi.fn(),
      clearDepth: vi.fn(),
      clearStencil: vi.fn(() => { clearStencilCalls += 1; }),
      clear: vi.fn((mask: number) => { clearCalls.push(mask); }),
      getError: vi.fn(() => 0),
      getContextAttributes: vi.fn(() => ({ stencil: true, depth: true, alpha: true })),
      isContextLost: vi.fn(() => false)
    };
    const host = {
      gl: fakeGl,
      canvas: { width: 320, height: 180 },
      activeRenderTarget: null,
      contextLost: false,
      disposed: false,
      externalContext: false,
      stateCache: {
        onInvalidate: vi.fn(),
        invalidate: vi.fn(),
        bindFramebuffer: vi.fn((_t: number, _fb: unknown, fn: () => void) => fn()),
        setEnabled: vi.fn((_c: number, _e: boolean, fn: () => void) => fn()),
        depthFunc: vi.fn((_m: number, fn: () => void) => fn()),
        colorMask: vi.fn((_r: boolean, _g: boolean, _b: boolean, _a: boolean, fn: () => void) => fn()),
        depthMask: vi.fn((_d: boolean, fn: () => void) => fn()),
        stencilMask: vi.fn((_m: number, fn: () => void) => fn()),
        viewport: vi.fn((_x: number, _y: number, _w: number, _h: number, fn: () => void) => fn()),
        scissor: vi.fn((_x: number, _y: number, _w: number, _h: number, fn: () => void) => fn())
      },
      resources: {
        activeFramebuffer: null,
        resetFrameState: vi.fn()
      },
      counters: { clearCalls: 0, drawCalls: 0, nativeEnvironmentBindings: 0, nativeShadowMapBindings: 0 }
    };
    const canvas = { width: 320, height: 180 };
    const lifecycle = new WebGL2ContextLifecycle(host as never, canvas as never);

    // Default clean canvas: clear must NOT include STENCIL_BUFFER_BIT and must not call clearStencil.
    lifecycle.beginFrame(320, 180);
    lifecycle.clear([0, 0, 0, 1], 1);
    expect(clearCalls).toHaveLength(1);
    expect(clearCalls[0]! & fakeGl.STENCIL_BUFFER_BIT).toBe(0);
    expect(clearStencilCalls).toBe(0);
    lifecycle.endFrame();

    // Once stencil is dirtied, the next frame clears stencil and resets the dirty flag.
    lifecycle.markStencilDirty();
    lifecycle.beginFrame(320, 180);
    lifecycle.clear([0, 0, 0, 1], 1);
    expect(clearCalls).toHaveLength(2);
    expect(clearCalls[1]! & fakeGl.STENCIL_BUFFER_BIT).toBe(fakeGl.STENCIL_BUFFER_BIT);
    expect(clearStencilCalls).toBe(1);
    lifecycle.endFrame();

    // Subsequent clean frame returns to skipping stencil clear.
    lifecycle.beginFrame(320, 180);
    lifecycle.clear([0, 0, 0, 1], 1);
    expect(clearCalls).toHaveLength(3);
    expect(clearCalls[2]! & fakeGl.STENCIL_BUFFER_BIT).toBe(0);
    lifecycle.endFrame();
  });

  it("WP03: packA3DEnvironmentUniforms caches packed uniform map for identical probe & scalars", () => {
    const cube = new Texture({ width: 4, height: 4, format: "rgba8", data: new Uint8Array(4 * 4 * 4) });
    const sh9 = new Float32Array(27);
    sh9[0] = 0.5;
    sh9[1] = 0.4;
    sh9[2] = 0.3;
    const probe: EnvironmentProbe = {
      kind: "environment-probe",
      specularCube: cube,
      sh9,
      shTexture: null,
      background: null,
      mipCount: 1,
      faceSize: 64,
      source: "neutral",
      dispose() { cube.dispose(); }
    };

    const first = packA3DEnvironmentUniforms({ probe, diffuseIntensity: 1, specularIntensity: 0.75, rotation: 0.2 });
    const second = packA3DEnvironmentUniforms({ probe, diffuseIntensity: 1, specularIntensity: 0.75, rotation: 0.2 });
    expect(second).toBe(first);

    // Mutating intensity invalidates and returns a fresh packed object.
    const third = packA3DEnvironmentUniforms({ probe, diffuseIntensity: 0.5, specularIntensity: 0.75, rotation: 0.2 });
    expect(third).not.toBe(first);
    expect(third.uniforms.get("u_envDiffuseIntensity")).toBe(0.5);

    cube.dispose();
  });

  it("WP03: writeNormalMatrixFromModel matches normalMatrixFromModel for positive and mirrored negative scales", () => {
    const positive: Mat4 = [
      2, 0.3, -0.1, 0,
      -0.2, 1.5, 0.4, 0,
      0.5, -0.6, 3.0, 0,
      10, -4, 7, 1
    ];
    const mirrored: Mat4 = [
      -2, 0.1, 0, 0,
      0, 1.5, 0.2, 0,
      0.3, 0, 0.8, 0,
      -5, 2, 1, 1
    ];
    const scratch = new Float32Array(16);

    for (const matrix of [positive, mirrored]) {
      const expected = normalMatrixFromModel(matrix);
      const actual = writeNormalMatrixFromModel(matrix, scratch);
      expect(actual).toBe(scratch);
      for (let i = 0; i < 16; i += 1) {
        expect(actual[i]).toBeCloseTo(expected[i]!, 5);
      }
    }
  });

  it("WP03: FrameUniforms.update writes directly into the backing UBO buffer and validates finiteness", () => {
    const device = new MockRenderDevice();
    const ubo = new FrameUniforms(device);
    ubo.viewport = { width: 640, height: 360 };
    const view = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -5, 1]);
    const proj = new Float32Array([1.5, 0, 0, 0, 0, 1.5, 0, 0, 0, 0, -1.02, -1, 0, 0, -0.2, 0]);
    const vp = new Float32Array([1.5, 0, 0, 0, 0, 1.5, 0, 0, 0, 0, -1.02, -1, 0, 0, 4.9, 5]);

    ubo.update({
      viewMatrix: view,
      projectionMatrix: proj,
      viewProjectionMatrix: vp,
      previousViewProjectionMatrix: null,
      projection: "perspective",
      position: [1, 2, 3],
      near: 0.1,
      far: 100
    }, 4.5, 1.25, 0);

    const data = ubo.block.data;
    // u_view (0..15), u_projection (16..31), u_viewProjection (32..47), u_prevViewProjection (48..63),
    // u_cameraPositionNear (64..67), u_resolutionFarTime (68..71), u_exposureFlags (72..75).
    expect(data[64]).toBeCloseTo(1, 5);
    expect(data[65]).toBeCloseTo(2, 5);
    expect(data[66]).toBeCloseTo(3, 5);
    expect(data[67]).toBeCloseTo(0.1, 5);
    expect(data[68]).toBeCloseTo(640, 5);
    expect(data[69]).toBeCloseTo(360, 5);
    expect(data[70]).toBeCloseTo(100, 5);
    expect(data[71]).toBeCloseTo(4.5, 5);
    expect(data[72]).toBeCloseTo(1.25, 5);
    expect(data[73]).toBeCloseTo(0, 5);

    expect(() => ubo.update({
      viewMatrix: view,
      projectionMatrix: proj,
      viewProjectionMatrix: vp,
      previousViewProjectionMatrix: null,
      projection: "perspective",
      position: [Number.NaN, 0, 0],
      near: 0.1,
      far: 10
    }, 0, 1, 0)).toThrow();

    ubo.dispose();
    device.dispose();
  });

  it("P2: ProgramCache WeakMap fast path returns the same entry for markImmutableProgramFeatures", () => {
    const device = new MockRenderDevice();
    const cache = new ProgramCache(device);
    const features = markImmutableProgramFeatures({
      pass: "forward",
      target: "glsl300es",
      lighting: "lit",
      maps: {},
      extensions: [],
      alphaMode: "opaque",
      doubleSided: false,
      vertexColors: false,
      flatShading: false,
      lights: { dir: 1, point: 0, spot: 0, rect: 0, clustered: false, hemisphere: false },
      shadows: { cascades: 0, pcfTaps: 1, localShadows: 0, contact: false },
      environment: "none",
      fog: "none",
      diffuseModel: "burley",
      specularAntialiasing: false,
      backgroundCoverage: false,
      features: {}
    });

    const first = cache.acquire(features);
    const second = cache.acquire(features);
    expect(second).toBe(first);
    cache.dispose();
    device.dispose();
  });

  it("P2: WebGL2Device.counters() reads live counters directly without calling getDiagnostics()", () => {
    const proto = WebGL2Device.prototype;
    const getDiagnostics = vi.fn(() => { throw new Error("getDiagnostics should not be called by counters()"); });
    const fakeInstance = Object.create(proto) as {
      host: unknown;
      buffers: Set<{ disposed: boolean }>;
      retiringBuffers: Set<{ disposed: boolean }>;
      renderTargets: Set<{ disposed: boolean; colorTexture: Texture }>;
      getDiagnostics: () => unknown;
    };
    fakeInstance.getDiagnostics = getDiagnostics;
    fakeInstance.buffers = new Set([{ disposed: false }, { disposed: false }, { disposed: true }]);
    fakeInstance.retiringBuffers = new Set();
    fakeInstance.renderTargets = new Set();
    const tex = new Texture({ width: 4, height: 4, format: "rgba8", data: new Uint8Array(64) });
    fakeInstance.host = {
      counters: {
        drawCalls: 12,
        readbacks: 0,
        programCompiles: 2
      },
      textureRegistry: {
        releaseDisposedTextureHandles: vi.fn(),
        textures: new Map([[tex, {}]])
      },
      drawBinder: {
        vertexArrayCache: new Map([["a", {}], ["b", {}], ["c", {}]])
      }
    };

    const counters = proto.counters.call(fakeInstance as unknown as WebGL2Device);
    expect(getDiagnostics).not.toHaveBeenCalled();
    expect(counters).toMatchObject({
      drawCalls: 12,
      bufferCreates: 2,
      textureUploads: 1,
      readbacks: 0,
      renderTargetsCreated: 0,
      programCompiles: 2,
      liveBuffers: 2,
      liveVertexArrays: 3
    });
    tex.dispose();
  });

  it("Workstream H coordination: PortableShaderMaterial accepts graphLightingMode 'visibility-only'", async () => {
    const shaderLibrary = new ShaderLibrary();
    const renderer = await Renderer.create({ backend: "mock", width: 64, height: 64, shaderLibrary });
    const format = new VertexFormat([
      { semantic: "position", components: 3, type: "float32", offset: 0 },
      { semantic: "normal", components: 3, type: "float32", offset: 12 }
    ]);
    const verts = new Float32Array([0, 0, 0, 0, 1, 0, 1, 0, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]);
    const vertexBuffer = new VertexBuffer(format, 3);
    vertexBuffer.writeBytes(0, verts);
    const geometry = new Geometry(vertexBuffer, new IndexBuffer(new Uint16Array([0, 1, 2])));
    const mat = new PortableShaderMaterial({
      name: "portable-vis-only",
      shaderLibrary,
      sources: {
        glsl: {
          vertex: `#version 300 es
precision highp float;
in vec3 a_position;
uniform mat4 u_modelViewProjection;
void main() { gl_Position = u_modelViewProjection * vec4(a_position, 1.0); }`,
          fragment: `#version 300 es
precision highp float;
out vec4 fragColor;
void main() { fragColor = vec4(1.0, 0.5, 0.2, 1.0); }`
        },
        wgsl: {
          raw: true,
          vertex: `struct Uniforms { u_modelViewProjection: mat4x4<f32> };
@group(0) @binding(0) var<uniform> uniforms: Uniforms;
@vertex fn main(@location(0) a_position: vec3<f32>) -> @builtin(position) vec4<f32> {
  return uniforms.u_modelViewProjection * vec4<f32>(a_position, 1.0);
}`,
          fragment: `@fragment fn main() -> @location(0) vec4<f32> { return vec4<f32>(1.0, 0.5, 0.2, 1.0); }`
        }
      }
    });
    // Simulate Workstream H's 6.0-compatible `graphLightingMode` field with `graphLightingModel` undefined.
    Object.defineProperty(mat, "graphLightingMode", { value: "visibility-only", configurable: true });
    const graphLightingVariant = vi.fn((baseKey: string) => baseKey);
    mat.graphLightingVariant = graphLightingVariant;
    const camera = new PerspectiveCamera({ fovYRadians: Math.PI / 4, aspect: 1, near: 0.1, far: 50 });
    camera.transform.setPosition(0, 0, 4);
    camera.lookAt([0, 0, 0]);
    camera.updateCameraMatrices();

    expect(() => renderer.render({
      camera,
      source: {
        renderItems: [{
          label: "vis-only-item",
          geometry,
          material: mat,
          modelMatrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
        }]
      }
    })).not.toThrow();
    expect(graphLightingVariant).toHaveBeenCalledWith(mat.shaderKey, 0, 0);

    renderer.dispose();
  });
});
