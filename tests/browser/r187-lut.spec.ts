import { expect, test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";
import { decodeSrgbByte } from "./r187-vibrance-reference";

const patches = [[0, 255, 128], [217, 52, 113], [35, 164, 244], [147, 147, 147], [255, 0, 0]];
const size = 17;
function cube(permutation: boolean): string {
  const rows = [`LUT_3D_SIZE ${size}`];
  for (let b = 0; b < size; b++) for (let g = 0; g < size; g++) for (let r = 0; r < size; r++) {
    rows.push((permutation ? [b, r, g] : [r, g, b]).map(v => v / (size - 1)).join(" "));
  }
  return rows.join("\n");
}

test.use({ launchOptions: { args: [
  "--enable-unsafe-webgpu", "--ignore-gpu-blocklist", "--enable-unsafe-swiftshader",
  "--use-gl=angle", "--use-angle=swiftshader", "--enable-features=Vulkan", "--use-vulkan=swiftshader"
] } });

test.describe("R187-667 display LUT", () => {
  let server: ExampleDevServer;
  test.beforeAll(async () => { server = await startExampleDevServer(); });
  test.afterAll(async () => { await server.close(); });

  for (const backend of ["webgl2", "webgpu"] as const) {
    test(backend, async ({ page }, testInfo) => {
      test.setTimeout(180_000);
      const cases = ["identity", "permutation", "invalid"] as const;
      await page.route("**/__r187_lut", route =>
        route.fulfill({ contentType: "text/html", body: "<!doctype html><title>R187 display LUT</title>" }));
      for (const kind of cases) {
        await page.route(`**/__r187_${kind}.cube`, route => route.fulfill({
          contentType: "text/plain", body: kind === "invalid" ? "LUT_3D_SIZE 17\n0 0 0" : cube(kind === "permutation")
        }));
      }
      await page.goto(`${server.origin}/__r187_lut`);
      const source = `void main() {
        vec3 c = vec3(0.0);
        ${patches.map((p, i) => `if (v_uv.x >= ${(i / patches.length).toFixed(6)}) c = vec3(${p.map(v => decodeSrgbByte(v).toFixed(9)).join(", ")});`).join("\n")}
        outColor = vec4(c, 1.0);
      }`;
      const results = await page.evaluate(async ({ requested, source, cases, count }) => {
        const api = "/packages/engine/src/public/index.ts";
        const { camera, createAuraApp, effects, primitives, scene } = await import(api) as typeof import("../../packages/engine/src/public/index");
        const bridge = "/packages/engine/src/agent-api/postBridge.ts";
        const { postLutsSettled } = await import(bridge) as typeof import("../../packages/engine/src/agent-api/postBridge");
        const samples = [];
        for (const kind of cases) for (const amount of kind === "invalid" ? [1] : [0, 0.5, 1]) {
          const canvas = document.createElement("canvas");
          canvas.width = count * 16; canvas.height = 16;
          document.body.append(canvas);
          const app = createAuraApp(canvas, {
            scene: scene().background("#000000")
              .camera(camera.orthographic({ position: [0, 0, 5], target: [0, 0, 0], orthographicSize: 1 }))
              .add(primitives.box({ name: "offscreen" }).position(99, 0, 0))
              .add(effects.antiAlias({ mode: "off" }))
              .add(effects.colorGrade({ lut: `/__r187_${kind}.cube`, lutIntensity: amount })),
            autoStart: false, resize: false, pixelRatio: 1, strict: true,
            renderer: { qualityProfile: "production", backend: requested, allowFallback: false, shaderFailures: "throw",
              output: { toneMapping: "linear", exposure: 1, dither: false } },
            qualityRebuild: { flags: ["post"] }
          });
          try {
            await app.ready();
            if (app.backend !== requested) throw new Error(`Unexpected backend: ${app.backend}`);
            if (!app.post?.addChain || !app.post.whenReady || !app.screenshotAsync) throw new Error("Post readback unavailable");
            app.post.addChain(effects.chain({ name: "lut-patches", passes: [
              effects.shaderPass({ name: "patches", insertAt: "before-tonemap", glsl: source })
            ] }));
            await app.post.whenReady();
            await app.stepAsync(1 / 60);
            await postLutsSettled();
            for (let frame = 0; frame < 2; frame++) await app.stepAsync(1 / 60);
            const shot = await app.screenshotAsync();
            const image = new Image();
            image.src = shot.dataUrl;
            await image.decode();
            const copy = document.createElement("canvas");
            copy.width = shot.width; copy.height = shot.height;
            const ctx = copy.getContext("2d")!;
            ctx.drawImage(image, 0, 0);
            const pixels = Array.from({ length: count }, (_, i) => Array.from(ctx.getImageData(i * 16 + 8, 8, 1, 1).data));
            const diagnostics = app.diagnostics();
            const post = (diagnostics as { post?: { skipped?: readonly string[] } }).post;
            samples.push({ kind, amount, pixels, errors: diagnostics.errors, shaderFailures: diagnostics.shaderFailures ?? [],
              lutDiagnostics: post?.skipped?.filter(reason => reason.startsWith("LUT_")) ?? [] });
          } finally { await app.disposeAsync(); canvas.remove(); }
        }
        return samples;
      }, { requested: backend, source, cases, count: patches.length });
      await testInfo.attach("lut-patches", { body: JSON.stringify(results), contentType: "application/json" });
      expect(results).toHaveLength(7);
      for (const { kind, amount, pixels, errors, shaderFailures, lutDiagnostics } of results) {
        expect(errors).toEqual([]);
        expect(shaderFailures).toEqual([]);
        expect(lutDiagnostics).toEqual(kind === "invalid" ? ["LUT_INVALID:/__r187_invalid.cube:CUBE_LUT_MALFORMED"] : []);
        patches.forEach((p, i) => {
          const graded = kind === "permutation" ? [p[2]!, p[0]!, p[1]!] : p;
          p.forEach((v, c) => expect(Math.abs(pixels[i]![c]! - (v + amount * (graded[c]! - v)))).toBeLessThanOrEqual(2));
          expect(pixels[i]![3]).toBe(255);
        });
      }
    });
  }
});
