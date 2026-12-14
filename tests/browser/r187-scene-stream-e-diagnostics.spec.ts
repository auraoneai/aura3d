import { expect, test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";
import { WEBGPU_ARGS } from "./parity-loading-gltf-checks";
import { variantQuad } from "./parity-loading-gltf-fixtures";

test.use({ launchOptions: { args: [...WEBGPU_ARGS] } });

let server: ExampleDevServer;
test.beforeAll(async () => { server = await startExampleDevServer(); });
test.afterAll(async () => { await server.close(); });

test("R187-387 clips a decal to box and ellipse footprints over a fold", async ({ page }, info) => {
  await page.goto(`${server.origin}/tests/browser/rendering-webgpu-harness.html`);
  const probes = await page.evaluate(async origin => {
    const { camera, createAuraApp, decals, material, scene } =
      await import(origin + "/packages/engine/src/public/index.ts") as typeof import("../../packages/engine/src/public/index");
    const mesh = {
      positions: [[-1.5, -1.5, -0.3], [0, -1.5, 0], [1.5, -1.5, -0.3],
        [-1.5, 1.5, -0.3], [0, 1.5, 0], [1.5, 1.5, -0.3]] as const,
      indices: [0, 1, 4, 0, 4, 3, 1, 2, 5, 1, 5, 4]
    };
    const size = 96;
    const probes = [];
    for (const shape of ["box", "ellipse"] as const) {
      const node = decals.projectIntoBox(mesh, {
        center: [0, 0, 0], size: [2, 2, 1], normalOffset: 0, shape
      }).toJSON();
      const uv = node.geometry!.uvs as readonly (readonly [number, number])[];
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = size;
      if (!canvas.getContext("webgl2", { antialias: false, alpha: false, stencil: true })) throw new Error("WebGL2 unavailable");
      document.body.append(canvas);
      const app = createAuraApp(canvas, {
        autoStart: false, resize: false, pixelRatio: 1,
        renderer: { backend: "webgl2", allowFallback: false },
        output: { toneMapping: "none", dither: false },
        scene: scene().background("#000000").camera(camera.orthographic({
          position: [0, 0, 4], target: [0, 0, 0], orthographicSize: 2
        })).add({ ...node, material: material.emissive({ color: "#ffffff", emissive: "#ffffff" }) })
      });
      try {
        await app.ready();
        await app.stepAsync(0);
        const capture = await app.capture!({ type: "image-bitmap" });
        const image = capture instanceof Blob ? await createImageBitmap(capture) : capture;
        const ctx = new OffscreenCanvas(size, size).getContext("2d")!;
        try { ctx.drawImage(image, 0, 0); } finally { image.close(); }
        const pixels = ctx.getImageData(0, 0, size, size).data;
        let outside = 0, left = 0, right = 0;
        for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
          const i = (y * size + x) * 4;
          if (!(pixels[i]! | pixels[i + 1]! | pixels[i + 2]!)) continue;
          const sx = (x + 0.5 - size / 2) / (size / 4), sy = (y + 0.5 - size / 2) / (size / 4);
          if ((shape === "box" ? Math.max(Math.abs(sx), Math.abs(sy)) : Math.hypot(sx, sy)) > 1) outside++;
          else if (sx < 0) left++;
          else right++;
        }
        probes.push({ shape, outside, left, right, uvBounded: uv.every(values => values.every(n => n >= 0 && n <= 1)) });
      } finally { await app.disposeAsync(); canvas.remove(); }
    }
    return probes;
  }, server.origin);
  for (const probe of probes) {
    expect(probe).toMatchObject({ outside: 0, uvBounded: true });
    expect(probe.left).toBeGreaterThan(400);
    expect(probe.right).toBeGreaterThan(400);
  }
  await info.attach("R187-387-folded-decal", { body: JSON.stringify(probes), contentType: "application/json" });
});

for (const backend of ["webgl2", "webgpu"] as const) {
  test(`R187-541 ${backend} cycles live variants and discards an overlapping selection`, async ({ page }, info) => {
    const url = "/fixtures/r187/variants.gltf";
    await page.route(`**${url}`, route => route.fulfill({ contentType: "model/gltf+json", body: variantQuad() }));
    await page.goto(`${server.origin}/tests/browser/rendering-webgpu-harness.html?a3d-cold-start-look=0`);
    const result = await page.evaluate(async ({ backend, origin, url }) => {
      const { camera, createAuraApp, model, scene } =
        await import(origin + "/packages/engine/src/public/index.ts") as typeof import("../../packages/engine/src/public/index");
      const size = 96, canvas = document.createElement("canvas");
      canvas.width = canvas.height = size;
      document.body.append(canvas);
      const app = createAuraApp(canvas, {
        autoStart: false, resize: false, pixelRatio: 1,
        qualityRebuild: { flags: { A3D_QR_MATERIALS: true } },
        renderer: { backend, allowFallback: false },
        output: { toneMapping: "none", dither: false },
        scene: scene().background("#000000").camera(camera.perspective({
          position: [0, 0, 4], target: [0, 0, 0], fov: 45
        })).add(model(model.unverifiedUrl(url), {
          name: "variant", role: "primaryWorld", scaleMode: "world"
        }).runtime({ id: "variant" }))
      });
      try {
        await app.ready();
        const materials = app.nodes.require("variant").materials!;
        const ctx = new OffscreenCanvas(size, size).getContext("2d")!;
        const sample = async () => {
          for (let i = 0; i < 4; i++) await app.stepAsync(1 / 60);
          const capture = await app.capture!({ type: "image-bitmap" });
          const image = capture instanceof Blob ? await createImageBitmap(capture) : capture;
          try { ctx.drawImage(image, 0, 0); } finally { image.close(); }
          return [[48, 48], [36, 36], [36, 60], [60, 36], [60, 60]].map(([x, y]) =>
            Array.from(ctx.getImageData(x!, y!, 1, 1).data.slice(0, 3)));
        };
        const frames = [await sample()];
        const outcomes = [];
        for (const variant of ["green", "blue", null]) {
          outcomes.push(await materials.selectMaterialVariant!(variant));
          frames.push(await sample());
        }
        const race = await Promise.all([materials.selectMaterialVariant!("green"), materials.selectMaterialVariant!("blue")]);
        frames.push(await sample());
        return { frames, outcomes, race, backend: app.backend, errors: app.diagnostics().errors ?? [] };
      } finally { await app.disposeAsync(); canvas.remove(); }
    }, { backend, origin: server.origin, url });
    expect(result).toMatchObject({ backend, errors: [], outcomes: ["applied", "applied", "applied"], race: ["superseded", "applied"] });
    expect(result.frames).toEqual([[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 0, 0], [0, 0, 255]]
      .map(color => Array.from({ length: 5 }, () => color)));
    await info.attach(`R187-541-${backend}-variant-regions`, { body: JSON.stringify(result), contentType: "application/json" });
  });
}
