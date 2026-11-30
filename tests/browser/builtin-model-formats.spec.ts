import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";
import { CATALOG_SCENE_FIXTURES } from "../fixtures/native-capabilities/catalog-scenes";

/**
 * `model(assets.x)` with a built-in non-glTF format and no `formatRegistry`.
 * Each fixture is one triangle (-1,-1,0) (1,-1,0) (0,1,0) facing +Z, written
 * here from the format's public description. The spec renders it through the
 * root API on WebGL2, reads pixels back, and records which parser modules the
 * page requested, so it also proves that a parser is fetched only for its format.
 */
interface Fixture {
  readonly id: string; readonly format: string; readonly mediaType: string; readonly body: Buffer; readonly parser: string | null;
  /** File name served for this fixture; defaults to `tri.<format>`. */
  readonly file?: string;
  /** When set, the model's pixels must be strongly red (vertex colours reach the frame). */
  readonly expectRed?: boolean;
}

function binarySTL(): Buffer {
  const bytes = Buffer.alloc(84 + 50);
  bytes.writeUInt32LE(1, 80);
  [0, 0, 1, -1, -1, 0, 1, -1, 0, 0, 1, 0].forEach((value, index) => bytes.writeFloatLE(value, 84 + index * 4));
  return bytes;
}

function triangleGLB(): Buffer {
  const positions = Buffer.from(new Float32Array([-1, -1, 0, 1, -1, 0, 0, 1, 0]).buffer);
  const json = Buffer.from(JSON.stringify({
    asset: { version: "2.0" }, buffers: [{ byteLength: positions.length }], bufferViews: [{ buffer: 0, byteLength: positions.length }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: "VEC3", min: [-1, -1, 0], max: [1, 1, 0] }],
    materials: [{ doubleSided: true }], meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }],
    nodes: [{ mesh: 0 }], scenes: [{ nodes: [0] }], scene: 0
  }));
  const paddedJson = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]);
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0); header.writeUInt32LE(2, 4); header.writeUInt32LE(12 + 8 + paddedJson.length + 8 + positions.length, 8);
  const chunk = (type: number, data: Buffer): Buffer => { const head = Buffer.alloc(8); head.writeUInt32LE(data.length, 0); head.writeUInt32LE(type, 4); return Buffer.concat([head, data]); };
  return Buffer.concat([header, chunk(0x4e4f534a, paddedJson), chunk(0x004e4942, positions)]);
}

// The repository's catalog fixtures describe the same +Z-facing triangle in six more formats.
const CATALOG_PARSERS: Readonly<Record<string, string>> = { svg: "svg", vtk: "scientific", dae: "collada", usda: "usd", wrl: "legacy", ldr: "legacy" };
const CATALOG: readonly Fixture[] = CATALOG_SCENE_FIXTURES.map((value) => {
  const parser = CATALOG_PARSERS[value.format];
  if (!parser) throw new Error(`No parser module is listed for catalog format ${value.format}`);
  return { id: value.id, format: value.format, mediaType: value.mediaType, body: Buffer.from(value.source, "utf8"), parser };
});
const PLY = ["ply", "format ascii 1.0", "element vertex 3", "property float x", "property float y", "property float z",
  "element face 1", "property list uchar int vertex_indices", "end_header", "-1 -1 0", "1 -1 0", "0 1 0", "3 0 1 2", ""].join("\n");

