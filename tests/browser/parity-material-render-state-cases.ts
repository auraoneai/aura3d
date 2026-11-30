import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page } from "@playwright/test";

/**
 * three.js r187 parity (s04): shared driver and pixel assertions for the material render-state cases.
 *
 * The harness (`parity-material-render-state-harness.ts`) draws one scene per option through the public
 * `@aura3d/engine` entry with unlit materials, a black background and tone mapping off, so a pixel is one of the pure
 * material colours. `parity-material-render-state.spec.ts` runs the cases on WebGL2 and
 * `parity-material-render-state-webgpu.spec.ts` runs the same cases, with the same assertions, on WebGPU.
 *
 * Set `PARITY_S04_OUT=<dir>` to save every frame as a PNG and the raw probe values as JSON.
 */
type Rgba = readonly [number, number, number, number];
interface CaseResult {
  readonly id: string; readonly backend: string; readonly drawCalls: number; readonly errors: readonly string[]; readonly warnings: readonly string[];
  readonly shaderFailures: readonly string[];
  readonly probes: { readonly center: Rgba; readonly ring: Rgba; readonly outer: Rgba; readonly boxWall: Rgba; readonly corner: Rgba; readonly face: Rgba; readonly edge: Rgba };
  readonly redShare: number; readonly litShare: number; readonly width: number; readonly height: number; readonly dataUrl: string; readonly failure?: string;
  readonly facets: { readonly plateaus: number; readonly largestStep: number; readonly surfacePixels: number };
}
type HarnessResult = { readonly status: "ready"; readonly backend: string; readonly requested: string; readonly cases: readonly CaseResult[]; readonly builders: readonly string[] } | { readonly status: "error"; readonly error: string };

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

/** Runs the harness on one back end. `prefix` limits the run to the cases whose id starts with it. */
export async function runHarness(page: Page, origin: string, backend: "webgl2" | "webgpu", prefix?: string): Promise<readonly CaseResult[]> {
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.evaluate(() => { delete (window as unknown as { __PARITY_S04__?: unknown }).__PARITY_S04__; });
  await page.goto(`${origin}/tests/browser/parity-material-render-state-harness.html?backend=${backend}${prefix ? `&prefix=${encodeURIComponent(prefix)}` : ""}`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => (window as unknown as { __PARITY_S04__?: unknown }).__PARITY_S04__ !== undefined, undefined, { timeout: 240_000 });
  const result = await page.evaluate(() => (window as unknown as { __PARITY_S04__: HarnessResult }).__PARITY_S04__);
  expect(result.status === "error" ? result.error : "", "harness must run to completion").toBe("");
  expect(pageErrors, "no uncaught page error").toEqual([]);
  if (result.status !== "ready") throw new Error("harness did not finish");
  expect(result.cases.length, "every case is reported").toBeGreaterThanOrEqual(prefix ? 1 : 86);

  const out = process.env.PARITY_S04_OUT;
  if (out && !prefix) {
    const dir = join(out, backend);
    mkdirSync(dir, { recursive: true });
    for (const entry of result.cases) if (entry.dataUrl) writeFileSync(join(dir, `${entry.id}.png`), Buffer.from(entry.dataUrl.split(",")[1]!, "base64"));
    writeFileSync(join(dir, "probes.json"), JSON.stringify(result.cases.map(({ dataUrl: _dataUrl, ...rest }) => rest), null, 2));
  }
  return result.cases;
}

