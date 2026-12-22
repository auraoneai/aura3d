/**
 * AUDIT row 37 (scene path): `surfaces.reflection({ kind })` mounts a live `createReflectionSurface` kind through
 * the production parity-surface runtime (same lifecycle as `surfaces.mirror` / `surfaces.glass`): the node transform
 * places the pane, the runtime captures the frame's other items and appends the surface item; scenes without one are
 * submitted unchanged.
 */
import { describe, expect, it, vi } from "vitest";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { PBRMaterial } from "../../../packages/rendering/src/PBRMaterial";
import { Renderer } from "../../../packages/rendering/src/Renderer";
import type { RenderItem } from "../../../packages/rendering/src/ForwardPass";
import { createProductionParitySurfaces, liveReflectionFrame, liveReflectionOptions } from "../../../packages/engine/src/agent-api/compiler/paritySurfaces";
import { isAuraReflectionSurfaceNode, type AuraReflectionSurfaceNode } from "../../../packages/engine/src/agent-api/nodes/surfaces";
import { camera, primitives, scene, surfaces } from "../../../packages/engine/src";
import { bindRuntimeQualityDevice } from "../../../packages/rendering/src/quality/RuntimeQualityGovernor";

const behind: RenderItem = {
  geometry: Geometry.litCube(1),
  material: new PBRMaterial({ name: "bed" }),
  label: "bed",
  modelMatrix: new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -1.5, 0, 1]),
  includeInAutoFrame: false
};

