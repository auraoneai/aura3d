import { describe, expect, it, vi } from "vitest";
import { cachedUniformLocation } from "../../../packages/rendering/src/webgl2/UniformLocationCache";
import { WebGL2TextureRegistry } from "../../../packages/rendering/src/webgl2/TextureUpload";
import { WebGL2StateCache } from "../../../packages/rendering/src/WebGL2StateCache";
import { WebGL2SamplerRegistry } from "../../../packages/rendering/src/webgl2/Samplers";
import { Texture } from "../../../packages/rendering/src/Texture";
import { trackStockFeature } from "../../../packages/rendering/src/materials/stockRecord";
import { stockFeatureVerifier } from "../../../packages/rendering/src/program/FeatureSelect";
import { makeShaderFeatureReplayGuard } from "../../../packages/rendering/src/program/ShaderFeatureReplayGuard";
import { isReplaySafePrd04Lobe, PRD04_MATERIAL_LOBES } from "../../../packages/rendering/src/materials/lobes";
import { DEFAULT_FORWARD_SHADOW_FILTER_KERNEL, packForwardShadowPcfSamples } from "../../../packages/rendering/src/forward/Lighting";
import { WebGL2DrawCallBinder } from "../../../packages/rendering/src/webgl2/MultiDraw";
import type { ShaderFeature } from "../../../packages/rendering/src/contracts/program";

