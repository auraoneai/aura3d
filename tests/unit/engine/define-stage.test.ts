import { describe, expect, it, vi } from "vitest";
import { defineStage, material } from "../../../packages/engine/src/public/index";
import { resolveAppRenderPath, resolveCanvasAntialias } from "../../../packages/engine/src/agent-api/app/renderPath";
import { resolvePlainLook } from "../../../packages/engine/src/agent-api/looks/plainLook";
import { resolveQrFlags } from "../../../packages/engine/src/contracts/flags";
// defineStage mounts through createStageApp (createAuraApp's dispatch with the full runtime imported on demand).
import { createStageApp as createAuraApp } from "../../../packages/engine/src/public/stageApp";
import { camera, lights, primitives, scene } from "../../../packages/engine/src/agent-api/coreExports";
vi.mock("../../../packages/engine/src/public/stageApp", () => ({ createStageApp: vi.fn() }));

function mount(ready = async () => {}) {
  const setRotation = vi.fn();
  const app = { ready, nodes: { require: vi.fn(() => ({ setRotation })) }, step: vi.fn(), disposeAsync: vi.fn(async () => {}) };
  vi.mocked(createAuraApp).mockResolvedValueOnce(app as unknown as Awaited<ReturnType<typeof createAuraApp>>);
  return { app, setRotation };
}

