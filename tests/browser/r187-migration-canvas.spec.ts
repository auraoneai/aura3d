import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { build } from "esbuild";
import type { AuraAppRegistry } from "../../packages/engine/src/agent-api/nodes/types/runtime.js";
import { emitMigratedSource } from "../../packages/aura3d-cli/src/migrate-three/emit.js";

const id = "webgl_materials_texture_canvas";
const fixture = resolve("tests/fixtures/migrate-three/r187-browser");
const hash = (source: string) => createHash("sha256").update(source).digest("hex");

test("r187 migration: canvas texture renders, rotates and updates after drawing", async ({ page }, info) => {
  test.setTimeout(120_000);
  const html = readFileSync(resolve(fixture, `${id}.html`), "utf8");
  const receipt = readFileSync("docs/migration/r187-evaluation-results.jsonl", "utf8").trim().split("\n")
    .map((line) => JSON.parse(line) as {
      id: string; sourceHtmlSha256: string; sourceModuleSha256: string; emittedModuleSha256: string; run: string;
    }).find((entry) => entry.id === id);
  expect(receipt?.run).toBe("pending ACR");
  expect(hash(html)).toBe(receipt?.sourceHtmlSha256);
  const entryPattern = /<script\s+type="module"\s*>([\s\S]*?)<\/script>/;
  const source = html.match(entryPattern)![1]!;
  expect(hash(source)).toBe(receipt?.sourceModuleSha256);
  const emitted = emitMigratedSource(source).code;
  expect(hash(emitted)).toBe(receipt?.emittedModuleSha256);
  const bundled = await build({
    absWorkingDir: process.cwd(),
    stdin: { contents: emitted, sourcefile: `${id}.js`, resolveDir: fixture },
    tsconfig: resolve("tsconfig.base.json"), platform: "browser", format: "esm", bundle: true, write: false,
    logLevel: "silent",
    plugins: [{ name: "no-three-runtime", setup(context) {
      context.onResolve({ filter: /^three(?:\/|$)/ }, ({ path }) => ({
        errors: [{ text: `Remaining Three.js package import: ${path}` }],
      }));
    } }],
  });
  const origin = "http://localhost:39331";
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.setViewportSize({ width: 640, height: 480 });
  await page.route(`${origin}/**`, (route) => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname === "/") return route.fulfill({
      contentType: "text/html",
      body: html.replace(/<script\s+type="importmap"\s*>[\s\S]*?<\/script>/, "")
        .replace(entryPattern, '<script type="module" src="/port.js"></script>'),
    });
    if (pathname === "/port.js") return route.fulfill({
      contentType: "text/javascript", body: bundled.outputFiles[0]!.text,
    });
    if (pathname === "/main.css") return route.fulfill({
      contentType: "text/css", body: readFileSync(resolve(fixture, "main.css"), "utf8"),
    });
    return route.abort();
  });
  await page.goto(origin);
  await expect(page.locator("body")).toHaveAttribute("data-aura3d-ready", "true", { timeout: 30_000 });
  const probe = (steps: number) => page.evaluate((steps) => {
    const registry = (globalThis as { __AURA3D_LIVE_APPS__?: AuraAppRegistry }).__AURA3D_LIVE_APPS__!;
    registry.settle(steps, 1 / 60);
    const app = registry.all()[0]!;
    const { backend, drawCalls, errors } = app.diagnostics();
    return { backend, drawCalls, errors, rotation: app.nodes.require("mesh").rotation };
  }, steps);
  const before = await probe(1);
  expect(before.backend).toBe("webgl2");
  expect(before.drawCalls).toBeGreaterThan(0);
  expect(before.errors).toEqual([]);
  const cube = page.locator("canvas:not(#drawing-canvas)");
  const screenshot = async (name: string) => {
    const png = await cube.screenshot();
    await info.attach(name, { body: png, contentType: "image/png" });
    return page.evaluate(async (data) => {
      const image = new Image();
      image.src = `data:image/png;base64,${data}`;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext("2d")!;
      context.drawImage(image, 0, 0);
      return context.getImageData(Math.floor(image.width / 2), Math.floor(image.height / 2), 1, 1).data[0]!;
    }, png.toString("base64"));
  };
  const white = await screenshot("before-drawing");
  expect(white).toBeGreaterThan(180);
  const drawing = page.locator("#drawing-canvas");
  for (let y = 43; y <= 85; y++) {
    await drawing.dispatchEvent("pointerdown", { offsetX: 35, offsetY: y, clientX: 547, clientY: y });
    await drawing.dispatchEvent("pointermove", { offsetX: 93, offsetY: y, clientX: 605, clientY: y });
    await drawing.dispatchEvent("pointerup");
  }
  const after = await probe(1);
  expect(after.rotation[0]).toBeGreaterThan(before.rotation[0]);
  expect(after.rotation[1]).toBeGreaterThan(before.rotation[1]);
  expect(after.errors).toEqual([]);
  expect(await screenshot("after-drawing")).toBeLessThan(white - 40);
  expect(errors).toEqual([]);
});
