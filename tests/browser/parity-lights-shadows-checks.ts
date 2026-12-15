import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";

/**
 * three.js r187 parity, step 9: pixel and counter checks for lights and shadows on WebGL2 and on WebGPU. Frames are
 * 256 x 256 with tone mapping off.
 *
 * `parity-lights-shadows.spec.ts` runs these on WebGL2 and `parity-lights-shadows-webgpu.spec.ts` on WebGPU. A WebGPU
 * run without an adapter fails; it is never skipped into a pass.
 */
export type Backend = "webgl2" | "webgpu";
interface Frame { readonly rgba: string; readonly png: string }
type Metrics = Readonly<Record<string, number>>;
interface CaseResult { readonly backend: string; readonly frames: Readonly<Record<string, Frame>>; readonly metrics: Readonly<Record<string, Metrics>>; readonly errors: readonly string[] }
interface Run { readonly frames: Readonly<Record<string, Buffer>>; readonly metrics: Readonly<Record<string, Metrics>> }

const SIZE = 256;
const SHOTS = process.env.S09_SHOT_DIR ?? (process.env.AURA3D_RUN_ID
  ? join("tests", "reports", "parity-s09-lights")
  : join(tmpdir(), "parity-s09-lights", "shots"));

/** Mean of red, green and blue at a pixel. */
const luma = (frame: Buffer, x: number, y: number): number => {
  const offset = (y * SIZE + x) * 4;
  return (frame[offset]! + frame[offset + 1]! + frame[offset + 2]!) / 3;
};
/** Mean luma of a square block of half side `r`. */
const meanLuma = (frame: Buffer, cx: number, cy: number, r = 2): number => {
  let sum = 0;
  for (let y = cy - r; y <= cy + r; y += 1) for (let x = cx - r; x <= cx + r; x += 1) sum += luma(frame, x, y);
  return sum / ((2 * r + 1) * (2 * r + 1));
};
/** Pixels whose luma dropped by more than `threshold` from `lit` to `shadowed`. */
const darkened = (lit: Buffer, shadowed: Buffer, threshold: number): number => {
  let count = 0;
  for (let y = 0; y < SIZE; y += 1) for (let x = 0; x < SIZE; x += 1) if (luma(lit, x, y) - luma(shadowed, x, y) > threshold) count += 1;
  return count;
};

async function run(page: Page, origin: string, id: string, backend: Backend): Promise<Run> {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
  // A scene without lights gets the cold-start look (floor, lights, grade); these frames must render as authored.
  await page.goto(`${origin}/tests/browser/parity-lights-shadows-harness.html?a3d-cold-start-look=0`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => window.__S09_LIGHTS__ !== undefined, undefined, { timeout: 120_000 });
  const result = await page.evaluate(async ([caseId, requested]) => {
    try {
      return await window.__S09_LIGHTS__!.run(caseId!, requested as "webgl2" | "webgpu");
    } catch (error) {
      return { backend: "none", frames: {}, metrics: {}, errors: [error instanceof Error ? error.stack ?? error.message : String(error)] };
    }
  }, [id, backend] as const) as CaseResult;
  mkdirSync(SHOTS, { recursive: true });
  const frames: Record<string, Buffer> = {};
  for (const [name, frame] of Object.entries(result.frames)) {
    frames[name] = Buffer.from(frame.rgba, "base64");
    writeFileSync(join(SHOTS, `${backend}-${id}-${name}.png`), Buffer.from(frame.png.split(",")[1]!, "base64"));
  }
  writeFileSync(join(SHOTS, `${backend}-${id}-metrics.json`), `${JSON.stringify(result.metrics, null, 2)}\n`);
  expect([...result.errors, ...errors], `${backend} ${id}`).toEqual([]);
  expect(result.backend).toBe(backend);
  return { frames, metrics: result.metrics };
}

declare global {
  interface Window { __S09_LIGHTS__?: { readonly cases: readonly string[]; run(id: string, backend: "webgl2" | "webgpu"): Promise<CaseResult> } }
}

