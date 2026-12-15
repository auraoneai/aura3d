import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { WebGL2ContextLifecycle } from "../../../packages/rendering/src/webgl2/ContextLifecycle";

/**
 * `gl.getError()` forces a synchronous CPU/GPU sync. In `strict` mode the WebGL2
 * device calls it after every uniform upload, vertex-format bind, and draw, which
 * on a real scene dominates frame time.
 *
 * Measured on Aura Clash (Apple M4 Max, ANGLE Metal): `strict` produced ~12,000
 * `getError` calls across two frames and held the route at ~11.6 FPS / 86 ms.
 * With frame-level checking the same route reported 6 calls and a steady
 * 60 FPS / 16.67 ms with `budgetOk: true`.
 */
describe("WebGL2 error-check mode default", () => {
  // PR 0b-2: the device source was carved into webgl2/ subsystem modules; the
  // assertions below read across the whole device surface.
  const deviceSource = [
    "packages/rendering/src/WebGL2Device.ts",
    "packages/rendering/src/webgl2/ContextLifecycle.ts",
    "packages/rendering/src/webgl2/MultiDraw.ts",
    "packages/rendering/src/webgl2/Probe.ts",
    "packages/rendering/src/webgl2/Samplers.ts",
    "packages/rendering/src/webgl2/TextureUpload.ts"
  ]
    .map((path) => readFileSync(resolve(path), "utf8"))
    .join("\n");

  it("defaults to off to avoid synchronous GL polling", () => {
    expect(deviceSource).toContain('options.errorCheckMode ?? "off"');
    expect(deviceSource).not.toContain('options.errorCheckMode ?? "sampled"');
    expect(deviceSource).not.toContain('options.errorCheckMode ?? "strict"');
    expect(deviceSource).not.toContain('options.errorCheckMode ?? "frame"');
  });

  it.each([["strict", true], ["frame", true], ["sampled", true], ["off", false]] as const)(
    "applies %s error polling to initial post passes", (errorCheckMode, expected) => {
      const lifecycle = new WebGL2ContextLifecycle(
        { errorCheckMode } as ConstructorParameters<typeof WebGL2ContextLifecycle>[0],
        {} as HTMLCanvasElement
      );
      expect(lifecycle.shouldSamplePostError()).toBe(expected);
    }
  );

  it("keeps strict mode available as an explicit opt-in", () => {
    expect(deviceSource).toContain('export type WebGL2ErrorCheckMode = "strict" | "frame" | "sampled" | "off";');
    // The per-operation checks must remain, guarded by the strict mode.
    expect(deviceSource.match(/errorCheckMode === "strict"/g)?.length ?? 0).toBeGreaterThanOrEqual(4);
  });

  it("still reads a frame-level error so real WebGL failures surface", () => {
    // endFrame records the error into lastError whenever the mode's policy asks for a read.
    expect(deviceSource).toContain("this.lastError = this.readError();");
    expect(deviceSource).toContain("if (this.shouldReadFrameError()) this.lastError = this.readError();");
  });

  it("starts a replacement device with a clean error boundary after context restoration", () => {
    const drain = deviceSource.indexOf("Drain only errors that predate this device");
    const firstCapabilityQuery = deviceSource.indexOf("this.maxVertexAttributes = gl.getParameter");
    expect(drain).toBeGreaterThan(-1);
    expect(firstCapabilityQuery).toBeGreaterThan(drain);
    expect(deviceSource).toContain("index < 16 && gl.getError() !== gl.NO_ERROR");
  });

  it("documents why the default changed so it is not silently reverted", () => {
    expect(deviceSource).toMatch(/synchronous CPU\/GPU sync/);
    expect(deviceSource).toMatch(/getError/);
  });
});
