import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";
import { FIXTURE } from "./r187-matrix-170-373-fixture";

/**
 * three.js r187 parity, matrix rows R187-170..373 (Stream E): pixel and counter checks for the render-path builders on
 * WebGL2 and WebGPU, production renderer, no fallback, 256 x 256 frames with tone mapping off. A WebGPU run without an
 * adapter fails; it is never skipped into a pass.
 *
 * Remote: SPECS="@headed-xvfb tests/browser/r187-matrix-170-373.spec.ts" tools/remote-acr/run.sh
 *
 * Launch flags: software WebGPU presentation needs the compositor on software Vulkan; WebGL2 runs on SwiftShader ANGLE.
 */
test.use({
  launchOptions: {
    args: [
      "--enable-unsafe-webgpu",
      "--ignore-gpu-blocklist",
      "--enable-unsafe-swiftshader",
      "--use-gl=angle",
      "--use-angle=swiftshader",
      "--enable-features=Vulkan",
      "--use-vulkan=swiftshader"
    ]
  }
});

type Backend = "webgl2" | "webgpu";
type Vec3 = readonly [number, number, number];
type Metrics = Readonly<Record<string, number>>;
interface Frame { readonly rgba: string; readonly png: string }
interface CaseResult { readonly backend: string; readonly frames: Readonly<Record<string, Frame>>; readonly metrics: Readonly<Record<string, Metrics>>; readonly errors: readonly string[] }
interface Run { readonly frames: Readonly<Record<string, Buffer>>; readonly metrics: Readonly<Record<string, Metrics>> }

declare global {
  interface Window { __R187_E__?: { readonly cases: readonly string[]; run(id: string, backend: Backend): Promise<CaseResult> } }
}

const SIZE = FIXTURE.size;
const SHOTS = process.env.R187_E_SHOT_DIR ?? (process.env.AURA3D_RUN_ID
  ? join("tests", "reports", "r187-matrix-170-373")
  : join(tmpdir(), "r187-matrix-170-373", "shots"));

const rgb = (frame: Buffer, x: number, y: number): [number, number, number] => {
  const xi = Math.min(SIZE - 1, Math.max(0, Math.round(x)));
  const yi = Math.min(SIZE - 1, Math.max(0, Math.round(y)));
  const o = (yi * SIZE + xi) * 4;
  return [frame[o]!, frame[o + 1]!, frame[o + 2]!];
};
const patch = (frame: Buffer, cx: number, cy: number, r = 2): [number, number, number] => {
  const sum = [0, 0, 0];
  for (let y = -r; y <= r; y += 1) for (let x = -r; x <= r; x += 1) rgb(frame, cx + x, cy + y).forEach((v, k) => { sum[k] += v; });
  const n = (2 * r + 1) ** 2;
  return [sum[0]! / n, sum[1]! / n, sum[2]! / n];
};
const luma = (c: readonly number[]): number => (c[0]! + c[1]! + c[2]!) / 3;
const chroma = (c: readonly number[]): number[] => { const s = c[0]! + c[1]! + c[2]!; return c.map((v) => v / s); };
/** Bit pattern of the channels above half: red 4, green 2, blue 1. */
const bits = (c: readonly number[]): number => (c[0]! > 128 ? 4 : 0) | (c[1]! > 128 ? 2 : 0) | (c[2]! > 128 ? 1 : 0);

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: Vec3): Vec3 => { const l = Math.hypot(...a); return [a[0] / l, a[1] / l, a[2] / l]; };
/** Pixel of a world point for a look-at perspective camera (vertical fov, square frame, row 0 at the top). */
function project(point: Vec3, eye: Vec3, target: Vec3, up: Vec3 = [0, 1, 0]): [number, number] {
  const f = norm(sub(target, eye));
  const r = norm(cross(f, up));
  const u = cross(r, f);
  const d = sub(point, eye);
  const t = Math.tan((FIXTURE.fov * Math.PI) / 360);
  const x = dot(d, r) / dot(d, f) / t;
  const y = dot(d, u) / dot(d, f) / t;
  return [((x + 1) / 2) * SIZE, ((1 - y) / 2) * SIZE];
}

