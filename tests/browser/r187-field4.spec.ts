import { writeFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";
import { parityAdapter } from "./parity-adapter";
import type {} from "./r187-field4-harness";

parityAdapter(true, /webgpu/i);
let server: ExampleDevServer;
test.beforeAll(async () => { server = await startExampleDevServer(); });
test.afterAll(async () => { await server?.close(); });

type Position = [number, number, number];
// Atlas order is +X, -X, +Y, -Y, +Z, -Z. Exercise each octant separately
// so a duplicate on one face cannot mask a missed submission on another.
const axes: Position[] = [[3, 0, 0], [-3, 0, 0], [0, 3, 0], [0, -3, 0], [0, 0, 3], [0, 0, -3]];
const cases: { position: Position; expected: number[] }[] = [];
function add(position: Position, ...faces: number[]) {
  cases.push({ position, expected: axes.map((_, i) => Number(faces.includes(i))) });
}
for (const [i, a] of axes.entries()) {
  add(a, i);
  for (const [j, b] of axes.entries()) {
    if (Math.floor(i / 2) >= Math.floor(j / 2)) continue;
    add([a[0] + b[0], a[1] + b[1], a[2] + b[2]], i, j);
  }
}
for (const x of [0, 1]) for (const y of [2, 3]) for (const z of [4, 5]) {
  add([axes[x]![0], axes[y]![1], axes[z]![2]], x, y, z);
}
add([2, -3, 0], 3);
add([2.8, -3, 0], 0, 3);
add([3.2, -3, 0], 0, 3);
add([4, -3, 0], 0);
add([7.6, 0, 7.6]);

for (const backend of ["webgl2", "webgpu"] as const) {
  test(`F4 ${backend} point shadow octants, moving seams and clean cube reuse`, async ({ page }, info) => {
    test.setTimeout(180_000);
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
    await page.goto(`${server.origin}/tests/browser/r187-field4-harness.html?a3d-cold-start-look=0`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => !!window.__field4);
    const { captures, ...result } = await page.evaluate(({ backend, positions }) => window.__field4(backend, positions),
      { backend, positions: cases.map(c => c.position) });
    for (const [name, capture] of Object.entries(captures)) {
      const filename = backend + "-" + name + ".png";
      const path = info.outputPath(filename);
      await writeFile(path, Buffer.from(capture.png, "base64"));
      await info.attach(filename, { path, contentType: "image/png" });
    }
    await info.attach("face-submissions", { body: JSON.stringify(result), contentType: "application/json" });
    console.log("F4_SHADOWS", JSON.stringify(result));
    console.log("F4_RECEIVER", JSON.stringify({ backend, lit: captures.lit.red, shadow: captures.shadow.red, retained: captures.retained.red }));
    expect(errors).toEqual([]);
    expect(result.backend).toBe(backend);
    if (backend === "webgl2" && process.env.AURA3D_WEBGPU_VENDOR) {
      expect(result.renderer?.toLowerCase()).toContain(process.env.AURA3D_WEBGPU_VENDOR.toLowerCase());
      expect(result.renderer).not.toMatch(/swiftshader|software|llvmpipe/i);
    }
    for (const [i, red] of captures.lit.red.entries()) {
      expect(red - captures.shadow.red[i]!, "receiver pixel " + i).toBeGreaterThan(16);
      expect(Math.abs(captures.shadow.red[i]! - captures.retained.red[i]!)).toBeLessThanOrEqual(1);
    }
    expect(result.frames).toHaveLength(cases.length);
    for (const [i, { position, dirty, clean }] of result.frames.entries()) {
      const { expected } = cases[i]!;
      expect(dirty.faces, String(position)).toEqual(expected);
      expect(dirty.reused, String(position)).toBe(false);
      expect(clean.reused, String(position)).toBe(true);
      expect(clean.reuses, String(position)).toBe(dirty.reuses + 1);
      expect(clean.faces, String(position)).toEqual([0, 0, 0, 0, 0, 0]);
      expect(dirty.drawCalls - clean.drawCalls, String(position)).toBe(expected.reduce((a, b) => a + b, 0));
    }
  });
}
