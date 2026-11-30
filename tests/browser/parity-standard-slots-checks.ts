import { createHash } from "node:crypto";
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";

/**
 * three.js r187 parity, step 8 (second pass): pixel checks for `displacementMap`, `alphaMap` and `lightMap` on
 * `material.pbr`, on a primitive and on an imported glTF model, on WebGL2 and on WebGPU.
 *
 * `parity-standard-slots.spec.ts` runs these on WebGL2 and `parity-standard-slots-webgpu.spec.ts` on WebGPU. A WebGPU
 * run without an adapter fails; it is never skipped into a pass. On this repository's machines both are software
 * rasterisers (SwiftShader): the checks show that the GLSL and the WGSL draw the expected pixels, not GPU behaviour.
 */
export type Backend = "webgl2" | "webgpu";
interface Frame { readonly rgba: string; readonly png: string; readonly size: number }
interface CaseResult { readonly backend: string; readonly frames: Readonly<Record<string, Frame>>; readonly errors: readonly string[] }
interface Image { readonly data: Buffer; readonly size: number }
type Images = Readonly<Record<string, Image>>;
type Rgb = readonly [number, number, number];

const SHOTS = process.env.S08B_SHOT_DIR ?? join(tmpdir(), "parity-s08b-shading", "shots");

const px = (image: Image, x: number, y: number): Rgb => {
  const offset = (y * image.size + x) * 4;
  return [image.data[offset]!, image.data[offset + 1]!, image.data[offset + 2]!];
};
/** Mean of a 7 x 7 block, so one pixel of edge filtering cannot decide an assertion. */
const mean = (image: Image, cx: number, cy: number): Rgb => {
  const out = [0, 0, 0];
  for (let y = cy - 3; y <= cy + 3; y += 1) for (let x = cx - 3; x <= cx + 3; x += 1) {
    const value = px(image, x, y);
    for (let c = 0; c < 3; c += 1) out[c]! += value[c]!;
  }
  return [out[0]! / 49, out[1]! / 49, out[2]! / 49];
};
const luma = (value: Rgb): number => (value[0] + value[1] + value[2]) / 3;
/** An sRGB-encoded 0..255 value as linear light 0..1. Added light is constant in linear light, not in encoded values. */
const linear = (encoded: number): number => { const c = encoded / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };

/** A 1 x 1 opaque white PNG, built here so the fixture needs no file. */
function whitePNG(): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (bytes: Buffer): number => { let c = 0xffffffff; for (const byte of bytes) c = crcTable[(c ^ byte) & 0xff]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type: string, body: Buffer): Buffer => {
    const head = Buffer.alloc(4); head.writeUInt32BE(body.length, 0);
    const typed = Buffer.concat([Buffer.from(type, "ascii"), body]);
    const tail = Buffer.alloc(4); tail.writeUInt32BE(crc(typed), 0);
    return Buffer.concat([head, typed, tail]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(1, 0); header.writeUInt32BE(1, 4); header[8] = 8; header[9] = 6; // 8-bit RGBA
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.from([0, 255, 255, 255, 255]))), chunk("IEND", Buffer.alloc(0))]);
}

/**
 * A glTF binary with one quad, x and y in -1.2..1.2 at z 0, facing +z. Its normals point along +x (so displacement
 * moves it sideways in view), TEXCOORD_0 runs 0.25..0.75 left to right and TEXCOORD_1 is its mirror image.
 *
 * `bakedOnUv1` gives the material a white occlusion texture on TEXCOORD_1, as a file with baked lighting has. The
 * loader keeps TEXCOORD_1 only for a mesh whose own materials sample it.
 */