describe("externally clocked scenes", () => {
  it("preserves the authored cube and one submitted step per frame", async () => {
    const { app, setRotation } = mount();
    const canvas = {} as HTMLCanvasElement;
    const launch = defineStage({
      background: "#000000",
      camera: { fov: 50, position: [2, 2, 4], target: [0, 0.5, 0] },
      ambient: 1,
      objects: { cube: { shape: "box", color: "#d86a3a", spin: [0, 1, 0] } }
    });
    const demo = await launch(canvas);
    const expected = scene().background("#000000")
      .camera(camera.perspective({ fov: 50, position: [2, 2, 4], target: [0, 0.5, 0] }))
      .add(lights.ambient({ intensity: 1 }))
      .add(primitives.box({ material: material.pbr({ color: "#d86a3a" }) }).runtime({ id: "cube" }));
    expect(createAuraApp).toHaveBeenLastCalledWith(canvas, { autoStart: false, scene: expected, effects: false });
    const options = vi.mocked(createAuraApp).mock.lastCall![1];
    const look = resolvePlainLook(expected.toJSON(), options)!;
    expect(look.output.toneMapping).toBe("neutral");
    const route = resolveAppRenderPath(look.snapshot, { ...options, output: look.output }, resolveQrFlags({}));
    expect(route.direct).toBe(true);
    expect(resolveCanvasAntialias(canvas, route.flags)).toBe(true);
    expect(app.nodes.require).toHaveBeenCalledWith("cube");
    expect(app.step).not.toHaveBeenCalled();
    demo.frame(0.25);
    demo.frame(0.5);
    expect(setRotation.mock.calls).toEqual([[0, 0.25, 0], [0, 0.75, 0]]);
    expect(app.step.mock.calls).toEqual([[0.25], [0.5]]);
    expect(setRotation.mock.invocationCallOrder[1]).toBeLessThan(app.step.mock.invocationCallOrder[1]!);
  });

  it("limits neutral previews to isolated convex color primitives and preserves explicit effects", async () => {
    const sphere = { shape: "sphere", color: "#78aabb" } as const;
    const simple = { ambient: 0.5, objects: { sample: sphere } };
    const check = async (options: Parameters<typeof defineStage>[0]) => {
      mount();
      const preview = await defineStage(options)("#preview");
      await preview.dispose();
      return vi.mocked(createAuraApp).mock.lastCall![1].effects;
    };
    expect(await check(simple)).toBe(false);
    expect(await check({ ...simple, effects: {} })).toEqual({});
    const effects = { ambientOcclusion: true, bloom: false };
    expect(await check({ ...simple, effects })).toBe(effects);
    expect(await check({ ...simple, directional: { intensity: 1 } })).toBeUndefined();
    expect(await check({ ...simple, ambient: 2 })).toBeUndefined();
    expect(await check({ ...simple, objects: { a: sphere, b: sphere } })).toBeUndefined();
    expect(await check({ ...simple, objects: { a: { ...sphere, shape: "torus" } } })).toBeUndefined();
    expect(await check({ ...simple, objects: { a: { ...sphere, castShadow: true } } })).toBeUndefined();
    expect(await check({ ...simple, objects: { a: { ...sphere, params: { phiLength: 2 } } } })).toBeUndefined();
    expect(await check({ ...simple, objects: { a: { shape: "sphere", material: material.pbr({ metallic: 1 }) } } })).toBeUndefined();
    expect(await check({ ...simple, quality: "auto" })).toBe(false);
    expect(await check({ ...simple, quality: "production" })).toBeUndefined();
    expect(await check({ ...simple, quality: "cinematic" })).toBeUndefined();
    expect(await check({ ...simple, quality: "production", effects: false })).toBe(false);
    try {
      for (const search of ["?aura3d-render=production", "?aura3d-render=cinematic", "?aura3d-defaults=all", "?exp=2"]) {
        vi.stubGlobal("location", { search });
        expect(await check(simple)).toBeUndefined();
      }
    } finally { vi.unstubAllGlobals(); }
  });

  it("forwards quality to createAuraApp and selects hdr-msaa for quality: production", async () => {
    mount();
    const canvas = {} as HTMLCanvasElement;
    const preview = await defineStage({
      background: "#000000",
      camera: { fov: 50, position: [2, 2, 4], target: [0, 0.5, 0] },
      ambient: 1,
      quality: "production",
      objects: { cube: { shape: "box", color: "#d86a3a", spin: [0, 1, 0] } }
    })(canvas);
    const options = vi.mocked(createAuraApp).mock.lastCall![1];
    expect(options.quality).toBe("production");
    expect(options.effects).toBeUndefined();
    const snapshot = "toJSON" in options.scene ? options.scene.toJSON() : options.scene;
    const route = resolveAppRenderPath(snapshot, options, resolveQrFlags({}));
    expect(route.direct).toBe(false);
    expect(route.report.path).toBe("hdr-msaa");
    expect(route.report.quality).toBe("production");
    await preview.dispose();
  });

  it("preserves directional shadow settings, ambient fill and per-object shadow flags", async () => {
    mount();
    const directional = {
      position: [3, 4, 0], intensity: 3,
      shadow: { mapSize: 1024, filter: "pcf", fit: { center: [0, 0, 0], extent: 4, depth: 8 } }
    } as const;
    const preview = await defineStage({
      ambient: 0.2, directional, effects: false, pixelRatio: 1,
      objects: {
        cube: { shape: "box", castShadow: true },
        floor: { shape: "plane", castShadow: false, receiveShadow: true }
      }
    })("#preview");
    const expected = scene()
      .add(lights.ambient({ intensity: 0.2 }))
      .add(lights.directional(directional))
      .add(primitives.box({ castShadow: true }).runtime({ id: "cube" }))
      .add(primitives.plane({ castShadow: false, receiveShadow: true }).runtime({ id: "floor" }));
    expect(createAuraApp).toHaveBeenLastCalledWith("#preview", { autoStart: false, scene: expected, effects: false, pixelRatio: 1 });
    await preview.dispose();
  });

  it("uses independent clocks, authored rotation offsets and static objects", async () => {
    const first = mount(), second = mount();
    const launch = defineStage({ ambient: 0, objects: {
      sun: { shape: "sphere", rotation: [1, 2, 3], spin: [-1, 0, 2] },
      floor: { shape: "plane", material: material.pbr({ color: "#fff" }) }
    } });
    const a = await launch("#a"), b = await launch("#b");
    a.frame(1);
    b.frame(0.5);
    expect(first.app.nodes.require.mock.calls).toEqual([["sun"]]);
    expect(first.setRotation).toHaveBeenCalledWith(0, 2, 5);
    expect(second.setRotation).toHaveBeenCalledWith(0.5, 2, 4);
    expect(() => a.frame(NaN)).toThrow(/duration/);
    await Promise.all([a.dispose(), a.dispose(), b.dispose()]);
    expect(first.app.disposeAsync).toHaveBeenCalledOnce();
    expect(() => a.frame(1)).toThrow(/disposed/);
  });

  it("rejects ambiguous inputs before creating the app and disposes failed mounts", async () => {
    await expect(defineStage({ objects: { a: { shape: "box", color: "red", material: material.pbr() } } })("#a")).rejects.toThrow(/color or material/);
    await expect(defineStage({ objects: { a: { shape: "cone", spin: [0, Infinity, 0] } } })("#a")).rejects.toThrow(/spin/);
    const { app } = mount(async () => { throw new Error("startup failed"); });
    await expect(defineStage({ objects: {} })("#a")).rejects.toThrow(/startup failed/);
    expect(app.disposeAsync).toHaveBeenCalledOnce();
  });
});
