import { readFileSync, realpathSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { expect, test } from "@playwright/test";
import { build } from "esbuild";
import { portThreeModule } from "../../packages/aura3d-cli/src/migrate-three/portModule";
import { buildMigrateReport } from "../../packages/aura3d-cli/src/migrate-three/report";
import { checkMigrationConsumer } from "../unit/aura3d-cli/migrationConsumer";
import { NATIVE_BUNDLE_EXTERNALS } from "./native-bundle-externals";
import { emitFile, gitSha, receiptRenderer, sha256, writeReceipt } from "./receipts-lib";
import { analyzePng, comparePngBuffers, decodePng } from "./showcase-visual-quality";

// First two observations of the Vector3 fixture in cases.mjs. Render the
// migrated values and the r187 golden through the same installed Aura camera.
const source = `import * as THREE from "three";
const a = new THREE.Vector3(1.5, -2.25, 3);
const b = new THREE.Vector3(-0.5, 4, 2);
export const points = [a.clone().add(b), a.clone().sub(b)];
`;

type Probe = {
  values: number[];
  draw(index: number, reference: boolean): string;
  dispose(): Promise<void>;
};

test("installed migration produces both r187 Vector3 positions in WebGL2", async ({ page }) => {
  test.setTimeout(180_000);
  const directory = process.env.AURA3D_MIGRATION_CONSUMER;
  if (!directory) throw new Error("Supply an isolated AURA3D_MIGRATION_CONSUMER with engine and math archives");
  const root = realpathSync(directory);
  const packages = join(root, "node_modules", "@aura3d");
  const version = (name: string): string => {
    const dir = realpathSync(join(packages, name));
    expect(dir).toBe(join(packages, name));
    return JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).version;
  };
  const installed = version("engine");
  expect(version("math")).toBe(installed);
  expect(installed).toBe(JSON.parse(readFileSync("package.json", "utf8")).version);
  const goldenBytes = readFileSync("tests/fixtures/migrate-three/goldens.json");
  const golden = JSON.parse(goldenBytes.toString("utf8"));
  expect(golden.three).toBe("0.187.0");
  const reference = golden.values.Vector3.slice(0, 6);
  expect(reference).toHaveLength(6);
  const migrated = portThreeModule(source);
  expect(migrated.rewrittenConstructs).toBe(2);
  expect(migrated.rows.map(row => row.mapping)).toEqual(["exact", "exact"]);
  expect(portThreeModule(migrated.code).code).toBe(migrated.code);
  const mixedUnsupported = 'import * as T from "three";\nconst g = new T.Group();\nnew T.MMDLoader();\nnew T.GPUComputationRenderer();\n';
  const preserved = portThreeModule(mixedUnsupported);
  expect(preserved.code).toBe(mixedUnsupported);
  expect(preserved.rewrittenConstructs).toBe(0);
  const manualReport = buildMigrateReport(preserved.rows);
  const manualRouteIds = manualReport.manualRoutes?.map(route => route.id) ?? [];
  expect(manualRouteIds).toEqual(["typed-glb", "webgpu-compute"]);
  checkMigrationConsumer(root, new Set([migrated.code]));
  const contents = migrated.code + `
import { createAuraApp, camera, scene, lights, primitives, material } from "@aura3d/engine";
const canvas = document.querySelector("canvas");
const app = createAuraApp(canvas, {
  autoStart: false, resize: false, pixelRatio: 1, effects: false,
  renderer: { backend: "webgl2", allowFallback: false },
  scene: scene().background("#000000")
    .camera(camera.perspective({ position: [0, 0, 4], target: [0, 0, 0], fov: 50 }))
    .add(lights.ambient({ intensity: 1 }))
    .add(primitives.box({ material: material.pbr({ color: "#ff9531" }) }).runtime({ id: "marker" }))
});
await app.readyStrict();
const values = points.flatMap(p => [p.x, p.y, p.z]);
const expected = ${JSON.stringify(reference)};
window.probe = {
  values,
  draw(i, reference) {
    const [x, y, z] = (reference ? expected : values).slice(i * 3);
    app.nodes.require("marker").setPosition(y / 4, x / 6, z / 10);
    app.step(1 / 60);
    const gl = canvas.getContext("webgl2");
    if (!gl || gl.isContextLost()) throw Error("WebGL2 unavailable");
    return gl.getParameter(gl.getExtension("WEBGL_debug_renderer_info")?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER);
  },
  dispose: () => app.disposeAsync()
};`;
  const result = await build({
    stdin: { contents, resolveDir: root, loader: "ts" }, absWorkingDir: root,
    bundle: true, write: false, metafile: true, platform: "browser", format: "esm",
    target: "es2022", external: NATIVE_BUNDLE_EXTERNALS
  });
  const inputs = Object.keys(result.metafile.inputs);
  for (const name of ["engine", "math"]) {
    expect(inputs.some(path => resolve(root, path).startsWith(join(packages, name) + sep))).toBe(true);
  }
  for (const path of inputs) {
    if (path !== "<stdin>") expect(realpathSync(resolve(root, path)).startsWith(join(root, "node_modules") + sep)).toBe(true);
    expect(path).not.toMatch(/(^|\/)node_modules\/three\//);
  }
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route("https://migration.invalid/**", route => {
    const url = route.request().url();
    if (url.endsWith("/probe.js")) return route.fulfill({ contentType: "text/javascript", body: result.outputFiles[0]!.text });
    if (url === "https://migration.invalid/") return route.fulfill({ contentType: "text/html", body:
      '<canvas width="320" height="192"></canvas><script type="module" src="/probe.js"></script>' });
    return route.abort();
  });
  await page.goto("https://migration.invalid/");
  await page.waitForFunction(() => Boolean(Reflect.get(window, "probe")), undefined, { timeout: 60_000 });
  const frames = [];
  let renderer = "";
  const capture = async (index: number, reference: boolean) => {
    const device = await page.evaluate(([i, useGolden]) =>
      (Reflect.get(window, "probe") as Probe).draw(i, useGolden), [index, reference] as const);
    if (renderer) expect(device).toBe(renderer);
    renderer = device;
    return page.locator("canvas").screenshot({ scale: "css" });
  };
  const images: Buffer[] = [];
  try {
    expect(await page.evaluate(() => (Reflect.get(window, "probe") as Probe).values)).toEqual(reference);
    for (const index of [0, 1]) {
      const png = await capture(index, false);
      await capture(1 - index, true);
      const stats = analyzePng(png);
      expect(stats.nonBackgroundRatio).toBeGreaterThan(0.01);
      expect(stats.lumaVariance).toBeGreaterThan(1);
      const expected = await capture(index, true);
      const actual = decodePng(png);
      expect(Buffer.from(actual.data).equals(decodePng(expected).data)).toBe(true);
      const label = index === 0 ? "sum" : "difference";
      const file = `evidence/receipts/migrate-three/${installed}/${label}.png`;
      let visible = 0;
      for (let i = 0; i < actual.data.length; i += actual.channels) {
        if (Math.max(actual.data[i]!, actual.data[i+1]!, actual.data[i+2]!) > 8) visible++;
      }
      frames.push({ label, file, sha256: sha256(png), meanLuma: stats.lumaMean, nonBlackRatio: visible / (actual.width * actual.height) });
      images.push(png);
    }
  } finally {
    await page.evaluate(() => (Reflect.get(window, "probe") as Probe).dispose());
  }
  expect(errors).toEqual([]);
  const delta = comparePngBuffers(images[0]!, images[1]!).meanChannelDelta;
  expect(delta).toBeGreaterThan(1);
  for (const [index, frame] of frames.entries()) emitFile(frame.file, images[index]!);
  writeReceipt({
    capability: "migrate-three", version: installed, gitSha: gitSha(), renderer: receiptRenderer(renderer),
    scene: "Packed WebGL2 cube positioned by migrated mutable vector operations and checked against the r187 numerical golden",
    frames, tests: [
      "tests/browser/native-migration-receipt.spec.ts",
      "tests/unit/aura3d-cli/migrate-three-fidelity.test.ts",
      "tests/unit/aura3d-cli/migrate-three-negative-ports.test.ts",
      "tests/unit/aura3d-cli/migrate-three-port-module.test.ts",
      "tests/unit/aura3d-cli/migrate-three-unsupported.test.ts",
      "tests/unit/aura3d-cli/migrate-three-routes.test.ts"
    ],
    date: new Date().toISOString(), checks: {
      three: golden.three, goldenSha256: sha256(goldenBytes), inputSha256: sha256(Buffer.from(source)),
      transformedSha256: sha256(Buffer.from(migrated.code)), rewrittenConstructs: migrated.rewrittenConstructs,
      pixelMatches: frames.length, meanChannelDelta: delta,
      mixedUnsupportedPreserved: preserved.code === mixedUnsupported,
      manualRoutes: manualRouteIds.join(",")
    }
  });
});
