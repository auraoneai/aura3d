import { mkdirSync, writeFileSync } from "node:fs";
import { expect, type Page } from "@playwright/test";

/**
 * three.js r187 parity (s11): shared driver and assertions for forced context loss and restoration through the
 * public app API (`app.forceContextLoss()`, `app.forceContextRestore()`, `app.contextLossSupport()`,
 * `app.onDeviceLost`, `app.onDeviceRestored`, `app.deviceLost()`).
 *
 * The harness (`parity-context-loss-harness.ts`) renders a green quad, loses the context, recovers, and reads the
 * centre pixel before and after; then it mounts a red quad to prove the recovered renderer draws new content.
 *
 * Set `PARITY_S11_OUT=<dir>` to save the raw values as JSON.
 */
type Rgba = readonly number[];
export interface ContextLossResult {
  readonly status: string; readonly error?: string; readonly backend: string;
  readonly supportBeforeMount: unknown; readonly lossBeforeMount: unknown;
  readonly support: { readonly loss: boolean; readonly restore: boolean; readonly method: string };
  readonly before: Rgba; readonly lossResult: unknown; readonly lostObserved: boolean; readonly lostState: boolean; readonly secondLoss: unknown; readonly lostStep: string;
  readonly restoreResult: unknown; readonly restoreError: string | null; readonly restoredObserved: boolean; readonly restoredState: boolean;
  readonly after: Rgba; readonly afterNewScene: Rgba;
  readonly secondCycle: { readonly lostAgain: unknown; readonly restoredAgain: unknown; readonly pixel: Rgba; readonly lost: boolean } | null;
  readonly events: readonly string[]; readonly native: { readonly lost: number; readonly restored: number };
  readonly readiness: { readonly state?: string } | null; readonly errors: readonly string[]; readonly warnings: readonly string[];
  readonly shaderError: { readonly backend?: string; readonly afterThreeFrames?: number; readonly afterUnsubscribe?: number; readonly drawError?: string; readonly hasApi?: boolean; readonly failures?: readonly { readonly code: string; readonly material: string; readonly stage: string; readonly message: string; readonly lines: number }[];
    readonly listed?: number; readonly pixel?: Rgba; readonly failure?: string };
}

export async function runContextLossHarness(page: Page, origin: string, backend: "webgl2" | "webgpu"): Promise<ContextLossResult> {
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.goto(`${origin}/tests/browser/parity-context-loss-harness.html?backend=${backend}`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => (window as unknown as { __PARITY_S11_CONTEXT__?: unknown }).__PARITY_S11_CONTEXT__ !== undefined, undefined, { timeout: 180_000 });
  const result = await page.evaluate(() => (window as unknown as { __PARITY_S11_CONTEXT__: ContextLossResult }).__PARITY_S11_CONTEXT__);
  expect(result.status === "error" ? result.error : "", "harness must run to completion").toBe("");
  expect(pageErrors, "no uncaught page error").toEqual([]);
  const out = process.env.PARITY_S11_OUT;
  if (out) {
    mkdirSync(out, { recursive: true });
    writeFileSync(`${out}/context-loss-${backend}.json`, JSON.stringify(result, null, 1));
  }
  return result;
}

const GREEN = [0, 255, 0, 255];
const RED = [255, 0, 0, 255];

