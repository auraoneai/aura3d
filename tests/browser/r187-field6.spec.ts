import { expect, test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";
import type { Setup } from "./r187-field6-harness";

let server: ExampleDevServer;
test.beforeAll(async () => { server = await startExampleDevServer(); });
test.afterAll(async () => { await server?.close(); });
test.setTimeout(120_000);

const cases: { name: string; setup: Setup; faces: number[]; violation?: "capacity" | "genre" | "starved" }[] = [
  { name: "three spots at capacity", setup: { spots: 3, point: false, budget: 3 }, faces: [1, 1, 1] },
  { name: "three spots exceed two slots", setup: { spots: 3, point: false, budget: 2 }, faces: [1, 1], violation: "capacity" },
  { name: "four spots exceed genre guidance only", setup: { spots: 4, point: false, budget: 4 }, faces: [1, 1, 1, 1], violation: "genre" },
  { name: "six point faces starve the key", setup: { spots: 1, point: true }, faces: [6], violation: "starved" },
  { name: "block atlas retains point and key", setup: { spots: 1, point: true, budget: 2 }, faces: [1, 6] }
];

for (const { name, setup, faces, violation } of cases) {
  test("F6 WebGL2 " + name, async ({ page }, info) => {
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(server.origin + "/tests/browser/r187-field6-harness.html");
    await page.waitForFunction(() => typeof window.measureField6 === "function");
    const result = await page.evaluate(input => window.measureField6(input), setup);
    const receipt = JSON.stringify({ name, setup, result });
    await info.attach("shadow-face-cost", { body: receipt, contentType: "application/json" });
    console.log("R187_FIELD6", receipt);
    expect(errors).toEqual([]);
    const vendor = process.env.AURA3D_WEBGPU_VENDOR?.trim().toLowerCase();
    if (vendor) {
      expect(result.adapter.toLowerCase()).toContain(vendor);
      expect(result.adapter).not.toMatch(/swiftshader|software|llvmpipe/i);
    }
    expect(result.lights.filter(light => light.shadow)).toHaveLength(setup.spots + Number(setup.point));
    expect(result.faces.map(row => row.length).sort()).toEqual(faces);
    for (const row of result.faces) expect(row.some(draws => draws > 0)).toBe(true);
    expect(result.renders).toBe(20);
    expect(result.reuses).toBe(20);
    for (const mode of ["cached", "redraw"] as const) {
      const samples = result.samples[mode];
      expect(samples.some(frame => frame.wallMs > 0)).toBe(true);
      if (vendor) expect(samples.filter(frame => frame.gpuMs !== null && frame.gpuMs > 0).length, "physical GPU timer " + mode).toBeGreaterThanOrEqual(3);
    }
    for (const genre of ["stealth", "salvage", "billiards"] as const) {
      const issues = result[genre];
      if (violation === "starved") {
        expect(result.drops).toHaveLength(1);
        expect(issues.some(issue => issue.message.includes("7 local shadow faces"))).toBe(true);
        expect(issues.some(issue => issue.nodes?.includes(result.drops[0]!))).toBe(true);
      } else if (violation === "capacity") {
        expect(issues.some(issue => issue.message.includes("budget is 2"))).toBe(true);
      } else if (violation === "genre" && genre !== "billiards") {
        expect(issues.map(issue => issue.message)).toEqual([expect.stringContaining("genre")]);
      } else {
        expect(result.drops).toEqual([]);
        expect(issues).toEqual([]);
      }
    }
  });
}
