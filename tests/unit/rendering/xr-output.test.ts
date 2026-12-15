import { expect, it, vi } from "vitest";
import { WebGPUDevice, type WebGPUDeviceLike } from "../../../packages/rendering/src/WebGPUDevice";
import { ShaderLibrary, DEFAULT_UNLIT_SHADER_NAME, registerLeanUnlitShader } from "../../../packages/rendering/src/ShaderLibraryCore";
import { VertexFormat } from "../../../packages/rendering/src/VertexFormat";
import { fakeWebGL } from "./static-unlit-fake-webgl";

it("submits one unlit draw using the eye-index shader, then restores ordinary GL", () => {
  const { device, nativeDraws } = fakeWebGL();
  const library = new ShaderLibrary();
  registerLeanUnlitShader(library);
  const shader = device.createShaderProgram(library.compileSource(DEFAULT_UNLIT_SHADER_NAME));
  const matrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const vertexBuffer = device.createBuffer("vertex", 36, new Float32Array(9));
  const draw = () => device.draw({
    shader, topology: "triangles", vertexBuffer, vertexFormat: VertexFormat.P3, vertexCount: 3,
    uniforms: new Map<string, number | number[]>([
      ["u_modelViewProjection", matrix], ["u_baseColor", [1, 1, 1, 1]], ["u_pointSize", 1],
      ["u_alphaCutoff", 0], ["u_roundPoints", 0], ["u_instanceCount", 0], ["u_instanceAttributeMode", 0]
    ])
  });
  device.beginFrame(128, 128);
  expect(device.withXRMultiview(matrix, draw)).toBe(true);
  expect(nativeDraws).toHaveLength(1);
  expect(nativeDraws[0]?.program?.shaders[0]?.source).toContain("gl_ViewID_OVR");
  draw();
  expect(nativeDraws[1]?.program?.shaders[0]?.source).not.toContain("gl_ViewID_OVR");
  device.endFrame();
  device.dispose();
});

it("WebGPU borrows a single frame view, restores canvas on failure and rejects nesting", async () => {
  const native = {
    createBuffer: () => ({ destroy() {} }), queue: { writeBuffer() {}, submit() {} },
    createTexture: () => ({ createView: () => ({}), destroy() {} })
  } as unknown as WebGPUDeviceLike;
  const canvasView = {};
  const context = { configure() {}, getCurrentTexture: () => ({ createView: () => canvasView }) };
  const device = await WebGPUDevice.create({
    adapter: { requestDevice: async () => native },
    canvas: { getContext: () => context } as unknown as HTMLCanvasElement
  });
  const eye = { destroy: vi.fn() };
  expect(() => device.withXRView(eye, 40, 30, () => {
    expect(() => device.withXRView({}, 1, 1, vi.fn())).toThrow("overlapping");
    device.beginFrame(10, 10);
    expect(device.getNativeRenderSurface()).toMatchObject({ width: 40, height: 30, view: eye });
    throw new Error("eye interrupted");
  })).toThrow("eye interrupted");
  expect(device.captureState().get("frameActive")).toBe(false);
  expect(() => device.withXRView(eye, Infinity, 30, vi.fn())).toThrow("Invalid");
  device.withXRView(eye, 40, 30, () => {
    device.beginFrame(10, 10);
    device.endFrame();
  });
  device.beginFrame(10, 10);
  expect(device.getNativeRenderSurface().view).toBe(canvasView);
  device.endFrame();
  device.dispose();
  expect(eye.destroy).not.toHaveBeenCalled();
});
