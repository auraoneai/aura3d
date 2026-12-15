import { expect, it, vi } from "vitest";
import { CanvasTarget, XRRenderTarget } from "../../../packages/rendering/src/DisplayTargets";
import { Renderer } from "../../../packages/rendering/src/Renderer";
import { fakeWebGL } from "./static-unlit-fake-webgl";

it("keeps two canvas sizes and renderer lifetimes separate across eye draws", async () => {
  const create = async (ownership: "owned" | "borrowed") => {
    const canvas = { width: 24, height: 12 } as HTMLCanvasElement;
    const renderer = await Renderer.create({ canvas, backend: "mock", width: 24, height: 12 });
    return { renderer, target: new CanvasTarget(canvas, renderer, ownership) };
  };
  const a = await create("owned"), b = await create("borrowed");
  a.target.resize(30, 20);
  b.target.resize(60, 40);
  expect(() => new CanvasTarget(a.target.canvas, b.renderer)).toThrow("own renderer");
  const begin = vi.spyOn(a.renderer.device, "beginFrame");
  const eye = new XRRenderTarget(a.renderer.device, {}, 16, 4);
  const xrViewport = { x: 8, y: 0, width: 8, height: 4 };
  eye.draw(xrViewport, () => a.renderer.render({ renderItems: [], xrViewport, xrViewId: "right" }));
  expect(begin).toHaveBeenLastCalledWith(8, 4);
  expect(a.target.draw(renderer => renderer.resolutionReport)).toMatchObject({ backingWidth: 30, backingHeight: 20 });
  expect(b.target).toMatchObject({ width: 60, height: 40 });
  eye.dispose();
  a.target.dispose();
  b.target.dispose();
  expect(a.renderer.device.disposed).toBe(true);
  expect(b.renderer.device.disposed).toBe(false);
  expect(() => b.target.draw(vi.fn())).toThrow("unavailable");
  b.renderer.dispose();
});

it("scissors both clears, restores default on failure and never deletes the borrowed framebuffer", () => {
  const { device, gl, state, dispatch } = fakeWebGL();
  const framebuffer = gl.createFramebuffer()!;
  const remove = vi.spyOn(gl, "deleteFramebuffer");
  const target = new XRRenderTarget(device, framebuffer, 4, 1);
  target.resize(8, 1);
  let x = 0, width = 0, color = "";
  const row = new Array<string>(8).fill("");
  gl.scissor = (left, _y, w) => { x = left; width = w; };
  gl.clearColor = (red, green) => { color = red ? "r" : green ? "g" : "_"; };
  gl.clear = () => {
    expect(state.currentFramebuffer).toBe(framebuffer);
    expect(gl.isEnabled(gl.SCISSOR_TEST)).toBe(true);
    row.fill(color, x, x + width);
  };
  for (const left of [0, 4]) {
    const viewport = { x: left, y: 0, width: 4, height: 1 };
    expect(() => target.draw(viewport, () => {
      expect(() => target.draw(viewport, vi.fn())).toThrow("already in use");
      device.beginFrame(4, 1);
      device.clear(left ? [0, 1, 0, 1] : [1, 0, 0, 1]);
      device.endFrame();
      throw new Error("eye interrupted");
    })).toThrow("eye interrupted");
    expect(state.currentFramebuffer).toBeNull();
    expect(device.hasDefaultOutputOverride()).toBe(false);
  }
  expect(row.join("")).toBe("rrrrgggg");
  expect(() => target.draw({ x: 7, y: 0, width: 2, height: 1 }, vi.fn())).toThrow("exceeds");
  dispatch("webglcontextlost");
  expect(target.lost).toBe(true);
  expect(() => target.resize(2, 1)).toThrow("unavailable");
  target.dispose();
  device.dispose();
  expect(remove).not.toHaveBeenCalledWith(framebuffer);
});