const FIXTURES: readonly Fixture[] = [
  { id: "glb", format: "glb", mediaType: "model/gltf-binary", body: triangleGLB(), parser: null },
  { id: "obj", format: "obj", mediaType: "model/obj", body: Buffer.from("o tri\nv -1 -1 0\nv 1 -1 0\nv 0 1 0\nvn 0 0 1\nf 1//1 2//1 3//1\n"), parser: "obj" },
  { id: "stl", format: "stl", mediaType: "model/stl", body: binarySTL(), parser: "mesh" },
  {
    id: "fbx", format: "fbx", mediaType: "application/octet-stream", parser: "fbx",
    body: Buffer.from(`FBXHeaderExtension: { FBXVersion: 7400 }
GlobalSettings: { Properties70: { P: "UnitScaleFactor", "double", "Number", "", 100 } }
Objects: {
 Geometry: 1, "Geometry::Tri", "Mesh" {
  Vertices: *9 { a: -1,-1,0,1,-1,0,0,1,0 }
  PolygonVertexIndex: *3 { a: 0,1,-3 }
 }
 Model: 2, "Model::Tri", "Mesh" { }
}
Connections: { C: "OO", 1,2 }
`)
  },
  // The same FBX triangle with a LayerElementColor that paints every corner red.
  {
    id: "fbx-vertex-colors", format: "fbx", mediaType: "application/octet-stream", parser: "fbx", file: "tri-colored.fbx", expectRed: true,
    body: Buffer.from(`FBXHeaderExtension: { FBXVersion: 7400 }
GlobalSettings: { Properties70: { P: "UnitScaleFactor", "double", "Number", "", 100 } }
Objects: {
 Geometry: 1, "Geometry::Tri", "Mesh" {
  Vertices: *9 { a: -1,-1,0,1,-1,0,0,1,0 }
  PolygonVertexIndex: *3 { a: 0,1,-3 }
  LayerElementColor: 0 {
   MappingInformationType: "AllSame"
   ReferenceInformationType: "Direct"
   Colors: *4 { a: 1,0,0,1 }
  }
 }
 Model: 2, "Model::Tri", "Mesh" { }
}
Connections: { C: "OO", 1,2 }
`)
  },
  // PLY shares the parser module STL already fetched.
  { id: "ply", format: "ply", mediaType: "application/ply", body: Buffer.from(PLY), parser: "mesh" },
  ...CATALOG
];

interface Probe {
  readonly error: string | null;
  readonly backend: string | undefined;
  readonly errors: readonly string[];
  readonly drawCalls: number;
  readonly renderer: string;
  readonly foreground: number;
  readonly boundsWidth: number;
  readonly boundsHeight: number;
  readonly lowerRow: number;
  readonly upperRow: number;
  readonly centre: readonly number[];
  readonly corner: readonly number[];
  readonly glError: number;
  readonly disposeError: string | null;
  readonly image: string | null;
}