function quadGLB(material: Record<string, unknown>, bakedOnUv1 = false): Buffer {
  const positions = new Float32Array([-1.2, -1.2, 0, 1.2, -1.2, 0, 1.2, 1.2, 0, -1.2, 1.2, 0]);
  const normals = new Float32Array([1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0]);
  const uv0 = new Float32Array([0.25, 0.75, 0.75, 0.75, 0.75, 0.25, 0.25, 0.25]);
  const uv1 = new Float32Array([0.75, 0.75, 0.25, 0.75, 0.25, 0.25, 0.75, 0.25]);
  const indices = new Uint16Array([0, 1, 2, 0, 2, 3]);
  const parts: Buffer[] = [positions, normals, uv0, uv1, indices].map((array) => Buffer.from(array.buffer, array.byteOffset, array.byteLength));
  if (bakedOnUv1) parts.push(whitePNG());
  const views: { buffer: number; byteOffset: number; byteLength: number }[] = [];
  let offset = 0;
  const padded = parts.map((part) => {
    const size = Math.ceil(part.length / 4) * 4;
    views.push({ buffer: 0, byteOffset: offset, byteLength: part.length });
    offset += size;
    return Buffer.concat([part, Buffer.alloc(size - part.length)]);
  });
  const bin = Buffer.concat(padded);
  const json = Buffer.from(JSON.stringify({
    asset: { version: "2.0" }, buffers: [{ byteLength: bin.length }], bufferViews: views,
    accessors: [
      { bufferView: 0, componentType: 5126, count: 4, type: "VEC3", min: [-1.2, -1.2, 0], max: [1.2, 1.2, 0] },
      { bufferView: 1, componentType: 5126, count: 4, type: "VEC3" },
      { bufferView: 2, componentType: 5126, count: 4, type: "VEC2" },
      { bufferView: 3, componentType: 5126, count: 4, type: "VEC2" },
      { bufferView: 4, componentType: 5123, count: 6, type: "SCALAR" }
    ],
    ...(bakedOnUv1 ? { images: [{ bufferView: 5, mimeType: "image/png" }], textures: [{ source: 0 }] } : {}),
    materials: [{ doubleSided: true, ...material, ...(bakedOnUv1 ? { occlusionTexture: { index: 0, texCoord: 1 } } : {}) }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2, TEXCOORD_1: 3 }, indices: 4, material: 0 }] }],
    nodes: [{ mesh: 0 }], scenes: [{ nodes: [0] }], scene: 0
  }));
  const paddedJson = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]);
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0); header.writeUInt32LE(2, 4); header.writeUInt32LE(12 + 8 + paddedJson.length + 8 + bin.length, 8);
  const chunk = (type: number, body: Buffer): Buffer => { const head = Buffer.alloc(8); head.writeUInt32LE(body.length, 0); head.writeUInt32LE(type, 4); return Buffer.concat([head, body]); };
  return Buffer.concat([header, chunk(0x4e4f534a, paddedJson), chunk(0x004e4942, bin)]);
}

const MODELS: Readonly<Record<string, Buffer>> = {
  // White whatever the light does: black base colour, white emission. An opaque glTF material.
  glowQuad: quadGLB({ emissiveFactor: [1, 1, 1], pbrMetallicRoughness: { baseColorFactor: [0, 0, 0, 1], metallicFactor: 0, roughnessFactor: 1 } }),
  // Matte mid-grey (0.2159 linear is #808080): the ambient light leaves it well below white, so added light is measurable.
  // It samples TEXCOORD_1 itself (a white occlusion map), so the loader keeps the second UV set.
  matteQuad: quadGLB({ pbrMetallicRoughness: { baseColorFactor: [0.2159, 0.2159, 0.2159, 1], metallicFactor: 0, roughnessFactor: 1 } }, true),
  // The same material without any texture: the loader drops TEXCOORD_1 for this mesh.
  plainQuad: quadGLB({ pbrMetallicRoughness: { baseColorFactor: [0.2159, 0.2159, 0.2159, 1], metallicFactor: 0, roughnessFactor: 1 } })
};

