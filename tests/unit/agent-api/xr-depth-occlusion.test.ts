import { describe, expect, it, vi } from "vitest";
import { createXRDepthOcclusion, readXRDepthMeters } from "../../../packages/engine/src/agent-api/xr/xrDepth";
import type { WebXRDepthSample } from "../../../packages/input/src/WebXRSessionController";

const identity = [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1];
const eye = { eye: "left", projectionMatrix: [1,0,0,0, 0,1,0,0, 0,0,-1.02,-1, 0,0,-0.202,0] } as const;
const cpu: WebXRDepthSample = {
  eye: "left", data: new Uint16Array([0, 1000, 0]).subarray(1, 2), width: 1, height: 1,
  transform: identity, rawValueToMeters: 0.001, dataFormat: "unsigned-short", texture: null, textureType: null, imageIndex: null
};

function recordingGL() {
  const values: Record<string, unknown> = {
    TEXTURE0: 20, getParameter: vi.fn((key: string) => key === "ACTIVE_TEXTURE" ? 22 : key === "COLOR_WRITEMASK" ? [true, false, false, true] : 1),
    isContextLost: vi.fn(() => false), isEnabled: vi.fn(() => true), getProgramParameter: vi.fn(() => true),
    getUniformLocation: vi.fn((_: unknown, name: string) => name)
  };
  return new Proxy(values, { get: (target, key: string) => target[key] ??= /^[A-Z]/.test(key) ? key : vi.fn(() => ({})) }) as unknown as WebGL2RenderingContext;
}

describe("XR per-eye depth prepass", () => {
  it("rejects missing, invalid and differently tracked samples", () => {
    const pass = createXRDepthOcclusion();
    for (const bad of [{ eye: "right" }, { data: null }, { transform: null }, { rawValueToMeters: NaN },
      { data: new Uint8Array(1) }, { data: null, texture: {}, textureType: "texture-array" }] as const) {
      expect(pass.forEye([{ ...cpu, ...bad }], eye)).toBeUndefined();
    }
  });

  it("transforms top-left view UVs and discards invalid data", () => {
    const flip = identity.slice();
    flip[0] = -1;
    flip[12] = 1;
    const sample = { ...cpu, transform: flip, dataFormat: "luminance-alpha", width: 2, data: new Uint8Array([0, 0, 232, 3]) } as const;
    expect(readXRDepthMeters(sample, 0.25, 0.5)).toBe(1);
    expect(readXRDepthMeters(sample, 0.75, 0.5)).toBeNull();
  });

  it("pools the upload across frames, updates calibration and restores device state", () => {
    const pass = createXRDepthOcclusion();
    const gl = recordingGL();
    pass.forEye([cpu], eye)!(gl, false);
    expect(gl.texImage2D).toHaveBeenCalledWith(gl.TEXTURE_2D, 0, gl.R32F, 1, 1, 0, gl.RED, gl.FLOAT, new Float32Array([1000]));
    pass.forEye([{ ...cpu, data: new Float32Array([1.25]), dataFormat: "float32", rawValueToMeters: 1 }], eye)!(gl, true);
    expect(gl.texSubImage2D).toHaveBeenCalledWith(gl.TEXTURE_2D, 0, 0, 0, 1, 1, gl.RED, gl.FLOAT, new Float32Array([1.25]));
    expect(gl.uniform1i).toHaveBeenCalledWith("reversed", 1);
    expect(gl.uniform1f).toHaveBeenCalledWith("scaleMeters", 1);
    expect(gl.uniform4f).toHaveBeenCalledWith("projectionZW", -1.02, -1, -0.202, 0);
    expect(gl.colorMask).toHaveBeenLastCalledWith(true, false, false, true);
    expect(gl.bindSampler).toHaveBeenLastCalledWith(2, 1);
    expect(gl.createTexture).toHaveBeenCalledTimes(1);
    expect(gl.drawArrays).toHaveBeenCalledTimes(2);
    pass.dispose();
    pass.dispose();
    expect(gl.deleteTexture).toHaveBeenCalledTimes(1);
    expect(gl.deleteProgram).toHaveBeenCalledTimes(1);
  });

  it.each(["unsigned-short", "float32", "luminance-alpha"] as const)("borrows %s array layers without deleting them even after a failed draw", dataFormat => {
    const pass = createXRDepthOcclusion();
    const gl = recordingGL();
    const texture = { native: true };
    const draw = pass.forEye([{ ...cpu, data: null, texture, dataFormat, textureType: "texture-array", imageIndex: 1 }], eye)!;
    vi.mocked(gl.drawArrays).mockImplementationOnce(() => { throw Error("lost"); });
    expect(() => draw(gl, false)).toThrow("lost");
    expect(gl.bindTexture).toHaveBeenCalledWith(gl.TEXTURE_2D_ARRAY, texture);
    expect(gl.uniform1i).toHaveBeenCalledWith("layer", 1);
    expect(gl.bindTexture).toHaveBeenLastCalledWith(gl.TEXTURE_2D_ARRAY, 1);
    pass.dispose();
    expect(gl.deleteTexture).not.toHaveBeenCalled();
  });
});