test.describe("built-in model formats through model(assets.x) without a format registry", () => {
  test.setTimeout(120_000);
  let server: ExampleDevServer;
  let page: Page;
  const parserRequests: string[] = [];

  test.beforeAll(async ({ browser }) => {
    server = await startExampleDevServer();
    page = await browser.newPage({ viewport: { width: 300, height: 300 } });
    page.on("request", (request) => {
      const match = /\/packages\/assets\/src\/builtin-formats\/([\w-]+)\.ts/.exec(new URL(request.url()).pathname);
      if (match && match[1] !== "shared") parserRequests.push(match[1]!);
    });
    await page.route(`${server.origin}/__builtin-model-formats`, (route) => route.fulfill({
      status: 200, contentType: "text/html", body: "<!doctype html><html><head><meta charset='utf-8'></head><body></body></html>"
    }));
    await page.route(`${server.origin}/__builtin-fixtures/**`, async (route) => {
      const name = new URL(route.request().url()).pathname.split("/").pop()!;
      const fixture = FIXTURES.find((value) => (value.file ?? `tri.${value.format}`) === name);
      if (!fixture) { await route.fulfill({ status: 404, contentType: "text/plain", body: "missing" }); return; }
      await route.fulfill({ status: 200, contentType: fixture.mediaType, headers: { "cache-control": "no-store" }, body: fixture.body });
    });
    await page.goto(`${server.origin}/__builtin-model-formats`, { waitUntil: "domcontentloaded" });
  });

  test.afterAll(async () => {
    await page?.close();
    await server?.close();
  });

  // Serial and in this order: the glTF case must run before any parser is requested.
  test.describe.configure({ mode: "serial" });

  for (const fixture of FIXTURES) {
    test(`renders ${fixture.id} and fetches ${fixture.parser ? `at most the ${fixture.parser} parser module` : "no parser module"}`, async () => {
      const before = [...parserRequests];
      const result = await probe(page, server.origin, fixture);
      if (result.image) {
        mkdirSync("/tmp/parity-s05b-formats", { recursive: true });
        writeFileSync(`/tmp/parity-s05b-formats/builtin-${fixture.id}.png`, Buffer.from(result.image.split(",")[1]!, "base64"));
      }
      expect(result.error, JSON.stringify(result.errors)).toBeNull();
      expect(result.backend).toBe("webgl2");
      expect(result.errors).toEqual([]);
      expect(result.drawCalls).toBeGreaterThan(0);
      expect(result.glError).toBe(0);
      // The triangle is scaled to 2 units in a 256 px view: a few thousand lit pixels.
      expect(result.foreground).toBeGreaterThan(1000);
      expect(result.boundsWidth).toBeGreaterThan(70);
      expect(result.boundsHeight).toBeGreaterThan(70);
      // Wider toward its lower edge: a blank frame or a substituted quad cannot satisfy this.
      // A triangle is three times as wide a quarter of the way up as it is three quarters of the way up.
      expect(result.upperRow).toBeGreaterThan(10);
      expect(result.lowerRow).toBeGreaterThan(result.upperRow * 2);
      expect(result.lowerRow).toBeLessThan(result.upperRow * 4);
      // A pixel inside the drawn shape is the model, the corner pixel is the background.
      const delta = result.centre.slice(0, 3).reduce((sum, value, index) => sum + Math.abs(value - result.corner[index]!), 0);
      expect(delta).toBeGreaterThan(60);
      if (fixture.expectRed) {
        // Red vertex colours multiply the white default material: red dominates green and blue.
        const [red, green, blue] = result.centre;
        expect(red!).toBeGreaterThan(80);
        expect(red!).toBeGreaterThan(green! * 3);
        expect(red!).toBeGreaterThan(blue! * 3);
      } else if (fixture.id === "fbx") {
        // The uncoloured FBX triangle is neutral grey.
        const [red, green, blue] = result.centre;
        expect(Math.abs(red! - green!)).toBeLessThan(12);
        expect(Math.abs(red! - blue!)).toBeLessThan(12);
      }
      expect(result.disposeError).toBeNull();
      const requested = parserRequests.slice(before.length);
      // A parser module is requested by the first file of its format and is cached after that.
      const firstUse = fixture.parser !== null && !before.includes(fixture.parser);
      expect([...new Set(requested)]).toEqual(firstUse ? [fixture.parser] : []);
      // Nothing was fetched for a format that no test has loaded yet.
      const allowed = new Set(FIXTURES.slice(0, FIXTURES.indexOf(fixture) + 1).map((value) => value.parser).filter(Boolean));
      expect(parserRequests.filter((name) => !allowed.has(name))).toEqual([]);
    });
  }
});