async function run(page: Page, origin: string, id: string, backend: Backend): Promise<Run> {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
  await page.goto(`${origin}/tests/browser/r187-matrix-170-373-harness.html?a3d-cold-start-look=0`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => window.__R187_E__ !== undefined, undefined, { timeout: 120_000 });
  const result = await page.evaluate(async ([caseId, requested]) => {
    try {
      return await window.__R187_E__!.run(caseId!, requested as Backend);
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
  for (const [name, metrics] of Object.entries(result.metrics)) expect(metrics.errors, `${backend} ${id} ${name} renderer errors`).toBe(0);
  return { frames, metrics: result.metrics };
}

for (const backend of ["webgl2", "webgpu"] as const) {
  test.describe(`r187 matrix 170-373 render path (${backend})`, () => {
    test.setTimeout(300_000);
    let server: ExampleDevServer;
    test.beforeAll(async () => { server = await startExampleDevServer(); });
    test.afterAll(async () => { await server.close(); });

    test(`R187-179 environments.color keeps reflected chromaticity across roughness (${backend})`, async ({ page }) => {
      const { frames } = await run(page, server.origin, "colorEnvironment", backend);
      const { x, camera: eye } = FIXTURE.colorSpheres;
      const centers = x.map((sx) => project([sx, 0, 0], eye, [0, 0, 0]));
      for (const [name, channel] of [["red", 0], ["green", 1]] as const) {
        const samples = centers.map(([cx, cy]) => patch(frames[name]!, cx, cy));
        for (const sample of samples) {
          expect(sample[channel], `${name} reflected radiance`).toBeGreaterThan(30);
          expect(chroma(sample)[channel], `${name} chromaticity`).toBeGreaterThan(0.97);
        }
        const c = samples.map(chroma);
        for (const k of [0, 1, 2]) expect(Math.max(...c.map((v) => v[k]!)) - Math.min(...c.map((v) => v[k]!)), `${name} chromaticity spread`).toBeLessThanOrEqual(0.01);
        expect(luma(rgb(frames[name]!, 4, 4)), `${name} background stays off`).toBeLessThan(3);
      }
      const withBackground = centers.map(([cx, cy]) => chroma(patch(frames.redBackground!, cx, cy)));
      const without = centers.map(([cx, cy]) => chroma(patch(frames.red!, cx, cy)));
      withBackground.forEach((c, i) => c.forEach((v, k) => expect(Math.abs(v - without[i]![k]!), "lighting independent of background").toBeLessThanOrEqual(0.01)));
      expect(bits(rgb(frames.redBackground!, 4, 4))).toBe(4);
    });

    test(`R187-180 environments.debug shows the six axis colours and mirror handedness (${backend})`, async ({ page }) => {
      const { frames } = await run(page, server.origin, "debugEnvironment", backend);
      const expected: Record<string, number> = { px: 4, nx: 3, py: 2, ny: 5, pz: 1, nz: 6 };
      for (const [name, pattern] of Object.entries(expected)) expect(bits(patch(frames[name]!, 128, 128)), `${name} centre`).toBe(pattern);
      // From +Z: centre reflects +Z (blue), screen right +X (red), left -X (cyan), top +Y (green).
      const front = frames.mirrorFront!;
      expect(bits(patch(front, 128, 128, 1))).toBe(1);
      expect(bits(patch(front, 156, 128, 1))).toBe(4);
      expect(bits(patch(front, 100, 128, 1))).toBe(3);
      expect(bits(patch(front, 128, 100, 1))).toBe(2);
      // After a 90 degree turn to +X: centre +X (red), screen right -Z (yellow), left +Z (blue), top +Y (green).
      const turned = frames.mirrorTurned!;
      expect(bits(patch(turned, 128, 128, 1))).toBe(4);
      expect(bits(patch(turned, 156, 128, 1))).toBe(6);
      expect(bits(patch(turned, 100, 128, 1))).toBe(1);
      expect(bits(patch(turned, 128, 100, 1))).toBe(2);
    });

    test(`R187-185 environments.grounded reprojects the floor landmark within 2 px (${backend})`, async ({ page }) => {
      const { frames } = await run(page, server.origin, "groundedSkybox", backend);
      const { landmark, cameras, targets } = FIXTURE.grounded;
      for (let i = 0; i < cameras.length; i += 1) {
        const frame = frames[`dolly${i}`]!;
        let sx = 0, sy = 0, count = 0, holes = 0;
        for (let y = 0; y < SIZE; y += 1) {
          for (let x = 0; x < SIZE; x += 1) {
            const [r, g, b] = rgb(frame, x, y);
            if (r > 150 && g < 90 && b < 90) { sx += x + 0.5; sy += y + 0.5; count += 1; }
            if (r + g + b < 10) holes += 1;
          }
        }
        const [ex, ey] = project(landmark, cameras[i]!, targets[i]!);
        expect(count, `dolly${i} landmark pixels`).toBeGreaterThan(4);
        expect(Math.hypot(sx / count - ex, sy / count - ey), `dolly${i} landmark error px`).toBeLessThanOrEqual(2);
        expect(holes, `dolly${i} uncovered pixels (below-horizon fallback)`).toBe(0);
        const top = patch(frame, 128, 6);
        expect(top[2], "sky above the horizon").toBeGreaterThan(top[0]);
        const bottom = patch(frame, 40, 250);
        expect(bottom[0], "floor below the horizon").toBeGreaterThanOrEqual(bottom[2]);
      }
    });

    test(`R187-188 shadows.planar keeps holes clear and overlaps at single coverage (${backend})`, async ({ page }) => {
      const { frames } = await run(page, server.origin, "planarShadow", backend);
      const { tilt, light, poses, camera: eye } = FIXTURE.planar;
      const n: Vec3 = [0, Math.cos(tilt), Math.sin(tilt)];
      const lightDot = dot(n, light);
      const onPlane = (p: Vec3): [number, number] => {
        const s = dot(n, p);
        const w = lightDot - s;
        return project([(lightDot * p[0] - light[0] * s) / w, (lightDot * p[1] - light[1] * s) / w, (lightDot * p[2] - light[2] * s) / w], eye, [0, 0, 0]);
      };
      const lit = frames.lit!;
      for (let i = 0; i < poses.length; i += 1) {
        const frame = frames[`pose${i}`]!;
        const [tx, , tz] = poses[i]!;
        const at = (x: number, y: number, z: number): [number, number] => onPlane([x + tx, y, z + tz]);
        const hole = at(0, 2, 0);
        expect(Math.abs(luma(patch(frame, ...hole)) - luma(patch(lit, ...hole))), `pose${i} hole stays clear`).toBeLessThanOrEqual(4);
        const single = luma(patch(frame, ...at(-0.65, 2, 0)));
        const overlap = luma(patch(frame, ...at(0.65, 2, 0.65)));
        expect(single, `pose${i} shadow darkens`).toBeLessThan(luma(patch(lit, ...at(-0.65, 2, 0))) - 40);
        expect(Math.abs(single - overlap), `pose${i} overlap equals single coverage`).toBeLessThanOrEqual(2);
        const center = at(0, 2, 0);
        for (const [cx, cz] of [[-1, -1], [1, -1], [-1, 1]] as const) {
          const corner = at(cx, 2, cz);
          const dir = norm([center[0] - corner[0], center[1] - corner[1], 0]);
          const inside: [number, number] = [corner[0] + dir[0] * 1.5, corner[1] + dir[1] * 1.5];
          const outside: [number, number] = [corner[0] - dir[0] * 1.5, corner[1] - dir[1] * 1.5];
          expect(luma(rgb(frame, ...inside)), `pose${i} corner ${cx},${cz} inside`).toBeLessThan(luma(rgb(lit, ...inside)) - 40);
          expect(luma(rgb(frame, ...outside)), `pose${i} corner ${cx},${cz} outside`).toBeGreaterThan(luma(rgb(lit, ...outside)) - 10);
        }
      }
    });

    test(`R187-184 diagnostics: shadow direction per light path and overhead camera axes (${backend})`, async ({ page }) => {
      const { frames, metrics } = await run(page, server.origin, "sunDiagnostics", backend);
      const { camera: eye, oblique } = FIXTURE.sun;
      const az = (metrics.oblique!.sunAzimuthDeg! * Math.PI) / 180;
      const angleError = (shadowed: string, reference: string, camera: Vec3) => {
        let sx = 0, sy = 0, count = 0;
        for (let y = 0; y < SIZE; y += 1) for (let x = 0; x < SIZE; x += 1) {
          if (luma(rgb(frames[reference]!, x, y)) - luma(rgb(frames[shadowed]!, x, y)) > 25) { sx += x; sy += y; count += 1; }
        }
        const base = project([0, 0, 0], camera, [0, 0, 0]);
        const away = project([-Math.sin(az) * 3, 0, -Math.cos(az) * 3], camera, [0, 0, 0]);
        const expected = Math.atan2(away[1] - base[1], away[0] - base[0]);
        const measured = Math.atan2(sy / count - base[1], sx / count - base[0]);
        return { count, errorDeg: Math.abs(Math.atan2(Math.sin(measured - expected), Math.cos(measured - expected))) * 180 / Math.PI };
      };
      const centroid = (match: (p: readonly number[]) => boolean): [number, number] => {
        let sx = 0, sy = 0, count = 0;
        for (let y = 0; y < SIZE; y += 1) for (let x = 0; x < SIZE; x += 1) if (match(rgb(frames.markers!, x, y))) { sx += x; sy += y; count += 1; }
        return count ? [sx / count, sy / count] : [Number.NaN, Number.NaN];
      };
      const red = centroid((p) => p[0]! > 180 && p[1]! < 80 && p[2]! < 80);
      const blue = centroid((p) => p[2]! > 180 && p[0]! < 80 && p[1]! < 80);
      const report = {
        directionalCascades: angleError("directional", "directionalRef", eye),
        directionalFixedBox: angleError("fixed", "directionalRef", eye),
        sunObliqueCamera: angleError("oblique", "obliqueRef", oblique),
        plusXMarker: { measured: red, expected: project([3, 0.2, 0], eye, [0, 0, 0]) },
        minusZMarker: { measured: blue, expected: project([0, 0.2, -3], eye, [0, 0, 0]) }
      };
      console.log(`[R187-184 diagnostics] ${backend} ${JSON.stringify(report)}`);
      await test.info().attach(`r187-184-diagnostics-${backend}.json`, { body: JSON.stringify(report, null, 2), contentType: "application/json" });
      expect(Number.isFinite(red[0]) && Number.isFinite(blue[0]), "markers rendered").toBe(true);
    });

    test(`R187-184 lights.sun casts away from the sky disc and drops at dusk (${backend})`, async ({ page }) => {
      const { frames, metrics } = await run(page, server.origin, "sunLight", backend);
      const { camera: eye } = FIXTURE.sun;
      for (const hour of FIXTURE.sun.hours) {
        const shadowed = frames[`h${hour}`]!;
        const reference = frames[`h${hour}ref`]!;
        let sx = 0, sy = 0, count = 0;
        for (let y = 0; y < SIZE; y += 1) for (let x = 0; x < SIZE; x += 1) {
          if (luma(rgb(reference, x, y)) - luma(rgb(shadowed, x, y)) > 25) { sx += x; sy += y; count += 1; }
        }
        expect(count, `h${hour} shadow pixels`).toBeGreaterThan(50);
        expect(metrics[`h${hour}`]!.shadowRows, `h${hour} one shadowed key`).toBe(1);
        const azimuth = metrics[`h${hour}`]!.sunAzimuthDeg!;
        expect(Number.isFinite(azimuth), `h${hour} sun azimuth reported`).toBe(true);
        const az = (azimuth * Math.PI) / 180;
        const base = project([0, 0, 0], eye, [0, 0, 0]);
        const away = project([-Math.sin(az) * 3, 0, -Math.cos(az) * 3], eye, [0, 0, 0]);
        const expected = Math.atan2(away[1] - base[1], away[0] - base[0]);
        const measured = Math.atan2(sy / count - base[1], sx / count - base[0]);
        const diff = Math.abs(Math.atan2(Math.sin(measured - expected), Math.cos(measured - expected))) * 180 / Math.PI;
        expect(diff, `h${hour} shadow direction error deg`).toBeLessThan(10);
      }
      let darkened = 0;
      for (let y = 0; y < SIZE; y += 1) for (let x = 0; x < SIZE; x += 1) if (luma(rgb(frames.duskRef!, x, y)) - luma(rgb(frames.dusk!, x, y)) > 25) darkened += 1;
      expect(darkened, "no stale shadow at dusk").toBe(0);
      expect(metrics.dusk!.shadowRows, "no shadow row at dusk").toBe(0);
    });

    test(`R187-353 box materialGroups keeps the single-material draw cost and pixels (${backend})`, async ({ page }) => {
      const { frames, metrics } = await run(page, server.origin, "boxGroups", backend);
      for (const index of [0, 1, 2]) {
        expect(metrics[`grouped${index}`]!.drawCalls, `orbit ${index} draw calls`).toBe(metrics[`plain${index}`]!.drawCalls);
        const a = frames[`plain${index}`]!, b = frames[`grouped${index}`]!;
        let worst = 0;
        for (let i = 0; i < a.length; i += 1) worst = Math.max(worst, Math.abs(a[i]! - b[i]!));
        expect(worst, `orbit ${index} max channel difference`).toBeLessThanOrEqual(2);
        expect(luma(patch(a, 128, 128)), `orbit ${index} box drawn`).toBeGreaterThan(20);
      }
    });

    test(`R187-365 plane layout xy shows upright corners and front-facing normals (${backend})`, async ({ page }) => {
      const { frames } = await run(page, server.origin, "planeLayout", backend);
      const quadrants = (frame: Buffer): number[] => [[84, 172], [172, 172], [172, 84], [84, 84]].map(([x, y]) => bits(patch(frame, x!, y!)));
      // three's PlaneGeometry with a DataTexture (flipY false): the first row sits at v = 0, the bottom of the wall.
      expect(quadrants(frames.wall!), "wall corners BL, BR, TR, TL").toEqual([4, 2, 7, 1]);
      const ground = quadrants(frames.ground!);
      const cycle = [4, 2, 7, 1];
      const rotations = [0, 1, 2, 3].map((k) => [...cycle.slice(k), ...cycle.slice(0, k)].join(","));
      expect(rotations, "ground corners are a rotation, not a mirror").toContain(ground.join(","));
      expect(luma(patch(frames.wallLit!, 128, 128)), "wall normal faces the light").toBeGreaterThan(60);
      expect(luma(patch(frames.groundLit!, 128, 128)), "ground normal faces the light").toBeGreaterThan(60);
    });
  });
}