async function run(page: Page, origin: string, id: string, backend: Backend): Promise<Images> {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
  await page.route(`${origin}/__s08b-models/**`, async (route) => {
    const name = new URL(route.request().url()).pathname.split("/").pop()!.replace(/\.glb$/, "");
    const body = MODELS[name];
    if (!body) { await route.fulfill({ status: 404, contentType: "text/plain", body: "missing" }); return; }
    await route.fulfill({ status: 200, contentType: "model/gltf-binary", headers: { "cache-control": "no-store" }, body });
  });
  const fixtures = Object.fromEntries(Object.entries(MODELS).map(([name, body]) => [name, { url: `/__s08b-models/${name}.glb`, sha256: createHash("sha256").update(body).digest("hex") }]));
  // A scene without lights gets the cold-start look (floor, lights, grade); these frames must render as authored.
  await page.goto(`${origin}/tests/browser/parity-standard-slots-harness.html?a3d-cold-start-look=0`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => window.__S08B_SLOTS__ !== undefined, undefined, { timeout: 120_000 });
  const result = await page.evaluate(async ([caseId, requested, models]) => {
    try {
      return await window.__S08B_SLOTS__!.run(caseId as string, requested as "webgl2" | "webgpu", models as never);
    } catch (error) {
      return { backend: "none", frames: {}, errors: [error instanceof Error ? error.stack ?? error.message : String(error)] };
    }
  }, [id, backend, fixtures] as const) as CaseResult;
  mkdirSync(SHOTS, { recursive: true });
  const images: Record<string, Image> = {};
  for (const [name, frame] of Object.entries(result.frames)) {
    images[name] = { data: Buffer.from(frame.rgba, "base64"), size: frame.size };
    writeFileSync(join(SHOTS, `${backend}-${id}-${name}.png`), Buffer.from(frame.png.split(",")[1]!, "base64"));
  }
  expect([...result.errors, ...errors], `${backend} ${id}`).toEqual([]);
  expect(result.backend).toBe(backend);
  return images;
}

declare global {
  interface Window {
    __S08B_SLOTS__?: {
      readonly cases: readonly string[];
      run(id: string, backend: "webgl2" | "webgpu", fixtures: Readonly<Record<string, { readonly url: string; readonly sha256: string }>>): Promise<CaseResult>;
    };
  }
}

