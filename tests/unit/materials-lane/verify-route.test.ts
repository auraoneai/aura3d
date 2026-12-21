/**
 * examples/materials-verify: every physical-extension, deferred and TSL case builds a scene that mounts through
 * `createAuraApp` on a recording WebGPU device (and, for forward cases, a recording WebGL2 context) without errors,
 * and the deferred cases stay on the native deferred path. The HDRI is not fetched in node (the stage falls back to
 * its studio stand-in); the GPU capture uses the real file.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { EXTENSION_CASES, type VerifyCase } from "../../../examples/materials-verify/cases";
import { TSL_CASES } from "../../../examples/materials-verify/tslCases";
import { materialsRootDevice } from "./support/rootDevice";
import { fakeGlCanvas } from "./support/fakeGlApp";

afterEach(() => vi.unstubAllGlobals());

const stubFetch = () => vi.stubGlobal("fetch", async () => new Response(null, { status: 404 }));

describe("materials-verify cases mount", () => {
  const all: readonly VerifyCase[] = [...EXTENSION_CASES, ...TSL_CASES.map((entry) => ({ id: entry.id, note: entry.note, build: entry.mountScene ?? entry.build, ...(entry.setup ? { setup: entry.setup } : {}) }))];
  for (const entry of all) for (const backend of entry.renderer ? ["webgpu"] as const : ["webgpu", "webgl2"] as const) {
    it(`${entry.id} on ${backend}`, { timeout: 120_000 }, async () => {
      const recorder = backend === "webgpu" ? materialsRootDevice() : fakeGlCanvas();
      stubFetch();
      const { createAuraApp } = await import("../../../packages/engine/src/public/index");
      const app = createAuraApp(recorder.canvas, {
        scene: entry.build(), renderer: { backend, allowFallback: false, ...(entry.renderer ?? {}) } as never,
        autoStart: false, resize: false, diagnostics: false, pixelRatio: 1, strict: false
      });
      try {
        await app.ready();
        const dispose = entry.setup?.(app);
        for (let frame = 0; frame < 3; frame += 1) await app.stepAsync(1 / 60);
        dispose?.();
        const errors = ((app.diagnostics() as { errors?: readonly unknown[] }).errors ?? []).map(String).filter((error) => !/hdri|HDR|fetch|404/i.test(error));
        expect(errors).toEqual([]);
        if (entry.renderer) {
          const renderer = (app as unknown as Record<symbol, { drawingPathDiagnostics?: { active?: string; fallbackReason?: string } }>)[Symbol.for("a3d.prd01.renderer")];
          expect(renderer?.drawingPathDiagnostics, JSON.stringify(renderer?.drawingPathDiagnostics)).toMatchObject({ active: "deferred" });
        }
      } finally { app.dispose(); }
    });
  }
});