async function probe(page: Page, origin: string, fixture: Fixture): Promise<Probe> {
  const sha256 = createHash("sha256").update(fixture.body).digest("hex");
  return page.evaluate(async (input) => {
    const engine = await import(input.moduleUrl);
    const canvas = document.createElement("canvas");
    canvas.width = 256; canvas.height = 256;
    canvas.style.width = "256px"; canvas.style.height = "256px";
    document.body.append(canvas);
    const gl = canvas.getContext("webgl2", { preserveDrawingBuffer: true });
    if (!gl) throw new Error("WebGL2 is unavailable; this is not a format result");
    const info = gl.getExtension("WEBGL_debug_renderer_info");
    const renderer = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : "unknown";
    let app: ReturnType<typeof engine.createAuraApp> | undefined;
    let error: string | null = null;
    let disposeError: string | null = null;
    let result = { backend: undefined as string | undefined, errors: [] as string[], drawCalls: 0, foreground: 0, boundsWidth: 0, boundsHeight: 0,
      lowerRow: 0, upperRow: 0, centre: [0, 0, 0, 0], corner: [0, 0, 0, 0], glError: 0, image: null as string | null };
    try {
      const assets = engine.defineAuraAssets({
        fixture: { type: "model", format: input.format, url: input.path, hash: `sha256-${input.sha256}`,
          integrity: { version: 1, digest: `sha256-${input.sha256}` }, metadata: { license: "MIT" } }
      });
      // No formatRegistry: the built-in formats are the default.
      app = engine.createAuraApp(canvas, {
        strict: true, autoStart: false, resize: false, pixelRatio: 1, quality: "production",
        scene: engine.scene()
          .background("#05070d")
          // model() rests the asset on the ground plane, so the 2-unit triangle spans y 0..2.
          .camera(engine.camera.perspective({ position: [0, 1, 4], target: [0, 1, 0], fov: 45 }))
          .add(engine.model(assets.fixture, { name: "triangle", targetMaxDimension: 2 }))
          .add(engine.lights.studio())
      });
      let timeout: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([app.ready(), new Promise<never>((_, reject) => { timeout = setTimeout(() => reject(new Error("Timed out awaiting asset readiness")), 60_000); })]);
      } finally { clearTimeout(timeout); }
      app.step(1 / 60);
      const diagnostics = app.diagnostics();
      const rgba = new Uint8Array(canvas.width * canvas.height * 4);
      gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
      const background = rgba.slice(0, 3);
      let foreground = 0, minX = canvas.width, minY = canvas.height, maxX = -1, maxY = -1;
      const rows = new Array<number>(canvas.height).fill(0);
      for (let y = 0; y < canvas.height; y += 1) for (let x = 0; x < canvas.width; x += 1) {
        const index = (y * canvas.width + x) * 4;
        const delta = Math.abs(rgba[index]! - background[0]!) + Math.abs(rgba[index + 1]! - background[1]!) + Math.abs(rgba[index + 2]! - background[2]!);
        if (rgba[index + 3] === 0 || delta <= 24) continue;
        foreground += 1; rows[y] = rows[y]! + 1;
        minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
      }
      // readPixels rows start at the bottom of the canvas: minY is the triangle's base, maxY its apex.
      // Measure one quarter and three quarters of the way up the shape that was actually drawn.
      const height = Math.max(0, maxY - minY);
      const lowerRow = rows[minY + Math.round(height * 0.25)] ?? 0;
      const upperRow = rows[minY + Math.round(height * 0.75)] ?? 0;
      const at = (x: number, y: number): number[] => Array.from(rgba.slice((y * canvas.width + x) * 4, (y * canvas.width + x) * 4 + 4));
      result = { backend: diagnostics.backend, errors: [...(diagnostics.errors ?? [])], drawCalls: diagnostics.drawCalls ?? 0, foreground,
        boundsWidth: Math.max(0, maxX - minX + 1), boundsHeight: Math.max(0, maxY - minY + 1), lowerRow, upperRow,
        centre: at(Math.round((minX + maxX) / 2), minY + Math.round(height * 0.25)), corner: at(2, 2), glError: gl.getError(), image: canvas.toDataURL("image/png") };
    } catch (caught) {
      error = caught instanceof Error ? `${caught.name}: ${caught.message}` : String(caught);
      result = { ...result, errors: [...(app?.diagnostics().errors ?? [])] };
    } finally {
      try { await app?.disposeAsync(); } catch (caught) { disposeError = String(caught); }
      canvas.remove();
    }
    return { error, disposeError, renderer, ...result };
  }, { moduleUrl: `${origin}/packages/engine/src/public/index.ts`, path: `/__builtin-fixtures/${fixture.file ?? `tri.${fixture.format}`}`, format: fixture.format, sha256 });
}
