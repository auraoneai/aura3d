import { crc32 } from "node:zlib";
import { expect, test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";

function package3mf(model: string): string {
  const entries = [
    ["_rels/.rels", '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="r" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>'],
    ["[Content_Types].xml", '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>'],
    ["3D/3dmodel.model", model]
  ] as const;
  const local: Buffer[] = [], central: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of entries) {
    const path = Buffer.from(name), data = Buffer.from(content), crc = crc32(data);
    const h = Buffer.alloc(30), d = Buffer.alloc(46);
    h.writeUInt32LE(0x04034b50); h.writeUInt16LE(20, 4); h.writeUInt32LE(crc, 14);
    h.writeUInt32LE(data.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(path.length, 26);
    d.writeUInt32LE(0x02014b50); d.writeUInt16LE(20, 4); d.writeUInt16LE(20, 6); d.writeUInt32LE(crc, 16);
    d.writeUInt32LE(data.length, 20); d.writeUInt32LE(data.length, 24); d.writeUInt16LE(path.length, 28); d.writeUInt32LE(offset, 42);
    local.push(h, path, data); central.push(d, path); offset += h.length + path.length + data.length;
  }
  const directory = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  return `data:model/3mf;base64,${Buffer.concat([...local, directory, end]).toString("base64")}`;
}

const fixture = package3mf(`<model xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"
 xmlns:m="http://schemas.microsoft.com/3dmanufacturing/material/2015/02"
 xmlns:b="http://schemas.microsoft.com/3dmanufacturing/beamlattice/2017/02"
 unit="millimeter" requiredextensions="m b">
 <resources>
  <m:pbmetallicdisplayproperties id="4">
   <m:pbmetallic name="metal" metallicness="1" roughness="0.4"/>
   <m:pbmetallic name="dielectric" metallicness="0" roughness="0.4"/>
  </m:pbmetallicdisplayproperties>
  <basematerials id="1">
   <base name="metal" displaycolor="#DD2020" displaypropertiesid="4"/>
   <base name="dielectric" displaycolor="#DD2020" displaypropertiesid="4"/>
  </basematerials>
  <object id="2" pid="1"><mesh><vertices>
   <vertex x="-950" y="0" z="-550"/><vertex x="-150" y="0" z="-550"/>
   <vertex x="-150" y="0" z="550"/><vertex x="-950" y="0" z="550"/>
   <vertex x="50" y="0" z="-550"/><vertex x="850" y="0" z="-550"/>
   <vertex x="850" y="0" z="550"/><vertex x="50" y="0" z="550"/>
   <vertex x="-650" y="0" z="-800"/><vertex x="550" y="0" z="-800"/>
  </vertices><triangles>
   <triangle v1="0" v2="1" v3="2" p1="0"/><triangle v1="0" v2="2" v3="3" p1="0"/>
   <triangle v1="4" v2="5" v3="6" p1="1"/><triangle v1="4" v2="6" v3="7" p1="1"/>
  </triangles><b:beamlattice radius="50" cap="butt"><b:beams><b:beam v1="8" v2="9"/></b:beams></b:beamlattice></mesh></object>
  <object id="3"><components><component objectid="2" transform="1 0 0 0 1 0 0 0 1 25 0 0"/></components></object>
 </resources><build><item objectid="3" transform="1 0 0 0 1 0 0 0 1 25 0 0"/></build>
</model>`);

test.describe("R187-562 metallic 3MF", () => {
  let server: ExampleDevServer;
  test.beforeAll(async () => { server = await startExampleDevServer(); });
  test.afterAll(async () => { await server.close(); });

  test("renders distinct metallic and dielectric patches in the nested beam package", async ({ page }, testInfo) => {
    await page.goto(`${server.origin}/tests/browser/rendering-webgpu-harness.html`);
    const receipt = await page.evaluate(async url => {
      const loaderModule = "/packages/assets/src/loaders/Model3MFLoader.ts";
      const contextModule = "/packages/assets/src/LoadContext.ts";
      const assetsModule = "/packages/assets/src/GLTFRenderResources.ts";
      const renderingModule = "/packages/rendering/src/index.ts";
      const { Model3MFLoader } = await import(loaderModule) as typeof import("../../packages/assets/src/loaders/Model3MFLoader");
      const { LoadContext } = await import(contextModule) as typeof import("../../packages/assets/src/LoadContext");
      const { createGLTFRenderResources } = await import(assetsModule) as typeof import("../../packages/assets/src/GLTFRenderResources");
      const { Renderer, getShaderFailures, setShaderFailureMode } = await import(renderingModule) as typeof import("../../packages/rendering/src/index");
      const loader = new Model3MFLoader();
      const asset = await loader.load({ url }, new LoadContext());
      const resources = await createGLTFRenderResources(asset);
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 128;
      document.body.append(canvas);
      const renderer = await Renderer.create({ backend: "webgl2", canvas, width: 128, height: 128, requireNativeRendering: true,
        antialias: false, preserveDrawingBuffer: true, clearColor: [0, 0, 0, 1], output: { toneMapping: "none" } });
      try {
        setShaderFailureMode("throw");
        const light = resources.scene.createLight("directional", "oblique-key");
        light.intensity = 2;
        light.transform.setRotation(0, Math.sin(Math.PI / 8), 0, Math.cos(Math.PI / 8));
        resources.scene.root.addChild(light);
        const render = renderer.render(resources.toRenderSource({
          qualityPreset: "default", cameraPolicy: "identity", cameraPosition: [0, 0, 3],
          environmentLighting: false, shadow: false, postprocess: false
        }));
        const at = (x: number, y: number) => Array.from(renderer.device.readPixels(x, y, 1, 1));
        return { backend: renderer.device.kind, metallic: at(32, 64), dielectric: at(96, 64), beam: at(64, 13),
          empty: at(64, 120), beamCount: asset.model3mf.objects[0]?.beamLattice?.beams.length,
          drawCalls: render.drawCalls, lastError: render.lastError, shaderFailures: getShaderFailures().length };
      } finally {
        resources.dispose();
        loader.dispose(asset);
        renderer.dispose();
        canvas.remove();
      }
    }, fixture);
    await testInfo.attach("metallic-3mf-patches", { body: JSON.stringify(receipt), contentType: "application/json" });
    expect(receipt.backend).toBe("webgl2");
    expect(receipt.beamCount).toBe(1);
    expect(receipt.drawCalls).toBeGreaterThanOrEqual(3);
    expect(receipt.lastError).toBeNull();
    expect(receipt.shaderFailures).toBe(0);
    expect(receipt.empty).toEqual([0, 0, 0, 255]);
    expect(receipt.beam.slice(0, 3).some(byte => byte > 12)).toBe(true);
    expect(receipt.dielectric[0]!).toBeGreaterThan(50);
    expect(receipt.dielectric[0]! - receipt.metallic[0]!).toBeGreaterThan(16);
  });
});
