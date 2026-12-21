/**
 * The TSL verification cases (examples/materials-verify/tslCases.ts) build, and the cases with runtime `setup`
 * (caller-owned GPU data such as the light-probe grid) mount with it on both back ends without errors.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { TSL_CASES } from "../../../examples/materials-verify/tslCases";
import { materialsRootDevice } from "./support/rootDevice";
import { fakeGlCanvas } from "./support/fakeGlApp";

afterEach(() => vi.unstubAllGlobals());

describe("materials-verify TSL cases", () => {
  it("every case builds a scene with unique ids and visual criteria", () => {
    expect(TSL_CASES.length).toBeGreaterThanOrEqual(19);
    for (const entry of TSL_CASES) {
      const json = JSON.stringify(entry.build().toJSON());
      expect(json, entry.id).toMatch(/sphere-2|"grid"/);
      expect(entry.mustShow.length, entry.id).toBeGreaterThan(0);
    }
    expect(new Set(TSL_CASES.map((entry) => entry.id)).size).toBe(TSL_CASES.length);
  });

  for (const entry of TSL_CASES.filter((candidate) => candidate.setup)) for (const backend of ["webgpu", "webgl2"] as const) {
    it(`${entry.id} mounts with its setup on ${backend}`, { timeout: 120_000 }, async () => {
      const recorder = backend === "webgpu" ? materialsRootDevice() : fakeGlCanvas();
      vi.stubGlobal("fetch", async () => new Response(null, { status: 404 }));
      const { createAuraApp } = await import("../../../packages/engine/src/public/index");
      const app = createAuraApp(recorder.canvas, {
        scene: (entry.mountScene ?? entry.build)(), renderer: { backend, allowFallback: false } as never,
        autoStart: false, resize: false, diagnostics: false, pixelRatio: 1, strict: false
      });
      try {
        await app.ready();
        const dispose = entry.setup!(app);
        for (let frame = 0; frame < 3; frame += 1) await app.stepAsync(1 / 60);
        const errors = ((app.diagnostics() as { errors?: readonly unknown[] }).errors ?? []).map(String).filter((error) => !/hdri|HDR|fetch|404/i.test(error));
        expect(errors).toEqual([]);
        dispose();
      } finally { app.dispose(); }
    });
  }
});
