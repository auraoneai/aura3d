import { mkdirSync, writeFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";
import { extensionDocuments, GRID, SKIN_SHIFT } from "./parity-loading-gltf-fixtures";

/**
 * three.js r187 parity, loading step: rendered checks for glTF extensions and texture-coordinate sets, on WebGL2 and on
 * WebGPU. `parity-loading-gltf-extensions.spec.ts` runs them on WebGL2 and `parity-loading-gltf-extensions-webgpu.spec.ts`
 * on WebGPU; both must meet the same expected pixels, which are derived from the glTF and extension specifications, not
 * from a recorded frame.
 *
 * Every document is synthetic (`parity-loading-gltf-fixtures.ts`), served by route interception and loaded through
 * `model(model.unverifiedUrl(url))` in a `createAuraApp` scene. Frames are 96 x 96, read through `app.capture`, with
 * `output: { toneMapping: "none", dither: false }`: the two backends run different default tone curves (a renderer
 * difference outside loading), so the checks measure the loader and material path alone.
 *
 * Geometry: the camera is 4 units away with a 45 degree vertical field of view, so one world unit is 28.97 pixels and
 * the 2 x 2 quad covers pixels 19..77 in x and y. Image rows are top-down.
 */
export type Backend = "webgl2" | "webgpu";
type Rgb = readonly [number, number, number];

const SIZE = 96;
const CENTER = SIZE / 2;
const UNIT = CENTER / (4 * Math.tan(Math.PI / 8));
const OUTPUT_DIR = "/tmp/parity-s05c-loading/gltf";
const HARNESS = "/tests/browser/rendering-webgpu-harness.html?a3d-cold-start-look=0";

export const WEBGPU_ARGS: readonly string[] = [
  "--enable-unsafe-webgpu", "--ignore-gpu-blocklist", "--enable-unsafe-swiftshader",
  "--use-gl=angle", "--use-angle=swiftshader", "--enable-features=Vulkan", "--use-vulkan=swiftshader"
];

interface CaseOptions {
  /** Options of the `model(...)` node, for example `{ variant: "green" }`. */
  readonly model?: Record<string, unknown>;
  /** Clip to pin at a time: `{ clip, loop: false, captureTime }`. */
  readonly animation?: Record<string, unknown>;
  /** Clip names the asset declares (needed to play one). */
  readonly clips?: readonly string[];
  /** Add a white directional light shining down -z onto the quad. Without it the scene gets the engine's default lights. */
  readonly light?: boolean;
  /** Intensity of that authored light (default 1). */
  readonly lightIntensity?: number;
  /** Add a white key light from the upper right front (position 2, 3, 4), intensity 2. */
  readonly keyLight?: boolean;
}

interface Frame {
  readonly rgba: readonly number[];
  readonly errors: readonly string[];
  readonly backend: string;
}

/** Mount one document and return one frame. */
async function render(page: Page, origin: string, backend: Backend, name: string, options: CaseOptions = {}): Promise<Frame> {
  const result = await page.evaluate(async ({ engineUrl, backend, url, options, size }) => {
    const { camera, createAuraApp, lights, model, scene } = await import(engineUrl);
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    document.body.append(canvas);
    let app: any;
    try {
      const ref = model.unverifiedUrl(url, options.clips ? { animations: options.clips } : {});
      let node = model(ref, { name: "subject", scaleMode: "world", ...(options.model ?? {}) });
      if (options.animation) node = node.animate(options.animation);
      let builder = scene().background("#000000").camera(camera.perspective({ position: [0, 0, 4], target: [0, 0, 0], fov: 45 }));
      if (options.light) builder = builder.add(lights.directional({ name: "front", position: [0, 0, 4], target: [0, 0, 0], intensity: options.lightIntensity ?? 1 }));
      if (options.keyLight) builder = builder.add(lights.directional({ name: "key", position: [2, 3, 4], target: [0, 0, 0], intensity: 2 }));
      app = createAuraApp(canvas, {
        autoStart: false, resize: false, pixelRatio: 1,
        renderer: { backend, allowFallback: false },
        output: { toneMapping: "none", dither: false },
        scene: builder.add(node)
      });
      await app.ready();
      let rgba: number[] = [];
      let png = "";
      // Textures are decoded after the first frames; capture until two consecutive frames agree.
      for (let attempt = 0, previous = ""; attempt < 40; attempt += 1) {
        for (let step = 0; step < 3; step += 1) await app.stepAsync(1 / 60);
        const blob = await app.capture({ type: "png-blob" });
        const bitmap = await createImageBitmap(blob);
        const surface = new OffscreenCanvas(size, size);
        const context = surface.getContext("2d")!;
        context.drawImage(bitmap, 0, 0, size, size);
        bitmap.close();
        rgba = Array.from(context.getImageData(0, 0, size, size).data);
        png = await new Promise<string>((resolve) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.readAsDataURL(blob); });
        const signature = rgba.join(",");
        if (attempt >= 3 && signature === previous) break;
        previous = signature;
        await new Promise((resolve) => setTimeout(resolve, 40));
      }
      return { rgba, png, backend: String(app.backend), errors: [...(app.diagnostics().errors ?? [])].map(String) };
    } catch (error) {
      return { rgba: [], png: "", backend: app ? String(app.backend) : "none", errors: [error instanceof Error ? error.stack ?? error.message : String(error)] };
    } finally {
      try { if (app) await app.disposeAsync(); } catch { /* reported through errors above */ }
      canvas.remove();
    }
  }, { engineUrl: `${origin}/packages/engine/src/public/index.ts`, backend, url: `/fixtures/parity-gltf/${name}.gltf`, options, size: SIZE });
  if (result.png) {
    mkdirSync(OUTPUT_DIR, { recursive: true });
    const label = [name, ...Object.entries(options.model ?? {}).map(([key, value]) => typeof value === "string" ? value : key), ...(options.animation ? [`t${String(options.animation.captureTime)}`] : []), ...(options.light ? [`lit${options.lightIntensity ?? 1}`] : [])].join("-");
    writeFileSync(`${OUTPUT_DIR}/${backend}-${label}.png`, Buffer.from(result.png.split(",")[1]!, "base64"));
  }
  expect(result.errors, `${backend} ${name}`).toEqual([]);
  expect(result.backend, `${backend} ${name}`).toBe(backend);
  expect(result.rgba, `${backend} ${name}`).toHaveLength(SIZE * SIZE * 4);
  return result;
}

