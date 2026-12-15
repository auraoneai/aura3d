import { describe, expect, it, vi } from "vitest";
import { compileViewResourcePlan, planForwardAttachments, type ViewAttachment } from "../../../packages/rendering/src/renderer/ViewResourcePlan";
import { classifySurfaceChange, resolveFrameFeatures } from "../../../packages/engine/src/agent-api/compiler/resolveFrameFeatures";
import { Renderer } from "../../../packages/rendering/src/Renderer";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { UnlitMaterial } from "../../../packages/rendering/src/UnlitMaterial";
import { inspectFrame } from "../../../packages/engine/src/agent-api/app/inspectFrame";

vi.mock("@aura3d/rendering", () => import("../../../packages/rendering/src/renderer/ViewResourcePlan"));

const id = { app: 1, generation: 2, view: "left", subview: "mirror", revision: 1 };
const attachment = (role: string, options: Partial<ViewAttachment> = {}): ViewAttachment => ({
  role, samples: 1, width: 16, height: 16, format: "rgba8", ownership: "transient", ...options
});
const pass = (name: string, read: string[], writes: string[]) => ({ name, reads: read.map(role => ({ role, samples: 1 })), writes });
describe("view resource planner", () => {
  it("aliases compatible resources strictly after last use and keeps borrowed/history unique", () => {
    const plan = compileViewResourcePlan(id, [attachment("a"), attachment("b"), attachment("c"),
      attachment("hist", { ownership: "history", initialized: true }), attachment("out", { ownership: "borrowed" })],
    [pass("draw", ["hist"], ["a"]), pass("filter", ["a"], ["b"]), pass("combine", ["b"], ["c"]), pass("present", ["c"], ["out"])]);
    expect(plan.leases.map(l => [l.role, l.slot])).toEqual([["a", 0], ["hist", 1], ["b", 2], ["c", 0], ["out", 3]]);
    expect(plan.transientBytes).toBe(2048);
    expect(Object.isFrozen(plan.passes[0]!.reads[0])).toBe(true);
  });
  it("separates application, generation, view type, revision, role, dimensions and subview", () => {
    const keys = new Set<string>();
    for (const app of [1, 2]) for (const view of [1, "1"]) for (const subview of ["mirror", "pool1", "pool2"]) {
      for (let n = 0; n < 100; n++) {
        const plan = compileViewResourcePlan({ app, view, subview, revision: n, generation: Math.floor(n / 10) },
          [attachment("color", { width: 16 + n % 2 })], [pass("draw", [], ["color"])]);
        keys.add(plan.leases[0]!.key);
      }
    }
    expect(keys.size).toBe(1200);
  });
  it("rejects feedback, cycles, undefined input and invalid resolves", () => {
    expect(() => compileViewResourcePlan(id, [attachment("a")], [pass("draw", ["a"], ["a"])])).toThrow(/left.*draw.*feedback/);
    expect(() => compileViewResourcePlan(id, [attachment("a")], [pass("draw", ["a"], []), pass("later", [], ["a"])])).toThrow(/draw.*later/);
    expect(() => compileViewResourcePlan(id, [attachment("a")], [pass("draw", ["a"], [])])).toThrow(/uninitialized/);
    const msaa = attachment("a", { samples: 4, format: "r32ui" });
    const passes = [pass("draw", [], ["a"]), pass("pick", ["a"], [])];
    expect(() => compileViewResourcePlan(id, [msaa], passes)).toThrow(/draw.*pick/);
    expect(() => compileViewResourcePlan(id, [{ ...msaa, resolve: "average" }], passes)).toThrow(/resolve/);
    expect(compileViewResourcePlan(id, [{ ...msaa, resolve: "frontmost" }], passes).transientBytes).toBe(5120);
  });
  it("declares a lower attachment plan without replacing existing auxiliary outputs", () => {
    const base = { width: 16, height: 8, format: "rgba16f" as const };
    expect(planForwardAttachments(base, true, 2).primary).toBe(base);
    const guide = planForwardAttachments(base, true, 3);
    expect(guide.primary.colorAttachments).toHaveLength(3);
    expect(guide.fallback).toBe(base);
    expect(planForwardAttachments(guide.primary, true).primary).toBe(guide.primary);
  });
  it("keeps scalar changes out of the shader key while preserving channel provenance", () => {
    const a = resolveFrameFeatures({ metallic: 0.5 }, "imported", { metalness: 0 });
    expect(a.metallic).toBe(0);
    expect(a.provenance).toEqual({ metallic: "override", roughness: "default" });
    expect(classifySurfaceChange(a, resolveFrameFeatures({ metallic: 1 }))).toBe("scalar");
    expect(classifySurfaceChange(a, resolveFrameFeatures({ alphaCutoff: 0.4 }))).toBe("layout");
    expect(classifySurfaceChange(a, resolveFrameFeatures({}, "graph", undefined, "lines"))).toBe("topology");
  });
});

