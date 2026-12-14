import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";

/**
 * three.js r187 parity, helpers: rendered checks for the live helpers (`helpers.boxOf`, `lightOf`, `cameraOf`,
 * `skeletonOf`) and the static additions (`plane`, `hemisphereLight`, `positionalAudio`, `arrowMesh`). Frames are
 * 160 x 160 with tone mapping off. Each test asserts on pixels read back from the canvas and on the device's live
 * GPU buffer count, which must stay flat while a helper follows its target and drop when the helper is disposed.
 *
 * `parity-helpers.spec.ts` runs these on WebGL2 and `parity-helpers-webgpu.spec.ts` on WebGPU. A WebGPU run without
 * an adapter fails; it is never skipped into a pass.
 */
export type Backend = "webgl2" | "webgpu";
interface Frame { readonly rgba: string; readonly png: string }
interface CaseResult {
  readonly backend: string;
  readonly frames: Readonly<Record<string, Frame>>;
  readonly measurements: Readonly<Record<string, unknown>>;
  readonly errors: readonly string[];
}
type Rgb = readonly [number, number, number];
type Region = readonly [x0: number, y0: number, x1: number, y1: number];

const SIZE = 160;
const SHOTS = process.env.S07B_SHOT_DIR ?? join(tmpdir(), "parity-s07b-addons", "shots");

/** Pixels inside a region (inclusive bounds) that satisfy a colour test. */
function count(frame: Buffer, region: Region, match: (rgb: Rgb) => boolean): number {
  let total = 0;
  for (let y = region[1]; y <= region[3]; y += 1) for (let x = region[0]; x <= region[2]; x += 1) {
    const offset = (y * SIZE + x) * 4;
    if (match([frame[offset]!, frame[offset + 1]!, frame[offset + 2]!])) total += 1;
  }
  return total;
}
/** Bounding box of the matching pixels, or null when there are none. */
function extent(frame: Buffer, match: (rgb: Rgb) => boolean, region: Region = [0, 0, SIZE - 1, SIZE - 1]): { x0: number; y0: number; x1: number; y1: number } | null {
  let x0 = SIZE, y0 = SIZE, x1 = -1, y1 = -1;
  for (let y = region[1]; y <= region[3]; y += 1) for (let x = region[0]; x <= region[2]; x += 1) {
    const offset = (y * SIZE + x) * 4;
    if (!match([frame[offset]!, frame[offset + 1]!, frame[offset + 2]!])) continue;
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
  }
  return x1 < 0 ? null : { x0, y0, x1, y1 };
}

const FULL: Region = [0, 0, SIZE - 1, SIZE - 1];
const hi = 150, lo = 90;
const yellow = ([r, g, b]: Rgb) => r > hi && g > hi && b < lo;
const red = ([r, g, b]: Rgb) => r > hi && g < lo && b < lo;
const green = ([r, g, b]: Rgb) => r < lo && g > hi && b < lo;
const blue = ([r, g, b]: Rgb) => r < lo && g < lo && b > hi;
const cyan = ([r, g, b]: Rgb) => r < lo && g > hi && b > hi;
const magenta = ([r, g, b]: Rgb) => r > hi && g < lo && b > hi;
const white = ([r, g, b]: Rgb) => r > 200 && g > 200 && b > 200;
const orange = ([r, g, b]: Rgb) => r > 200 && g > 90 && g < 190 && b < 70;

interface Run { readonly frames: Readonly<Record<string, Buffer>>; readonly m: Readonly<Record<string, any>> }

async function run(page: Page, origin: string, id: string, backend: Backend): Promise<Run> {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
  // A scene without lights gets the cold-start look (floor, lights, grade); these frames must render as authored.
  await page.goto(`${origin}/tests/browser/parity-helpers-harness.html?a3d-cold-start-look=0`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => window.__S07B_HELPERS__ !== undefined, undefined, { timeout: 120_000 });
  const result = await page.evaluate(async ([caseId, requested]) => {
    try {
      return await window.__S07B_HELPERS__!.run(caseId!, requested as "webgl2" | "webgpu");
    } catch (error) {
      return { backend: "none", frames: {}, measurements: {}, errors: [error instanceof Error ? error.stack ?? error.message : String(error)] };
    }
  }, [id, backend] as const) as CaseResult;
  const output = id.startsWith("streamE") ? join("tests", "reports", "parity-helpers-stream-e") : SHOTS;
  mkdirSync(output, { recursive: true });
  const frames: Record<string, Buffer> = {};
  for (const [name, frame] of Object.entries(result.frames)) {
    frames[name] = Buffer.from(frame.rgba, "base64");
    writeFileSync(join(output, `${backend}-${id}-${name}.png`), Buffer.from(frame.png.split(",")[1]!, "base64"));
  }
  writeFileSync(join(output, `${backend}-${id}.json`), `${JSON.stringify(result.measurements, null, 2)}\n`);
  expect([...result.errors, ...errors], `${backend} ${id}`).toEqual([]);
  expect(result.backend).toBe(backend);
  return { frames, m: result.measurements as Record<string, any> };
}

