import { expect, test } from "@playwright/test";
import { startExampleDevServer } from "./example-dev-server";

test("R187-576 OBJ opacity and height textures affect only their assigned groups", async ({ page }, testInfo) => {
  const server = await startExampleDevServer();
  try {
    await page.route("**/__r187_obj_materials", route => route.fulfill({ contentType: "text/html", body: "<!doctype html><title>OBJ material patches</title>" }));
    await page.goto(`${server.origin}/__r187_obj_materials`);
    const result = await page.evaluate(async () => {
      const assetsPath = "/packages/assets/src/browser-index.ts";
      const renderingPath = "/packages/rendering/src/index.ts";
      const scenePath = "/packages/scene/src/index.ts";
      const { OBJLoader, LoadContext, createGLTFRenderResources } = await import(assetsPath) as typeof import("../../packages/assets/src/browser-index");
      const { Renderer } = await import(renderingPath) as typeof import("../../packages/rendering/src/index");
      const { DirectionalLight } = await import(scenePath) as typeof import("../../packages/scene/src/index");
      const canvas = document.createElement("canvas");
      canvas.width = 96;
      canvas.height = 48;
      document.body.append(canvas);
      const renderer = await Renderer.create({ canvas, backend: "webgl2", width: 96, height: 48, antialias: false, clearColor: [0, 0, 0, 1] });
      const height = document.createElement("canvas");
      height.width = 16;
      height.height = 2;
      const context = height.getContext("2d")!;
      for (let x = 0; x < 16; x++) {
        const value = x * 17;
        context.fillStyle = `rgb(${value},${value},${value})`;
        context.fillRect(x, 0, 1, 2);
      }
      const heightUrl = height.toDataURL("image/png");
      const source = [
        "vt 0 0", "vt 1 0", "vt 1 1", "vt 0 1",
        "g painted", "usemtl paint", "v -0.9 -0.85 0", "v -0.1 -0.85 0", "v -0.1 0.85 0", "v -0.9 0.85 0", "f -4/1 -3/2 -2/3 -1/4",
        "g control", "usemtl trim", "v 0.1 -0.85 0", "v 0.9 -0.85 0", "v 0.9 0.85 0", "v 0.1 0.85 0", "f -4/1 -3/2 -2/3 -1/4"
      ].join("\n");
      const loader = new OBJLoader();
      const sun = new DirectionalLight("obj-material-probe");
      const collectedLights = [{
        kind: "directional", direction: [-0.6, 0, -0.8], color: [1, 1, 1], intensity: 2,
        position: [0, 0, 0], range: 0, spotAngle: 0, penumbra: 0, layerMask: 0xffffffff, castsShadow: false, source: sun
      }] as const;
      const sample = (rgba: Uint8Array, cx: number, channel: number) => {
        let sum = 0;
        for (let y = 21; y < 27; y++) for (let x = cx - 3; x < cx + 3; x++) sum += rgba[(y * 96 + x) * 4 + channel]!;
        return sum / 36;
      };
      const render = async (alpha: number, bump: number) => {
        const mtl = `newmtl paint\nKd 0.85 0.03 0.03\nd ${alpha}\nbump -clamp on -bm ${bump} ${heightUrl}\nnewmtl trim\nKd 0.03 0.85 0.03\n`;
        const asset = await loader.load({ url: `data:model/obj,${encodeURIComponent(source)}`, type: "obj", mtl }, new LoadContext());
        try {
          const resources = await createGLTFRenderResources(asset);
          try {
            const diagnostics = await renderer.renderAsync(resources.toRenderSource({
              cameraPolicy: "identity", cameraPosition: [0, 0, 4],
              collectedLights, shadow: false, environmentLighting: false, postprocess: false
            }));
            if (diagnostics.lastError || !diagnostics.drawCalls) throw new Error(JSON.stringify(diagnostics));
            const rgba = renderer.device.readPixels(0, 0, 96, 48);
            return { red: sample(rgba, 24, 0), green: sample(rgba, 72, 1) };
          } finally { await resources.disposeAsync(); }
        } finally { loader.dispose(asset); }
      };
      try {
        const flat = await render(1, 0);
        const translucent = await render(0.5, 0);
        const bumped = await render(1, 2.5);
        return { flat, translucent, bumped, backend: renderer.device.kind };
      } finally {
        renderer.dispose();
        canvas.remove();
      }
    });
    await testInfo.attach("r187-obj-materials", { body: JSON.stringify(result), contentType: "application/json" });
    expect(result.backend).toBe("webgl2");
    expect(result.flat.red).toBeGreaterThan(40);
    expect(result.flat.green).toBeGreaterThan(40);
    expect(result.translucent.red).toBeGreaterThan(5);
    expect(result.flat.red - result.translucent.red).toBeGreaterThan(12);
    expect(Math.abs(result.flat.red - result.bumped.red)).toBeGreaterThan(8);
    expect(Math.abs(result.flat.green - result.translucent.green)).toBeLessThanOrEqual(1);
    expect(Math.abs(result.flat.green - result.bumped.green)).toBeLessThanOrEqual(1);
  } finally {
    await server.close();
  }
});