describe("surfaces.reflection", () => {
  it("emits a typed surface node and maps its optics to live-surface options", () => {
    const node = surfaces.reflection({ kind: "water-refraction", name: "pond", size: [20, 10], tint: "#ffffff", deepColor: "#003040", waterAbsorption: [0.5, 0.1, 0.05], resolution: 128 }).toJSON() as unknown as AuraReflectionSurfaceNode;
    expect(isAuraReflectionSurfaceNode(node)).toBe(true);
    expect(node).toMatchObject({ kind: "surface", surface: "reflection", reflection: "water-refraction", size: [20, 10], position: [0, 0, 0] });
    const options = liveReflectionOptions(node, "pond");
    expect(options).toMatchObject({ kind: "water-refraction", id: "pond", size: [20, 10], resolution: 128, waterAbsorption: [0.5, 0.1, 0.05] });
    expect(options.tint).toEqual([1, 1, 1]);
    expect(options.deepColor![2]).toBeGreaterThan(options.deepColor![1]);
    expect(() => surfaces.reflection({ kind: "cube-probe" as never })).toThrow(/kind/);
    expect(() => surfaces.reflection({ kind: "refractor-glass", roughness: 3 })).toThrow(/roughness/);
    expect(() => surfaces.reflection({ kind: "planar-reflector", geometry: [[0, 0], [1, 0], [1, 1]] } as never)).toThrow(/rectangular/);
  });

  it("places the pane from the node transform", () => {
    const node = surfaces.reflection({ kind: "refractor-glass", size: [2, 1] }).toJSON() as unknown as AuraReflectionSurfaceNode;
    // 90 degrees about Y, scale 2, translated: the XY pane becomes a ZY pane twice as large.
    const matrix = [0, 0, -2, 0, 0, 2, 0, 0, 2, 0, 0, 0, 5, 1, 3, 1];
    const frame = liveReflectionFrame(node, matrix);
    expect(frame.centre).toEqual([5, 1, 3]);
    expect(frame.size[0]).toBeCloseTo(4, 6);
    expect(frame.size[1]).toBeCloseTo(2, 6);
    frame.axisU.forEach((c, i) => expect(c).toBeCloseTo([0, 0, -1][i]!, 6));
    frame.axisV.forEach((c, i) => expect(c).toBeCloseTo([0, 1, 0][i]!, 6));
  });

  for (const kind of ["planar-reflector", "refractor-glass", "water-refraction"] as const) {
    it(`mounts ${kind}: captures the other items and appends the live surface item`, async () => {
      const renderer = await Renderer.create({ backend: "mock", width: 32, height: 32 });
      const warnings: string[] = [];
      const parity = createProductionParitySurfaces(renderer, (message) => warnings.push(message));
      try {
        const snapshot = scene()
          .camera(camera.perspective({ position: [0, 3, 6], target: [0, 0, 0], fov: 45 }))
          .add(surfaces.reflection({ kind, name: "surface", size: [6, 6], position: [0, kind === "refractor-glass" ? 1 : 0, 0], resolution: 16 }))
          .add(primitives.box({ name: "bed" }).position(0, -1.5, 0))
          .toJSON();
        const faces = vi.spyOn(renderer, "renderProbeFace");
        const source = parity.prepare({ collectRenderItems: () => [behind], cameraPolicy: "require" }, snapshot as never, undefined, 0, 1);
        expect(warnings).toEqual([]);
        expect(faces).toHaveBeenCalledTimes(kind === "water-refraction" ? 2 : 1);
        for (const call of faces.mock.calls) expect((call[0] as { renderItems: RenderItem[] }).renderItems).toEqual([behind]);
        const items = [...source.collectRenderItems!()] as RenderItem[];
        expect(items[0]).toBe(behind);
        const surfaceItem = items.find((item) => item.label?.includes(`surface live ${kind}`));
        expect(surfaceItem).toBeDefined();
        expect((surfaceItem!.material as { name?: string } | undefined)?.name).toMatch(kind === "water-refraction" ? /^live-reflection-water-/ : /^live-reflection-pane-/);
        // The next frame reuses the surface's captures and program.
        const next = [...parity.prepare({ collectRenderItems: () => [behind], cameraPolicy: "require" }, snapshot as never, undefined, 1 / 60, 1).collectRenderItems!()] as RenderItem[];
        expect(next.find((item) => item.label?.includes("r2"))?.material).toBe(surfaceItem!.material);
      } finally {
        parity.dispose();
        renderer.dispose();
      }
    });
  }

  it("leaves scenes without reflection surfaces untouched", async () => {
    const renderer = await Renderer.create({ backend: "mock", width: 16, height: 16 });
    const parity = createProductionParitySurfaces(renderer, (message) => { throw new Error(message); });
    try {
      const snapshot = scene().camera(camera.perspective({ position: [0, 3, 6], target: [0, 0, 0] })).add(primitives.box({ name: "bed" })).toJSON();
      const input = { collectRenderItems: () => [behind], cameraPolicy: "require" as const };
      const faces = vi.spyOn(renderer, "renderProbeFace");
      expect(parity.prepare(input, snapshot as never, undefined, 0, 1)).toBe(input);
      expect(faces).not.toHaveBeenCalled();
    } finally {
      parity.dispose();
      renderer.dispose();
    }
  });

  for (const kind of ["mirror", "glass"] as const) {
    it(`scales surfaces.${kind} captures on a low tier, reuses them between due frames and warns once`, async () => {
      const renderer = await Renderer.create({ backend: "mock", width: 32, height: 32 });
      bindRuntimeQualityDevice(renderer.device, { rung: 2, postTier: "low" });
      const warnings: string[] = [];
      const parity = createProductionParitySurfaces(renderer, (message) => warnings.push(message));
      try {
        const node = kind === "mirror"
          ? surfaces.mirror({ name: "pane", position: [0, 0, 0], resolution: 512 })
          : surfaces.glass({ name: "pane", position: [0, 1, 0], resolution: 512, roughness: 0 });
        const snapshot = scene().camera(camera.perspective({ position: [0, 2, 6], target: [0, 0.5, 0], fov: 45 })).add(node).toJSON();
        const targets = vi.spyOn(renderer.device, "createRenderTarget");
        const render = vi.spyOn(renderer, "renderProbeFace");
        const frame = (t: number) => [...parity.prepare({ collectRenderItems: () => [behind], cameraPolicy: "require" }, snapshot as never, undefined, t, 1).collectRenderItems!()] as RenderItem[];
        const first = frame(0);
        expect(targets.mock.calls.some(([descriptor]) => descriptor.width === 128)).toBe(true);
        expect(targets.mock.calls.some(([descriptor]) => descriptor.width === 512)).toBe(false);
        expect(render).toHaveBeenCalledTimes(1);
        const second = frame(1 / 60);
        expect(render).toHaveBeenCalledTimes(1);
        const pane = (items: RenderItem[]) => items.find((item) => item.label?.startsWith("pane"))!;
        expect(pane(second).label).toBe(pane(first).label);
        frame(2 / 60);
        expect(render).toHaveBeenCalledTimes(2);
        expect(warnings).toEqual([expect.stringMatching(new RegExp(`^REFLECTION_QUALITY_REDUCED: ${kind} "pane": quality tier "low" captures at 128 px \\(authored 512\\) every 2 frames`))]);
      } finally {
        parity.dispose();
        renderer.dispose();
      }
    });
  }
});