export function assertCases(cases: readonly CaseResult[], backend: string): void {
  const byId = new Map(cases.map((entry) => [entry.id, entry]));
  const at = (id: string): CaseResult => {
    const entry = byId.get(id);
    if (!entry) throw new Error(`harness did not report case ${id}`);
    expect(entry.failure ?? "", `${backend} ${id}: the case must mount and draw`).toBe("");
    expect([entry.width, entry.height], `${backend} ${id}: frame size`).toEqual([96, 96]);
    expect(entry.errors, `${backend} ${id}: renderer errors`).toEqual([]);
    expect(entry.shaderFailures, `${backend} ${id}: shader failures`).toEqual([]);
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
  // The black background is black (a float scene target presented it as [6, 6, 6]).
  expectColor(reference.probes.corner, BLACK, label("depth-default", "corner"), 1);

  // depthFunc "always" and depthTest false: the far red quad, drawn last, covers the nearer green quad.
  // Control for the custom shader: without the option the far red quad loses the depth test in the middle.
  expectColor(at("custom-depth-default").probes.center, GREEN, label("custom-depth-default", "center"));
  expectColor(at("custom-depth-default").probes.ring, RED, label("custom-depth-default", "ring"));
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

  // flatShading: the same coarse sphere (smooth vertex normals) is a continuous gradient when smooth and one
  // brightness per triangle when flat. Across the middle row the flat sphere has hard steps between facets.
  const smooth = at("shading-smooth").facets;
  const flat = at("shading-flat").facets;
  expect(smooth.surfacePixels, label("shading-smooth", "surface pixels")).toBeGreaterThan(50);
  expect(smooth.largestStep, label("shading-smooth", "largest brightness step")).toBeLessThan(30);
  expect(flat.largestStep, label("shading-flat", "largest brightness step")).toBeGreaterThan(50);
  expect(flat.plateaus, label("shading-flat", "brightness plateaus")).toBeGreaterThanOrEqual(3);
  expect(flat.largestStep, label("shading-flat", "step against smooth")).toBeGreaterThan(smooth.largestStep * 2);

  // side: "front" hides the quad inside the box; "back" draws the inner faces only, so the quad in front of the
  // far wall is visible through the culled near wall.
  expectColor(at("side-front-box").probes.center, RED, label("side-front-box", "center"));
  expectColor(at("side-front-box").probes.boxWall, RED, label("side-front-box", "box wall"));
  expectColor(at("side-back-box").probes.center, GREEN, label("side-back-box", "center"));
  expectColor(at("side-back-box").probes.boxWall, RED, label("side-back-box", "box wall"));

  // A blended draw attenuates what is behind it by (1 - alpha), over the background colour as over geometry.
  // 0.5 in linear light is 188 after the sRGB transfer.
  expectColor(at("alpha-over-background").probes.center, [188, 0, 188], label("alpha-over-background", "center"), 6);
  expectColor(at("alpha-over-background").probes.ring, BLUE, label("alpha-over-background", "ring"), 6);
  expectColor(at("alpha-black-over-white-background").probes.center, [188, 188, 188], label("alpha-black-over-white-background", "center"), 6);
  expectColor(at("alpha-black-over-white-background").probes.ring, WHITE, label("alpha-black-over-white-background", "ring"), 6);
  // "#ff8000" is [1, 0.216, 0] in linear light: half of it is [188, 75, 0].
  expectColor(at("alpha-black-over-orange-background").probes.center, [188, 75, 0], label("alpha-black-over-orange-background", "center"), 6);
  // Premultiplied: the source is added in full and the background keeps (1 - alpha).
  expectColor(at("alpha-premultiplied-over-background").probes.center, [255, 0, 188], label("alpha-premultiplied-over-background", "center"), 6);
  expectColor(at("alpha-custom-over-background").probes.center, [188, 0, 188], label("alpha-custom-over-background", "center"), 6);
  expectColor(at("alpha-over-opaque").probes.center, [188, 0, 188], label("alpha-over-opaque", "center"), 6);
  expectColor(at("alpha-over-opaque").probes.ring, BLUE, label("alpha-over-opaque", "ring"), 6);
  expectColor(at("alpha-over-opaque").probes.outer, GREEN, label("alpha-over-opaque", "outer"), 6);
  // Over an environment background the expected value is derived from the background the same frame shows next to
  // the quad: black at 0.5 halves it in linear light, red at 0.5 adds half of red to half of it.
  // The outdoor preset is a blue sky (not the plain white drawn while it loads); the softbox preset is mid grey.
  const overEnvironment = at("alpha-over-environment");
  const sky = overEnvironment.probes.ring;
  expect(sky[2] - sky[0], label("alpha-over-environment", `the sky is drawn as the background, ring [${sky.join(", ")}]`)).toBeGreaterThan(20);
  expectColor(overEnvironment.probes.center, halfOf(sky), label("alpha-over-environment", "center"), 6);
  const redOverEnvironment = at("alpha-red-over-environment");
  const softbox = redOverEnvironment.probes.ring;
  expect(Math.max(...softbox.slice(0, 3)), label("alpha-red-over-environment", `the softbox is drawn as the background, ring [${softbox.join(", ")}]`)).toBeGreaterThan(100);
  expect(Math.max(...softbox.slice(0, 3)), label("alpha-red-over-environment", `the softbox has arrived, ring [${softbox.join(", ")}]`)).toBeLessThan(240);
  expectColor(redOverEnvironment.probes.center, halfOf(softbox, [1, 0, 0]), label("alpha-red-over-environment", "center"), 6);
}

/**
 * The neutral tone curve (s04b). A plain app presents through Khronos PBR Neutral: white (1, 1, 1) loses the 0.04 dark
 * offset and is compressed above the 0.76 knee to 0.869, which is 238 after the sRGB transfer; the background shows
 * as authored. An authored `toneMapping: "neutral"` keeps the per-channel curve x (1 + x / 7.5) / (1 + x), which maps
 * white to 0.567, 196 after the transfer.
 */
export function assertToneCases(cases: readonly CaseResult[], backend: string): void {
  const byId = new Map(cases.map((entry) => [entry.id, entry]));
  const at = (id: string): CaseResult => {
    const entry = byId.get(id);
    if (!entry) throw new Error(`harness did not report case ${id}`);
    expect(entry.failure ?? "", `${backend} ${id}: the case must mount and draw`).toBe("");
    expect(entry.errors, `${backend} ${id}: renderer errors`).toEqual([]);
    expect(entry.shaderFailures, `${backend} ${id}: shader failures`).toEqual([]);
    expect(entry.backend, `${backend} ${id}: back end`).toBe(backend);
    return entry;
  };
  const expected: Readonly<Record<string, readonly [number, number, number]>> = {
    "tone-plain-red": [240, 28, 28], "tone-plain-white": [238, 238, 238], "tone-plain-grey": [113, 113, 113],
    "tone-neutral-red": [196, 0, 0], "tone-neutral-white": [196, 196, 196], "tone-neutral-grey": [116, 116, 116]
  };
  for (const [id, colour] of Object.entries(expected)) expectColor(at(id).probes.center, colour, `${backend} ${id} center`, 3);
  // The plain background is pre-inverted through the same curve, so it presents as authored.
  expectColor(at("tone-plain-background").probes.ring, [64, 64, 128], `${backend} tone-plain-background ring`, 3);
  expectColor(at("tone-plain-background").probes.corner, [64, 64, 128], `${backend} tone-plain-background corner`, 3);
}

/** The builders the option carrier wraps and the harness draws (`material.shadow` draws nothing without a shadow). */
const CARRIED_BUILDERS = ["toon", "matcap", "normal", "depth", "distance", "strata", "caustics", "node", "basic", "lambert", "phong"] as const;

/**
 * The builders with their own option types (s04b). Control: the builder's surface is drawn in the middle and around
 * it. With `stencil: { func: "not-equal", ref: 1 }` on the same builder the surface is still drawn around the mask
 * and the middle, where the mask wrote 1, shows the black background.
 */
export function assertBuilderCases(cases: readonly CaseResult[], backend: string): void {
  const byId = new Map(cases.map((entry) => [entry.id, entry]));
  const at = (id: string): CaseResult => {
    const entry = byId.get(id);
    if (!entry) throw new Error(`harness did not report case ${id}`);
    expect(entry.failure ?? "", `${backend} ${id}: the case must mount and draw`).toBe("");
    expect(entry.errors, `${backend} ${id}: renderer errors`).toEqual([]);
    expect(entry.shaderFailures, `${backend} ${id}: shader failures`).toEqual([]);
    expect(entry.backend, `${backend} ${id}: back end`).toBe(backend);
    return entry;
  };
  const brightness = (pixel: Rgba): number => pixel[0] + pixel[1] + pixel[2];
  for (const name of CARRIED_BUILDERS) {
    const control = at(`builder-${name}-control`).probes;
    const masked = at(`builder-${name}-stencil`).probes;
    const text = (pixel: Rgba) => `[${pixel.join(", ")}]`;
    expect(brightness(control.center), `${backend} material.${name} control: the surface is drawn in the middle ${text(control.center)}`).toBeGreaterThan(40);
    expect(brightness(masked.ring), `${backend} material.${name} with stencil: the surface is drawn around the mask ${text(masked.ring)}`).toBeGreaterThan(40);
    expectColor(masked.ring, [control.ring[0], control.ring[1], control.ring[2]], `${backend} material.${name} with stencil: ring matches the control`, 6);
    expectColor(masked.center, BLACK, `${backend} material.${name} with stencil: the masked middle is the background`, 4);
  }
  expectColor(at("builder-toon-depth-func-always").probes.center, RED, `${backend} material.toon depthFunc always: center`, 12);
  expectColor(at("builder-toon-depth-func-always").probes.ring, RED, `${backend} material.toon depthFunc always: ring`, 12);
  const preview = at("builder-depth-control").probes.center;
  const noRed = at("builder-depth-color-write-no-red").probes.center;
  expect(preview[0], `${backend} material.depth control is grey [${preview.join(", ")}]`).toBeGreaterThan(40);
  expectColor(noRed, [0, preview[1], preview[2]], `${backend} material.depth colorWrite without red`, 4);
}

/**
 * Imported models (s04b): the options on materials the glTF loader created, per material name and for the whole
 * model. The file has a far red quad (material "Far") and a nearer green quad ("Near"); a second file has two
 * coplanar quads ("A" red, "B" green); a third a coarse lit sphere.
 */
export function assertModelCases(cases: readonly CaseResult[], backend: string): void {
  const byId = new Map(cases.map((entry) => [entry.id, entry]));
  const at = (id: string): CaseResult => {
    const entry = byId.get(id);
    if (!entry) throw new Error(`harness did not report case ${id}`);
    expect(entry.failure ?? "", `${backend} ${id}: the model must load, mount and draw`).toBe("");
    expect(entry.errors, `${backend} ${id}: renderer errors`).toEqual([]);
    expect(entry.shaderFailures, `${backend} ${id}: shader failures`).toEqual([]);
    expect(entry.backend, `${backend} ${id}: back end`).toBe(backend);
    expect(entry.drawCalls, `${backend} ${id}: draw calls`).toBeGreaterThan(0);
    return entry;
  };
  const label = (id: string, where: string) => `${backend} ${id} ${where}`;
  // Control: the nearer green quad covers the middle of the far red quad.
  expectColor(at("model-control").probes.center, GREEN, label("model-control", "center"), 12);
  expectColor(at("model-control").probes.ring, RED, label("model-control", "ring"), 12);
  expectColor(at("model-control").probes.outer, BLACK, label("model-control", "outer"), 12);
  // depthFunc "never" and side "back" on the material named "Near": that quad is gone, the far one shows.
  for (const id of ["model-named-depth-func-never", "model-named-side-back"]) {
    expectColor(at(id).probes.center, RED, label(id, "center"), 12);
    expectColor(at(id).probes.ring, RED, label(id, "ring"), 12);
  }
  // colorWrite without green on "Near" only: the middle is black, the far quad keeps its red.
  expectColor(at("model-named-color-write").probes.center, BLACK, label("model-named-color-write", "center"), 12);
  expectColor(at("model-named-color-write").probes.ring, RED, label("model-named-color-write", "ring"), 12);
  // colorWrite without red on every material: the far red quad draws nothing visible, the green one is unchanged.
  expectColor(at("model-all-color-write").probes.center, GREEN, label("model-all-color-write", "center"), 12);
  expectColor(at("model-all-color-write").probes.ring, BLACK, label("model-all-color-write", "ring"), 12);
  // polygonOffset decides between two coplanar materials: the one pulled toward the camera wins everywhere.
  expectColor(at("model-polygon-offset-a").probes.center, RED, label("model-polygon-offset-a", "center"), 12);
  expect(at("model-polygon-offset-a").redShare, label("model-polygon-offset-a", "red share")).toBeGreaterThan(0.95);
  expectColor(at("model-polygon-offset-b").probes.center, GREEN, label("model-polygon-offset-b", "center"), 12);
  expect(at("model-polygon-offset-b").redShare, label("model-polygon-offset-b", "red share")).toBe(0);
  // flatShading on a loaded material: the coarse sphere shows hard steps between facets.
  const smooth = at("model-shading-smooth").facets;
  const flat = at("model-shading-flat").facets;
  expect(smooth.surfacePixels, label("model-shading-smooth", "surface pixels")).toBeGreaterThan(50);
  expect(smooth.largestStep, label("model-shading-smooth", "largest brightness step")).toBeLessThan(30);
  expect(flat.largestStep, label("model-shading-flat", "largest brightness step")).toBeGreaterThan(50);
  expect(flat.largestStep, label("model-shading-flat", "step against smooth")).toBeGreaterThan(smooth.largestStep * 2);
}

/**
 * wireframe (s04b): the triangle edges of the mesh as one-pixel lines, the faces empty. The box is 1.2 wide in a
 * 2-unit view: `face` is inside its front face away from every edge and diagonal, `edge` is on its top edge (a
 * 5x5 mean over a one-pixel line reads about a fifth of the line colour).
 */
export function assertWireframeCases(cases: readonly CaseResult[], backend: string): void {
  const byId = new Map(cases.map((entry) => [entry.id, entry]));
  const at = (id: string): CaseResult => {
    const entry = byId.get(id);
    if (!entry) throw new Error(`harness did not report case ${id}`);
    expect(entry.failure ?? "", `${backend} ${id}: the case must mount and draw`).toBe("");
    expect(entry.errors, `${backend} ${id}: renderer errors`).toEqual([]);
    expect(entry.shaderFailures, `${backend} ${id}: shader failures`).toEqual([]);
    expect(entry.backend, `${backend} ${id}: back end`).toBe(backend);
    expect(entry.drawCalls, `${backend} ${id}: draw calls`).toBeGreaterThan(0);
    return entry;
  };
  const label = (id: string, where: string) => `${backend} ${id} ${where}`;
  const solid = at("wire-solid");
  expectColor(solid.probes.face, [250, 0, 0], label("wire-solid", "face"), 12);
  expect(solid.litShare, label("wire-solid", "share of the frame drawn")).toBeGreaterThan(0.3);
  // The same box as a wireframe, on every kind of material: the face is empty, the edge is drawn, and the frame
  // holds a small fraction of the pixels the solid box covers.
  for (const id of ["wire-pbr", "wire-custom", "wire-toon", "wire-side-back", "wire-live-on"]) {
    const wire = at(id);
    expectColor(wire.probes.face, BLACK, label(id, "face"), 4);
    expect(wire.probes.edge[0], label(id, `edge [${wire.probes.edge.join(", ")}]`)).toBeGreaterThan(40);
    expect(wire.probes.center[0], label(id, `centre, where the diagonals cross [${wire.probes.center.join(", ")}]`)).toBeGreaterThan(80);
    expect(wire.litShare, label(id, "share of the frame drawn")).toBeGreaterThan(0.04);
    expect(wire.litShare, label(id, "share of the frame drawn")).toBeLessThan(solid.litShare / 3);
  }
  // Switched off again on a live material: the solid box is back.
  expectColor(at("wire-live-off-again").probes.face, [250, 0, 0], label("wire-live-off-again", "face"), 12);
  expect(at("wire-live-off-again").litShare, label("wire-live-off-again", "share of the frame drawn")).toBeGreaterThan(0.3);
  // The lines carry the material's lighting: a lit sphere draws a cage, not a disc.
  expect(at("wire-lit-sphere").litShare, label("wire-lit-sphere", "share of the frame drawn")).toBeGreaterThan(0.05);
  expect(at("wire-lit-sphere").litShare, label("wire-lit-sphere", "share of the frame drawn")).toBeLessThan(0.2);
  // The lines are depth tested: a solid quad in front hides the diagonals behind it.
  expectColor(at("wire-depth").probes.center, GREEN, label("wire-depth", "center"), 4);
  expect(at("wire-depth").probes.edge[0], label("wire-depth", "edge")).toBeGreaterThan(40);
  // Imported model, one material: "Near" is a cage, so the solid "Far" quad shows through its face.
  const named = at("wire-model-named");
  expectColor(named.probes.face, RED, label("wire-model-named", "face"), 12);
  expect(named.probes.center[1], label("wire-model-named", `centre, on the near diagonal [${named.probes.center.join(", ")}]`)).toBeGreaterThan(40);
  // Imported model, every material: both quads are cages.
  const all = at("wire-model-all");
  expectColor(all.probes.face, BLACK, label("wire-model-all", "face"), 4);
  expect(all.probes.edge[0], label("wire-model-all", "edge of the far quad")).toBeGreaterThan(40);
  expect(all.litShare, label("wire-model-all", "share of the frame drawn")).toBeLessThan(0.15);
}

/**
 * Compares the cases whose id starts with `prefix` between two back ends, probe by probe. `tolerance` is in levels
 * of 255 per channel.
 */
export function assertBackendsAgree(left: readonly CaseResult[], right: readonly CaseResult[], prefix: string, tolerance: number): number {
  const other = new Map(right.map((entry) => [entry.id, entry]));
  let compared = 0;
  let worst = 0;
  for (const entry of left) {
    if (!entry.id.startsWith(prefix)) continue;
    const twin = other.get(entry.id);
    if (!twin) throw new Error(`the other back end did not report case ${entry.id}`);
    for (const name of ["center", "ring", "outer", "corner"] as const) {
      for (let channel = 0; channel < 3; channel += 1) {
        const difference = Math.abs(entry.probes[name][channel]! - twin.probes[name][channel]!);
        worst = Math.max(worst, difference);
        expect(difference, `${entry.id} ${name} channel ${channel}: ${entry.backend} [${entry.probes[name].join(", ")}] against ${twin.backend} [${twin.probes[name].join(", ")}]`).toBeLessThanOrEqual(tolerance);
      }
    }
    compared += 1;
  }
  expect(compared, `cases starting with ${prefix}`).toBeGreaterThan(0);
  return worst;
}

const toLinear = (value: number): number => { const c = value / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const toSrgb = (value: number): number => Math.round(255 * (value <= 0.0031308 ? value * 12.92 : 1.055 * Math.min(1, value) ** (1 / 2.4) - 0.055));

/** What alpha blending at 0.5 leaves of a displayed colour: half of it plus half of `source`, in linear light. */
function halfOf(behind: Rgba, source: readonly [number, number, number] = [0, 0, 0]): [number, number, number] {
  return [0, 1, 2].map((channel) => toSrgb(0.5 * toLinear(behind[channel]!) + 0.5 * source[channel]!)) as [number, number, number];
}