describe("B1 WebGL2 CPU hot-path optimizations", () => {
  describe("UniformLocationCache", () => {
    it("caches active and null uniform locations per (gl, program) without repeating GL queries", () => {
      const locA = { id: "a" } as unknown as WebGLUniformLocation;
      const gl1 = {
        getUniformLocation: vi.fn((_p: WebGLProgram, name: string) => (name === "u_active" ? locA : null))
      } as unknown as WebGL2RenderingContext;
      const gl2 = {
        getUniformLocation: vi.fn((_p: WebGLProgram, name: string) => (name === "u_active" ? ({ id: "b" } as unknown as WebGLUniformLocation) : null))
      } as unknown as WebGL2RenderingContext;
      const prog1 = {} as WebGLProgram;
      const prog2 = {} as WebGLProgram;

      expect(cachedUniformLocation(gl1, prog1, "u_active")).toBe(locA);
      expect(cachedUniformLocation(gl1, prog1, "u_active")).toBe(locA);
      expect(cachedUniformLocation(gl1, prog1, "u_inactive")).toBeNull();
      expect(cachedUniformLocation(gl1, prog1, "u_inactive")).toBeNull();
      expect(gl1.getUniformLocation).toHaveBeenCalledTimes(2);

      // Separate program and separate GL context stay isolated.
      expect(cachedUniformLocation(gl1, prog2, "u_active")).toBe(locA);
      expect(gl1.getUniformLocation).toHaveBeenCalledTimes(3);
      expect(cachedUniformLocation(gl2, prog1, "u_active")).not.toBe(locA);
      expect(gl2.getUniformLocation).toHaveBeenCalledTimes(1);
    });
  });

  describe("WebGL2TextureRegistry steady-frame dynamic data upload fast path", () => {
    function makeMockTextureHost(errorCheckMode: "off" | "sampled" | "strict") {
      const state = new Map<number, unknown>([
        [0x9240, 0], // UNPACK_FLIP_Y_WEBGL
        [0x9241, 0], // UNPACK_PREMULTIPLY_ALPHA_WEBGL
        [0x9243, 0x9244], // UNPACK_COLORSPACE_CONVERSION_WEBGL = BROWSER_DEFAULT_WEBGL
        [0x0cf5, 4], // UNPACK_ALIGNMENT
        [0x0cf2, 0], // UNPACK_ROW_LENGTH
        [0x806e, 0], // UNPACK_IMAGE_HEIGHT
        [0x0cf4, 0], // UNPACK_SKIP_PIXELS
        [0x0cf3, 0], // UNPACK_SKIP_ROWS
        [0x806d, 0], // UNPACK_SKIP_IMAGES
        [0x88ef, null] // PIXEL_UNPACK_BUFFER_BINDING
      ]);
      const calls: Record<string, number> = {};
      const bump = (name: string) => { calls[name] = (calls[name] ?? 0) + 1; };
      const gl = {
        TEXTURE_2D: 0x0de1,
        TEXTURE0: 0x84c0,
        RGBA: 0x1908,
        RGBA32F: 0x8814,
        FLOAT: 0x1406,
        NEAREST: 0x2600,
        CLAMP_TO_EDGE: 0x812f,
        TEXTURE_BASE_LEVEL: 0x813c,
        TEXTURE_MAX_LEVEL: 0x813d,
        TEXTURE_MIN_FILTER: 0x2801,
        TEXTURE_MAG_FILTER: 0x2800,
        TEXTURE_WRAP_S: 0x2802,
        TEXTURE_WRAP_T: 0x2803,
        UNPACK_FLIP_Y_WEBGL: 0x9240,
        UNPACK_PREMULTIPLY_ALPHA_WEBGL: 0x9241,
        UNPACK_COLORSPACE_CONVERSION_WEBGL: 0x9243,
        BROWSER_DEFAULT_WEBGL: 0x9244,
        NONE: 0,
        UNPACK_ALIGNMENT: 0x0cf5,
        UNPACK_ROW_LENGTH: 0x0cf2,
        UNPACK_IMAGE_HEIGHT: 0x806e,
        UNPACK_SKIP_PIXELS: 0x0cf4,
        UNPACK_SKIP_ROWS: 0x0cf3,
        UNPACK_SKIP_IMAGES: 0x806d,
        PIXEL_UNPACK_BUFFER: 0x88ec,
        PIXEL_UNPACK_BUFFER_BINDING: 0x88ef,
        MAX_TEXTURE_SIZE: 0x0d33,
        NO_ERROR: 0,
        getParameter: vi.fn((key: number) => {
          bump("getParameter");
          if (key === 0x0d33) return 4096;
          return state.has(key) ? state.get(key) : 0;
        }),
        pixelStorei: vi.fn((key: number, val: number) => { bump("pixelStorei"); state.set(key, val); }),
        bindBuffer: vi.fn((_t: number, buf: unknown) => { bump("bindBuffer"); state.set(0x88ef, buf); }),
        activeTexture: vi.fn(() => bump("activeTexture")),
        bindTexture: vi.fn(() => bump("bindTexture")),
        bindSampler: vi.fn(() => bump("bindSampler")),
        createTexture: vi.fn(() => { bump("createTexture"); return {}; }),
        deleteTexture: vi.fn(() => bump("deleteTexture")),
        texImage2D: vi.fn(() => bump("texImage2D")),
        texSubImage2D: vi.fn(() => bump("texSubImage2D")),
        texParameteri: vi.fn(() => bump("texParameteri")),
        getError: vi.fn(() => { bump("getError"); return 0; }),
        getExtension: vi.fn(() => ({})),
        isContextLost: vi.fn(() => false)
      } as unknown as WebGL2RenderingContext;

      const stateCache = new WebGL2StateCache({ label: "test" });
      const invalidateSpy = vi.spyOn(stateCache, "invalidate");
      const host: Record<string, unknown> = {
        gl,
        stateCache,
        errorCheckMode,
        maxTextureSize: 4096,
        counters: { textureCreateCount: 0, textureUploadCount: 0 },
        lifecycle: {
          frameActive: true,
          assertAlive: () => {},
          isDeviceLost: () => false,
          readError: () => {
            const err = gl.getError();
            return err === 0 ? null : `GL_${err}`;
          }
        },
        device: { kind: "webgl2" }
      };
      host.samplers = new WebGL2SamplerRegistry(host as never);
      const registry = new WebGL2TextureRegistry(host as never);
      host.textures = registry;
      return { gl, state, calls, stateCache, invalidateSpy, registry };
    }

    it("skips getParameter, pixelStorei, getError, and stateCache.invalidate on steady-frame RGBA32F skinning palette updates", () => {
      const { calls, stateCache, invalidateSpy, registry } = makeMockTextureHost("sampled");
      const data = new Float32Array(4 * 2 * 4);
      const tex = new Texture({ width: 4, height: 2, format: "rgba32f", data, flipY: false, generateMipmaps: false, label: "skin-palette" });

      // Frame 1: initial creation
      registry.getTextureHandle(tex, 0);
      // Frame 2: first dynamic revision verifies clean unpack state + upload error once
      tex.update(new Float32Array(data.length).fill(1));
      registry.getTextureHandle(tex, 0);

      // Simulate LegacyPost calling stateCache.invalidate() at end of frame (does not touch pixelStorei)
      stateCache.invalidate();
      invalidateSpy.mockClear();
      for (const k of Object.keys(calls)) delete calls[k];

      // Frame 3: steady-frame dynamic revision update
      tex.update(new Float32Array(data.length).fill(2));
      registry.getTextureHandle(tex, 0);

      expect(calls.texSubImage2D).toBe(1);
      expect(calls.getParameter ?? 0).toBe(0);
      expect(calls.pixelStorei ?? 0).toBe(0);
      expect(calls.bindBuffer ?? 0).toBe(0);
      expect(calls.getError ?? 0).toBe(0);
      expect(invalidateSpy).not.toHaveBeenCalled();

      // Context loss resets clean unpack state so the restored context re-verifies
      registry.invalidateTextureHandles();
      for (const k of Object.keys(calls)) delete calls[k];
      tex.update(new Float32Array(data.length).fill(3));
      registry.getTextureHandle(tex, 0);
      expect(calls.texImage2D).toBe(1);
      expect(calls.getParameter).toBeGreaterThan(0);
    });

    it("retains full unpack verification and getError checks in strict mode and restores non-default alignment", () => {
      const { gl, state, calls, registry } = makeMockTextureHost("strict");
      const data = new Float32Array(4 * 2 * 4);
      const tex = new Texture({ width: 4, height: 2, format: "rgba32f", data, flipY: false, generateMipmaps: false, label: "skin-strict" });
      registry.getTextureHandle(tex, 0);
      tex.update(new Float32Array(data.length).fill(1));
      registry.getTextureHandle(tex, 0);

      // Dirty UNPACK_ALIGNMENT before frame 3
      state.set(gl.UNPACK_ALIGNMENT, 1);
      for (const k of Object.keys(calls)) delete calls[k];
      tex.update(new Float32Array(data.length).fill(2));
      registry.getTextureHandle(tex, 0);

      expect(calls.texSubImage2D).toBe(1);
      expect(calls.getParameter).toBeGreaterThan(0);
      expect(calls.getError).toBeGreaterThan(0);
      expect(state.get(gl.UNPACK_ALIGNMENT)).toBe(1);
    });
  });

  describe("Stock record replay guards & PCF sample packing memo", () => {
    it("authenticates unmodified stock features/lobes and immediately rejects mutations or prototype pollution", () => {
      const feature: ShaderFeature = trackStockFeature({
        id: "test.b1",
        flag: "A3D_QR_LIGHTING",
        owner: "prd04",
        chunks: ["a3d_test"],
        hooks: ["fragment:pars"],
        select: () => true,
        defines: () => ({ A3D_TEST: true })
      });
      const verifyStock = stockFeatureVerifier([feature]);
      const verifyReplay = makeShaderFeatureReplayGuard([feature]);
      expect(verifyStock(feature)).toBe(true);
      expect(verifyReplay(feature)).toBe(true);

      // Absent optional field added on Object.prototype must fail stockFeatureVerifier
      Object.defineProperty(Object.prototype, "bindUniforms", { value: () => {}, configurable: true, writable: true });
      try {
        expect(verifyStock(feature)).toBe(false);
      } finally {
        delete (Object.prototype as Record<string, unknown>).bindUniforms;
      }
      expect(verifyStock(feature)).toBe(true);

      // Direct mutation permanently disables unchangedStockRecord fast path and fails both guards
      (feature as unknown as { select: unknown }).select = () => false;
      expect(verifyStock(feature)).toBe(false);
      expect(verifyReplay(feature)).toBe(false);

      // Built-in PRD-04 lobes authenticate on the unchangedStockRecord fast path
      for (const lobe of PRD04_MATERIAL_LOBES) {
        expect(isReplaySafePrd04Lobe(lobe)).toBe(true);
      }
    });

    it("memoizes packForwardShadowPcfSamples per immutable ShadowFilterKernel", () => {
      const a = packForwardShadowPcfSamples(DEFAULT_FORWARD_SHADOW_FILTER_KERNEL, "draw-1");
      const b = packForwardShadowPcfSamples(DEFAULT_FORWARD_SHADOW_FILTER_KERNEL, "draw-2");
      expect(a).toBe(b);
      expect(a).toBeInstanceOf(Float32Array);
    });
  });

  describe("WebGL2DrawCallBinder Float32Array upload normalization & zero-closure state cache", () => {
    it("uploads Float32Array views to gl.uniformMatrix4fv even when caller passes a plain JS number array", () => {
      const uniformMatrix4fv = vi.fn();
      const stateCache = new WebGL2StateCache({ label: "test" });
      const gl = {
        getUniformLocation: () => ({}),
        uniformMatrix4fv
      } as unknown as WebGL2RenderingContext;
      const binder = new WebGL2DrawCallBinder({
        counters: { uniformLocationLookupCount: 0, inactiveUniformBindCount: 0 },
        stateCache,
        gl
      } as never);
      const shader = {
        handle: {},
        reflection: {
          uniforms: new Set(["u_model"]),
          uniformDetails: new Map([["u_model", { type: "mat4" }]])
        }
      };
      const plainMat = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 3, 4, 5, 1];
      binder.uploadUniforms(shader as never, new Map([["u_model", plainMat]]));
      expect(uniformMatrix4fv).toHaveBeenCalledTimes(1);
      expect(uniformMatrix4fv.mock.calls[0]![2]).toBeInstanceOf(Float32Array);
      expect(Array.from(uniformMatrix4fv.mock.calls[0]![2] as Float32Array)).toEqual(plainMat);
    });
  });
});