interface GizmoStart {
  readonly click: readonly [number, number];
  readonly gizmoRect: readonly [number, number, number, number];
  readonly canvasRect: readonly [number, number, number, number];
  readonly before: Frame;
}
declare global {
  interface Window {
    __S07B_HELPERS__?: {
      readonly cases: readonly string[];
      run(id: string, backend: "webgl2" | "webgpu"): Promise<CaseResult>;
      gizmoStart(backend: "webgl2" | "webgpu"): Promise<GizmoStart>;
      gizmoSettle(): Promise<void>;
      gizmoFinish(): Promise<CaseResult>;
      gizmoKeyboardCapture(backend: "webgl2" | "webgpu"): Promise<{
        readonly axes: readonly { readonly dot: number; readonly radiusError: number }[];
        readonly plain: number;
        readonly composited: number;
        readonly hidden: number;
        readonly removed: boolean;
      }>;
    };
  }
}

/** Registers every rendered check for one backend. */
export function defineHelperTests(backend: Backend): void {
  test.describe(`parity: helpers and addon geometry (${backend})`, () => {
    test.setTimeout(300_000);
    let server: ExampleDevServer;
    test.beforeAll(async () => { server = await startExampleDevServer(); });
    test.afterAll(async () => { await server.close(); });

    test("R187-775/R187-776 evaluate irradiance from the full SH basis", async ({ page }) => {
      const { frames, m } = await run(page, server.origin, "streamEShadedProbes", backend);
      const linear = (byte: number) => {
        const c = byte / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      };
      const axes = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
      const single: number[] = [];
      for (const [key, frame] of Object.entries(frames)) {
        const [mode, axis] = key.split("-");
        const [x, y, z] = axes[Number(axis)]!;
        const points = m.pixels[key] as Array<[number, number]>;
        expect(points).toHaveLength(mode === "grid" ? 8 : 1);
        for (const [i, [px, py]] of points.entries()) {
          const sh = m.coefficients[i] as number[];
          const actual = [0, 1, 2].map((c) => linear(frame[(py * SIZE + px) * 4 + c]!));
          const expected = [0, 1, 2].map((c) => 0.886227 * sh[c]!
            + 1.023328 * (mode === "single" ? -x! * (c === 0 ? 0.2 : 0) : -y! * sh[3 + c]! + z! * sh[6 + c]! - x! * sh[9 + c]!));
          for (let c = 0; c < 3; c += 1) expect(Math.abs(actual[c]! / expected[c]! - 1), `${key} cell ${i} channel ${c}`).toBeLessThanOrEqual(0.02);
          if (mode === "single") single.push(actual[0]!);
        }
      }
      expect(Object.keys(frames)).toHaveLength(8);
      expect(Math.abs((single[1]! - single[0]!) / (2 * 1.023328 * 0.2) - 1)).toBeLessThanOrEqual(0.02);
    });

    test("R187-795 wire sphere tracks a moving point light to within one pixel and hides", async ({ page }) => {
      const { frames, m } = await run(page, server.origin, "streamEWireSphere", backend);
      const focal = 80 / Math.tan(Math.PI / 9);
      for (const [name, x, z] of [["first", -1, 0], ["quarter", 0, 1], ["moved", 1, 0]] as const) {
        const frame = frames[name]!;
        const expected = [[x - 1, 0, 0], [x + 1, 0, 0], [x, 1, 0], [x, -1, 0], [x, 0, 1], [x, 0, -1]];
        for (const [px, py, pzOffset] of expected) {
          const pz = pzOffset! + z;
          const sx = Math.floor(80 + focal * px! / (8 - pz!));
          const sy = Math.floor(80 - focal * py! / (8 - pz!));
          expect(count(frame, [sx - 1, sy - 1, sx + 1, sy + 1], green), `${backend} ${name}: vertex at ${sx},${sy}`).toBeGreaterThan(0);
        }
      }
      expect(count(frames.hidden!, FULL, green)).toBe(0);
      expect(m.hiddenSegments).toBe(0);
    });

    test("R187-798 unlimited spot preset uses the resolved angle and follows the light", async ({ page }) => {
      const { frames, m } = await run(page, server.origin, "streamEUnlimitedSpot", backend);
      expect(m.apex).toEqual([-1, 1, 0]);
      expect(m.axisEnd).toEqual([-1, -999, 0]);
      expect(Math.abs(m.radius - 1000 * Math.tan(0.002))).toBeLessThanOrEqual(1e-5);
      expect(m.movedApex).toEqual([1, 1, 0]);
      expect(m.movedAxisEnd).toEqual([2, 1, 0]);
      expect(Math.abs(m.movedRadius - Math.tan(0.15))).toBeLessThanOrEqual(1e-5);
      const focal = 80 / Math.tan(Math.PI / 9);
      const sy = Math.floor(80 - focal / 8);
      for (const [frame, x] of [[frames.first!, -1], [frames.moved!, 1]] as const) {
        const sx = Math.floor(80 + x * focal / 8);
        expect(count(frame, [sx - 1, sy - 1, sx + 1, sy + 1], red)).toBeGreaterThan(0);
      }
    });

    test("R187-780 rect glyph corners follow the collected basis across both cutoffs", async ({ page }) => {
      const { frames } = await run(page, server.origin, "streamERectBasis", backend);
      const focal = 80 / Math.tan(Math.PI / 9);
      for (const y of [0.94, 0.96, 0.998, 0.9995]) {
        const z = Math.sqrt(1 - y * y);
        for (const width of [-2, 2]) for (const height of [-0.5, 0.5]) {
          const [px, py, pz] = y > 0.999 ? [height, -width * z, width * y] : [width, height * z, -height * y];
          const sx = Math.floor(80 + focal * px! / (8 - pz!));
          const sy = Math.floor(80 - focal * py! / (8 - pz!));
          expect(count(frames[String(y)]!, [sx - 1, sy - 1, sx + 1, sy + 1], green), `${backend}: y=${y}, corner ${sx},${sy}`).toBeGreaterThan(0);
        }
      }
    });

    test("a bounding-box helper follows its object, reuses one GPU buffer and frees it on dispose", async ({ page }) => {
      const { frames, m } = await run(page, server.origin, "boxFollows", backend);
      const LEFT: Region = [0, 0, 79, SIZE - 1], RIGHT: Region = [80, 0, SIZE - 1, SIZE - 1];
      // The outline is where the box is: left at first, right after the box moved 3 units.
      expect(count(frames.left!, LEFT, yellow)).toBeGreaterThan(40);
      expect(count(frames.left!, RIGHT, yellow)).toBe(0);
      expect(count(frames.right!, RIGHT, yellow)).toBeGreaterThan(40);
      expect(count(frames.right!, LEFT, yellow)).toBe(0);
      // It encloses the box on screen: the yellow extent contains the blue extent.
      for (const name of ["left", "right"] as const) {
        const outline = extent(frames[name]!, yellow)!, body = extent(frames[name]!, blue)!;
        expect(body, `${name}: the box is drawn`).not.toBeNull();
        expect(outline.x0).toBeLessThanOrEqual(body.x0);
        expect(outline.x1).toBeGreaterThanOrEqual(body.x1);
        expect(outline.y0).toBeLessThanOrEqual(body.y0);
        expect(outline.y1).toBeGreaterThanOrEqual(body.y1);
        expect(outline.x1 - outline.x0).toBeLessThan(40);
      }
      expect(m.leftBox).toEqual({ min: [-2, -0.5, -0.5], max: [-1, 0.5, 0.5] });
      expect(m.rightBox).toEqual({ min: [1, -0.5, -0.5], max: [2, 0.5, 0.5] });
      // 30 moves of the target create no GPU buffer; disposing the helper releases its buffer and its pixels.
      expect(m.duringMin).toBe(m.mounted);
      expect(m.duringMax).toBe(m.mounted);
      expect(m.after).toBeLessThan(m.mounted);
      expect(m.stillRegistered).toBe(false);
      expect(count(frames.gone!, FULL, yellow)).toBe(0);
      expect(count(frames.gone!, FULL, blue)).toBeGreaterThan(100);
    });

    test("light, camera and static glyphs draw where their source is and follow it", async ({ page }) => {
      const { frames, m } = await run(page, server.origin, "glyphs", backend);
      const first = frames.first!, second = frames.second!;
      const TOP_LEFT: Region = [0, 0, 53, 82], TOP_RIGHT: Region = [106, 0, 159, 60], CENTRE: Region = [54, 50, 105, 108];
      const BOTTOM_LEFT: Region = [0, 110, 53, 159], BOTTOM_MID: Region = [54, 110, 105, 159], BOTTOM_RIGHT: Region = [106, 110, 159, 159];
      // Spot light: a red cone in the light's own colour, only in its region.
      expect(count(first, TOP_LEFT, red)).toBeGreaterThan(40);
      expect(count(first, FULL, red)).toBe(count(first, TOP_LEFT, red));
      // Point light: a green wire sphere of radius 0.5 (about 27 px across).
      const bulb = extent(first, green, TOP_RIGHT)!;
      expect(bulb).not.toBeNull();
      expect(bulb.x1 - bulb.x0).toBeGreaterThan(22);
      expect(bulb.x1 - bulb.x0).toBeLessThan(34);
      // Camera frustum in the centre.
      expect(count(first, CENTRE, yellow)).toBeGreaterThan(60);
      // Static glyphs: plane (cyan), hemisphere (white above magenta), audio cones, arrow with a solid head.
      expect(count(first, BOTTOM_LEFT, cyan)).toBeGreaterThan(60);
      const sky = extent(first, white, BOTTOM_MID)!, ground = extent(first, magenta, BOTTOM_MID)!;
      expect(sky).not.toBeNull();
      expect(ground).not.toBeNull();
      expect(sky.y0).toBeLessThan(ground.y0);
      expect(sky.y1).toBeLessThan(ground.y1);
      expect(count(first, BOTTOM_RIGHT, green)).toBeGreaterThan(15);
      expect(count(first, BOTTOM_RIGHT, yellow)).toBeGreaterThan(10);
      // The arrow head is a filled cone: far more orange pixels than a 1 px line of the same height.
      const head = extent(first, orange, [54, 0, 105, 26])!;
      expect(head).not.toBeNull();
      expect(count(first, [54, 0, 105, 26], orange)).toBeGreaterThan(2.5 * (head.y1 - head.y0 + 1));
      expect(head.x1 - head.x0).toBeGreaterThanOrEqual(8);

      // Second frame: the lamp moved up 0.6 (about 16 px), the bulb is hidden, the camera moved right 0.6.
      const lampBefore = extent(first, red)!, lampAfter = extent(second, red)!;
      expect(lampBefore.y0 - lampAfter.y0).toBeGreaterThanOrEqual(12);
      expect(lampBefore.y0 - lampAfter.y0).toBeLessThanOrEqual(21);
      expect(m.lampBefore.max[1]).toBeCloseTo(2, 3);
      expect(m.lampAfter.max[1]).toBeCloseTo(2.6, 3);
      expect(count(second, TOP_RIGHT, green)).toBe(0);
      expect(m.bulbSegments).toBe(0);
      const frustumBefore = extent(first, yellow, CENTRE)!, frustumAfter = extent(second, yellow, [54, 50, 130, 108])!;
      expect(frustumAfter.x1 - frustumBefore.x1).toBeGreaterThanOrEqual(10);
      expect(m.frustum.max[0]).toBeGreaterThan(0.9);
      // The arrow was re-aimed from +Y to +X through its group handle: shaft and solid head now lie along x,
      // from 1.4 to 2.6 units right of centre (about x = 118..151) at mid height.
      // The 1 px shaft line is antialiased, so it is a dimmer orange than the filled head.
      const orangeish = ([r, g, b]: Rgb) => r > 140 && g > 50 && g < 190 && b < 70 && r > g + 40;
      expect(count(second, [54, 0, 105, 40], orangeish)).toBe(0);
      const aimed = extent(second, orangeish, [106, 60, 159, 100])!;
      expect(aimed).not.toBeNull();
      expect(aimed.x1 - aimed.x0).toBeGreaterThan(26);
      expect(aimed.y1 - aimed.y0).toBeLessThan(18);
      expect(aimed.x1).toBeGreaterThan(146);
      // The cone follows the light's values, not the authored ones: its length is the light's range while a
      // `setLight({ distance })` transition runs from 2 to 1 (apex at y = 2.6), and its axis the new direction.
      expect(m.lampAfter.min[1]).toBeCloseTo(0.6, 3);
      expect(m.lampHalfway.min[1]).toBeGreaterThan(0.95);
      expect(m.lampHalfway.min[1]).toBeLessThan(1.25);
      expect(m.lampShort.min[1]).toBeCloseTo(1.6, 3);
      expect(m.lampTurned.max[0]).toBeCloseTo(-1, 3);
      expect(m.lampTurned.min[0]).toBeCloseTo(-2, 3);
      expect(m.movedAfterLightEdits).toBe(m.mounted);
      // Following the sources created no GPU buffer; disposing the three helpers released theirs.
      expect(m.moved).toBe(m.mounted);
      expect(m.after).toBeLessThan(m.mounted);
    });

    test("the view gizmo shows the camera's orientation and a click on an axis turns the camera", async ({ page }) => {
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
      await page.goto(`${server.origin}/tests/browser/parity-helpers-harness.html?a3d-cold-start-look=0`, { waitUntil: "domcontentloaded" });
      await page.waitForFunction(() => window.__S07B_HELPERS__ !== undefined, undefined, { timeout: 120_000 });
      const start = await page.evaluate((requested) => window.__S07B_HELPERS__!.gizmoStart(requested as "webgl2" | "webgpu"), backend);
      mkdirSync(SHOTS, { recursive: true });
      await page.screenshot({ path: join(SHOTS, `${backend}-gizmo-page-before.png`) });
      // The gizmo sits in the canvas's bottom-right corner, whatever the page layout around it.
      const [gx, gy, gw, gh] = start.gizmoRect, [cx, cy, cw, ch] = start.canvasRect;
      expect(gw).toBe(128);
      expect(gh).toBe(128);
      expect(Math.abs(gx + gw - (cx + cw))).toBeLessThanOrEqual(0.5);
      expect(Math.abs(gy + gh - (cy + ch))).toBeLessThanOrEqual(0.5);
      // A real pointer click on the +X disc.
      await page.mouse.click(start.click[0], start.click[1]);
      await page.evaluate(() => window.__S07B_HELPERS__!.gizmoSettle());
      await page.screenshot({ path: join(SHOTS, `${backend}-gizmo-page-after.png`) });
      const result = await page.evaluate(() => window.__S07B_HELPERS__!.gizmoFinish()) as CaseResult;
      const m = result.measurements as Record<string, any>;
      writeFileSync(join(SHOTS, `${backend}-gizmo.json`), `${JSON.stringify(m, null, 2)}\n`);
      expect([...result.errors, ...errors], `${backend} gizmo`).toEqual([]);
      expect(result.backend).toBe(backend);
      const before = Buffer.from(start.before.rgba, "base64"), after = Buffer.from(result.frames.after!.rgba, "base64");
      writeFileSync(join(SHOTS, `${backend}-gizmo-before.png`), Buffer.from(start.before.png.split(",")[1]!, "base64"));
      writeFileSync(join(SHOTS, `${backend}-gizmo-after.png`), Buffer.from(result.frames.after!.png.split(",")[1]!, "base64"));

      // Drawn in three's axis colours (x #ff3653, y #8adb00, z #2c8fff), transparent outside the discs.
      // An axis at right angles to the view is drawn at 78% opacity; one pointing at the camera is opaque.
      const near = (rgba: number[], rgb: Rgb) => rgba[3]! > 150 && Math.abs(rgba[0]! - rgb[0]) < 40 && Math.abs(rgba[1]! - rgb[1]) < 40 && Math.abs(rgba[2]! - rgb[2]) < 40;
      expect(near(m.xDisc, [255, 54, 83]), JSON.stringify(m.xDisc)).toBe(true);
      expect(near(m.yDisc, [138, 219, 0]), JSON.stringify(m.yDisc)).toBe(true);
      expect(near(m.zDisc, [44, 143, 255]), JSON.stringify(m.zDisc)).toBe(true);
      expect(m.corner[3]).toBe(0);
      expect(m.zDisc[3]).toBe(255);
      expect(m.xDisc[3]).toBeLessThan(m.zDisc[3]);
      // Camera on +Z: the +X disc is on the gizmo's right at mid height.
      expect(m.xAt[0]).toBeGreaterThan(100);
      expect(m.xAt[1]).toBeCloseTo(64, 3);

      // The click started a snap; 30 frames later the camera looks along -X from the same distance.
      expect(m.animatingAfterClick).toBe(true);
      expect(m.animatingAtEnd).toBe(false);
      expect(m.cameraBefore).toEqual([0, 0, 8]);
      expect(m.cameraAfter).toEqual([8, 0, 0]);
      // The gizmo redrew for the new view: +X now points at the camera (centre), +Z points left.
      expect(m.xAtAfter).toEqual([64, 64]);
      expect(m.zAtAfter[0]).toBeLessThan(28);
      expect(near(m.zDiscAfter, [44, 143, 255]), JSON.stringify(m.zDiscAfter)).toBe(true);
      // The scene is drawn from the new viewpoint: the red box at x = 2 was right of centre, now it is centred and nearer.
      const boxBefore = extent(before, red)!, boxAfter = extent(after, red)!;
      expect(boxBefore.x0).toBeGreaterThan(100);
      expect(Math.abs((boxAfter.x0 + boxAfter.x1) / 2 - 79.5)).toBeLessThanOrEqual(2);
      expect(boxAfter.x1 - boxAfter.x0).toBeGreaterThan(boxBefore.x1 - boxBefore.x0 + 3);
      expect(m.removedFromDocument).toBe(true);
    });

    for (const deviceScaleFactor of [1, 2]) {
      test(`R187-784 keyboard gizmo and opt-in capture at DPR ${deviceScaleFactor}`, async ({ browser }) => {
        const page = await browser.newPage({ deviceScaleFactor });
        try {
          await page.goto(`${server.origin}/tests/browser/parity-helpers-harness.html?a3d-cold-start-look=0`, { waitUntil: "domcontentloaded" });
          await page.waitForFunction(() => window.__S07B_HELPERS__ !== undefined, undefined, { timeout: 120_000 });
          const result = await page.evaluate((requested) => window.__S07B_HELPERS__!.gizmoKeyboardCapture(requested), backend);
          const output = join("tests", "reports", "parity-helpers-stream-e");
          mkdirSync(output, { recursive: true });
          writeFileSync(join(output, `${backend}-gizmo-dpr${deviceScaleFactor}.json`), `${JSON.stringify(result, null, 2)}\n`);
          expect(result.axes).toHaveLength(6);
          for (const axis of result.axes) {
            expect(axis.dot).toBeGreaterThan(0.999);
            expect(axis.radiusError).toBeLessThan(1e-5);
          }
          expect(result.plain).toBe(0);
          expect(result.composited).toBeGreaterThan(100);
          expect(result.hidden).toBe(result.plain);
          expect(result.removed).toBe(true);
        } finally { await page.context().close(); }
      });
    }

    test("directional, hemisphere and rect light helpers draw in the light's colour and follow the light", async ({ page }) => {
      const { frames, m } = await run(page, server.origin, "lights", backend);
      const first = frames.first!, second = frames.second!;
      const LEFT: Region = [0, 0, 53, SIZE - 1], MID: Region = [54, 0, 105, SIZE - 1], RIGHT: Region = [106, 0, SIZE - 1, SIZE - 1];
      // 4 square edges + the aim line; 12 octahedron edges; 4 edges + 2 diagonals + the direction tick.
      expect(m.sunSegments).toBe(5);
      expect(m.skySegments).toBe(12);
      expect(m.panelSegments).toBe(7);
      // Directional: blue, on the left only, its aim line reaching down to the target 3 units below.
      const sun = extent(first, blue)!;
      expect(count(first, FULL, blue)).toBe(count(first, LEFT, blue));
      expect(sun.y1 - sun.y0).toBeGreaterThan(70);
      // Hemisphere: white sky half above the magenta ground half, in the middle.
      const sky = extent(first, white, MID)!, ground = extent(first, magenta, MID)!;
      expect(sky.y0).toBeLessThan(ground.y0);
      expect(sky.y1).toBeLessThan(ground.y1);
      expect(m.sky).toEqual({ min: [-0.7, -0.2, -0.7], max: [0.7, 1.2, 0.7] });
      // Rect: a green rectangle facing the camera, 1.5 x 1 units (about 41 x 27 px).
      const panel = extent(first, green, RIGHT)!;
      expect(panel.x1 - panel.x0).toBeGreaterThan(36);
      expect(panel.x1 - panel.x0).toBeLessThan(47);
      expect(panel.y1 - panel.y0).toBeGreaterThan(22);
      expect(panel.y1 - panel.y0).toBeLessThan(33);
      // The sun moved up 0.7 units (about 19 px) and still aims at its target; `setLight({ color })` turned it
      // red and the helper with it; the hidden panel draws nothing.
      expect(count(second, FULL, blue)).toBe(0);
      const sunAfter = extent(second, red)!;
      expect(sunAfter, "the helper took the light's new colour").not.toBeNull();
      expect(sun.y0 - sunAfter.y0).toBeGreaterThanOrEqual(15);
      expect(sun.y0 - sunAfter.y0).toBeLessThanOrEqual(24);
      expect(Math.abs(sunAfter.y1 - sun.y1)).toBeLessThanOrEqual(2);
      expect(m.sunAfter.max[1]).toBeCloseTo(2.2, 3);
      expect(m.sunAfter.min[1]).toBeCloseTo(-1.5, 3);
      expect(count(second, RIGHT, green)).toBe(0);
      expect(m.panelSegmentsHidden).toBe(0);
      expect(m.moved).toBe(m.mounted);
    });

    test("procedural presets render: box line loops, a swept knot, a Mobius strip and a colour-mapped height field", async ({ page }) => {
      const { frames, m } = await run(page, server.origin, "presets", backend);
      const frame = frames.frame!;
      const TOP_LEFT: Region = [0, 0, 79, 79], TOP_RIGHT: Region = [80, 0, 159, 79], BOTTOM_LEFT: Region = [0, 80, 79, 159], BOTTOM_RIGHT: Region = [80, 80, 159, 159];
      // 5 loops per axis, 4 segments each, 2 vertices per segment.
      expect(m.roomVertices).toBe(120);
      // Box lines: a cyan grid whose interior is mostly background (lines, not faces). The 1.6 unit box spans
      // 53 px here: its near-left corner projects to x = -73 and its far-right corner to x = -20 from the centre.
      const room = extent(frame, cyan, TOP_LEFT)!;
      expect(room.x1 - room.x0).toBeGreaterThan(48);
      expect(room.x1 - room.x0).toBeLessThan(58);
      const roomArea = (room.x1 - room.x0 + 1) * (room.y1 - room.y0 + 1);
      expect(count(frame, TOP_LEFT, cyan)).toBeGreaterThan(200);
      expect(count(frame, TOP_LEFT, cyan)).toBeLessThan(roomArea * 0.6);
      // Trefoil knot tube: red, with a hole in the middle (the knot goes around the axis).
      const knot = extent(frame, red, TOP_RIGHT)!;
      expect(knot.x1 - knot.x0).toBeGreaterThan(36);
      const kx = Math.round((knot.x0 + knot.x1) / 2), ky = Math.round((knot.y0 + knot.y1) / 2);
      expect(count(frame, [kx - 2, ky - 2, kx + 2, ky + 2], red)).toBe(0);
      // Mobius strip: a green band around an open centre.
      const strip = extent(frame, green, BOTTOM_LEFT)!;
      expect(strip.x1 - strip.x0).toBeGreaterThan(40);
      const sx = Math.round((strip.x0 + strip.x1) / 2), sy = Math.round((strip.y0 + strip.y1) / 2);
      expect(count(frame, [sx - 3, sy - 3, sx + 3, sy + 3], green)).toBe(0);
      // Height field tinted by a blue-to-red colour map along x: its left edge is blue, its right edge red.
      const bluish = ([r, _g, b]: Rgb) => b > r + 60, reddish = ([r, _g, b]: Rgb) => r > b + 60;
      const field = extent(frame, (rgb) => bluish(rgb) || reddish(rgb), BOTTOM_RIGHT)!;
      expect(field.x1 - field.x0).toBeGreaterThan(40);
      const third = Math.floor((field.x1 - field.x0) / 3);
      expect(count(frame, [field.x0, field.y0, field.x0 + third, field.y1], bluish)).toBeGreaterThan(100);
      expect(count(frame, [field.x0, field.y0, field.x0 + third, field.y1], reddish)).toBe(0);
      expect(count(frame, [field.x1 - third, field.y0, field.x1, field.y1], reddish)).toBeGreaterThan(100);
      expect(count(frame, [field.x1 - third, field.y0, field.x1, field.y1], bluish)).toBe(0);
    });

    test("extruded typeface text draws its glyph outlines, keeps holes open and shows its sides when turned", async ({ page }) => {
      const { frames, m } = await run(page, server.origin, "text", backend);
      expect(m.shapeCount).toBe(2);
      expect(m.width).toBe(2.4);
      expect(m.groups).toHaveLength(2);
      const front = frames.front!, turned = frames.turned!;
      // Seen straight on, the red front faces dominate: 29.3 px per unit at the front face (z = 0.5, 7.5 from
      // the camera). "I" is 0.4 x 1.4 units (12 x 41 px) spanning x = 51..62; "O" is 1.4 units across from x = 68.
      const bar = extent(front, red, [40, 40, 66, 120])!;
      expect(bar.x1 - bar.x0 + 1).toBeGreaterThanOrEqual(11);
      expect(bar.x1 - bar.x0 + 1).toBeLessThanOrEqual(13);
      expect(bar.y1 - bar.y0 + 1).toBeGreaterThanOrEqual(40);
      expect(bar.y1 - bar.y0 + 1).toBeLessThanOrEqual(42);
      // The bar is solid: every pixel inside its extent, one pixel in from the edge, is red.
      expect(count(front, [bar.x0 + 1, bar.y0 + 1, bar.x1 - 1, bar.y1 - 1], red)).toBe((bar.x1 - bar.x0 - 1) * (bar.y1 - bar.y0 - 1));
      const ring = extent(front, red, [67, 40, 130, 120])!;
      expect(ring.x1 - ring.x0 + 1).toBeGreaterThanOrEqual(40);
      expect(ring.x1 - ring.x0 + 1).toBeLessThanOrEqual(42);
      // The hole of the "O" is open: the background shows through its centre, and the ring around it is red.
      const cx = Math.round((ring.x0 + ring.x1) / 2), cy = Math.round((ring.y0 + ring.y1) / 2);
      expect(count(front, [cx - 6, cy - 6, cx + 6, cy + 6], ([r, g, b]) => r < 10 && g < 10 && b < 10)).toBe(169);
      expect(count(front, [ring.x0 + 2, cy - 2, ring.x0 + 5, cy + 2], red)).toBe(20);
      // The blue sides are the extrusion walls. Head on, perspective shows only a sliver of the walls that face
      // the view axis; turned 40 degrees about Y, the left walls and the inside of the hole face the camera.
      const sliver = count(front, FULL, blue);
      expect(sliver).toBeLessThan(120);
      expect(count(turned, FULL, blue)).toBeGreaterThan(sliver + 400);
      expect(count(turned, FULL, red)).toBeGreaterThan(400);
      expect(count(turned, FULL, red)).toBeLessThan(count(front, FULL, red));
      // Depth-correct: in the turned view the front faces are drawn over the side walls behind them, so red
      // lies to the right of blue on the bar.
      const turnedBar = extent(turned, blue, [40, 40, 72, 120])!;
      const turnedFace = extent(turned, red, [40, 40, 76, 120])!;
      expect(turnedBar.x0).toBeLessThan(turnedFace.x0);
    });

    test("a skeleton helper follows a skinned, animated glTF model", async ({ page }) => {
      const { frames, m } = await run(page, server.origin, "skeleton", backend);
      // A bone line runs from blue at the joint to green at its parent: no red, and saturated green + blue.
      // The soldier's own pixels are dark brown (red is their largest channel), so they never match.
      const pure = (rgb: Rgb) => rgb[0] < 40 && rgb[1] + rgb[2] > 200 && (rgb[1] > 200 || rgb[2] > 200 || (rgb[1] > 80 && rgb[2] > 80));
      // Empty until the model has loaded, then one segment per bone that has a parent bone.
      expect(m.emptyBeforeLoad).toBe(0);
      expect(m.segments).toBeGreaterThan(40);
      // The bone lines pass through the hand the engine tracks from the same pose, on every animated frame.
      expect(m.handSpread, "the Run clip moves the hand").toBeGreaterThan(0.15);
      expect(m.handErrorMax).toBeLessThan(1e-4);
      expect(m.handErrorAfterMove).toBeLessThan(1e-4);
      expect(m.crossFadeIkError).toBeLessThan(1e-4);
      expect(m.hiddenModelSegments).toBe(0);
      // Moving the model moves the skeleton by the same amount.
      // Moving the model 0.9 along x moves the skeleton with it (the pose advances one frame between the
      // two captures, so the box edges differ by the move plus a limb swing); its height stays the model's.
      expect(m.moved.min[0] - m.centred.min[0]).toBeGreaterThan(0.6);
      expect(m.moved.min[0] - m.centred.min[0]).toBeLessThan(1.2);
      expect(m.moved.max[1]).toBeGreaterThan(1.2);
      expect(m.moved.max[1]).toBeLessThan(1.8);
      // Drawn over the mesh, in three's blue-to-green bone gradient, over the body in both frames.
      const running = extent(frames.running!, pure)!, shifted = extent(frames.shifted!, pure)!;
      expect(count(frames.running!, FULL, pure)).toBeGreaterThan(150);
      // Head to foot: the 1.8 unit model is about 95 px tall in this view and the bones span most of it.
      expect(running.y1 - running.y0).toBeGreaterThan(55);
      expect(shifted.x0 - running.x0).toBeGreaterThan(18);
      expect(count(frames.hidden!, FULL, pure)).toBe(0);
      // 30 animated frames reuse one GPU buffer; disposing the helper releases it.
      expect(m.duringMin).toBe(m.mounted);
      expect(m.duringMax).toBe(m.mounted);
      expect(m.after).toBeLessThan(m.mounted);
    });
  });
}
