import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";

/**
 * three.js r187 parity (s04): per-material render-state options, proven on pixels.
 *
 * The harness draws one scene per option through the public `@aura3d/engine` entry with unlit materials, a black
 * background and tone mapping off, so a pixel is one of the pure material colours. This file asserts every case on
 * the WebGL2 back end. The WebGPU side of the same options is asserted on pipeline state in
 * tests/unit/materials/material-render-state-options.test.ts.
 *
 * Set `PARITY_S04_OUT=<dir>` to save every frame as a PNG and the raw probe values as JSON.
 */
type Rgba = readonly [number, number, number, number];
interface CaseResult {
  readonly id: string; readonly backend: string; readonly drawCalls: number; readonly errors: readonly string[]; readonly warnings: readonly string[];
  readonly probes: { readonly center: Rgba; readonly ring: Rgba; readonly outer: Rgba; readonly boxWall: Rgba; readonly corner: Rgba };
  readonly redShare: number; readonly width: number; readonly height: number; readonly dataUrl: string; readonly failure?: string;
}
type HarnessResult = { readonly status: "ready"; readonly backend: string; readonly requested: string; readonly cases: readonly CaseResult[] } | { readonly status: "error"; readonly error: string };

const RED = [255, 0, 0] as const;
const GREEN = [0, 255, 0] as const;
const BLUE = [0, 0, 255] as const;
const BLACK = [0, 0, 0] as const;
const WHITE = [255, 255, 255] as const;
const CYAN = [0, 255, 255] as const;
const YELLOW = [255, 255, 0] as const;

function expectColor(actual: Rgba, expected: readonly [number, number, number], label: string, tolerance = 10): void {
  for (let channel = 0; channel < 3; channel += 1) {
    expect(Math.abs(actual[channel]! - expected[channel]!), `${label}: channel ${channel} of [${actual.join(", ")}] should be ${expected[channel]}`).toBeLessThanOrEqual(tolerance);
  }
}

async function runHarness(page: Page, origin: string, backend: "webgl2" | "webgpu"): Promise<readonly CaseResult[]> {
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.goto(`${origin}/tests/browser/parity-material-render-state-harness.html?backend=${backend}`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => (window as unknown as { __PARITY_S04__?: unknown }).__PARITY_S04__ !== undefined, undefined, { timeout: 240_000 });
  const result = await page.evaluate(() => (window as unknown as { __PARITY_S04__: HarnessResult }).__PARITY_S04__);
  expect(result.status === "error" ? result.error : "", "harness must run to completion").toBe("");
  expect(pageErrors, "no uncaught page error").toEqual([]);
  if (result.status !== "ready") throw new Error("harness did not finish");
  expect(result.cases.length, "every case is reported").toBeGreaterThanOrEqual(24);

  const out = process.env.PARITY_S04_OUT;
  if (out) {
    const dir = join(out, backend);
    mkdirSync(dir, { recursive: true });
    for (const entry of result.cases) if (entry.dataUrl) writeFileSync(join(dir, `${entry.id}.png`), Buffer.from(entry.dataUrl.split(",")[1]!, "base64"));
    writeFileSync(join(dir, "probes.json"), JSON.stringify(result.cases.map(({ dataUrl: _dataUrl, ...rest }) => rest), null, 2));
  }
  return result.cases;
}

