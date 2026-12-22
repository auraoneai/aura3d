/**
 * Frame capture of scenes whose draw items have no runtime id, some, or all: the whole renderer path on the WebGL2 and
 * WebGPU host code (fake native devices; no shader is compiled and no pixel rasterized).
 */
import { describe, expect, it, vi } from "vitest";
import "../../../packages/rendering/src/lanes/prd01";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { PBRMaterial } from "../../../packages/rendering/src/PBRMaterial";
import { UnlitMaterial } from "../../../packages/rendering/src/UnlitMaterial";
import { Renderer } from "../../../packages/rendering/src/Renderer";
import type { DrawCommand } from "../../../packages/rendering/src/RenderDevice";
import { createTrustedQrFlags } from "../../../packages/rendering/src/contracts/core";
import type { RenderItem } from "../../../packages/rendering/src/contracts/renderItem";
import { recordingWebGpu } from "../options-truth/helpers/recordingWebGpu";
import { fakeWebGLCanvas } from "./static-unlit-fake-webgl";

const geometry = Geometry.litCube();
const pbr = new PBRMaterial({ name: "pbr" });
const glass = new PBRMaterial({ name: "glass", renderState: { blend: true, blendMode: "alpha", depthWrite: false } });
const unlit = new UnlitMaterial({ name: "unlit" });

async function fixture(backend: "webgl2" | "webgpu") {
  const qrFlags = createTrustedQrFlags({ A3D_QR_CORE: true, A3D_QR_CORE_GENERATOR: true, A3D_QR_CORE_OUTPUT: true, A3D_QR_MATERIALS: true });
  let renderer: Renderer;
  if (backend === "webgl2") {
    const fake = fakeWebGLCanvas();
    renderer = await Renderer.create({ backend, canvas: fake.canvas, width: 8, height: 8, qrFlags } as never);
  } else {
    const { native } = await recordingWebGpu() as unknown as { native: object };
    const canvas = { width: 8, height: 8, getContext: () => ({ configure() {}, unconfigure() {}, getCurrentTexture: () => ({ createView: () => ({}) }) }) };
    renderer = await Renderer.create({ backend, canvas, webgpu: { requestAdapter: async () => ({ requestDevice: async () => native }), getPreferredCanvasFormat: () => "bgra8unorm" }, width: 8, height: 8, qrFlags } as never);
  }
  /** Draws of the ID replay: label -> the uint32 written, in draw order. */
  const replayed: [string, number][] = [];
  const normals: string[] = [];
  const target = () => (renderer.device.getRenderTarget?.() as { label?: string } | null)?.label ?? "";
  const draw = renderer.device.draw.bind(renderer.device);
  const spy = vi.spyOn(renderer.device, "draw").mockImplementation((command: DrawCommand) => {
    const id = command.uniforms?.get("u_sceneId") as ArrayLike<number> | undefined;
    if (target() === "renderer-capture-id") {
      replayed.push([command.label ?? "", id ? Array.from(id, (v, i) => Math.round(v * 255) * 256 ** i).reduce((a, b) => a + b) : 0]);
    } else if (target() === "renderer-capture-world-normal") normals.push(command.label ?? "");
    draw(command);
  });
  const render = async (renderItems: readonly Partial<RenderItem>[]) => {
    const source = { cameraPolicy: "identity" as const, frustumCulling: false, shadow: { enabled: false },
      renderItems: renderItems.map((item) => ({ geometry, material: pbr, ...item })), postprocess: { toneMapping: { operator: "linear" as const } } };
    await renderer.renderAsync(source as never);
  };
  const capture = async (items: readonly Partial<RenderItem>[], ids?: ReadonlyMap<string, number>, options?: { includeNormals?: boolean }) => {
    await render(items);
    replayed.length = normals.length = 0;
    const frame = {};
    renderer.requestFrameCapture(frame, ids, options);
    await render(items);
    return renderer.getFrameCapture(frame);
  };
  return { renderer, replayed, normals, capture, dispose() { spy.mockRestore(); renderer.dispose(); } };
}

