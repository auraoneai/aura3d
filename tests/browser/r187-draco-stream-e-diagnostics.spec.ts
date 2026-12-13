import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { expect, test } from "@playwright/test";
import type { GLTFLoader } from "../../packages/assets/src/GLTFLoader";
import type { LoadContext } from "../../packages/assets/src/LoadContext";
import type { createAssetDecoderRegistry } from "../../packages/assets/src/AssetDecoderRegistry";
import { createDracoEncoder, exportDRACO, type AuraDracoEncoderModule } from "../../packages/assets/src/exporters/DRACOExporter";
import { startExampleDevServer } from "./example-dev-server";

test("R187-526 decodes a nested glTF sidecar using deployed Draco JS and WASM", async ({ page }, testInfo) => {
  const root = "/fixtures/r187/draco/nested/";
  const codec = `${root}codecs/draco/`;
  const extension = "KHR_draco_mesh_compression";
  const draco = createRequire(import.meta.url)("draco3d") as { createEncoderModule(): Promise<AuraDracoEncoderModule> };
  const positions = [-1, -1, 0, 1, -1, 0, 0, 1, 0];
  const uv = [0, 0, 1, 0, 0.25, 1];
  const encoded = await exportDRACO({
    mode: "triangles", indices: [0, 1, 2],
    attributes: { POSITION: { itemSize: 3, values: positions }, TEXCOORD_0: { itemSize: 2, values: uv } }
  }, { quantization: { TEX_COORD: 12 }, loadEncoder: async () => createDracoEncoder(await draco.createEncoderModule()) });
  const binary = encoded.data as Uint8Array;
  const json = {
    asset: { version: "2.0" }, extensionsUsed: [extension], extensionsRequired: [extension],
    buffers: [{ uri: "sidecars/triangle.drc", byteLength: binary.byteLength }],
    bufferViews: [{ buffer: 0, byteLength: binary.byteLength }],
    images: [{ uri: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==" }],
    textures: [{ source: 0 }],
    materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
    accessors: [
      { componentType: 5126, count: 3, type: "VEC3", min: [-1, -1, 0], max: [1, 1, 0] },
      { componentType: 5126, count: 3, type: "VEC2" },
      { componentType: 5123, count: 3, type: "SCALAR" }
    ],
    meshes: [{ primitives: [{
      attributes: { POSITION: 0, TEXCOORD_0: 1 }, indices: 2, material: 0,
      extensions: { [extension]: { bufferView: 0, attributes: encoded.attributeIds } }
    }] }]
  };
  const requests: string[] = [];
  const server = await startExampleDevServer();
  try {
    await page.route("**/fixtures/r187/draco/nested/**", async route => {
      const path = new URL(route.request().url()).pathname;
      requests.push(path);
      if (path === `${root}triangle.gltf`) await route.fulfill({ json });
      else if (path === `${root}sidecars/triangle.drc`) {
        await route.fulfill({ body: Buffer.from(binary), contentType: "application/octet-stream" });
      } else if (path === `${codec}draco_decoder.js` || path === `${codec}draco_decoder.wasm`) {
        const wasm = path.endsWith(".wasm");
        await route.fulfill({
          body: readFileSync(`public/aura-decoders/draco/draco_decoder.${wasm ? "wasm" : "js"}`),
          contentType: wasm ? "application/wasm" : "application/javascript"
        });
      } else await route.fulfill({ status: 404 });
    });
    await page.goto(`${server.origin}/tests/browser/rendering-webgpu-harness.html`);
    const result = await page.evaluate(async ({ origin, root }) => {
      const api: { createAssetDecoderRegistry: typeof createAssetDecoderRegistry; GLTFLoader: typeof GLTFLoader; LoadContext: typeof LoadContext } =
        await import(origin + "/packages/assets/src/browser-index.ts");
      const registry = (basePath: string) => api.createAssetDecoderRegistry({
        basePath, maxTextureSize: 64, workerCount: 0,
        capabilities: { astc: false, bptc: false, etc2: false, s3tc: false, s3tcSrgb: false }
      });
      const missing = registry(`${root}missing/`), deployed = registry(`${root}codecs/`);
      try {
        const url = `${origin}${root}triangle.gltf`;
        const load = (decoders: ReturnType<typeof registry>) => new api.GLTFLoader({
          dracoDecoder: async (bytes, descriptor) => (await decoders.require(["draco"])).draco!(bytes, descriptor)
        }).load({ url }, new api.LoadContext());
        const missingError = await load(missing).then(() => null, (error: Error) => error.name);
        const { meshes: [mesh] } = await load(deployed);
        if (!mesh?.indices) throw new Error("Decoded Draco mesh has no triangle indices");
        return {
          missingError,
          indexedPositions: mesh.indices.map(index => mesh.positions[index]!),
          indexedUVs: mesh.indices.map(index => mesh.texcoords[index]!)
        };
      } finally { await Promise.all([missing.disposeAsync(), deployed.disposeAsync()]); }
    }, { origin: server.origin, root });
    expect(result.missingError).toBe("AssetDecoderUnavailable");
    expect(requests).toEqual(expect.arrayContaining([
      `${root}triangle.gltf`, `${root}sidecars/triangle.drc`, `${codec}draco_decoder.js`, `${codec}draco_decoder.wasm`
    ]));
    expect(result.indexedPositions).toHaveLength(3);
    const first = result.indexedPositions.findIndex(position => position[0] === -1);
    expect(first).toBeGreaterThanOrEqual(0);
    for (let corner = 0; corner < 3; corner++) {
      const i = (first + corner) % 3;
      expect(result.indexedPositions[i]).toEqual(positions.slice(corner * 3, corner * 3 + 3));
      result.indexedUVs[i]!.forEach((channel, axis) =>
        expect(Math.abs(channel - uv[corner * 2 + axis]!)).toBeLessThanOrEqual(1 / 4095));
    }
    await testInfo.attach("R187-526-draco-deployment", { body: JSON.stringify({ ...result, requests }), contentType: "application/json" });
  } finally { await server.close(); }
});