function assertCases(cases: readonly CaseResult[], backend: string): void {
  const byId = new Map(cases.map((entry) => [entry.id, entry]));
  const at = (id: string): CaseResult => {
    const entry = byId.get(id);
    if (!entry) throw new Error(`harness did not report case ${id}`);
    expect(entry.failure ?? "", `${backend} ${id}: the case must mount and draw`).toBe("");
    expect([entry.width, entry.height], `${backend} ${id}: frame size`).toEqual([96, 96]);
    expect(entry.errors, `${backend} ${id}: renderer errors`).toEqual([]);
    expect(entry.backend, `${backend} ${id}: back end`).toBe(backend);
    expect(entry.drawCalls, `${backend} ${id}: draw calls`).toBeGreaterThan(0);
    return entry;
  };
  const label = (id: string, where: string) => `${backend} ${id} ${where}`;

  // Reference: the nearer green quad wins in the middle, the far red quad shows around it.
  const reference = at("depth-default");
  expectColor(reference.probes.center, GREEN, label("depth-default", "center"));
  expectColor(reference.probes.ring, RED, label("depth-default", "ring"));
  expectColor(reference.probes.outer, BLACK, label("depth-default", "outer"));

  // depthFunc "always" and depthTest false: the far red quad, drawn last, covers the nearer green quad.
  for (const id of ["depth-func-always", "depth-test-off", "custom-depth-func-always"]) {
    expectColor(at(id).probes.center, RED, label(id, "center"));
    expectColor(at(id).probes.ring, RED, label(id, "ring"));
  }
  // depthFunc "never": the green quad is never drawn.
  expectColor(at("depth-func-never").probes.center, RED, label("depth-func-never", "center"));
  // depthFunc "greater": red is drawn only where the nearer green quad wrote depth first.
  expectColor(at("depth-func-greater").probes.center, RED, label("depth-func-greater", "center"));
  expectColor(at("depth-func-greater").probes.ring, BLACK, label("depth-func-greater", "ring"));
  // depthWrite false: the near green quad leaves no depth behind, so the far red quad covers it.
  expectColor(at("depth-write-off").probes.center, RED, label("depth-write-off", "center"));

  // Polygon offset between two coplanar quads.
  expectColor(at("coplanar-default").probes.center, RED, label("coplanar-default", "center"));
  expect(at("coplanar-default").redShare, label("coplanar-default", "red share")).toBeGreaterThan(0.95);
  expectColor(at("polygon-offset-push").probes.center, GREEN, label("polygon-offset-push", "center"));
  expectColor(at("polygon-offset-push").probes.ring, GREEN, label("polygon-offset-push", "ring"));
  // No z-fighting: not one red pixel survives across the whole quad.
  expect(at("polygon-offset-push").redShare, label("polygon-offset-push", "red share")).toBe(0);
  expectColor(at("coplanar-less-no-offset").probes.center, GREEN, label("coplanar-less-no-offset", "center"));
  expect(at("coplanar-less-no-offset").redShare, label("coplanar-less-no-offset", "red share")).toBe(0);
  expectColor(at("polygon-offset-pull").probes.center, RED, label("polygon-offset-pull", "center"));
  expectColor(at("polygon-offset-pull").probes.ring, GREEN, label("polygon-offset-pull", "ring"));
  // The decal covers its whole footprint (0.7 of a 2-unit view: 34% of the central 60% square).
  expect(at("polygon-offset-pull").redShare, label("polygon-offset-pull", "red share")).toBeGreaterThan(0.3);
  expect(at("polygon-offset-pull").redShare, label("polygon-offset-pull", "red share")).toBeLessThan(0.38);

  // Colour write mask.
  expectColor(at("color-write-no-red").probes.center, CYAN, label("color-write-no-red", "center"));
  expectColor(at("color-write-off-occluder").probes.center, BLACK, label("color-write-off-occluder", "center"));
  expectColor(at("color-write-off-occluder").probes.ring, RED, label("color-write-off-occluder", "ring"));

  // Stencil.
  expectColor(at("stencil-equal").probes.center, RED, label("stencil-equal", "center"));
  expectColor(at("stencil-equal").probes.ring, BLACK, label("stencil-equal", "ring"));
  expectColor(at("stencil-equal").probes.outer, BLACK, label("stencil-equal", "outer"));
  expectColor(at("stencil-not-equal").probes.center, BLACK, label("stencil-not-equal", "center"));
  expectColor(at("stencil-not-equal").probes.ring, RED, label("stencil-not-equal", "ring"));
  expectColor(at("stencil-not-equal").probes.outer, RED, label("stencil-not-equal", "outer"));
  expectColor(at("stencil-func-mask").probes.center, RED, label("stencil-func-mask", "center"));
  expectColor(at("stencil-func-mask").probes.ring, BLACK, label("stencil-func-mask", "ring"));
  expectColor(at("stencil-write-mask-zero").probes.center, BLACK, label("stencil-write-mask-zero", "center"));
  expect(at("stencil-write-mask-zero").redShare, label("stencil-write-mask-zero", "red share")).toBe(0);
  expectColor(at("stencil-z-fail").probes.center, RED, label("stencil-z-fail", "center"));
  expectColor(at("stencil-z-fail").probes.ring, BLUE, label("stencil-z-fail", "ring"));

  // Custom blend equations and factors.
  expectColor(at("blend-add").probes.center, YELLOW, label("blend-add", "center"));
  expectColor(at("blend-add").probes.ring, GREEN, label("blend-add", "ring"));
  expectColor(at("blend-reverse-subtract").probes.center, CYAN, label("blend-reverse-subtract", "center"));
  expectColor(at("blend-reverse-subtract").probes.ring, WHITE, label("blend-reverse-subtract", "ring"));
  expectColor(at("blend-min").probes.center, BLACK, label("blend-min", "center"));
  expectColor(at("blend-min").probes.ring, GREEN, label("blend-min", "ring"));
  // 0.5 * red + 0.5 * green in linear light is 188 after the sRGB transfer.
  expectColor(at("blend-constant").probes.center, [188, 188, 0], label("blend-constant", "center"), 12);

  // side: "front" hides the quad inside the box; "back" draws the inner faces only, so the quad in front of the
  // far wall is visible through the culled near wall.
  expectColor(at("side-front-box").probes.center, RED, label("side-front-box", "center"));
  expectColor(at("side-front-box").probes.boxWall, RED, label("side-front-box", "box wall"));
  expectColor(at("side-back-box").probes.center, GREEN, label("side-back-box", "center"));
  expectColor(at("side-back-box").probes.boxWall, RED, label("side-back-box", "box wall"));
}

test.describe("r187 parity s04: material render-state options change the rendered pixels", () => {
  let server: ExampleDevServer;

  test.beforeAll(async () => {
    server = await startExampleDevServer();
  });

  test.afterAll(async () => {
    await server.close();
  });

  test("WebGL2: depth, polygon offset, colour mask, stencil, custom blend and side change the pixels", async ({ page }) => {
    test.setTimeout(300_000);
    assertCases(await runHarness(page, server.origin, "webgl2"), "webgl2");
  });
});