const px = (frame: Frame, x: number, y: number): Rgb => {
  const offset = (Math.round(y) * SIZE + Math.round(x)) * 4;
  return [frame.rgba[offset]!, frame.rgba[offset + 1]!, frame.rgba[offset + 2]!];
};
/** Pixel of a world position in the z = 0 plane (x right, y up). */
const world = (frame: Frame, x: number, y: number): Rgb => px(frame, CENTER + x * UNIT - 0.5, CENTER - y * UNIT - 0.5);
/** Pixel of a quad UV coordinate (u right, v down, as glTF defines it) of the 2 x 2 quad. */
const atUv = (frame: Frame, u: number, v: number): Rgb => world(frame, 2 * u - 1, 1 - 2 * v);
const toLinear = (value: number): number => { const c = value / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const toSrgb = (value: number): number => Math.round(255 * (value <= 0.0031308 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - 0.055));
const isBackground = (value: Rgb): boolean => value.every((channel) => channel < 16);
const near = (actual: Rgb, expected: Rgb, tolerance: number): boolean => actual.every((channel, index) => Math.abs(channel - expected[index]!) <= tolerance);

const RED: Rgb = [255, 0, 0];
const GREEN: Rgb = [0, 255, 0];
const BLUE: Rgb = [0, 0, 255];
const YELLOW: Rgb = [255, 255, 0];
const WHITE: Rgb = [255, 255, 255];

/** Colour of the quadrant image at a texture coordinate, with repeat wrapping (glTF: v = 0 is the top row). */
function quadrantAt(u: number, v: number): Rgb {
  const wrap = (value: number) => value - Math.floor(value);
  const right = wrap(u) >= 0.5;
  const bottom = wrap(v) >= 0.5;
  return bottom ? (right ? YELLOW : BLUE) : (right ? GREEN : RED);
}

/** `KHR_texture_transform` as its specification writes it: uv' = Translation * Rotation * Scale * uv. */
function transformUv(u: number, v: number, transform: { offset?: readonly [number, number]; rotation?: number; scale?: readonly [number, number] }): [number, number] {
  const [sx, sy] = transform.scale ?? [1, 1];
  const rotation = transform.rotation ?? 0;
  const [ox, oy] = transform.offset ?? [0, 0];
  const x = u * sx;
  const y = v * sy;
  return [Math.cos(rotation) * x - Math.sin(rotation) * y + ox, Math.sin(rotation) * x + Math.cos(rotation) * y + oy];
}

/** Sample points away from every texel boundary of the tested transforms: sixteenths that are not multiples of an eighth. */
const UV_SAMPLES = [3 / 16, 5 / 16, 11 / 16, 13 / 16];

/**
 * Assert that the quad shows the quadrant image through `map(u, v)`. `emissive` frames carry a small constant ambient
 * term. `shift` is the world-space x offset of the quad (a skinned quad follows its joint).
 */
function expectQuadrants(frame: Frame, label: string, map: (u: number, v: number) => readonly [number, number], emissive = false, shift = 0): void {
  for (const v of UV_SAMPLES) for (const u of UV_SAMPLES) {
    const [tu, tv] = map(u, v);
    const expected = quadrantAt(tu, tv);
    const actual = world(frame, 2 * u - 1 + shift, 1 - 2 * v);
    // An emissive map adds to a small ambient term, so a zero channel reads up to 60 instead of 0.
    const matches = emissive
      ? actual.every((channel, index) => expected[index] === 255 ? channel >= 250 : channel <= 64)
      : near(actual, expected, 2);
    expect(matches, `${label}: uv (${u}, ${v}) samples texture (${tu.toFixed(3)}, ${tv.toFixed(3)}), expected ${expected.join(",")}, drew ${actual.join(",")}`).toBe(true);
  }
  expect(isBackground(px(frame, 3, 3)), `${label}: background`).toBe(true);
}

/** Statistics of a unit sphere at the origin, which covers a disc of radius `UNIT` pixels at the frame centre. */
interface SphereStats {
  /** Highest luma on the sphere and the colour of that pixel. */
  readonly peak: number;
  readonly peakColor: Rgb;
  /** Pixels brighter than 60 percent of the peak, and the width and height of their bounding box. */
  readonly brightPixels: number;
  readonly brightWidth: number;
  readonly brightHeight: number;
  /** Mean colour of the rim (0.82 to 0.97 of the radius) and of the core (inside 0.4 of the radius). */
  readonly rim: Rgb;
  readonly core: Rgb;
}

function sphereStats(frame: Frame): SphereStats {
  const luma = (value: Rgb): number => 0.2126 * value[0] + 0.7152 * value[1] + 0.0722 * value[2];
  const inside: { x: number; y: number; d: number; value: Rgb }[] = [];
  for (let y = 0; y < SIZE; y += 1) for (let x = 0; x < SIZE; x += 1) {
    const d = Math.hypot(x + 0.5 - CENTER, y + 0.5 - CENTER) / UNIT;
    if (d <= 0.97) inside.push({ x, y, d, value: px(frame, x, y) });
  }
  const top = inside.reduce((best, pixel) => luma(pixel.value) > luma(best.value) ? pixel : best);
  const peak = luma(top.value);
  const bright = inside.filter((pixel) => luma(pixel.value) > peak * 0.6);
  const mean = (pixels: typeof inside): Rgb => [0, 1, 2].map((channel) => pixels.reduce((sum, pixel) => sum + pixel.value[channel]!, 0) / Math.max(1, pixels.length)) as unknown as Rgb;
  return {
    peak, peakColor: top.value,
    brightPixels: bright.length,
    brightWidth: Math.max(...bright.map((pixel) => pixel.x)) - Math.min(...bright.map((pixel) => pixel.x)) + 1,
    brightHeight: Math.max(...bright.map((pixel) => pixel.y)) - Math.min(...bright.map((pixel) => pixel.y)) + 1,
    rim: mean(inside.filter((pixel) => pixel.d > 0.82)),
    core: mean(inside.filter((pixel) => pixel.d < 0.4))
  };
}

const identity = (u: number, v: number): readonly [number, number] => [u, v];
const mirrored = (u: number, v: number): readonly [number, number] => [1 - u, v];

/** Registers every rendered check for one backend. */
export function defineGltfExtensionTests(backend: Backend): void {
  test.describe(`parity loading: glTF extensions and UV sets (${backend})`, () => {
    let server: ExampleDevServer;
    const documents = extensionDocuments();

    test.beforeAll(async () => {
      server = await startExampleDevServer();
    });

    test.afterAll(async () => {
      await server.close();
    });

    test.beforeEach(async ({ page }) => {
      test.setTimeout(180_000);
      await page.route("**/fixtures/parity-gltf/**", async (route) => {
        const name = new URL(route.request().url()).pathname.split("/").pop()!.replace(/\.gltf$/, "");
        const body = documents[name];
        if (!body) await route.fulfill({ status: 404, contentType: "text/plain", body: "no such document" });
        else await route.fulfill({ status: 200, contentType: "model/gltf+json", body });
      });
      await page.goto(`${server.origin}${HARNESS}`, { waitUntil: "domcontentloaded" });
    });

    test("KHR_texture_transform: offset, scale and rotation move the texture as the specification defines", async ({ page }) => {
      expectQuadrants(await render(page, server.origin, backend, "plain"), "no transform", identity);
      const cases: readonly [string, Parameters<typeof transformUv>[2]][] = [
        ["transform-offset", { offset: [0.5, 0] }],
        ["transform-scale", { scale: [2, 2] }],
        ["transform-rotation", { rotation: Math.PI / 2, offset: [0, 1] }]
      ];
      for (const [name, transform] of cases) {
        expectQuadrants(await render(page, server.origin, backend, name), name, (u, v) => transformUv(u, v, transform));
      }
      // The same extension on a lit material's emissive map, which takes the textured PBR path.
      expectQuadrants(await render(page, server.origin, backend, "emissive-plain"), "emissive, no transform", identity, true);
      expectQuadrants(await render(page, server.origin, backend, "transform-emissive-offset"), "emissive offset", (u, v) => transformUv(u, v, { offset: [0.5, 0] }), true);
    });

    test("KHR_texture_transform texCoord overrides the texture-coordinate set", async ({ page }) => {
      // TEXCOORD_1 mirrors TEXCOORD_0 left to right.
      expectQuadrants(await render(page, server.origin, backend, "transform-texcoord"), "emissive, extension texCoord 1", mirrored, true);
      expectQuadrants(await render(page, server.origin, backend, "unlit-transform-texcoord"), "unlit, extension texCoord 1", mirrored);
    });

    test("texture-coordinate sets TEXCOORD_1, TEXCOORD_2 and TEXCOORD_3 are sampled when a texture names them", async ({ page }) => {
      // In each document only the named set is mirrored; the sets below it are upright or flipped top to bottom.
      for (const name of ["uv-set-1", "uv-set-2", "uv-set-3"]) {
        expectQuadrants(await render(page, server.origin, backend, name), name, mirrored, true);
      }
      expectQuadrants(await render(page, server.origin, backend, "unlit-uv-set-1"), "unlit base colour on TEXCOORD_1", mirrored);
    });

    test("KHR_materials_emissive_strength scales emitted light linearly", async ({ page }) => {
      const none = atUv(await render(page, server.origin, backend, "emissive-none"), 0.5, 0.5);
      const one = atUv(await render(page, server.origin, backend, "emissive-strength-1"), 0.5, 0.5);
      const four = atUv(await render(page, server.origin, backend, "emissive-strength-4"), 0.5, 0.5);
      // emissiveFactor (0.2, 0.1, 0.05): strength 1 adds that much linear light to the frame of the same material without emission.
      [0.2, 0.1, 0.05].forEach((factor, channel) => {
        const added1 = toLinear(one[channel]!) - toLinear(none[channel]!);
        const added4 = toLinear(four[channel]!) - toLinear(none[channel]!);
        expect(added1, `channel ${channel} at strength 1`).toBeGreaterThan(factor * 0.9);
        expect(added1, `channel ${channel} at strength 1`).toBeLessThan(factor * 1.1);
        expect(added4 / added1, `channel ${channel} ratio`).toBeGreaterThan(3.8);
        expect(added4 / added1, `channel ${channel} ratio`).toBeLessThan(4.2);
      });
      // With an emissive map the strength multiplies map times factor: the red quadrant (map 1, 0, 0; factor 0.2)
      // emits 0.2 in red at strength 1 and 0.8 at strength 4, and nothing in green at either.
      const map1 = atUv(await render(page, server.origin, backend, "emissive-map-strength-1"), 0.25, 0.25);
      const map4 = atUv(await render(page, server.origin, backend, "emissive-map-strength-4"), 0.25, 0.25);
      const redAdded1 = toLinear(map1[0]) - toLinear(none[0]);
      const redAdded4 = toLinear(map4[0]) - toLinear(none[0]);
      expect(redAdded1, `map, strength 1: ${map1.join(",")}`).toBeGreaterThan(0.18);
      expect(redAdded1, `map, strength 1: ${map1.join(",")}`).toBeLessThan(0.22);
      expect(redAdded4 / redAdded1, `map, ratio: ${map4.join(",")}`).toBeGreaterThan(3.8);
      expect(redAdded4 / redAdded1, `map, ratio: ${map4.join(",")}`).toBeLessThan(4.2);
      expect(Math.abs(map4[1] - none[1]), `map, green channel: ${map4.join(",")}`).toBeLessThanOrEqual(2);
    });

    test("KHR_materials_unlit draws the base colour unchanged by lighting", async ({ page }) => {
      const expected: Rgb = [toSrgb(0.5), toSrgb(0.25), toSrgb(0.125)];
      const underDefault = atUv(await render(page, server.origin, backend, "unlit-colour"), 0.5, 0.5);
      const underLight = atUv(await render(page, server.origin, backend, "unlit-colour", { light: true }), 0.5, 0.5);
      expect(near(underDefault, expected, 2), `default lights: expected ${expected.join(",")}, drew ${underDefault.join(",")}`).toBe(true);
      expect(near(underLight, expected, 2), `one authored light: expected ${expected.join(",")}, drew ${underLight.join(",")}`).toBe(true);
      // Control: the same colour on a lit material changes between the two lighting set-ups (a scene with no authored
      // light gets the engine's default lights), so the two frames above really were lit differently.
      const shadedDefault = atUv(await render(page, server.origin, backend, "lit-colour"), 0.5, 0.5);
      const shadedLit = atUv(await render(page, server.origin, backend, "lit-colour", { light: true }), 0.5, 0.5);
      expect(Math.abs(shadedLit[0] - shadedDefault[0]), `lit control: ${shadedDefault.join(",")} against ${shadedLit.join(",")}`).toBeGreaterThan(30);
      expect(near(shadedLit, expected, 8)).toBe(false);
      expect(near(shadedDefault, expected, 8)).toBe(false);
    });

    test("KHR_mesh_quantization: short positions, byte normals and byte texture coordinates decode to the same quad", async ({ page }) => {
      const frame = await render(page, server.origin, backend, "quantized");
      expectQuadrants(frame, "quantized", identity);
      // SHORT positions of +-1000 under a node scale of 0.001: the quad ends at one world unit.
      expect(near(world(frame, 0.9, 0.9), GREEN, 2)).toBe(true);
      expect(isBackground(world(frame, 1.15, 1.15))).toBe(true);
    });

    test("EXT_mesh_gpu_instancing places, scales, rotates and colours every instance", async ({ page }) => {
      for (const [name, colours] of [["instanced", [WHITE, WHITE, WHITE, WHITE]], ["instanced-colour", [RED, GREEN, BLUE, YELLOW]]] as const) {
        const frame = await render(page, server.origin, backend, name);
        const expectAt = (x: number, y: number, expected: Rgb | "background", what: string) => {
          const actual = world(frame, x, y);
          const ok = expected === "background" ? isBackground(actual) : near(actual, expected, 2);
          expect(ok, `${name}: ${what} at (${x}, ${y}): expected ${String(expected)}, drew ${actual.join(",")}`).toBe(true);
        };
        // Instance 0: translation only. The tile has half extent 0.3.
        expectAt(-1, 1, colours[0], "instance 0 centre");
        expectAt(-1.2, 1.2, colours[0], "instance 0 inside");
        expectAt(-1.42, 1, "background", "instance 0 outside");
        // Instance 1: scale 1.5, so half extent 0.45.
        expectAt(1, 1, colours[1], "instance 1 centre");
        expectAt(1.38, 1, colours[1], "instance 1 inside its scaled extent");
        expectAt(1.55, 1, "background", "instance 1 outside");
        // Instance 2: rotated 45 degrees about z, so it is a diamond reaching 0.42 along the axes and 0.3 along the diagonals.
        expectAt(-1, -1, colours[2], "instance 2 centre");
        expectAt(-1, -0.64, colours[2], "instance 2 along the axis, inside only when rotated");
        expectAt(-0.74, -0.74, "background", "instance 2 along the diagonal, inside only when not rotated");
        // Instance 3: scale 0.5, so half extent 0.15.
        expectAt(1, -1, colours[3], "instance 3 centre");
        expectAt(0.76, -1, "background", "instance 3 outside its scaled extent");
        // Nothing is drawn at the mesh's own origin: the node draws its instances only.
        expectAt(0, 0, "background", "origin");
      }
    });

    test("EXT_mesh_gpu_instancing draws 150 instances, more than one uniform batch holds", async ({ page }) => {
      const frame = await render(page, server.origin, backend, "instanced-grid");
      let red = 0, green = 0, minX = SIZE, maxX = -1, minY = SIZE, maxY = -1;
      for (let y = 0; y < SIZE; y += 1) for (let x = 0; x < SIZE; x += 1) {
        const [r, g, b] = px(frame, x, y);
        if (r + g + b <= 60) continue;
        minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
        if (r > 200 && g < 60 && b < 60) red += 1;
        if (g > 200 && r < 60 && b < 60) green += 1;
      }
      // The grid spans 15 columns and 10 rows; a renderer that stops at its first batch would draw fewer rows.
      const halfWidth = (((GRID.columns - 1) / 2) * GRID.spacing + GRID.half) * UNIT;
      const halfHeight = (((GRID.rows - 1) / 2) * GRID.spacing + GRID.half) * UNIT;
      expect(Math.abs(minX - (CENTER - halfWidth)), `left edge ${minX}`).toBeLessThanOrEqual(1.5);
      expect(Math.abs(maxX - (CENTER + halfWidth - 1)), `right edge ${maxX}`).toBeLessThanOrEqual(1.5);
      expect(Math.abs(minY - (CENTER - halfHeight)), `top edge ${minY}`).toBeLessThanOrEqual(1.5);
      expect(Math.abs(maxY - (CENTER + halfHeight - 1)), `bottom edge ${maxY}`).toBeLessThanOrEqual(1.5);
      // 80 red and 70 green tiles of about 2.3 pixels each.
      expect(red).toBeGreaterThan(200);
      expect(green).toBeGreaterThan(180);
      expect(red).toBeGreaterThan(green);
    });

    test("texture transform and emissive strength also apply to a skinned and to an instanced mesh", async ({ page }) => {
      // The joint sits SKIN_SHIFT to the right of its bind pose, so a skinned quad is drawn that far to the right.
      const offset = await render(page, server.origin, backend, "skinned-emissive-offset");
      expectQuadrants(offset, "skinned, emissive offset", (u, v) => transformUv(u, v, { offset: [0.5, 0] }), true, SKIN_SHIFT);
      expect(isBackground(world(offset, -0.9, 0)), "the bind-pose position is empty, so the skin moved the quad").toBe(true);
      const rigid = atUv(await render(page, server.origin, backend, "emissive-strength-4"), 0.5, 0.5);
      const skinned = world(await render(page, server.origin, backend, "skinned-emissive-strength-4"), SKIN_SHIFT, 0);
      expect(near(skinned, rigid, 2), `skinned ${skinned.join(",")} against rigid ${rigid.join(",")}`).toBe(true);
      const instanced = await render(page, server.origin, backend, "instanced-emissive-strength-4");
      for (const [x, y] of [[-1, 1], [1, 1], [-1, -1], [1, -1]] as const) {
        const tile = world(instanced, x, y);
        expect(near(tile, rigid, 2), `instance at (${x}, ${y}) ${tile.join(",")} against rigid ${rigid.join(",")}`).toBe(true);
      }
    });

    // A skinned unlit mesh draws through the generated skinned-unlit program on both backends.
    test("KHR_materials_unlit on a skinned mesh draws the base colour and the base colour texture", async ({ page }) => {
      const expected: Rgb = [toSrgb(0.5), toSrgb(0.25), toSrgb(0.125)];
      const colour = world(await render(page, server.origin, backend, "skinned-unlit-colour"), SKIN_SHIFT, 0);
      expect(near(colour, expected, 2), `expected ${expected.join(",")}, drew ${colour.join(",")}`).toBe(true);
      expectQuadrants(await render(page, server.origin, backend, "skinned-unlit"), "skinned unlit texture", identity, false, SKIN_SHIFT);
    });

    test("KHR_texture_transform texCoord selects the set on a skinned mesh, lit and unlit", async ({ page }) => {
      expectQuadrants(await render(page, server.origin, backend, "skinned-transform-texcoord"), "skinned emissive, extension texCoord 1", mirrored, true, SKIN_SHIFT);
      expectQuadrants(await render(page, server.origin, backend, "skinned-unlit-transform-texcoord"), "skinned unlit, extension texCoord 1", mirrored, false, SKIN_SHIFT);
    });

    test("KHR_materials_variants: a model variant selects the mapped material", async ({ page }) => {
      const cases: readonly [Record<string, unknown>, Rgb][] = [[{}, RED], [{ variant: "green" }, GREEN], [{ variant: "blue" }, BLUE]];
      for (const [model, expected] of cases) {
        const frame = await render(page, server.origin, backend, "variants", { model });
        for (const [u, v] of [[0.2, 0.2], [0.8, 0.2], [0.5, 0.5], [0.2, 0.8], [0.8, 0.8]] as const) {
          const actual = atUv(frame, u, v);
          expect(near(actual, expected, 2), `variant ${JSON.stringify(model)} at (${u}, ${v}): expected ${expected.join(",")}, drew ${actual.join(",")}`).toBe(true);
        }
      }
    });

    test("KHR_materials_variants: await a live world selection without repainting an untagged copy", async ({ page }) => {
      const result = await page.evaluate(async ({ engineUrl, backend, size, unit }) => {
        const { camera, createAuraApp, model, scene } = await import(engineUrl) as typeof import("../../packages/engine/src/public/index");
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = size;
        document.body.append(canvas);
        const asset = model.unverifiedUrl("/fixtures/parity-gltf/variants.gltf", { id: "subject" });
        const subject = model(asset, {
          name: "subject", role: "primaryWorld", scaleMode: "world", variant: "green"
        }).runtime({ id: "subject" });
        const untagged = model(asset, { name: "untagged", scaleMode: "world", position: [0, 1.5, 0] });
        const app = createAuraApp(canvas, {
          autoStart: false, resize: false, pixelRatio: 1,
          qualityRebuild: { flags: { A3D_QR_MATERIALS: true } },
          renderer: { backend, allowFallback: false },
          output: { toneMapping: "none", dither: false },
          scene: scene().background("#000000")
            .camera(camera.perspective({ position: [0, 0, 4], target: [0, 0, 0], fov: 45 })).add(subject).add(untagged)
        });
        try {
          const node = app.nodes.require("subject");
          const materials = node.materials!;
          await app.ready();
          const surface = new OffscreenCanvas(size, size);
          const context = surface.getContext("2d")!;
          const samples = [];
          for (const [x, variant] of [[-0.5, undefined], [0.5, "blue"], [-0.5, "missing"], [0.5, null]] as const) {
            node.setPosition(x, 0, 0);
            const selection = variant === undefined ? undefined : await materials.selectMaterialVariant!(variant);
            for (let frame = 0; frame < 4; frame += 1) await app.stepAsync(1 / 60);
            const capture = await app.capture!({ type: "image-bitmap" });
            const bitmap = capture instanceof Blob ? await createImageBitmap(capture) : capture;
            context.drawImage(bitmap, 0, 0);
            bitmap.close();
            const foreground = Math.round(size / 2 + 0.75 * x * 2 * unit);
            const background = size - foreground - 1;
            const pixel = (column: number, row = size / 2) => Array.from(context.getImageData(column, row, 1, 1).data.slice(0, 3));
            samples.push({
              selection, color: pixel(foreground), opposite: pixel(background),
              untagged: pixel(size / 2, Math.round(size / 2 - 1.5 * unit))
            });
          }
          return { backend: app.backend, errors: app.diagnostics().errors, samples };
        } finally {
          await app.disposeAsync();
          canvas.remove();
        }
      }, { engineUrl: `${server.origin}/packages/engine/src/public/index.ts`, backend, size: SIZE, unit: UNIT });
      expect(result.backend).toBe(backend);
      expect(result.errors ?? []).toEqual([]);
      expect(result.samples.map(({ selection }) => selection)).toEqual([undefined, "applied", "variant-unknown", "applied"]);
      for (const [index, color] of [GREEN, BLUE, BLUE, RED].entries()) {
        expect(result.samples[index]!.color).toEqual(color);
        expect(result.samples[index]!.opposite).toEqual([0, 0, 0]);
        expect(result.samples[index]!.untagged).toEqual(RED);
      }
    });

    test("EXT_texture_webp and EXT_texture_avif: the extension image is decoded and drawn, not the fallback source", async ({ page }) => {
      // The plain `source` of each texture is solid magenta; the quadrants exist only in the WebP or AVIF image.
      expectQuadrants(await render(page, server.origin, backend, "webp"), "EXT_texture_webp", identity);
      expectQuadrants(await render(page, server.origin, backend, "avif"), "EXT_texture_avif", identity);
    });

    test("KHR_lights_punctual: a model's lights are ignored by default and light the scene with embeddedLights", async ({ page }) => {
      const linear = (value: Rgb): number[] => value.map(toLinear);
      const centre = async (name: string, options: CaseOptions = {}) => atUv(await render(page, server.origin, backend, name, options), 0.5, 0.5);
      const on = { model: { embeddedLights: true } };

      // Default: the picture is the same whether the file carries a light or not.
      const dark = await centre("light-none");
      const ignored = await centre("light-directional");
      expect(near(ignored, dark, 1), `a light that was not opted in changed the picture: ${dark.join(",")} to ${ignored.join(",")}`).toBe(true);
      // Opting in on a file whose light has intensity 0 changes nothing either.
      expect(near(await centre("light-none", on), dark, 1)).toBe(true);

      // Directional, intensity 0.5, colour (1, 0.5, 0.25), facing the white matte quad: it adds what an authored
      // `lights.directional` of the same intensity adds, scaled by the light's colour.
      const base = linear(dark);
      const authoredDark = linear(await centre("light-none", { light: true, lightIntensity: 0.5 }));
      const authoredHalf = authoredDark[0]!;
      const sun = linear(await centre("light-directional", on));
      const added = sun.map((value, channel) => value - base[channel]!);
      // An authored light replaces the default lighting, so its frame is the light alone (white, intensity 0.5).
      expect(added[0]!, `red added ${added[0]!.toFixed(3)} against an authored light's ${authoredHalf.toFixed(3)}`).toBeGreaterThan(authoredHalf * 0.9);
      expect(added[0]!).toBeLessThan(authoredHalf * 1.1);
      expect(added[1]! / added[0]!, "green over red follows the light colour 0.5").toBeGreaterThan(0.42);
      expect(added[1]! / added[0]!).toBeLessThan(0.58);
      expect(added[2]! / added[0]!, "blue over red follows the light colour 0.25").toBeGreaterThan(0.18);
      expect(added[2]! / added[0]!).toBeLessThan(0.32);

      // The light shines down its node's -z axis: turned 60 degrees, the quad receives cos(60) = half.
      const tilted = linear(await centre("light-directional-tilted", on));
      const tiltedRatio = (tilted[0]! - base[0]!) / added[0]!;
      expect(tiltedRatio, `tilted over facing ${tiltedRatio.toFixed(3)}`).toBeGreaterThan(0.44);
      expect(tiltedRatio).toBeLessThan(0.56);

      // Point lights fall off with the squared distance: intensity 2 at 2 units and intensity 8 at 4 units light the
      // centre equally, and equally to the 0.5 directional light.
      const near2 = linear(await centre("light-point-near", on))[0]! - base[0]!;
      const far4 = linear(await centre("light-point-far", on))[0]! - base[0]!;
      expect(near2 / added[0]!, `point at 2 units ${near2.toFixed(3)}`).toBeGreaterThan(0.9);
      expect(near2 / added[0]!).toBeLessThan(1.1);
      expect(far4 / near2, `inverse square: ${far4.toFixed(3)} against ${near2.toFixed(3)}`).toBeGreaterThan(0.92);
      expect(far4 / near2).toBeLessThan(1.08);
      // No `range` means an unlimited range: a light 20 units away (intensity 200, so 200 / 400 = 0.5) still arrives.
      const distant = linear(await centre("light-point-distant", on))[0]! - base[0]!;
      expect(distant / near2, `unlimited range at 20 units ${distant.toFixed(3)}`).toBeGreaterThan(0.92);
      expect(distant / near2).toBeLessThan(1.08);
      // An authored range shorter than the distance cuts the light off.
      expect(near(await centre("light-point-short-range", on), dark, 1)).toBe(true);

      // A spot 2 units away with a 0.3 radian outer cone lights a disc of radius 2 tan(0.3) = 0.62 and nothing outside.
      const spot = await render(page, server.origin, backend, "light-spot", on);
      expect(linear(world(spot, 0, 0))[0]! - base[0]!, "spot centre").toBeGreaterThan(added[0]! * 0.9);
      expect(near(world(spot, 0.85, 0), dark, 1), `outside the cone: ${world(spot, 0.85, 0).join(",")}`).toBe(true);
      expect(near(world(spot, 0, 0.85), dark, 1)).toBe(true);
      expect(linear(world(spot, 0.3, 0))[0]!, "inside the cone").toBeGreaterThan(base[0]! + added[0]! * 0.5);

      // Embedded lights add to a scene's own lights.
      const both = linear(await centre("light-directional", { ...on, light: true, lightIntensity: 0.5 }));
      expect(both[0]! - authoredDark[0]!, "embedded light on top of an authored one").toBeGreaterThan(added[0]! * 0.9);
      expect(both[0]! - authoredDark[0]!).toBeLessThan(added[0]! * 1.1);
    });

    test("physical material extensions change the picture the way each one is defined to", async ({ page }) => {
      // One unit sphere per case, lit by one key light. Each extension is compared with the same material without it.
      const stats = async (name: string) => sphereStats(await render(page, server.origin, backend, name, { keyLight: true }));
      const rough = await stats("lobe-rough");
      const gloss = await stats("lobe-gloss");
      const metal = await stats("lobe-metal");
      const satin = await stats("lobe-metal-satin");

      // KHR_materials_clearcoat: a smooth clear layer over a rough base adds a small, bright highlight.
      const clearcoat = await stats("lobe-clearcoat");
      expect(rough.peak, "rough base has no sharp highlight").toBeLessThan(90);
      expect(clearcoat.peak, `clearcoat highlight ${clearcoat.peak.toFixed(0)} over a base of ${rough.peak.toFixed(0)}`).toBeGreaterThan(rough.peak * 2);
      expect(clearcoat.brightPixels).toBeLessThan(rough.brightPixels / 20);
      // The layer leaves the base below it as it was.
      expect(Math.abs(clearcoat.core[0] - rough.core[0])).toBeLessThan(6);

      // KHR_materials_sheen: a red sheen colour adds red at grazing angles, strongest at the rim.
      const sheen = await stats("lobe-sheen");
      expect(sheen.rim[0], `sheen rim ${sheen.rim.map((c) => c.toFixed(0)).join(",")} against ${rough.rim.map((c) => c.toFixed(0)).join(",")}`).toBeGreaterThan(rough.rim[0] + 25);
      expect(sheen.rim[0]).toBeGreaterThan(sheen.rim[1] + 25);
      expect(sheen.rim[0] - rough.rim[0], "more at the rim than at the centre").toBeGreaterThan(sheen.core[0] - rough.core[0]);

      // KHR_materials_specular: factor 0 removes the dielectric highlight; a red specular colour tints it.
      const specularOff = await stats("lobe-specular-off");
      expect(gloss.peak, "glossy base has a highlight").toBeGreaterThan(150);
      expect(specularOff.peak, `no highlight with specularFactor 0: ${specularOff.peak.toFixed(0)}`).toBeLessThan(gloss.peak * 0.4);
      const specularRed = await stats("lobe-specular-red");
      expect(specularRed.peakColor[0], `red highlight ${specularRed.peakColor.join(",")}`).toBeGreaterThan(200);
      expect(specularRed.peakColor[1]).toBeLessThan(90);

      // KHR_materials_ior: an index of 1 has no reflection at normal incidence; 2.5 reflects more than the default 1.5.
      const iorOne = await stats("lobe-ior-1");
      expect(iorOne.peak, `no highlight at ior 1: ${iorOne.peak.toFixed(0)}`).toBeLessThan(gloss.peak * 0.4);
      const iorHigh = await stats("lobe-ior-high");
      expect(iorHigh.brightPixels, `highlight area ${iorHigh.brightPixels} at ior 2.5 against ${gloss.brightPixels} at 1.5`).toBeGreaterThan(gloss.brightPixels * 1.8);
      expect(iorHigh.core[0]).toBeGreaterThan(gloss.core[0] + 6);

      // KHR_materials_iridescence: a thin film tints a neutral metal.
      const iridescence = await stats("lobe-iridescence");
      const spread = (value: Rgb): number => Math.max(...value) - Math.min(...value);
      expect(spread(metal.core), `neutral metal ${metal.core.map((c) => c.toFixed(1)).join(",")}`).toBeLessThan(1.5);
      expect(spread(iridescence.core), `iridescent metal ${iridescence.core.map((c) => c.toFixed(1)).join(",")}`).toBeGreaterThan(4);

      // KHR_materials_anisotropy: the highlight stretches into a streak, and a rotation of 90 degrees turns the streak.
      const along = await stats("lobe-anisotropy-0");
      const across = await stats("lobe-anisotropy-90");
      expect(satin.brightWidth / satin.brightHeight, `isotropic highlight ${satin.brightWidth}x${satin.brightHeight}`).toBeLessThan(1.6);
      expect(satin.brightHeight / satin.brightWidth).toBeLessThan(1.6);
      expect(along.brightWidth / along.brightHeight, `rotation 0: ${along.brightWidth}x${along.brightHeight}`).toBeGreaterThan(2.2);
      expect(across.brightHeight / across.brightWidth, `rotation 90: ${across.brightWidth}x${across.brightHeight}`).toBeGreaterThan(2.2);
    });

    test("KHR_animation_pointer animates a material extension property", async ({ page }) => {
      // The clip drives emissiveStrength linearly from 0.25 at 0 s to 3 at 1 s.
      const at = async (captureTime: number): Promise<Rgb> => atUv(await render(page, server.origin, backend, "pointer", {
        clips: ["glow"], animation: { clip: "glow", loop: false, captureTime }
      }), 0.5, 0.5);
      const rest = atUv(await render(page, server.origin, backend, "pointer"), 0.5, 0.5);
      const start = await at(0);
      const middle = await at(0.5);
      const end = await at(1);
      [0.2, 0.1, 0.05].forEach((factor, channel) => {
        const linear = (value: Rgb) => toLinear(value[channel]!);
        // Emitted light is factor * strength plus the same ambient term in every frame, so differences cancel it.
        const perStrength = (linear(end) - linear(start)) / (3 - 0.25);
        expect(perStrength, `channel ${channel} light per unit of strength`).toBeGreaterThan(factor * 0.9);
        expect(perStrength, `channel ${channel} light per unit of strength`).toBeLessThan(factor * 1.1);
        const midway = (linear(middle) - linear(start)) / (linear(end) - linear(start));
        expect(midway, `channel ${channel} at 0.5 s`).toBeGreaterThan(0.46);
        expect(midway, `channel ${channel} at 0.5 s`).toBeLessThan(0.54);
        // Without a clip the authored strength of 1 applies: (1 - 0.25) / (3 - 0.25) of the way.
        const authored = (linear(rest) - linear(start)) / (linear(end) - linear(start));
        expect(authored, `channel ${channel} with no clip`).toBeGreaterThan(0.23);
        expect(authored, `channel ${channel} with no clip`).toBeLessThan(0.31);
      });
    });
  });
}
