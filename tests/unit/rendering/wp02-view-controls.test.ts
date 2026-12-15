import { describe, expect, it, vi } from "vitest";
import { Renderer, type RendererInput } from "../../../packages/rendering/src/Renderer";
import { MockRenderDevice, MockRenderTarget } from "../../../packages/rendering/src/RenderDevice";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { UnlitMaterial } from "../../../packages/rendering/src/UnlitMaterial";
import { makeFakeGl } from "../../support/fakeWebGl2";
import { WebGL2Device } from "../../../packages/rendering/src/WebGL2Device";
import { WebGPUDevice, type WebGPUDeviceLike } from "../../../packages/rendering/src/WebGPUDevice";

const viewport = { x: 2, y: 0, width: 2, height: 2 };
const load = { color: "load", depth: "load", stencil: "load" } as const;
const source = { renderItems: [], cameraPolicy: "identity" } as const;

describe("scoped view operations", () => {
  it.each(["color", "depth", "stencil"] as const)("changes only %s inside the selected quadrant", async aspect => {
    const renderer = await Renderer.create({ backend: "mock", width: 8, height: 8 });
    const target = renderer.device.createRenderTarget({ width: 4, height: 4, depth: "texture" }) as MockRenderTarget;
    target.colorPixels.fill(81);
    target.depthPixels!.fill(0.25);
    target.stencilPixels!.fill(59);
    try {
      renderer.render({ source, target, viewport, loadOps: { ...load, [aspect]: "clear", clearColor: [1, 0, 0, 1] } });
      for (let i = 0; i < 16; i++) {
        const inside = i < 8 && i % 4 >= 2;
        expect([...target.colorPixels.slice(i*4, i*4+4)]).toEqual(inside && aspect === "color" ? [255,0,0,255] : [81,81,81,81]);
        expect(target.depthPixels![i]).toBe(inside && aspect === "depth" ? 1 : 0.25);
        expect(target.stencilPixels![i]).toBe(inside && aspect === "stencil" ? 0 : 59);
      }
    } finally { target.dispose(); renderer.dispose(); }
  });

  it("preserves earlier views across async draws and restores state after failure", async () => {
    const renderer = await Renderer.create({ backend: "mock", width: 4, height: 4 });
    const device = renderer.device as MockRenderDevice;
    const target = device.createRenderTarget({ width: 4, height: 4 }) as MockRenderTarget;
    const geometry = Geometry.triangle();
    const material = new UnlitMaterial();
    try {
      renderer.render({ source, target, viewport, loadOps: { clearColor: [1, 0, 0, 1] } });
      await renderer.renderAsync({ source, target, viewport: { ...viewport, x: 0 }, loadOps: { clearColor: [0, 1, 0, 1] } });
      expect([...target.colorPixels.slice(0,16)]).toEqual([0,255,0,255,0,255,0,255,255,0,0,255,255,0,0,255]);
      const reset = vi.spyOn(device, "resetFrameView");
      vi.spyOn(device, "draw").mockImplementationOnce(() => { throw new Error("failed draw"); });
      expect(() => renderer.render({ source: { ...source, renderItems: [{ geometry, material }] }, target, viewport })).toThrow("failed draw");
      expect(reset).toHaveBeenCalled();
      expect(() => renderer.render({ source, target, viewport: { ...viewport, x: 3 } })).toThrow(/inside/);
    } finally { geometry.dispose(); material.dispose(); target.dispose(); renderer.dispose(); }
  });

  it("submits stable custom, default and disabled orders for transparent cards", async () => {
    const renderer = await Renderer.create({ backend: "mock", width: 4, height: 4 });
    const geometry = Geometry.triangle();
    const renderItems = [2,1,3].map(z => ({
      label: String(z), geometry,
      material: new UnlitMaterial({
        color: [Number(z === 1), Number(z === 2), Number(z === 3), 0.5],
        renderState: { blend: true, depthWrite: false }
      }),
      modelMatrix: [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,-z / 4,1]
    }));
    const draw = (sorting?: RendererInput["sorting"]) => {
      renderer.render({ source: { ...source, renderItems, cameraPosition: [0,0,0], frustumCulling: false }, sorting });
      const commands = (renderer.device as MockRenderDevice).drawCommands;
      // CPU source-over reference at an overlapping sample, using submitted uniforms.
      const rgb = commands.reduce((dst, command) => {
        expect(command.renderState).toMatchObject({ blend: true, depthWrite: false });
        const color = command.uniforms!.get("u_baseColor") as readonly number[];
        return dst.map((value, i) => color[i]! * color[3]! + value * (1 - color[3]!));
      }, [0,0,0]);
      return { ids: commands.map(command => command.label), rgb };
    };
    try {
      expect(draw()).toEqual({ ids: ["3","2","1"], rgb: [0.5,0.25,0.125] });
      expect(draw({ transparentSort: (a,b) => a.depth - b.depth })).toEqual({ ids: ["1","2","3"], rgb: [0.125,0.25,0.5] });
      const original = { ids: ["2","1","3"], rgb: [0.25,0.125,0.5] };
      expect(draw({ transparentSort: () => 0 })).toEqual(original);
      expect(draw({ sortObjects: false, transparentSort: () => { throw new Error("unexpected comparator"); } })).toEqual(original);
    } finally { geometry.dispose(); renderItems.forEach(item => item.material.dispose()); renderer.dispose(); }
  });

  it("uses the view comparator for opaque draws in each async subpass", async () => {
    const renderer = await Renderer.create({ backend: "mock", width: 4, height: 4 });
    const geometry = Geometry.triangle();
    const material = new UnlitMaterial();
    const renderItems = ["b", "a", "c"].map(label => ({ label, geometry, material }));
    const camera = { viewProjectionMatrix: [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1] };
    const device = renderer.device as MockRenderDevice;
    const draws = vi.spyOn(device, "draw");
    try {
      await renderer.renderAsync({ source: { ...source, renderItems }, sorting: {
        opaqueSort: (a,b) => a.item.label!.localeCompare(b.item.label!)
      }, views: [
        { camera, viewport }, { camera, viewport: { ...viewport, x: 0 }, sorting: { sortObjects: false } }
      ] });
      expect(draws.mock.calls.slice(0,6).map(([command]) => command.label)).toEqual(["a","b","c","b","a","c"]);
    } finally { geometry.dispose(); material.dispose(); renderer.dispose(); }
  });

  it("uses the WebGL scissor and independent masks, restoring the persistent viewport", () => {
    const clear = vi.fn(), setViewport = vi.fn(), setScissor = vi.fn(), disable = vi.fn();
    const overrides = { clear, viewport: setViewport, scissor: setScissor, disable,
      COLOR_BUFFER_BIT: 1, DEPTH_BUFFER_BIT: 2, STENCIL_BUFFER_BIT: 4, getContextAttributes: () => ({ stencil: true }) };
    const gl = new Proxy(makeFakeGl().gl, { get: (target,key) => Reflect.get(overrides,key) ?? Reflect.get(target,key) });
    const device = WebGL2Device.create({ canvas: { getContext: () => gl } as unknown as HTMLCanvasElement });
    try {
      device.setViewport(0,0,6,6,{ persistent: true });
      device.beginFrame(8,8);
      device.setViewport(2,0,2,2);
      device.setScissor(2,0,2,2);
      device.setScissorTest(true);
      for (const aspect of ["color","depth","stencil"]) device.clearView([1,0,0,1], { ...load, [aspect]: "clear" });
      expect(clear.mock.calls.slice(-3)).toEqual([[1],[2],[4]]);
      expect(setScissor).toHaveBeenCalledWith(2,0,2,2);
      device.resetFrameView();
      expect(setViewport).toHaveBeenLastCalledWith(0,0,6,6);
      expect(setScissor).toHaveBeenLastCalledWith(0,0,6,6);
      device.endFrame();
    } finally { device.dispose(); }
  });

  it("uses a scissored WebGPU draw with load operations and disabled color and depth writes", async () => {
    const scissor = vi.fn(), pipeline = vi.fn(() => ({ getBindGroupLayout: () => ({}) }));
    const begin = vi.fn(() => ({ setScissorRect: scissor, setStencilReference() {}, setPipeline() {}, setBindGroup() {}, setVertexBuffer() {}, draw() {}, end() {} }));
    const native = {
      queue: { writeBuffer() {}, submit() {}, onSubmittedWorkDone: async () => {} },
      createShaderModule: () => ({}), createRenderPipeline: pipeline, createBindGroup: () => ({}),
      createBuffer: () => ({ destroy() {} }), createTexture: () => ({ createView: () => ({}), destroy() {} }),
      createCommandEncoder: () => ({ beginRenderPass: begin, finish: () => ({}) })
    } as unknown as WebGPUDeviceLike;
    const device = await WebGPUDevice.create({ adapter: { requestDevice: async () => native } });
    const target = device.createRenderTarget({ width: 4, height: 4 });
    try {
      device.setRenderTarget(target);
      device.beginFrame(4,4);
      device.setScissor(2,0,2,2);
      device.setScissorTest(true);
      device.clearView([1,0,0,1], { ...load, stencil: "clear" });
      device.endFrame();
      expect(begin).toHaveBeenLastCalledWith(expect.objectContaining({
        colorAttachments: [expect.objectContaining({ loadOp: "load" })],
        depthStencilAttachment: expect.objectContaining({ depthLoadOp: "load", stencilLoadOp: "load" })
      }));
      expect(scissor).toHaveBeenCalledWith(2,2,2,2);
      expect(pipeline).toHaveBeenCalledWith(expect.objectContaining({
        fragment: expect.objectContaining({ targets: [expect.objectContaining({ writeMask: 0 })] }),
        depthStencil: expect.objectContaining({ depthWriteEnabled: false, stencilFront: expect.objectContaining({ passOp: "replace" }) })
      }));
    } finally { target.dispose(); device.dispose(); }
  });
});
