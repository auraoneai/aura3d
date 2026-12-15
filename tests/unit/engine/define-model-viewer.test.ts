import { describe, expect, it, vi } from "vitest";
import { defineModelAssets, defineModelViewer } from "../../../packages/engine/src/public/index";
import { createAuraApp } from "../../../packages/engine/src/agent-api/app/createAuraApp";
import { camera, lights, model, scene } from "../../../packages/engine/src/agent-api/coreExports";

vi.mock("../../../packages/engine/src/agent-api/app/createAuraApp", async original => ({
  ...await original<typeof import("../../../packages/engine/src/agent-api/app/createAuraApp")>(),
  createAuraApp: vi.fn()
}));

const asset = defineModelAssets({ table: { url: "/table.glb", sha256: "a".repeat(64) } }, { license: "CC0" }).refs.table;
function mount(readyStrict = async () => {}) {
  const canvas = new EventTarget() as HTMLCanvasElement;
  const app = { readyStrict, camera: { use: vi.fn() }, step: vi.fn(), disposeAsync: vi.fn(async () => {}) };
  vi.mocked(createAuraApp).mockReturnValueOnce(app as unknown as ReturnType<typeof createAuraApp>);
  return { app, canvas };
}

describe("externally clocked model viewer", () => {
  it("mounts an authored model, lighting, camera and render settings before the first step", async () => {
    const { app, canvas } = mount();
    const viewer = await defineModelViewer({
      asset, model: { targetHeight: 3 }, background: "#222", ambient: 0.3, directional: { intensity: 2 },
      orbit: { target: [1, 2, 3], distance: 5, pitch: 0, fov: 48, far: 300, halflife: 0 },
      effects: false, pixelRatio: 1, resize: false, renderer: { backend: "webgl2", allowFallback: false },
      output: { toneMapping: "aces" }
    })(canvas);
    const expected = scene().background("#222")
      .camera(camera.perspective({ position: [1, 2, 8], target: [1, 2, 3], near: 0.1, far: 300, fov: 48 }))
      .add(lights.ambient({ intensity: 0.3 })).add(lights.directional({ intensity: 2 }))
      .add(model(asset, { targetHeight: 3 }));
    expect(createAuraApp).toHaveBeenLastCalledWith(canvas, {
      autoStart: false, scene: expected, effects: false, pixelRatio: 1, resize: false,
      renderer: { backend: "webgl2", allowFallback: false }, output: { toneMapping: "aces" }
    });
    expect(app.camera.use).toHaveBeenCalledWith(viewer.orbit);
    expect(app.step).not.toHaveBeenCalled();
    viewer.frame(0.2);
    expect(app.step).toHaveBeenCalledWith(0.2);
    expect(() => viewer.frame(-1)).toThrow(/duration/);
    await viewer.dispose();
  });

  it("isolates mounts and releases drag listeners during disposal", async () => {
    const launch = defineModelViewer({ asset });
    const first = mount(), second = mount();
    const a = await launch(first.canvas), b = await launch(second.canvas);
    const dragA = vi.spyOn(a.orbit, "dragBy"), dragB = vi.spyOn(b.orbit, "dragBy");
    const drag = (canvas: HTMLCanvasElement) => {
      canvas.dispatchEvent(Object.assign(new Event("pointerdown"), { clientX: 4, clientY: 3 }));
      canvas.dispatchEvent(Object.assign(new Event("pointermove"), { clientX: 7, clientY: 1 }));
      canvas.dispatchEvent(new Event("pointerup"));
    };
    drag(first.canvas);
    expect(dragA).toHaveBeenCalledWith(3, -2, 0.25);
    expect(dragB).not.toHaveBeenCalled();
    await Promise.all([a.dispose(), a.dispose()]);
    expect(first.app.disposeAsync).toHaveBeenCalledOnce();
    expect(() => a.frame(0)).toThrow(/disposed/);
    drag(first.canvas);
    drag(second.canvas);
    expect(dragA).toHaveBeenCalledOnce();
    expect(dragB).toHaveBeenCalledOnce();
    await b.dispose();
  });

  it("cleans up failed loads and rejects an invalid camera before creating an app", async () => {
    const { canvas, app } = mount(async () => { throw new Error("hash mismatch"); });
    const calls = vi.mocked(createAuraApp).mock.calls.length;
    await expect(defineModelViewer({ asset, orbit: { distance: 0 } })(canvas)).rejects.toThrow(/distance/);
    expect(createAuraApp).toHaveBeenCalledTimes(calls);
    await expect(defineModelViewer({ asset })(canvas)).rejects.toThrow(/hash mismatch/);
    expect(app.disposeAsync).toHaveBeenCalledOnce();
    expect(app.camera.use).not.toHaveBeenCalled();
  });
});
