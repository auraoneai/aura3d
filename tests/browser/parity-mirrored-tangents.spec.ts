import { createRequire } from "node:module";
import { expect, test } from "@playwright/test";
import { computeAuraMikkTSpaceTangents, type AuraMikkTSpaceModule } from "../../packages/engine/src/agent-api/geometry/MikkTSpaceTangents";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";

const positions = [-0.8, -0.8, 0, 0.8, -0.8, 0, 0.8, 0.8, 0, -0.8, -0.8, 0, 0.8, 0.8, 0, -0.8, 0.8, 0];
const normals = Array.from({ length: 6 }, () => [0, 0, 1]).flat();
const uvs = [0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 1, 0];
const mikk = createRequire(import.meta.url)("mikktspace") as AuraMikkTSpaceModule;
const referenceTangents = [1, 0, 0, -1, 1, 0, 0, -1, 1, 0, 0, -1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1];

test.describe("mirrored normal-map tangent parity", () => {
  let server: ExampleDevServer;
  test.beforeAll(async () => { server = await startExampleDevServer(); });
  test.afterAll(async () => { await server.close(); });

  for (const backend of ["webgl2", "webgpu"] as const) {
    test(`${backend} renders MikkTSpace corners like author-supplied glTF tangents`, async ({ page }, testInfo) => {
      test.setTimeout(180_000);
      const mikkResult = computeAuraMikkTSpaceTangents({ kind: "aura-custom-geometry", positions, normals, uvs, indices: [] }, mikk);
      const tangents = Array.from(mikkResult.tangents);
      expect(tangents.map((value) => value + 0)).toEqual(referenceTangents);
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
      const url = `${server.origin}/__mirrored_tangents__.html`;
      await page.route(url, (route) => route.fulfill({ contentType: "text/html", body: "<!doctype html><html><body></body></html>" }));
      await page.goto(url);
      const result = await page.evaluate(async ({ backend, positions, normals, uvs, tangents, referenceTangents }) => {
        const paths = [
          "/packages/assets/src/browser-index.ts",
          "/packages/rendering/src/index.ts",
          "/packages/engine/src/contracts/flags.ts",
          "/packages/engine/src/agent-api/compiler/primitives.ts",
          "/packages/engine/src/agent-api/nodes/geometry.ts",
          "/packages/scene/src/DirectionalLight.ts",
          "/packages/engine/src/agent-api/geometry/GeometryUtilities.ts"
        ];
        const [{ GLTFLoader, LoadContext, createGLTFRenderResources }, { PBRMaterial, Renderer },
          { resolveQrFlags }, { createProductionPrimitiveGeometry }, { geometry }, { DirectionalLight },
          { computeAuraCreasedNormals, remapAuraGeometryVertices }] =
          await Promise.all(paths.map((path) => import(path)));
        const size = 64;
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = size;
        document.body.append(canvas);
        const map = document.createElement("canvas");
        map.width = map.height = 2;
        const ctx = map.getContext("2d")!;
        const texels = new Uint8ClampedArray([183, 157, 236, 255, 154, 193, 232, 255, 169, 183, 232, 255, 194, 148, 234, 255]);
        ctx.putImageData(new ImageData(texels, 2, 2), 0, 0);
        const attributes = [positions, normals, uvs, referenceTangents];
        const data = Float32Array.from(attributes.flat());
        const bytes = new Uint8Array(data.buffer);
        let byteOffset = 0;
        const gltf = {
          asset: { version: "2.0" },
          buffers: [{ uri: `data:application/octet-stream;base64,${btoa(String.fromCharCode(...bytes))}`, byteLength: bytes.length }],
          bufferViews: attributes.map((attribute) => {
            const view = { buffer: 0, byteOffset, byteLength: attribute.length * 4 };
            byteOffset += view.byteLength;
            return view;
          }),
          accessors: ["VEC3", "VEC3", "VEC2", "VEC4"].map((type, index) => ({
            bufferView: index, componentType: 5126, count: 6, type,
            ...(index === 0 ? { min: [-0.8, -0.8, 0], max: [0.8, 0.8, 0] } : {})
          })),
          images: [{ uri: map.toDataURL() }],
          samplers: [{ minFilter: 9728, magFilter: 9728, wrapS: 33071, wrapT: 33071 }],
          textures: [{ source: 0, sampler: 0 }],
          materials: [{ normalTexture: { index: 0 }, doubleSided: true,
            pbrMetallicRoughness: { baseColorFactor: [0.75, 0.75, 0.75, 1], metallicFactor: 0, roughnessFactor: 1 } }],
          meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2, TANGENT: 3 }, material: 0 }] }],
          nodes: [{ mesh: 0 }], scenes: [{ nodes: [0] }], scene: 0
        };
        const loader = new GLTFLoader();
        const asset = await loader.load({ url: `data:model/gltf+json,${encodeURIComponent(JSON.stringify(gltf))}` }, new LoadContext());
        const resources = await createGLTFRenderResources(asset, { materialsR185: true });
        const material = resources.materialLibrary.values().next().value;
        const renderer = await Renderer.create({ backend, canvas, width: size, height: size, antialias: false,
          clearColor: [0, 0, 0, 1], qrFlags: resolveQrFlags({ options: ["core", "materials"], env: {} }) });
        const target = renderer.device.createRenderTarget({ width: size, height: size, format: "rgba8", depth: true, label: "mirrored-tangents" });
        const custom = (frames?: number[]) => createProductionPrimitiveGeometry(geometry.custom({
          kind: "aura-custom-geometry", positions, normals, uvs, indices: [], ...(frames ? { tangents: frames } : {})
        }).toJSON());
        const indexedFold = {
          kind: "aura-custom-geometry", positions: [-0.65, 0, 0, 0.65, 0, 0, 0, 0.7, 0, 0, -0.35, 0.65],
          indices: [0, 1, 2, 1, 0, 3], uvs: [0, 0, 1, 0, 0.5, 1, 0.5, 0.5]
        };
        const splitFold = {
          ...remapAuraGeometryVertices(indexedFold, indexedFold.indices, [0, 1, 2, 3, 4, 5]),
          uvs: [0, 0, 1, 0, 0.5, 1, 0.85, 0, 0.15, 0, 0.5, 0.5]
        };
        const crease = (source: typeof indexedFold, smoothAcrossSeams = true) =>
          createProductionPrimitiveGeometry(geometry.custom(computeAuraCreasedNormals(source, 2, { smoothAcrossSeams })).toJSON());
        const meshes = {
          reference: resources.geometryLibrary.values().next().value,
          authored: custom(tangents),
          flipped: custom(tangents.map((value, i) => (i % 4 === 3 ? -value : value))),
          derivative: custom(),
          foldIndexed: crease(indexedFold),
          foldSplit: crease(splitFold),
          foldHard: crease(splitFold, false)
        };
        const foldMaterial = new PBRMaterial({ baseColor: [0.66, 0.66, 0.66, 1], metallic: 0, roughness: 0.32 });
        const light = new DirectionalLight("rotating-tangent-light");
        const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
        const directions = [[-0.6, 0, -0.8], [0.6, 0, -0.8], [0, -0.6, -0.8], [0, 0.6, -0.8], [0, 0, -1]];
        // Interior samples avoid the rasterized outer edges and mirrored seam.
        const samples: number[] = [];
        for (let y = 12; y < size - 12; y++) for (let x = 12; x < size - 12; x++) {
          const logicalY = backend === "webgl2" ? y : size - 1 - y;
          if (Math.abs(x - logicalY) > 4) samples.push((y * size + x) * 4);
        }
        const result: Record<string, number[][]> = {};
        try {
          for (const [name, mesh] of Object.entries(meshes)) {
            result[name] = [];
            const fold = name.startsWith("fold");
            const sweep = fold ? [[0, -0.95, -0.31], [0, -0.7, -0.71], [0, -0.31, -0.95]] : directions;
            for (const direction of sweep) {
              const diagnostics = await renderer.renderAsync({
                renderItems: [{ geometry: mesh, material: fold ? foldMaterial : material, label: name,
                  modelMatrix: identity, modelViewProjectionMatrix: identity }],
                renderTarget: target, cameraPosition: [0, 0, 4], cameraPolicy: "identity",
                postprocess: false, shadow: false, environmentLighting: false,
                collectedLights: [{ kind: "directional", direction, color: [1, 1, 1], intensity: 2,
                  position: [0, 0, 0], range: 0, spotAngle: 0, penumbra: 0, layerMask: 0xffffffff, castsShadow: false, source: light }]
              });
              if (!diagnostics.drawCalls || diagnostics.lastError) throw new Error(`Drawing ${name}: ${JSON.stringify(diagnostics)}`);
              renderer.device.setRenderTarget(target);
              const pixels = backend === "webgpu" ? await renderer.device.readPixelsAsync(0, 0, size, size)
                : renderer.device.readPixels(0, 0, size, size);
              result[name]!.push(samples.map((offset) => pixels[offset]!));
              renderer.device.setRenderTarget(null);
            }
          }
          return { frames: result, adapter: renderer.device.info, backend: renderer.device.kind, browser: navigator.userAgent };
        } finally {
          meshes.authored.dispose();
          meshes.flipped.dispose();
          meshes.derivative.dispose();
          meshes.foldIndexed.dispose();
          meshes.foldSplit.dispose();
          meshes.foldHard.dispose();
          await resources.disposeAsync();
          resources.scene.dispose();
          loader.dispose(asset);
          target.dispose();
          renderer.dispose();
          canvas.remove();
        }
      }, { backend, positions, normals, uvs, tangents, referenceTangents });
      expect(result.backend).toBe(backend);
      expect(errors).toEqual([]);
      const { reference, authored, flipped, derivative, foldIndexed, foldSplit, foldHard } = result.frames;
      if (!reference || !authored || !flipped || !derivative || !foldIndexed || !foldSplit || !foldHard) {
        throw new Error("Missing rotating-light captures");
      }
      const percentile = (values: number[], p: number): number => values.sort((a, b) => a - b)[Math.floor((values.length - 1) * p)]!;
      const lightingVector = (frames: number[][], i: number): number[] => {
        const [xp, xm, yp, ym, z] = frames.map((frame) => frame[i]!);
        return [(xp! - xm!) / 1.2, (yp! - ym!) / 1.2, z!];
      };
      const p95Angle = (frames: number[][]): number => percentile(reference[0]!.map((_, i) => {
        const a = lightingVector(frames, i), b = lightingVector(reference, i);
        const cosine = a.reduce((dot, value, axis) => dot + value * b[axis]!, 0) / (Math.hypot(...a) * Math.hypot(...b));
        return Math.acos(Math.min(1, Math.max(-1, cosine))) * 180 / Math.PI;
      }), 0.95);
      const maxDifference = (actual: number[][], expected: number[][]): number =>
        Math.max(...actual.flatMap((frame, light) => frame.map((pixel, i) => Math.abs(pixel - expected[light]![i]!))));
      const report = { backend, adapter: result.adapter, browser: result.browser, samples: reference[0]!.length,
        authoredAngleP95: p95Angle(authored), flippedAngleP95: p95Angle(flipped), derivativeAngleP95: p95Angle(derivative),
        authoredByteMax: maxDifference(authored, reference),
        splitFoldByteMax: maxDifference(foldSplit, foldIndexed), hardFoldByteMax: maxDifference(foldHard, foldIndexed) };
      await testInfo.attach("mirrored-tangents-report", { body: JSON.stringify(report, null, 2), contentType: "application/json" });
      expect(Math.min(...reference[4]!)).toBeGreaterThan(10);
      expect(Math.min(...derivative[4]!)).toBeGreaterThan(10);
      expect(report.authoredAngleP95).toBeLessThan(1);
      expect(report.flippedAngleP95).toBeGreaterThan(5);
      expect(report.authoredByteMax).toBeLessThanOrEqual(1);
      expect(report.splitFoldByteMax).toBeLessThanOrEqual(1);
      expect(report.hardFoldByteMax).toBeGreaterThan(10);
    });
  }
});