/** Registers every rendered check for one backend. */
export function defineStandardSlotTests(backend: Backend): void {
  test.describe(`parity: standard material texture slots on material.pbr (${backend})`, () => {
    test.setTimeout(300_000);
    let server: ExampleDevServer;
    test.beforeAll(async () => { server = await startExampleDevServer(); });
    test.afterAll(async () => { await server.close(); });

    const LEFT = [38, 64] as const;
    const RIGHT = [90, 64] as const;
    const lit = (image: Image, x: number, y: number): boolean => luma(mean(image, x, y)) > 200;

    test(`displacement map moves the silhouette of a primitive by scale and bias`, async ({ page }) => {
      const f = await run(page, server.origin, "displacement", backend);
      // Flat: a square from 14 to 114.
      expect(lit(f.flat!, 22, 22)).toBe(true);
      expect(lit(f.flat!, 122, 22)).toBe(false);
      // Displaced: the top edge (height 1) moves right by 0.8 units (about 33 px), the bottom edge (height 0) stays.
      expect(lit(f.displaced!, 22, 22)).toBe(false);
      expect(lit(f.displaced!, 122, 22)).toBe(true);
      expect(lit(f.displaced!, 22, 106)).toBe(true);
      expect(lit(f.displaced!, 122, 106)).toBe(false);
      // Bias alone moves every vertex left by 0.8 units.
      expect(lit(f.biased!, 6, 64)).toBe(true);
      expect(lit(f.biased!, 100, 64)).toBe(false);
      expect(lit(f.flat!, 6, 64)).toBe(false);
      expect(lit(f.flat!, 100, 64)).toBe(true);
    });

    test(`a displaced primitive casts its shadow from the displaced shape`, async ({ page }) => {
      const f = await run(page, server.origin, "displacedShadow", backend);
      /** Centroid and size of the pixels the shadow darkens. */
      const shadow = (name: string): { x: number; y: number; count: number } => {
        let sumX = 0; let sumY = 0; let count = 0;
        const size = f[name]!.size;
        for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) {
          if (luma(px(f[`${name}Unshadowed`]!, x, y)) - luma(px(f[name]!, x, y)) > 40) { sumX += x; sumY += y; count += 1; }
        }
        return { x: count ? sumX / count : -1, y: count ? sumY / count : -1, count };
      };
      const base = shadow("base");
      const displaced = shadow("displaced");
      const moved = shadow("moved");
      console.log(`S08B_SHADOW ${JSON.stringify({ backend, base, displaced, moved })}`);
      expect(base.count).toBeGreaterThan(40);
      expect(displaced.count).toBeGreaterThan(40);
      // The shadow moved with the displacement...
      expect(displaced.x).toBeGreaterThan(base.x + 3);
      // ...to where the same mesh casts it when it is placed there without displacement.
      expect(Math.abs(displaced.x - moved.x)).toBeLessThan(2);
      expect(Math.abs(displaced.y - moved.y)).toBeLessThan(2);
      expect(Math.abs(displaced.count - moved.count)).toBeLessThan(moved.count * 0.15);
    });

    test(`alpha map cuts a primitive out with a mask and blends like opacity`, async ({ page }) => {
      const f = await run(page, server.origin, "alphaMap", backend);
      const blue = (value: Rgb): boolean => value[0] < 10 && value[1] < 10 && value[2] > 245;
      const white = (value: Rgb): boolean => value[0] > 245 && value[1] > 245 && value[2] > 245;
      expect(white(mean(f.opaque!, ...LEFT))).toBe(true);
      expect(white(mean(f.opaque!, ...RIGHT))).toBe(true);
      // Mask: the left half (green 255) stays, the right half (green 0) is the background.
      expect(white(mean(f.cutout!, ...LEFT))).toBe(true);
      expect(blue(mean(f.cutout!, ...RIGHT))).toBe(true);
      // Blending: alpha 0 on the right leaves the background unchanged, alpha 1 on the left covers it.
      expect(blue(mean(f.blended!, ...RIGHT))).toBe(true);
      expect(mean(f.blended!, ...LEFT)[0]).toBeGreaterThan(245);
      // A uniform half-alpha map gives the frame that the existing `opacity` option gives on this backend.
      const map = mean(f.blend!, 64, 64);
      const scalar = mean(f.opacity!, 64, 64);
      console.log(`S08B_ALPHA ${JSON.stringify({ backend, map, scalar })}`);
      for (let c = 0; c < 3; c += 1) expect(Math.abs(map[c]! - scalar[c]!)).toBeLessThanOrEqual(2);
      // And it is neither the opaque surface nor the bare background.
      expect(map[0]).toBeGreaterThan(60);
      expect(map[0]).toBeLessThan(230);
    });

    test(`light map brightens a primitive only where its texel is bright and reads the second UV set`, async ({ page }) => {
      const f = await run(page, server.origin, "lightMap", backend);
      const values = { none: luma(mean(f.none!, 64, 64)), uv2Left: luma(mean(f.uv2!, ...LEFT)), uv2Right: luma(mean(f.uv2!, ...RIGHT)),
        uv1Left: luma(mean(f.uv1!, ...LEFT)), uv1Right: luma(mean(f.uv1!, ...RIGHT)), dimRight: luma(mean(f.dim!, ...RIGHT)) };
      console.log(`S08B_LIGHTMAP ${JSON.stringify({ backend, ...values })}`);
      // Without a light map the mid-grey surface shows the scene's ambient light only, below white.
      expect(values.none).toBeGreaterThan(40);
      expect(values.none).toBeLessThan(160);
      // The second UV set is mirrored against the first, so the bright texel lands on opposite sides, and the side
      // under the black texel is exactly the surface without a light map.
      expect(values.uv2Right).toBeGreaterThan(values.none + 30);
      expect(Math.abs(values.uv2Left - values.none)).toBeLessThanOrEqual(2);
      expect(values.uv1Left).toBeGreaterThan(values.none + 30);
      expect(Math.abs(values.uv1Right - values.none)).toBeLessThanOrEqual(2);
      // A quarter of the intensity adds a quarter of the light: in linear light, 0.2 to 0.3 of the full amount.
      const full = linear(values.uv2Right) - linear(values.none);
      const quarter = linear(values.dimRight) - linear(values.none);
      console.log(`S08B_LIGHTMAP_LINEAR ${JSON.stringify({ backend, full, quarter, ratio: quarter / full })}`);
      expect(quarter / full).toBeGreaterThan(0.2);
      expect(quarter / full).toBeLessThan(0.3);
      // A white texel at intensity pi adds the surface colour (0.216 linear for #808080) less its few percent of
      // specular reflectance: the documented three.js scale, texel x intensity x colour / pi.
      expect(full).toBeGreaterThan(0.17);
      expect(full).toBeLessThan(0.225);
    });

    test(`the three slots apply to an imported glTF model through model(asset, { material })`, async ({ page }) => {
      const f = await run(page, server.origin, "importedModel", backend);
      const blue = (value: Rgb): boolean => value[0] < 10 && value[1] < 10 && value[2] > 245;
      // The quad as imported: white from 14 to 114.
      expect(lit(f.flat!, 22, 64)).toBe(true);
      expect(lit(f.flat!, 106, 64)).toBe(true);
      expect(blue(mean(f.flat!, 122, 64))).toBe(true);
      // Displacement: every vertex moves 0.8 units (about 33 px) along the model's +x normals.
      expect(blue(mean(f.displaced!, 22, 64))).toBe(true);
      expect(lit(f.displaced!, 122, 64)).toBe(true);
      // Alpha map on an imported material that is opaque in the file: the right half (green 0) shows the background.
      expect(lit(f.masked!, ...LEFT)).toBe(true);
      expect(blue(mean(f.masked!, ...RIGHT))).toBe(true);
      // Light map: nothing without it, bright texel on the right through TEXCOORD_1 and on the left through TEXCOORD_0.
      // The imported quad's normals point sideways, so its ambient shading differs slightly from left to right: each
      // side is compared with the same side of the frame without a light map.
      const values = { unlit: luma(mean(f.unlit!, 64, 64)), unlitLeft: luma(mean(f.unlit!, ...LEFT)), unlitRight: luma(mean(f.unlit!, ...RIGHT)),
        uv2Left: luma(mean(f.uv2!, ...LEFT)), uv2Right: luma(mean(f.uv2!, ...RIGHT)),
        uv1Left: luma(mean(f.uv1!, ...LEFT)), uv1Right: luma(mean(f.uv1!, ...RIGHT)),
        droppedLeft: luma(mean(f.droppedUv2!, ...LEFT)), droppedRight: luma(mean(f.droppedUv2!, ...RIGHT)) };
      console.log(`S08B_MODEL ${JSON.stringify({ backend, ...values })}`);
      expect(values.unlit).toBeGreaterThan(40);
      expect(values.unlit).toBeLessThan(160);
      expect(values.uv2Right).toBeGreaterThan(values.unlitRight + 30);
      expect(Math.abs(values.uv2Left - values.unlitLeft)).toBeLessThanOrEqual(2);
      expect(values.uv1Left).toBeGreaterThan(values.unlitLeft + 30);
      expect(Math.abs(values.uv1Right - values.unlitRight)).toBeLessThanOrEqual(2);
      // A file whose materials sample only TEXCOORD_0 is loaded without its second UV set, so a light map asked to
      // read the second set reads the first one there: bright on the left. This is a limit of the loader today.
      expect(values.droppedLeft).toBeGreaterThan(values.droppedRight + 30);
    });

    test(`a light map and a contact-hardening sun shadow on the same receiver do not disturb each other`, async ({ page }) => {
      const f = await run(page, server.origin, "lightMapWithContactHardening", backend);
      // Top-down view of a 16-unit floor, 32 px per world unit in a 256 px frame. The wall stands near column 224
      // and its shadow runs left; the side edge of the shadow at a column is cast from higher up the wall the farther
      // left the column is. The light map (UV set 1, offset by half a texture) is a step across the floor.
      const size = f.plain!.size;
      /** Linear light at a pixel. The light map adds a constant amount of linear light, whatever the shadow does. */
      const light = (name: string, x: number, y: number): number => linear(luma(px(f[name]!, x, y)));
      /** What the light map adds at a pixel: the frame with it minus the frame without it. */
      const added = (withMap: string, without: string, x: number, y: number): number => light(withMap, x, y) - light(without, x, y);
      // 1. The light map lands where it lands without contact hardening: it adds the same light at every pixel of a
      // 16 px grid, in the lit floor, in the shadow and in the penumbra.
      let worst = 0; let brightest = 0; let darkest = 1;
      for (let y = 8; y < size; y += 16) for (let x = 8; x < size; x += 16) {
        const hardening = added("hardeningLightMap", "hardening", x, y);
        const plain = added("plainLightMap", "plain", x, y);
        worst = Math.max(worst, Math.abs(hardening - plain));
        brightest = Math.max(brightest, plain); darkest = Math.min(darkest, plain);
      }
      // 2. The penumbra widths with a light map are the ones without it. Width of the shadow's upper side edge at a
      // column: pixels between 10% and 90% of the way from shadow to lit floor, in linear light. The columns stay
      // clear of column 128, where the light map steps.
      const edge = (name: string, column: number): number => {
        let dark = 1; let bright = 0;
        for (let y = 0; y < size / 2; y += 1) { dark = Math.min(dark, light(name, column, y)); bright = Math.max(bright, light(name, column, y)); }
        let width = 0;
        for (let y = 0; y < size / 2; y += 1) if (light(name, column, y) > dark + 0.1 * (bright - dark) && light(name, column, y) < bright - 0.1 * (bright - dark)) width += 1;
        return width;
      };
      const columns = [100, 140, 170, 200] as const;
      const withMap = columns.map((column) => edge("hardeningLightMap", column));
      const without = columns.map((column) => edge("hardening", column));
      const fixedWithMap = columns.map((column) => edge("plainLightMap", column));
      const fixedWithout = columns.map((column) => edge("plain", column));
      console.log(`S08B_CONTACT ${JSON.stringify({ backend, worst, brightest, darkest, withMap, without, fixedWithMap, fixedWithout })}`);
      // The light map is really there: one part of the floor gains light and the other gains none.
      expect(brightest).toBeGreaterThan(0.1);
      expect(darkest).toBeLessThan(0.01);
      expect(worst).toBeLessThanOrEqual(0.012);
      // Contact hardening is really on: the edge widens away from the wall, and is wider than the fixed kernel's.
      expect(without[0]!).toBeGreaterThan(without[3]!);
      expect(without[0]!).toBeGreaterThan(fixedWithout[0]! + 3);
      for (let i = 0; i < columns.length; i += 1) {
        expect(Math.abs(withMap[i]! - without[i]!), `column ${columns[i]}`).toBeLessThanOrEqual(1);
        expect(Math.abs(fixedWithMap[i]! - fixedWithout[i]!), `fixed kernel, column ${columns[i]}`).toBeLessThanOrEqual(1);
      }
    });
  });
}
