import { expect, test } from "@playwright/test";
import { reportR187Metric } from "./r187-metric-report";
import { startExampleDevServer } from "./example-dev-server";
import { addQuad, GltfBuilder, unlitColor } from "./parity-loading-gltf-fixtures";

for (const backend of ["webgl2", "webgpu"] as const) {
  test(`R187-050 / R187-116 ${backend}: two live world planes clip an imported animated skin`, async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    const server = await startExampleDevServer();
    try {
      const builder = new GltfBuilder();
      const quad = addQuad(builder, { half: 0.45, skinned: true });
      const inverseBindMatrices = builder.accessor(new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]), "MAT4");
      const input = builder.accessor(new Float32Array([0, 1]), "SCALAR", { minMax: true });
      const output = builder.accessor(new Float32Array([-0.25, 0, 0, 0.25, 0, 0]), "VEC3");
      const gltf = builder.build({
        scenes: [{ nodes: [0, 1] }], nodes: [{ mesh: 0, skin: 0 }, { name: "Joint" }],
        skins: [{ joints: [1], inverseBindMatrices }],
        animations: [{ name: "slide", samplers: [{ input, output }], channels: [{ sampler: 0, target: { node: 1, path: "translation" } }] }],
        meshes: [{ primitives: [{ ...quad, material: 0 }] }],
        extensionsUsed: ["KHR_materials_unlit"], materials: [unlitColor([1, 0, 0, 1])]
      });
      await page.route("**/r187-clip-skin.gltf", route => route.fulfill({ contentType: "model/gltf+json", body: gltf }));
      await page.goto(`${server.origin}?a3d-cold-start-look=0`);
      const result = await page.evaluate(async backend => {
        const path = "/packages/engine/src/public/index.ts";
        const { camera, clipping, createAuraApp, model, scene } =
          await import(path) as typeof import("../../packages/engine/src/public/index");
        const runtimePath = "/packages/engine/src/agent-api/app/runtimeNodes.ts";
        const { runtimeNodeQueryState } = await import(runtimePath) as typeof import("../../packages/engine/src/agent-api/app/runtimeNodes");
        const rendererPath = "/packages/rendering/src/index.ts";
        const { DepthPass, Renderer, VertexFormat, computeOrthographicCameraView } =
          await import(rendererPath) as typeof import("../../packages/rendering/src");
        const size = 64;
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = size;
        document.body.append(canvas);
        const cut = clipping.global({ planes: [[1, 0, 0, 0], [0, 1, 0, 0]], enabled: false, clipShadows: true });
        const asset = model.unverifiedUrl(new URL("/r187-clip-skin.gltf", location.href).href, { id: "clip-skin", format: "gltf", bounds: [0.9, 0.9, 0.01] });
        const subject = model(asset, { scaleMode: "world", castShadow: true }).runtime({ id: "skin" });
        subject.animate({ clip: "slide", captureTime: 0.25, loop: false });
        const app = createAuraApp(canvas, {
          autoStart: false, resize: false, pixelRatio: 1,
          renderer: { backend, allowFallback: false, shaderFailures: "throw", output: { toneMapping: "none", dither: false } },
          scene: scene({ background: "#000000", clipping: cut,
            camera: camera.orthographic({ position: [0, 0, 4], target: [0, 0, 0], orthographicSize: 1 }) }).add(subject)
        });
        try {
          await app.ready();
          const node = app.nodes.require("skin");
          const deadline = performance.now() + 15_000;
          do {
            await app.stepAsync(0);
            if (node.importedAssetEvidence()?.skinnedRenderItemCount && app.diagnostics().drawCalls > 0) break;
            if (performance.now() >= deadline) throw new Error("No imported skin draw");
            await new Promise(resolve => setTimeout(resolve, 30));
          } while (true);
          const mask = async (enabled: boolean) => {
            cut.setEnabled(enabled);
            await app.stepAsync(0);
            const bitmap = await app.capture?.({ type: "image-bitmap" });
            if (!(bitmap instanceof ImageBitmap)) throw new Error("Expected an animated frame");
            try {
              const ctx = new OffscreenCanvas(size, size).getContext("2d");
              if (!ctx) throw new Error("Expected capture context");
              ctx.drawImage(bitmap, 0, 0);
              const pixels = ctx.getImageData(0, 0, size, size).data;
              return Array.from({ length: size * size }, (_, i) => pixels[i * 4]! > 128);
            } finally { bitmap.close(); }
          };
          const depthCanvas = document.createElement("canvas");
          depthCanvas.width = depthCanvas.height = size;
          const renderer = await Renderer.create({ backend, canvas: depthCanvas, width: size, height: size, antialias: false });
          const device = renderer.device;
          if (device.kind !== backend || !device.readRenderTargetPixels) throw new Error("Depth witness requires the requested native backend");
          const target = device.createRenderTarget({ width: size, height: size, depth: true });
          const vertices = new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]);
          const witness = device.createBuffer("vertex", vertices.byteLength, vertices);
          const marker = "@aura3d-shader:r187-skinned-depth-witness";
          const shader = device.createShaderProgram({
            marker, label: marker,
            vertex: `#version 300 es\n// ${marker}\nin vec3 a_position;\nvoid main(){gl_Position=vec4(a_position.xy,0.98,1.0);}`,
            fragment: `#version 300 es\n// ${marker}\nprecision highp float;\nout vec4 color;\nvoid main(){color=vec4(1.0);}`,
            webgpu: {
              vertex: "@vertex fn vs_main(@location(0) p: vec3f) -> @builtin(position) vec4f { return vec4f(p.xy,0.99,1.0); }",
              fragment: "@fragment fn fs_main() -> @location(0) vec4f { return vec4f(1.0); }"
            }
          });
          const view = computeOrthographicCameraView({ left: -1, right: 1, bottom: -1, top: 1, eye: [0, 0, 4], near: 0.1, far: 10 });
          const depthMask = async (clippingPass: "depth" | "shadow", clipShadows: boolean) => {
            const submitted = runtimeNodeQueryState(node)?.renderItems;
            if (!submitted?.some(item => item.skinning)) throw new Error("Missing submitted skinning palette");
            const { planes } = cut;
            const casters = submitted.map(item => ({ ...item, globalClipping: { planes, clipShadows } }));
            device.setRenderTarget(target);
            device.beginFrame(size, size);
            try {
              device.clear([0, 0, 0, 1]);
              new DepthPass({ casters, clippingPass, viewProjectionMatrix: view.viewProjectionMatrix })
                .execute({ device, width: size, height: size });
              device.draw({ topology: "triangles", vertexFormat: VertexFormat.P3, vertexBuffer: witness, vertexCount: 3, shader,
                renderState: { depthTest: true, depthWrite: false, cullMode: "none", blend: false, depthCompare: "less-equal" } });
            } finally { device.endFrame(); device.setRenderTarget(null); }
            const pixels = await device.readRenderTargetPixels!({ target });
            return Array.from({ length: size * size }, (_, i) => {
              const x = i % size, y = Math.floor(i / size);
              return pixels[((backend === "webgl2" ? size - y - 1 : y) * size + x) * 4] === 0;
            });
          };
          const mismatch = (a: boolean[], b: boolean[]) => a.reduce((count, covered, i) => {
            if (covered === b[i]) return count;
            const x = i % size, y = Math.floor(i / size);
            const adjacentMatch = [[-1, 0], [1, 0], [0, -1], [0, 1]].some(([dx, dy]) => {
              const xx = x + dx!, yy = y + dy!;
              return xx >= 0 && xx < size && yy >= 0 && yy < size && (covered ? b : a)[yy * size + xx];
            });
            return count + Number(!adjacentMatch);
          }, 0);
          const frames = [];
          try {
            for (const [captureTime, xOffset] of [[0.25, 0], [0.75, -0.08]] as const) {
              node.play("slide", { captureTime, loop: false });
              cut.update({ planes: [[1, 0, 0, xOffset], [0, 1, 0, 0]] });
              const full = await mask(false), actual = await mask(true);
              let unmatched = 0, retained = 0, xTotal = 0, fullCount = 0;
              for (let i = 0; i < full.length; i++) {
                const x = i % size, y = Math.floor(i / size);
                if (full[i]) { xTotal += x; fullCount++; }
                if (actual[i]) retained++;
                const worldX = (x + 0.5) * 2 / size - 1, worldY = 1 - (y + 0.5) * 2 / size;
                if (Math.abs(worldX + xOffset) <= 2 / size || Math.abs(worldY) <= 2 / size) continue;
                if (actual[i] !== (full[i] && worldX + xOffset >= 0 && worldY >= 0)) unmatched++;
              }
              const depth = await depthMask("depth", false);
              const clippedShadow = await depthMask("shadow", true);
              const fullShadow = await depthMask("shadow", false);
              frames.push({ unmatched, retained, fullCount, x: xTotal / fullCount,
                depth: mismatch(actual, depth), clippedShadow: mismatch(actual, clippedShadow), fullShadow: mismatch(full, fullShadow) });
            }
            return { backend: app.backend, frames, errors: app.diagnostics().errors };
          } finally { target.dispose(); shader.dispose(); witness.dispose(); renderer.dispose(); }
        } finally { await app.disposeAsync(); canvas.remove(); }
      }, backend);
      await reportR187Metric(testInfo, "skinned-clipping", result);
      expect(result.backend).toBe(backend);
      expect(result.errors).toEqual([]);
      expect(result.frames[1]!.x - result.frames[0]!.x).toBeGreaterThan(5);
      for (const frame of result.frames) {
        expect(frame.retained).toBeGreaterThan(40);
        expect(frame.fullCount - frame.retained).toBeGreaterThan(50);
        expect(frame.unmatched).toBe(0);
        expect([frame.depth, frame.clippedShadow, frame.fullShadow]).toEqual([0, 0, 0]);
      }
    } finally { await server.close(); }
  });
}