it("installs depth only on tracked eyes during synchronous render and releases the upload on depth loss", async () => {
  const { createAuraXRRuntime } = await import("../../../packages/engine/src/agent-api/xr/xrRuntime");
  const gl = recordingGL();
  const observed: boolean[] = [];
  let draw: ((gl: WebGL2RenderingContext, reversed: boolean) => void) | undefined;
  let tick!: (time: number, frame: import("../../../packages/input/src/WebXRSessionController").A3DXRFrameLike) => void;
  let hide!: () => void;
  const session = {
    visibilityState: "visible",
    addEventListener(name: string, listener: (event: object) => void) {
      if (name === "visibilitychange") hide = () => { session.visibilityState = "hidden"; listener({}); };
    },
    depthUsage: "cpu-optimized" as const, depthDataFormat: "unsigned-short" as const,
    requestReferenceSpace: async () => ({}), updateRenderState() {}, end: async () => {},
    requestAnimationFrame(callback: typeof tick) { tick = callback; return 1; }
  };
  const device = {
    setExternalFramebuffer() {}, setViewport() {},
    setXRDepthOcclusion(callback: typeof draw) { draw = callback; }
  };
  const runtime = createAuraXRRuntime({
    key: {}, getDevice: () => device, getGL: () => ({}), xr: { requestSession: async () => session },
    layerConstructor: class {
      framebuffer = {};
      framebufferWidth = 64;
      framebufferHeight = 64;
    },
    renderFrame() { observed.push(!!draw); draw?.(gl, false); }
  });
  const views = (["left", "right"] as const).map(side => ({ ...eye, eye: side, transform: { matrix: identity } }));
  try {
    const result = await runtime.enter("immersive-ar", { depthSensing: { usagePreference: ["cpu-optimized"], dataFormatPreference: ["unsigned-short"] } });
    expect(result.started).toBe(true);
    const tracked: import("../../../packages/input/src/WebXRSessionController").A3DXRFrameLike = {
      getViewerPose: () => ({ views }),
      getDepthInformation: view => view.eye === "left" ? {
        data: new Uint16Array([1000]), width: 1, height: 1, rawValueToMeters: 0.001, normDepthBufferFromNormView: { matrix: identity }
      } : null
    };
    tick(10, tracked);
    expect(draw).toBeUndefined();
    tick(20, { getViewerPose: () => ({ views }) });
    expect(observed).toEqual([true, false, false, false]);
    expect(gl.deleteTexture).toHaveBeenCalledTimes(1);
    expect(gl.drawArrays).toHaveBeenCalledTimes(1);
    tick(30, tracked);
    hide();
    expect(runtime.lastSample).toBeNull();
    expect(gl.deleteTexture).toHaveBeenCalledTimes(2);
  } finally {
    await runtime.exit();
  }
  expect(gl.deleteTexture).toHaveBeenCalledTimes(2);
});

it("drops the pooled upload on corrupt frames and when switching to native depth", () => {
  const pass = createXRDepthOcclusion();
  const gl = recordingGL();
  pass.forEye([cpu], eye)!(gl, false);
  const truncated = { ...cpu, width: 2 };
  expect(readXRDepthMeters(truncated, 0, 0)).toBeNull();
  expect(pass.forEye([truncated], eye)).toBeUndefined();
  expect(gl.deleteTexture).toHaveBeenCalledTimes(1);
  pass.forEye([cpu], eye)!(gl, false);
  const texture = { native: true };
  pass.forEye([{ ...cpu, data: null, texture }], eye)!(gl, true);
  expect(gl.deleteTexture).toHaveBeenCalledTimes(2);
  pass.dispose();
  expect(gl.deleteTexture).not.toHaveBeenCalledWith(texture);
});

it("decodes one-metre stereo occluders for near and far card interiors", () => {
  const width = 12, height = 8;
  for (const side of ["left", "right"] as const) {
    const transform = identity.slice();
    if (side === "right") { transform[0] = -1; transform[12] = 1; }
    const data = new Uint16Array(width * height);
    for (let i = 0; i < data.length; i++) if ((i % width < width / 2) === (side === "left")) data[i] = 1000;
    const sample = { ...cpu, eye: side, data, width, height, transform };
    for (let i = 0; i < data.length; i++) {
      const real = readXRDepthMeters(sample, (i % width + 0.5) / width, (Math.floor(i / width) + 0.5) / height);
      expect(0.5 < (real ?? Infinity)).toBe(true);
      expect(2 < (real ?? Infinity)).toBe(i % width >= width / 2);
    }
  }
});
