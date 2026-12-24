import { describe, expect, it, vi } from "vitest";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { PBRMaterial } from "../../../packages/rendering/src/PBRMaterial";
import { MockRenderDevice } from "../../../packages/rendering/src/RenderDevice";
import { Renderer } from "../../../packages/rendering/src/Renderer";
import { createDefaultShaderLibrary } from "../../../packages/rendering/src/ShaderLibrary";
import { TemporalHistory } from "../../../packages/rendering/src/TemporalHistory";
import { UnlitMaterial } from "../../../packages/rendering/src/UnlitMaterial";
import { createTrustedQrFlags } from "../../../packages/rendering/src/contracts/core";
import type { ProgramFeatures } from "../../../packages/rendering/src/contracts/program";
import { rendererProgramCache } from "../../../packages/rendering/src/renderer/qrSubFlags";
import { rendererQrFlags } from "../../../packages/rendering/src/renderer/FrameGraph";
import "../../../packages/rendering/src/lanes/prd01";

type Item = { readonly geometry: Geometry; readonly material: PBRMaterial | UnlitMaterial };

function setup(options: object = {}) {
  const device = new MockRenderDevice();
  Object.defineProperty(device, "kind", { value: "webgpu" });
  const flags = createTrustedQrFlags({ A3D_QR_CORE: true, A3D_QR_CORE_GENERATOR: true });
  const renderer = new Renderer(device, { backend: "mock", width: 8, height: 8, qrFlags: flags, shaderLibrary: createDefaultShaderLibrary(), ...options }, new TemporalHistory());
  const cache = rendererProgramCache(device, rendererQrFlags(device));
  const precompile = vi.spyOn(cache, "precompile");
  const sync = renderer as unknown as { warmGeneratedProgramsSync(items: readonly Item[], lights: readonly unknown[], ...rest: readonly undefined[]): void };
  const warm = (items: readonly Item[], lights: readonly unknown[] = []): readonly ProgramFeatures[] => {
    precompile.mockClear();
    sync.warmGeneratedProgramsSync(items, lights, undefined, undefined, undefined, undefined);
    return precompile.mock.calls.flatMap(([list]) => [...list]);
  };
  return { device, renderer, cache, precompile, warm };
}

describe("program warmup between frames", () => {
  it("asks only for what a frame adds: a changed draw set, order or revision, not the whole scene again", () => {
    const { renderer, device, warm } = setup();
    const box = Geometry.box(), lit = new PBRMaterial(), plain = new UnlitMaterial(), late = new PBRMaterial();
    try {
      const all = warm([{ geometry: box, material: lit }, { geometry: box, material: plain }]);
      expect(all.some((features) => features.lighting === "lit")).toBe(true);
      expect(all.some((features) => features.lighting === "unlit" && features.pass === "forward")).toBe(true);
      expect(warm([{ geometry: box, material: plain }])).toEqual([]);
      expect(warm([{ geometry: box, material: plain }, { geometry: box, material: lit }])).toEqual([]);
      expect(warm([{ geometry: box, material: plain }, { geometry: box, material: late }]).some((features) => features.lighting === "lit")).toBe(true);
      // An animated material is looked at again; the one that rests is not.
      plain.setParameter("u_baseColor", [0.5, 0.5, 0.5, 1]);
      const again = warm([{ geometry: box, material: plain }, { geometry: box, material: lit }]);
      expect(again.length).toBeGreaterThan(0);
      expect(again.every((features) => features.lighting === "unlit")).toBe(true);
    } finally { renderer.dispose(); box.dispose(); lit.dispose(); plain.dispose(); late.dispose(); device.dispose(); }
  });

  it("keeps warming every item while cluster options may pick the lights by position", () => {
    const { renderer, device, warm } = setup({ clusteredLighting: { enabled: false } });
    const box = Geometry.box(), lit = new PBRMaterial(), items = [{ geometry: box, material: lit }];
    const lights = Array.from({ length: 20 }, () => ({ kind: "point", castsShadow: false, range: 4, position: [0, 0, 0], direction: [0, -1, 0], color: [1, 1, 1], intensity: 1, source: {} }));
    try {
      expect(warm(items, lights).length).toBeGreaterThan(0);
      expect(warm(items, lights).length).toBeGreaterThan(0);
    } finally { renderer.dispose(); box.dispose(); lit.dispose(); device.dispose(); }
  });

  it("warms everything again when a frame-wide input changes, above the direct light capacity too, or a compile failed", async () => {
    const { renderer, device, warm, precompile } = setup();
    const box = Geometry.box(), lit = new PBRMaterial(), items = [{ geometry: box, material: lit }];
    const lights = (count: number) => Array.from({ length: count }, () => ({ kind: "point", castsShadow: false, range: 4, position: [0, 0, 0], direction: [0, -1, 0], color: [1, 1, 1], intensity: 1, source: {} }));
    try {
      expect(warm(items).length).toBeGreaterThan(0);
      expect(warm(items, lights(1)).length).toBeGreaterThan(0);
      const many = lights(20);
      expect(warm(items, many).length).toBeGreaterThan(0);
      expect(warm(items, many)).toEqual([]);
      precompile.mockImplementationOnce(async () => { throw new Error("compile failed"); });
      lit.setParameter("u_roughness", 0.31);
      warm(items, many);
      await Promise.resolve();
      await Promise.resolve();
      expect(warm(items, many).length).toBeGreaterThan(0);
    } finally { renderer.dispose(); box.dispose(); lit.dispose(); device.dispose(); }
  });
});