describe("frame inspection", () => {
  it("requires an explicit eye and selects independent targets in sync and async frames", async () => {
    const renderer = await Renderer.create({ backend: "mock", width: 32, height: 16 });
    try {
      const camera = { viewProjectionMatrix: new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]) };
      const source = { cameraPolicy: "identity" as const, renderItems: [{ geometry: Geometry.triangle(), material: new UnlitMaterial() }] };
      const frame = { source, views: ["left", "right"].map((id, i) => ({
        id, camera, viewport: { x: i * 16, y: 0, width: 16, height: 16 }
      })) };
      for (const asyncFrame of [false, true]) {
        if (asyncFrame) await renderer.renderAsync(frame);
        else renderer.render(frame);
        await expect(inspectFrame(renderer)).rejects.toThrow(/selected view/);
        const left = await inspectFrame(renderer, { view: "left" });
        const right = await inspectFrame(renderer, { view: "right" });
        expect(left.resources.leases[0]!.key).not.toBe(right.resources.leases[0]!.key);
        expect(left.resources.leases[0]!.ownership).toBe("borrowed");
        expect(right.resources.transientBytes).toBe(0);
      }
    } finally { renderer.dispose(); }
  });
  it("uses the canvas read path when a prior offscreen binding was restored", async () => {
    const renderer = await Renderer.create({ backend: "mock", width: 16, height: 8 });
    try {
      renderer.render({ cameraPolicy: "identity", renderItems: [{ geometry: Geometry.triangle(), material: new UnlitMaterial() }] });
      const capture = vi.fn(() => new Uint8Array(16 * 8 * 4).fill(42));
      renderer.device.readCanvasPixels = capture;
      const bound = renderer.device.createRenderTarget({ width: 4, height: 4 });
      renderer.device.setRenderTarget(bound);
      try {
        expect((await renderer.copyInspectedOutput("single"))[0]).toBe(42);
        expect(capture).toHaveBeenCalledWith(16, 8);
        expect(renderer.device.getRenderTarget?.()).toBe(bound);
      } finally {
        renderer.device.setRenderTarget(null);
        bound.dispose();
      }
    } finally { renderer.dispose(); }
  });
  it("copies only requested pixels and rejects stale frames", async () => {
    const renderer = await Renderer.create({ backend: "mock", width: 16, height: 8 });
    const source = { cameraPolicy: "identity" as const, renderItems: [{ geometry: Geometry.triangle(), material: new UnlitMaterial(), diagnosticNodeId: "box" }] };
    try {
      const pixels = new Uint8Array(16 * 8 * 4);
      const read = vi.spyOn(renderer.device, "readPixels").mockReturnValue(pixels);
      renderer.render(source);
      const frame = await inspectFrame(renderer);
      expect(frame.resources.leases).toHaveLength(0);
      expect(Object.isFrozen(frame.framePasses)).toBe(true);
      expect(read).not.toHaveBeenCalled();
      expect(renderer.getFrameInspection()?.resourceViews?.[0]?.drawIds).toEqual(["box"]);
      await expect(inspectFrame(renderer, { view: "absent" })).rejects.toThrow(/selected view/);
      const result = await inspectFrame(renderer, { outputs: ["color"] });
      expect(result.outputs.color).not.toBe(pixels);
      expect(result.outputs.color).toHaveLength(pixels.length);
      const pending = renderer.copyInspectedOutput("single");
      renderer.render(source);
      await expect(pending).rejects.toThrow(/Stale/);
      renderer.resize(24, 8);
      renderer.resize(16, 8);
      await expect(inspectFrame(renderer)).rejects.toThrow(/selected view/);
      renderer.render(source);
      vi.spyOn(renderer, "isDeviceLost").mockReturnValue(true);
      await expect(inspectFrame(renderer, { outputs: ["color"] })).rejects.toThrow(/selected view/);
    } finally { renderer.dispose(); }
  });
});