/** Registers every rendered check for one backend. */
export function defineLightsShadowsTests(backend: Backend): void {
  test.describe(`parity: lights and shadows (${backend})`, () => {
    test.setTimeout(300_000);
    let server: ExampleDevServer;
    test.beforeAll(async () => { server = await startExampleDevServer(); });
    test.afterAll(async () => { await server.close(); });

    test(`a directional light with a fixed shadow box casts a shadow`, async ({ page }) => {
      const { frames, metrics } = await run(page, server.origin, "baseline", backend);
      const count = darkened(frames.unshadowed!, frames.shadowed!, 40);
      expect(count).toBeGreaterThan(300);
      expect(count).toBeLessThan(SIZE * SIZE / 3);
      // The shadow pass draws the caster once more than the unshadowed frame.
      expect(metrics.shadowed!.drawCalls).toBeGreaterThan(metrics.unshadowed!.drawCalls!);
      void meanLuma;
    });

    test(`two point lights each cast a separate shadow of the same object`, async ({ page }) => {
      const { frames, metrics } = await run(page, server.origin, "pointLights", backend);
      // Pixels each frame darkens against the frame with no shadow, and where they are. The post is at x = 128; the
      // left light throws its shadow to the right of it and the right light to the left.
      const region = (name: string): { count: number; meanX: number; left: number; right: number } => {
        let count = 0; let sum = 0; let left = 0; let right = 0;
        for (let y = 0; y < SIZE; y += 1) for (let x = 0; x < SIZE; x += 1) {
          if (luma(frames.none!, x, y) - luma(frames[name]!, x, y) <= 20) continue;
          count += 1; sum += x;
          if (x < 118) left += 1;
          if (x > 138) right += 1;
        }
        return { count, meanX: count ? sum / count : -1, left, right };
      };
      const left = region("left");
      const right = region("right");
      const both = region("both");
      const budget = region("budget");
      expect(left.count).toBeGreaterThan(300);
      expect(right.count).toBeGreaterThan(300);
      expect(left.meanX).toBeGreaterThan(140);
      expect(left.left).toBe(0);
      expect(right.meanX).toBeLessThan(116);
      expect(right.right).toBe(0);
      // Both lights shadowed: both shadows are in the frame, each as large as when its light casts alone.
      expect(both.left).toBeGreaterThan(right.left * 0.9);
      expect(both.right).toBeGreaterThan(left.right * 0.9);
      expect(both.count).toBeGreaterThan((left.count + right.count) * 0.9);
      // The default budget (no `lighting.maxShadowedLights`) is unchanged: the first point light fills the atlas, so
      // only its shadow is drawn and the second light is reported as dropped.
      expect(budget.left).toBe(0);
      expect(budget.right).toBeGreaterThan(left.right * 0.9);
      expect(metrics.budget!.dropped).toBe(1);
      expect(metrics.both!.dropped).toBe(0);
      expect(metrics.budget!.auditDropped).toBe(1);
      expect(metrics.both!.auditDropped).toBe(0);
      expect(metrics.both!.localShadowLights).toBe(2);
      // Both atlas layouts submit only the two faces intersected by the
      // post. Neither adds any submissions on the next static frame.
      for (const name of ["both", "left", "right", "budget"]) {
        expect(metrics[name]!.dirtyDrawCalls! - metrics.none!.dirtyDrawCalls!, name).toBe(name === "both" ? 4 : 2);
        expect(metrics[name]!.drawCalls, name).toBe(metrics.none!.drawCalls);
      }
    });

    test(`with shadow auto update off the shadow stays until an update is requested, and no caster is drawn`, async ({ page }) => {
      const { frames, metrics } = await run(page, server.origin, "autoUpdate", backend);
      // The blocker's shadow on the floor (rows below the blocker itself): how many dark pixels and their mean column.
      const shadow = (name: string): { count: number; meanX: number } => {
        let count = 0; let sum = 0;
        for (let y = 100; y < SIZE; y += 1) for (let x = 0; x < SIZE; x += 1) if (luma(frames[name]!, x, y) < 60) { count += 1; sum += x; }
        return { count, meanX: count ? sum / count : -1 };
      };
      const live = shadow("live");
      expect(live.count).toBeGreaterThan(500);
      expect(live.meanX).toBeLessThan(80);
      // Updates off, caster moved from x = -3 to x = 3: the shadow has not moved.
      expect(Math.abs(shadow("frozenStart").meanX - live.meanX)).toBeLessThan(1);
      expect(Math.abs(shadow("frozenMoved").meanX - live.meanX)).toBeLessThan(1);
      expect(shadow("frozenMoved").count).toBe(live.count);
      // One requested update: the shadow is under the caster's new position, and stays there.
      expect(shadow("requested").meanX).toBeGreaterThan(180);
      expect(Math.abs(shadow("afterRequest").meanX - shadow("requested").meanX)).toBeLessThan(1);
      // Updates back on: the shadow follows the caster again (now in front of the camera, at the centre column).
      expect(Math.abs(shadow("liveAgain").meanX - 128)).toBeLessThan(12);
      // An app created with `lighting.shadowAutoUpdate: false` behaves the same from its first frame.
      expect(Math.abs(shadow("seededStart").meanX - live.meanX)).toBeLessThan(1);
      expect(Math.abs(shadow("seededMoved").meanX - live.meanX)).toBeLessThan(1);

      // Counters. A live frame draws the caster into the shadow map (one draw more than a frozen frame).
      const m = metrics;
      expect(m.live!.drawCalls! - m.frozenMoved!.drawCalls!).toBe(1);
      expect(m.frozenStart!.drawCalls).toBe(m.frozenMoved!.drawCalls);
      expect(m.requested!.drawCalls).toBe(m.live!.drawCalls);
      expect(m.afterRequest!.drawCalls).toBe(m.frozenMoved!.drawCalls);
      expect(m.liveAgain!.drawCalls).toBe(m.live!.drawCalls);
      // Shadow passes: turning updates off renders once more, then every frame reuses; the request adds exactly one.
      expect(m.frozenStart!.shadowRenders! - m.live!.shadowRenders!).toBe(1);
      expect(m.frozenMoved!.shadowRenders).toBe(m.frozenStart!.shadowRenders);
      expect(m.frozenMoved!.shadowReuses! - m.frozenStart!.shadowReuses!).toBeGreaterThanOrEqual(3);
      expect(m.requested!.shadowRenders! - m.frozenMoved!.shadowRenders!).toBe(1);
      expect(m.afterRequest!.shadowRenders).toBe(m.requested!.shadowRenders);
      expect(m.liveAgain!.shadowRenders! - m.afterRequest!.shadowRenders!).toBeGreaterThanOrEqual(3);
      expect(m.seededStart!.shadowRenders).toBe(1);
      expect(m.seededMoved!.shadowRenders).toBe(1);
      expect(m.seededMoved!.shadowReuses!).toBeGreaterThanOrEqual(6);

      // A point light's kept cube block: the post moved toward the camera, its shadow still starts where the post was
      // (right of the centre column, rows around the old post), and the frozen frame draws two casters fewer.
      const band = (name: string): number => {
        let count = 0;
        for (let y = 112; y < 142; y += 1) for (let x = 150; x < 250; x += 1) if (luma(frames[name]!, x, y) < 25) count += 1;
        return count;
      };
      expect(band("lampLive")).toBeGreaterThan(400);
      expect(Math.abs(band("lampFrozen") - band("lampLive"))).toBeLessThan(0.05 * band("lampLive"));
      expect(m.lampLive!.dirtyDrawCalls! - m.lampFrozen!.drawCalls!).toBe(2);
      expect(m.lampLive!.drawCalls).toBe(m.lampFrozen!.drawCalls);
    });

    test(`shadowSide selects the faces of a material that cast its shadow`, async ({ page }) => {
      const { frames, metrics } = await run(page, server.origin, "shadowSide", backend);
      // Pixels each frame darkens against the empty scene: the sheet's shadow on the floor (the sheet itself is lit
      // white when it faces the camera and culled when it faces away, so it never darkens the frame).
      const cast = (name: string): number => darkened(frames.none!, frames[name]!, 40);
      const full = cast("upDefault");
      expect(full).toBeGreaterThan(800);
      const same = (name: string): void => expect(Math.abs(cast(name) - full), name).toBeLessThan(0.05 * full);
      // A sheet whose front faces the light. Unset and "front" cast with the front faces; "back" has no face to draw.
      same("upFront");
      same("upDouble");
      expect(cast("upBack")).toBe(0);
      // A sheet whose front faces away from the light casts nothing by default (its back face is culled, as before);
      // "back" and "double" draw that back face into the shadow map.
      expect(cast("downDefault")).toBe(0);
      expect(cast("downFront")).toBe(0);
      same("downBack");
      same("downDouble");
      // The same on a classic material (`material.lambert`), whose shadow is drawn by its own depth program.
      same("lambertUpDefault");
      expect(cast("lambertUpBack")).toBe(0);
      expect(cast("lambertDownDefault")).toBe(0);
      same("lambertDownBack");
      // No extra draw: the option changes the cull mode of the caster's existing shadow draw.
      for (const name of ["upFront", "upBack", "upDouble", "downFront", "downBack", "downDouble"]) {
        expect(metrics[name]!.drawCalls, name).toBe(metrics.upDefault!.drawCalls);
      }
    });

    test("local and sun shadow widths increase monotonically from a binary edge", async ({ page }) => {
      const { frames, metrics } = await run(page, server.origin, "receiverRadius", backend);
      for (const kind of ["sun", "spot"] as const) {
        let previous = -1;
        for (const radius of [0, 1, 2, 4, 8]) {
          const id = kind + radius;
          const frame = frames[id]!;
          expect(metrics[id]![kind === "sun" ? "sunTaps" : "localTaps"], id).toBe(radius === 0 ? 1 : 25);
          expect(metrics[id]!.sunBlockers).toBe(0);
          // The upper edge crosses this band near y=90 for the sun and
          // y=81 for the spot. Measure intermediate shades relative to the
          // two endpoints to account for the spot's smooth falloff.
          let width = 0;
          for (let x = 124; x < 132; ++x) {
            const dark = luma(frame, x, 120);
            const lit = luma(frame, x, 48);
            expect(lit - dark, id).toBeGreaterThan(50);
            for (let y = 48; y <= 120; ++y) {
              const contrast = (luma(frame, x, y) - dark) / (lit - dark);
              if (contrast > 0.1 && contrast < 0.9) width += 1 / 8;
            }
          }
          if (radius === 0) expect(width, id).toBe(0);
          expect(width, id).toBeGreaterThan(previous);
          previous = width;
        }
      }
    });

    test(`contact hardening widens the penumbra with the distance from the occluder`, async ({ page }) => {
      const { frames, metrics } = await run(page, server.origin, "contactHardening", backend);
      // Top-down view, 32 px per world unit, mirrored: the wall stands at column 224 and its shadow runs left to
      // column 32. The light comes in at 45 degrees, so the shadow's side edge at column c is cast by the wall's
      // vertical edge at height (224 - c) / 32: the occluder is farther from the floor the farther left the column.
      // Width of the upper side edge at a column: pixels between 10% and 90% of the way from shadow to lit floor.
      const penumbra = (name: string, column: number): number => {
        let dark = 255; let lit = 0;
        for (let y = 0; y < 128; y += 1) { const value = luma(frames[name]!, column, y); dark = Math.min(dark, value); lit = Math.max(lit, value); }
        let width = 0;
        for (let y = 0; y < 128; y += 1) {
          const value = luma(frames[name]!, column, y);
          if (value > dark + 0.1 * (lit - dark) && value < lit - 0.1 * (lit - dark)) width += 1;
        }
        return width;
      };
      const columns = [100, 130, 160, 190] as const;
      const pcss = columns.map((column) => penumbra("pcss", column));
      const fixed = columns.map((column) => penumbra("fixed", column));
      const wide = columns.map((column) => penumbra("wide", column));
      expect(metrics.pcss).toMatchObject({ sunTaps: 48, sunBlockers: 16 });
      expect(metrics.economy).toMatchObject({ sunTaps: 24, sunBlockers: 8 });
      expect(metrics.fixed).toMatchObject({ sunTaps: 9, sunBlockers: 0 });
      expect(Math.max(...fixed) - Math.min(...fixed)).toBeLessThanOrEqual(1);
      // Occluder 5.5, 4.2, 2.8 and 1.5 world units from the floor: the penumbra narrows toward the wall.
      expect(pcss[0]!).toBeGreaterThan(pcss[1]!);
      expect(pcss[1]!).toBeGreaterThan(pcss[2]!);
      expect(pcss[2]!).toBeGreaterThan(pcss[3]!);
      expect(pcss[0]!).toBeGreaterThanOrEqual(3 * pcss[3]!);
      expect(pcss[3]!).toBeGreaterThanOrEqual(2);
      // Width follows lightSize x distance: 0.12 x 2.83 world units is 10.9 px across the whole penumbra at column
      // 160, of which the 10% to 90% band is about two thirds.
      expect(pcss[2]!).toBeGreaterThanOrEqual(5);
      expect(pcss[2]!).toBeLessThanOrEqual(11);
      // The fixed kernel (`filter: "pcf"`) has the same
      // narrow edge at every distance.
      for (const width of fixed) expect(width).toBeLessThanOrEqual(2);
      // Twice the light size, about twice the penumbra where the 32-texel cap is not reached.
      expect(wide[2]! / pcss[2]!).toBeGreaterThan(1.5);
      expect(wide[2]! / pcss[2]!).toBeLessThan(2.7);
      expect(wide[3]!).toBeGreaterThan(pcss[3]!);
      // The umbra is still fully dark and the lit floor is untouched (same value as with the fixed kernel).
      expect(luma(frames.pcss!, 190, 128)).toBeLessThan(4);
      expect(Math.abs(luma(frames.pcss!, 128, 30) - luma(frames.fixed!, 128, 30))).toBeLessThanOrEqual(1);
      // Grazing light (10 degrees above the floor): no self-shadowing on the lit floor. The post's shadow lies in the
      // bottom rows of this mirrored top-down view, so every floor pixel above row 190 must have the lit value, the
      // same value the fixed kernel gives.
      let low = 255; let high = 0;
      for (let y = 6; y < 190; y += 1) for (let x = 6; x < 250; x += 1) { const value = luma(frames.grazing!, x, y); low = Math.min(low, value); high = Math.max(high, value); }
      expect(high).toBeGreaterThan(40);
      expect(high - low).toBeLessThanOrEqual(2);
      expect(Math.abs(high - luma(frames.grazingFixed!, 128, 100))).toBeLessThanOrEqual(1);
      // The post's long shadow is there, and it is soft at its far end and sharp at the post.
      let postShadow = 0;
      for (let y = 200; y < 250; y += 1) for (let x = 0; x < SIZE; x += 1) if (luma(frames.grazing!, x, y) < 0.5 * high) postShadow += 1;
      expect(postShadow).toBeGreaterThan(300);
      // The default sun (cascades fitted to the camera, no fixed box). This view is 8 world units wide in a 1024 map,
      // so a texel is half the size of the box's and the 32-texel radius cap is reached sooner: the edge is soft
      // everywhere, narrower next to the wall, and stops widening once the cap is reached.
      const fitted = columns.map((column) => penumbra("cameraFit", column));
      console.log(`[s09] ${backend} penumbra px at columns ${columns.join(", ")}: box ${pcss.join(", ")}; camera fit ${fitted.join(", ")}; fixed kernel ${fixed.join(", ")}`);
      for (const width of fitted) expect(width).toBeGreaterThanOrEqual(3);
      expect(fitted[3]!).toBeLessThan(fitted[0]!);
      expect(fitted[0]!).toBeLessThan(pcss[0]!);
      // Cost: no extra draw and no extra shadow pass; the work is 48 shadow-map taps per shadowed pixel.
      expect(metrics.pcss!.drawCalls).toBe(metrics.fixed!.drawCalls);
      expect(metrics.pcss!.shadowRenders).toBe(metrics.fixed!.shadowRenders);
      // Reported, not asserted: frame time on this machine's software rasteriser is noisy.
      console.log(`[s09] ${backend} frame ms (256 x 256, median of 40): contact hardening ${metrics.pcss!.frameMsContactHardening!.toFixed(2)}, fixed 9-tap kernel ${metrics.pcss!.frameMsFixedKernel!.toFixed(2)}`);
    });

    test(`a spot light keeps its shadow under the per-light budget, and its shadow camera far plane and focus are read`, async ({ page }) => {
      const { frames, metrics } = await run(page, server.origin, "localShadowCameras", backend);
      // Mirrored top-down view: the post under the centre of the cone is left of the centre column, the post near the
      // rim of the cone is right of it. Pixels each frame darkens against the frame without shadows, per half.
      const halves = (name: string): { centre: number; rim: number } => {
        let centre = 0; let rim = 0;
        for (let y = 0; y < SIZE; y += 1) for (let x = 0; x < SIZE; x += 1) {
          if (luma(frames.none!, x, y) - luma(frames[name]!, x, y) <= 12) continue;
          if (x < 128) centre += 1; else rim += 1;
        }
        return { centre, rim };
      };
      // Without `lighting.maxShadowedLights`: a light that sets `shadow.camera` has its focus read all the same.
      const own = (name: string): { centre: number; rim: number } => {
        let centre = 0; let rim = 0;
        for (let y = 0; y < SIZE; y += 1) for (let x = 0; x < SIZE; x += 1) {
          if (luma(frames.ownNone!, x, y) - luma(frames[name]!, x, y) <= 12) continue;
          if (x < 128) centre += 1; else rim += 1;
        }
        return { centre, rim };
      };
      expect(own("ownDefault").rim).toBeGreaterThan(200);
      expect(own("ownFocus").rim).toBe(0);
      expect(own("ownFocus").centre).toBeGreaterThan(200);
      const spot = halves("spot");
      expect(spot.centre).toBeGreaterThan(200);
      expect(spot.rim).toBeGreaterThan(200);
      // A point light beside it adds its own shadow of each post; both lights hold a slot and nothing is dropped.
      const both = halves("spotAndPoint");
      expect(both.centre).toBeGreaterThan(spot.centre + 200);
      expect(both.rim).toBeGreaterThan(spot.rim + 200);
      expect(metrics.spotAndPoint!.localShadowLights).toBe(2);
      expect(metrics.spotAndPoint!.dropped).toBe(0);
      // `camera.far: 4` ends the shadow camera above the posts (5.8 units from the light): no shadow, and no caster
      // is drawn into the spot's map.
      expect(halves("far")).toEqual({ centre: 0, rim: 0 });
      expect(metrics.far!.dirtyDrawCalls).toBe(metrics.none!.dirtyDrawCalls);
      // `camera.near: 7.5` starts the shadow camera below the posts (their bottom is 7 units from the light): the
      // near plane clips them out of the map, so they cast nothing.
      expect(halves("near")).toEqual({ centre: 0, rim: 0 });
      // `camera.focus: 0.5` halves the shadow camera's field of view: the post near the rim is outside it and casts
      // nothing, the centre post's shadow is unchanged, and one caster fewer is drawn.
      const focus = halves("focus");
      expect(focus.rim).toBe(0);
      expect(Math.abs(focus.centre - spot.centre)).toBeLessThan(0.1 * spot.centre);
      expect(metrics.spot!.dirtyDrawCalls! - metrics.none!.dirtyDrawCalls!).toBe(2);
      expect(metrics.focus!.dirtyDrawCalls! - metrics.none!.dirtyDrawCalls!).toBe(1);
      expect(metrics.spot!.drawCalls).toBe(metrics.none!.drawCalls);
      expect(metrics.focus!.drawCalls).toBe(metrics.none!.drawCalls);
    });

    /** Linear light of the centre row at `units` world units from the point under the light (frames are sRGB). */
    const falloffAt = (frame: Buffer, units: number): number => {
      const value = luma(frame, 128 + Math.round(units * 32), 128) / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    };

    test(`a point light falls off with the inverse square, is cut off at its distance, and power sets its intensity @punctual-falloff`, async ({ page }) => {
      const { frames } = await run(page, server.origin, "pointFalloff", backend);
      const base = [0, 1, 2, 3].map((units) => falloffAt(frames.base!, units));
      // The light is 1 unit above the floor: at x units along the floor the irradiance is cos / d^2 = (1 + x^2)^-1.5
      // of the value under the light, 0.354, 0.089 and 0.032 at 1, 2 and 3 units.
      expect(base[0]!).toBeGreaterThan(0.3);
      expect(base[1]! / base[0]!).toBeGreaterThan(0.28);
      expect(base[1]! / base[0]!).toBeLessThan(0.42);
      expect(base[2]! / base[0]!).toBeGreaterThan(0.06);
      expect(base[2]! / base[0]!).toBeLessThan(0.11);
      expect(base[3]! / base[0]!).toBeGreaterThan(0.018);
      expect(base[3]! / base[0]!).toBeLessThan(0.04);
      // `distance: 2` is the cutoff: nothing reaches the floor 2 units along it (2.24 from the light) or beyond, and
      // the window already dims the light inside the cutoff.
      expect(falloffAt(frames.distance!, 2)).toBe(0);
      expect(falloffAt(frames.distance!, 3)).toBe(0);
      expect(falloffAt(frames.distance!, 1)).toBeLessThan(base[1]!);
      expect(falloffAt(frames.distance!, 1)).toBeGreaterThan(0.3 * base[1]!);
      // `power` in lumens wins over `intensity`: 8 pi lm is 2 cd, the same frame as `intensity: 2`.
      for (const units of [0, 1, 2, 3]) expect(Math.abs(falloffAt(frames.power!, units) - base[units]!)).toBeLessThan(0.004);
    });

    test(`point and spot decay change direct and clustered falloff @punctual-falloff`, async ({ page }) => {
      const { frames } = await run(page, server.origin, "punctualDecay", backend);
      const samples = Object.fromEntries(Object.entries(frames).map(([name, shot]) => [name, falloffAt(shot, 3)]));
      writeFileSync(join(SHOTS, `${backend}-punctualDecay-samples.json`), `${JSON.stringify(samples, null, 2)}\n`);
      console.log(`[s09] ${backend} point and spot decay samples: ${JSON.stringify(samples)}`);
      for (const kind of ["point", "spot"]) {
        for (const mode of ["direct", "clustered"]) {
          const value = (decay: number) => samples[`${kind}-${mode}-${decay}`]!;
          const base = value(2);
          expect(base, `${kind} ${mode}`).toBeGreaterThan(0.005);
          // The floor sample is sqrt(10) units from the light. Relative to
          // inverse-square, linear decay is sqrt(10) brighter and zero decay is 10x.
          expect(value(1) / base).toBeGreaterThan(2.8);
          expect(value(1) / base).toBeLessThan(3.6);
          expect(value(0) / base).toBeGreaterThan(8.8);
          expect(value(0) / base).toBeLessThan(11.2);
        }
      }
    });

    test("scene fog uses the same view depth across a wide wall", async ({ page }) => {
      const { frames } = await run(page, server.origin, "fogViewDepth", backend);
      const t = (4 - 2) / (10 - 2);
      const weights = { linear: 1 - t * t * (3 - 2 * t), exp: Math.exp(-0.8), exp2: Math.exp(-0.64) };
      const samples: Record<string, number[]> = {};
      for (const material of ["basic", "standard", "classic", "node"]) {
        for (const mode of ["none", "linear", "exp", "exp2"] as const) {
          const name = `${material}-${mode}`;
          samples[name] = [20, 128, 235].flatMap(x => [64, 128].map(y => meanLuma(frames[name]!, x, y)));
        }
      }
      console.log(`SCENE_FOG_R187 ${JSON.stringify({ backend, samples })}`);
      for (const material of ["basic", "standard", "classic", "node"]) {
        const clear = samples[`${material}-none`]!;
        for (const channel of clear) {
          expect(channel, `${material} control`).toBeGreaterThan(180);
          if (material === "standard") expect(channel, "unclipped PBR control").toBeLessThan(210);
        }
        // Decode the unclipped control before applying the fog weight. PBR
        // includes reflected light as well as the wall's authored emission.
        for (const [mode, weight] of Object.entries(weights)) {
          const name = `${material}-${mode}`;
          for (const [i, channel] of samples[name]!.entries()) {
            const linear = ((clear[i]! / 255 + 0.055) / 1.055) ** 2.4;
            const value = 255 * (1.055 * (linear * weight) ** (1 / 2.4) - 0.055);
            expect(Math.abs(channel - value), `${name} sample ${i}`).toBeLessThanOrEqual(2);
          }
        }
      }
    });

    test(`a material with fog: false is drawn without the scene fog`, async ({ page }) => {
      const { frames } = await run(page, server.origin, "materialFog", backend);
      const rgb = (name: string, x: number): [number, number, number] => {
        const frame = frames[name]!; const offset = (128 * SIZE + x) * 4;
        return [frame[offset]!, frame[offset + 1]!, frame[offset + 2]!];
      };
      // Two white boxes lit from the front in dense red fog. The left one keeps the fog, the right one opts out.
      for (const kind of ["pbr", "lambert"]) {
        const clear = rgb(`${kind}Clear`, 78);
        const leftFogged = rgb(`${kind}Fog`, 78);
        const rightFogged = rgb(`${kind}Fog`, 178);
        // Without fog both boxes are the same lit white.
        expect(clear[0], kind).toBeGreaterThan(180);
        expect(Math.abs(clear[0] - clear[1]), kind).toBeLessThanOrEqual(2);
        expect(rgb(`${kind}Clear`, 178), kind).toEqual(clear);
        // The left box takes the red fog colour: red up, green and blue far down.
        expect(leftFogged[0], kind).toBeGreaterThan(240);
        expect(leftFogged[1], kind).toBeLessThan(90);
        expect(leftFogged[2], kind).toBeLessThan(90);
        // The right box, `fog: false`, is drawn exactly as in the scene without fog.
        for (let channel = 0; channel < 3; channel += 1) expect(Math.abs(rightFogged[channel]! - clear[channel]!), `${kind} channel ${channel}`).toBeLessThanOrEqual(1);
      }
    });

    test(`a hemisphere light shades with its sky colour from above and its ground colour from below`, async ({ page }) => {
      const { frames } = await run(page, server.origin, "hemisphere", backend);
      const rgb = (name: string, y: number): [number, number, number] => {
        const frame = frames[name]!; const offset = (y * SIZE + 128) * 4;
        return [frame[offset]!, frame[offset + 1]!, frame[offset + 2]!];
      };
      // A white sphere seen from the side, lit only by a blue sky and a red ground: rows 80, 128 and 176 of the
      // centre column are its upper part, its equator and its lower part.
      const linear = (value: number): number => { const v = value / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
      for (const name of ["pbr", "lambert"]) {
        const [top, middle, bottom] = [rgb(name, 80), rgb(name, 128), rgb(name, 176)];
        // Sky colour from above, ground colour from below, an even mix at the equator, and no green anywhere.
        expect(top[2] - top[0], name).toBeGreaterThan(50);
        expect(bottom[0] - bottom[2], name).toBeGreaterThan(50);
        expect(Math.abs(middle[0] - middle[2]), name).toBeLessThan(12);
        for (const pixel of [top, middle, bottom]) expect(pixel[1], name).toBeLessThan(8);
        // The upper and the lower part mirror each other.
        expect(Math.abs(top[2] - bottom[0]), name).toBeLessThanOrEqual(3);
        expect(Math.abs(top[0] - bottom[2]), name).toBeLessThanOrEqual(4);
      }
      // A classic material receives the same irradiance as material.pbr.
      for (const y of [80, 128, 176]) for (let channel = 0; channel < 3; channel += 1) {
        expect(Math.abs(rgb("lambert", y)[channel]! - rgb("pbr", y)[channel]!)).toBeLessThanOrEqual(3);
      }
      // Half the intensity is half the light.
      const ratio = linear(rgb("pbrHalf", 80)[2]) / linear(rgb("pbr", 80)[2]);
      expect(ratio).toBeGreaterThan(0.42);
      expect(ratio).toBeLessThan(0.58);
      // `position` is the light's up axis: turned over, the sky colour comes from below.
      expect(rgb("pbrFlipped", 80)[0] - rgb("pbrFlipped", 80)[2]).toBeGreaterThan(50);
      expect(rgb("pbrFlipped", 176)[2] - rgb("pbrFlipped", 176)[0]).toBeGreaterThan(50);
    });
  });
}