export function assertContextLoss(result: ContextLossResult, backend: "webgl2" | "webgpu"): void {
  expect(result.backend, "back end").toBe(backend);
  // Before the renderer mounts there is nothing to lose, and asking is safe.
  expect(result.supportBeforeMount, "support before the mount").toEqual({ loss: false, restore: false, method: "none" });
  expect(result.lossBeforeMount, "forceContextLoss before the mount").toBe(false);
  expect(result.before, "the scene renders before the loss").toEqual(GREEN);

  // The loss: forced, observed by the app's listener, visible in deviceLost(), and not repeatable while lost.
  expect(result.lossResult, "forceContextLoss").toBe(true);
  expect(result.lostObserved, "onDeviceLost handlers ran").toBe(true);
  expect(result.lostState, "deviceLost() while lost").toBe(true);
  expect(result.secondLoss, "forceContextLoss while already lost").toBe(false);
  expect(result.lostStep, "a frame stepped while the context is lost does not throw").toBe("ok");

  if (backend === "webgl2") {
    expect(result.support, "WebGL2 support").toEqual({ loss: true, restore: true, method: "WEBGL_lose_context" });
    // The forced loss is the browser's real event, once each way per cycle.
    expect(result.restoreResult, "forceContextRestore").toBe(true);
    expect(result.secondCycle, "second cycle ran").toBeTruthy();
    expect([result.secondCycle!.lostAgain, result.secondCycle!.restoredAgain, result.secondCycle!.lost], "second loss and restore").toEqual([true, true, false]);
    expect(result.secondCycle!.pixel, "the scene renders after a second loss and restore").toEqual(RED);
    expect(result.native, "the browser dispatched webglcontextlost and webglcontextrestored for both cycles").toEqual({ lost: 2, restored: 2 });
    expect(result.events, "app observers, in order").toEqual(["lost", "restored", "lost", "restored"]);
  } else {
    // WebGPU: the device is destroyed and cannot come back; the app mounts a replacement device by itself.
    expect(result.support, "WebGPU support").toEqual({ loss: true, restore: false, method: "GPUDevice.destroy" });
    expect(result.restoreError, "forceContextRestore on WebGPU").toBe("context-restore-unsupported");
    expect(result.events, "app observers, in order").toEqual(["lost", "restored"]);
  }

  expect(result.restoredObserved, "onDeviceRestored handlers ran").toBe(true);
  expect(result.restoredState, "deviceLost() after the recovery").toBe(false);
  expect(result.readiness?.state, "the app is ready again").toBe("ready");
  expect(result.after, "the scene renders again after the recovery").toEqual(GREEN);
  expect(result.afterNewScene, "the recovered renderer draws new content").toEqual(RED);
  expect(result.errors, "no renderer errors").toEqual([]);

  // The shader failure callback: a material the back end cannot build is announced once, and drawing continues.
  const shaderError = result.shaderError;
  expect(shaderError.failure ?? "", `${backend} shader error case must run`).toBe("");
  expect(shaderError.hasApi, "the callback API exists").toBe(true);
  if (backend === "webgl2") {
    // app.onShaderError, registered before the mount: a GLSL compile failure with its stage, message and source lines.
    expect(shaderError.failures!.length, "one callback for the failing shader").toBe(1);
    expect([shaderError.failures![0]!.code, shaderError.failures![0]!.stage], "a GLSL compile failure, with its stage").toEqual(["CUSTOM_SHADER_COMPILE_FAILED", "fragment"]);
    expect(shaderError.failures![0]!.message, "the driver's message").toContain("notDeclaredAnywhere");
    expect(shaderError.failures![0]!.lines, "the offending source lines are attached").toBeGreaterThanOrEqual(1);
    expect(shaderError.failures![0]!.material, "the failing material is named").toContain("broken");
    expect(shaderError.pixel, "the healthy quad still draws").toEqual(GREEN);
  } else {
    // onShaderFailure on a bare WebGPU renderer: a material with no WGSL program, announced once over three frames.
    expect(shaderError.backend, "the renderer is on WebGPU").toBe("webgpu");
    expect(shaderError.drawError, "the failed item is skipped, the frame does not throw").toBe("");
    expect(shaderError.afterThreeFrames, "one callback over three frames").toBe(1);
    expect([shaderError.failures![0]!.code, shaderError.failures![0]!.material], "a material with no WGSL program").toEqual(["CUSTOM_SHADER_WGSL_MISSING", "broken-unlit"]);
    expect(shaderError.afterUnsubscribe, "no callback after unsubscribing").toBe(1);
  }
  expect(result.warnings.some((warning) => warning.startsWith("DEVICE_RESTORED_REMOUNT")), "the remount after recovery is reported").toBe(true);
}