describe.each(["webgl2", "webgpu"] as const)("frame capture and runtime ids on %s", (backend) => {
  const run = (name: string, body: (f: Awaited<ReturnType<typeof fixture>>) => Promise<void>) => it(name, async () => {
    const f = await fixture(backend);
    try { await body(f); } finally { f.dispose(); }
  });
  const a = { label: "a", diagnosticNodeId: "a" }, b = { label: "b", diagnosticNodeId: "b" };
  const ids = new Map([["a", 5], ["b", 0xfedcba98], ["$background", 7]]);

  run("every item identified: the replay and the result shape are what they were", async (f) => {
    const result = await f.capture([a, b], ids, { includeNormals: true });
    expect(f.replayed).toEqual([["a", 5], ["b", 0xfedcba98]]);
    expect(f.normals).toEqual(["a", "b"]);
    expect(Object.keys(result).sort()).toEqual(["frame", "gpu", "ids", "normals", "radiance"]);
  });

  run("an identified item missing from the map is still an error, as is one the ID pass cannot draw", async (f) => {
    await expect(f.capture([a, b], new Map([["a", 5]]))).rejects.toThrow("FRAME_CAPTURE_UNKNOWN_OBJECT b");
    await expect(f.capture([a, { ...b, material: unlit }], ids)).rejects.toThrow(/Scene guides require/);
    await expect(f.capture([a, { ...b, onBeforeRender() {} }], ids)).rejects.toThrow("FRAME_CAPTURE_UNREPLAYABLE b");
  });

  run("mixed items: the unidentified ones occlude with ID 0 in draw order", async (f) => {
    const result = await f.capture([a, { label: "floor" }, b], ids, { includeNormals: true });
    expect(f.replayed).toEqual([["a", 5], ["floor", 0], ["b", 0xfedcba98]]);
    expect(f.normals).toEqual(["a", "floor", "b"]);
    expect(result.unidentified).toEqual({ drawn: 1, skipped: 0 });
  });

  run("mixed items: unidentified surfaces the ID pass cannot draw are left out and counted", async (f) => {
    const result = await f.capture([a, { label: "floor" }, { label: "glass", material: glass }, { label: "unlit", material: unlit },
      { label: "callback", onBeforeRender() {} }, b], ids);
    // The last replay is the complete one; the draws before it are the search for the unsupported surface.
    expect(f.replayed.slice(-3)).toEqual([["a", 5], ["floor", 0], ["b", 0xfedcba98]]);
    expect(result.unidentified).toEqual({ drawn: 1, skipped: 3 });
    expect(result.radiance).toBeDefined();
  });

  run("no item identified: ids are requested for the background only", async (f) => {
    const result = await f.capture([{ label: "x" }, { label: "y", material: unlit }], new Map([["$background", 7]]));
    expect(f.replayed.at(-1)).toEqual(["x", 0]);
    expect(result.unidentified).toEqual({ drawn: 1, skipped: 1 });
  });

  run("no map: reads the radiance of any scene without a replay", async (f) => {
    for (const items of [[{ label: "x" }, { label: "y", material: unlit }], [a, { label: "glass", material: glass }, { label: "callback", onBeforeRender() {} }], [a, b]]) {
      for (const map of [undefined, new Map<string, number>()]) {
        const result = await f.capture(items, map);
        expect(f.replayed).toEqual([]);
        expect(Object.keys(result).sort()).toEqual(["frame", "gpu", "ids", "radiance"]);
      }
    }
  });

  run("no map with normals: replays every surface for the normals alone", async (f) => {
    const result = await f.capture([a, { label: "x" }, { label: "y", material: unlit }], undefined, { includeNormals: true });
    expect(f.replayed).toEqual([]);
    expect(f.normals.slice(-2)).toEqual(["a", "x"]);
    expect(result.normals).toBeDefined();
    expect(result.unidentified).toEqual({ drawn: 2, skipped: 1 });
  });
});
