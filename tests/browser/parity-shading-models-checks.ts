import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";

/**
 * three.js r187 parity, step 8: pixel checks for the classic shading models (`material.basic`, `material.lambert`,
 * `material.phong`, the gradient-map form of `material.toon`), their texture slots and the shader hook, on WebGL2 and
 * on WebGPU. Frames are 128 x 128 with tone mapping off; the quad covers x and y 14..114, the sphere is centred.
 *
 * `parity-shading-models.spec.ts` runs these on WebGL2 and `parity-shading-models-webgpu.spec.ts` on WebGPU. A WebGPU
 * run without an adapter fails; it is never skipped into a pass.
 */
export type Backend = "webgl2" | "webgpu";
interface Frame { readonly rgba: string; readonly png: string; readonly textured?: boolean }
interface CaseResult { readonly backend: string; readonly frames: Readonly<Record<string, Frame>>; readonly errors: readonly string[] }
type Pixels = Readonly<Record<string, Buffer>>;
type Rgb = readonly [number, number, number];

const SIZE = 128;
const SHOTS = process.env.S08_SHOT_DIR ?? join(tmpdir(), "parity-s08-shading", "shots");

const px = (frame: Buffer, x: number, y: number): Rgb => {
  const offset = (y * SIZE + x) * 4;
  return [frame[offset]!, frame[offset + 1]!, frame[offset + 2]!];
};
/** Mean of a 7 x 7 block, so one pixel of edge filtering cannot decide an assertion. */
const mean = (frame: Buffer, cx: number, cy: number): Rgb => {
  const out = [0, 0, 0];
  for (let y = cy - 3; y <= cy + 3; y += 1) for (let x = cx - 3; x <= cx + 3; x += 1) {
    const value = px(frame, x, y);
    for (let c = 0; c < 3; c += 1) out[c]! += value[c]!;
  }
  return [out[0]! / 49, out[1]! / 49, out[2]! / 49];
};
const luma = (value: Rgb): number => (value[0] + value[1] + value[2]) / 3;
/** Pixels on a row or in the frame whose luma is above a threshold. */
const brightCount = (frame: Buffer, threshold: number): number => {
  let count = 0;
  for (let i = 0; i < SIZE * SIZE; i += 1) if ((frame[i * 4]! + frame[i * 4 + 1]! + frame[i * 4 + 2]!) / 3 > threshold) count += 1;
  return count;
};
/** Distinct grey levels along the sphere's horizontal diameter, ignoring the background. */
const tonesOnRow = (frame: Buffer, y: number, from: number, to: number): number[] => {
  const tones = new Set<number>();
  for (let x = from; x <= to; x += 1) tones.add(px(frame, x, y)[0]);
  return [...tones].sort((a, b) => a - b);
};

async function run(page: Page, origin: string, id: string, backend: Backend): Promise<Pixels> {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });
  // A scene without lights gets the cold-start look (floor, lights, grade); these frames must render as authored.
  await page.goto(`${origin}/tests/browser/parity-shading-models-harness.html?a3d-cold-start-look=0`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => window.__S08_SHADING__ !== undefined, undefined, { timeout: 120_000 });
  const result = await page.evaluate(async ([caseId, requested]) => {
    try {
      return await window.__S08_SHADING__!.run(caseId!, requested as "webgl2" | "webgpu");
    } catch (error) {
      return { backend: "none", frames: {}, errors: [error instanceof Error ? error.stack ?? error.message : String(error)] };
    }
  }, [id, backend] as const) as CaseResult;
  mkdirSync(SHOTS, { recursive: true });
  const frames: Record<string, Buffer> = {};
  for (const [name, frame] of Object.entries(result.frames)) {
    frames[name] = Buffer.from(frame.rgba, "base64");
    writeFileSync(join(SHOTS, `${backend}-${id}-${name}.png`), Buffer.from(frame.png.split(",")[1]!, "base64"));
  }
  expect([...result.errors, ...errors], `${backend} ${id}`).toEqual([]);
  expect(result.backend).toBe(backend);
  return frames;
}

declare global {
  interface Window { __S08_SHADING__?: { readonly cases: readonly string[]; run(id: string, backend: "webgl2" | "webgpu"): Promise<CaseResult> } }
}

/** Registers every rendered check for one backend. */
export function defineShadingModelTests(backend: Backend): void {
  test.describe(`parity: shading models and material texture slots (${backend})`, () => {
  test.setTimeout(300_000);
  let server: ExampleDevServer;
  test.beforeAll(async () => { server = await startExampleDevServer(); });
  test.afterAll(async () => { await server.close(); });

  const LEFT = [38, 64] as const;
  const RIGHT = [90, 64] as const;


  {
    test(`light map brightens only where its texel is bright and reads the second UV set`, async ({ page }) => {
      const f = await run(page, server.origin, "lightMap", backend);
      // The second UV set is mirrored against the first, so the bright texel lands on opposite sides.
      expect(luma(mean(f.uv2!, ...LEFT))).toBeLessThan(110);
      expect(luma(mean(f.uv2!, ...RIGHT))).toBeGreaterThan(245);
      expect(luma(mean(f.uv1!, ...LEFT))).toBeGreaterThan(245);
      expect(luma(mean(f.uv1!, ...RIGHT))).toBeLessThan(110);
      // lightMapIntensity scales it: a quarter of white is darker than white and brighter than the dark texel.
      const quarter = luma(mean(f.half!, ...RIGHT));
      expect(quarter).toBeGreaterThan(115);
      expect(quarter).toBeLessThan(160);
      // Without a light map the unlit colour is untouched (#808080).
      expect(Math.abs(luma(mean(f.none!, ...LEFT)) - 128)).toBeLessThan(3);
      expect(Math.abs(luma(mean(f.none!, ...RIGHT)) - 128)).toBeLessThan(3);
    });

    test(`alpha map cuts out with alphaTest and blends when transparent`, async ({ page }) => {
      const f = await run(page, server.origin, "alphaMap", backend);
      const red = (value: Rgb): boolean => value[0] > 245 && value[1] < 10 && value[2] < 10;
      const blue = (value: Rgb): boolean => value[0] < 10 && value[1] < 10 && value[2] > 245;
      expect(red(mean(f.cutout!, ...LEFT))).toBe(true);
      expect(blue(mean(f.cutout!, ...RIGHT))).toBe(true);
      expect(red(mean(f.opaque!, ...LEFT))).toBe(true);
      expect(red(mean(f.opaque!, ...RIGHT))).toBe(true);
      // Half alpha from the map: the red source is half present, and the frame matches an existing transparent material
      // that writes the same alpha as a constant, so the map's value is what reaches the blend stage.
      const blended = mean(f.blend!, ...LEFT);
      const reference = mean(f.reference!, ...LEFT);
      expect(blended[0]).toBeGreaterThan(150);
      expect(blended[0]).toBeLessThan(220);
      for (let channel = 0; channel < 3; channel += 1) expect(Math.abs(blended[channel]! - reference[channel]!)).toBeLessThanOrEqual(2);
      // The destination is attenuated by (1 - alpha) on WebGL2. The WebGPU backend composites transparent draws over the
      // scene background additively (the background keeps its full value under every transparent material, built-in ones
      // included), so the absolute destination value is asserted on WebGL2 only.
      if (backend === "webgl2") {
        expect(blended[2]).toBeGreaterThan(150);
        expect(blended[2]).toBeLessThan(220);
      }
    });

    test(`AO map darkens by its red channel, scaled by aoMapIntensity`, async ({ page }) => {
      const f = await run(page, server.origin, "aoMap", backend);
      expect(luma(mean(f.full!, ...LEFT))).toBeGreaterThan(245);
      expect(luma(mean(f.full!, ...RIGHT))).toBeLessThan(10);
      expect(luma(mean(f.half!, ...LEFT))).toBeGreaterThan(245);
      const half = luma(mean(f.half!, ...RIGHT));
      expect(half).toBeGreaterThan(150);
      expect(half).toBeLessThan(220);
    });

    test(`colour map and vertex colours tint the unlit surface`, async ({ page }) => {
      const f = await run(page, server.origin, "colorMap", backend);
      const mapLeft = mean(f.map!, ...LEFT);
      const mapRight = mean(f.map!, ...RIGHT);
      expect(mapLeft[0]).toBeGreaterThan(245); expect(mapLeft[1]).toBeGreaterThan(245); expect(mapLeft[2]).toBeLessThan(10);
      expect(mapRight[0]).toBeLessThan(10); expect(mapRight[1]).toBeGreaterThan(245); expect(mapRight[2]).toBeGreaterThan(245);
      const vertexLeft = mean(f.vertex!, 20, 64);
      const vertexRight = mean(f.vertex!, 108, 64);
      expect(vertexLeft[0]).toBeGreaterThan(vertexLeft[1] + 100);
      expect(vertexRight[1]).toBeGreaterThan(vertexRight[0] + 100);
    });

    test(`a colour-map asset is decoded before it is filtered, like the PBR base-colour map`, async ({ page }) => {
      const f = await run(page, server.origin, "assetMap", backend);
      // Every pixel of the magnified texture, texel centres and texel edges alike. Decoding after the sampler has
      // filtered is off by up to 30 levels where neighbouring texels differ strongly.
      let worst = 0;
      const seen = new Set<number>();
      for (let y = 8; y < SIZE - 8; y += 1) for (let x = 8; x < SIZE - 8; x += 1) {
        const mine = px(f.basic!, x, y);
        const reference = px(f.reference!, x, y);
        for (let channel = 0; channel < 3; channel += 1) worst = Math.max(worst, Math.abs(mine[channel]! - reference[channel]!));
        seen.add((mine[0] << 16) | (mine[1] << 8) | mine[2]);
      }
      // The texture really is on screen (many colours), and it matches the reference path.
      expect(seen.size).toBeGreaterThan(500);
      expect(worst).toBeLessThanOrEqual(3);
    });

    test(`displacement map moves the silhouette by scale and bias`, async ({ page }) => {
      const f = await run(page, server.origin, "displacement", backend);
      const lit = (frame: Buffer, x: number, y: number): boolean => luma(mean(frame, x, y)) > 200;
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

    test(`Phong shows a specular highlight whose size follows shininess; Lambert has none`, async ({ page }) => {
      const f = await run(page, server.origin, "phong", backend);
      const centre = [64, 64] as const;
      const lambert = luma(mean(f.lambert!, ...centre));
      expect(luma(mean(f.wide!, ...centre))).toBeGreaterThan(lambert + 40);
      expect(luma(mean(f.tight!, ...centre))).toBeGreaterThan(lambert + 40);
      // Area brighter than a fixed level: none on Lambert, large at shininess 10, small at shininess 200.
      const level = Math.max(lambert + 60, 120);
      const wide = brightCount(f.wide!, level);
      const tight = brightCount(f.tight!, level);
      expect(brightCount(f.lambert!, level)).toBe(0);
      expect(tight).toBeGreaterThan(20);
      expect(wide).toBeGreaterThan(tight * 3);
      // The specular colour tints the highlight.
      const tinted = mean(f.tinted!, ...centre);
      expect(tinted[0]).toBeGreaterThan(tinted[1] + 60);
      expect(tinted[0]).toBeGreaterThan(tinted[2] + 60);
    });

    test(`Lambert shades with the light direction, basic stays flat, emissive map adds light`, async ({ page }) => {
      const f = await run(page, server.origin, "lambert", backend);
      // Light from +x: the right side is bright, the left side dark.
      expect(luma(mean(f.lambert!, 92, 64))).toBeGreaterThan(luma(mean(f.lambert!, 36, 64)) + 80);
      expect(Math.abs(luma(mean(f.basic!, 92, 64)) - luma(mean(f.basic!, 36, 64)))).toBeLessThan(3);
      expect(luma(mean(f.basic!, 64, 64))).toBeGreaterThan(245);
      expect(luma(mean(f.emissive!, ...LEFT))).toBeGreaterThan(245);
      expect(luma(mean(f.emissive!, ...RIGHT))).toBeLessThan(10);
    });

    test(`normal map tilts the shading normal, scaled by normalScale`, async ({ page }) => {
      const f = await run(page, server.origin, "normalMap", backend);
      const flat = luma(mean(f.flat!, 64, 64));
      const tilted = luma(mean(f.tilted!, 64, 64));
      const zero = luma(mean(f.zero!, 64, 64));
      expect(flat).toBeGreaterThan(100);
      expect(tilted).toBeLessThan(flat - 15);
      expect(Math.abs(zero - flat)).toBeLessThan(3);
    });

    test(`normalMapType object reads object-space normals, independent of the UV direction`, async ({ page }) => {
      const f = await run(page, server.origin, "objectNormal", backend);
      const flat = luma(mean(f.flat!, 64, 64));
      const object = luma(mean(f.object!, 64, 64));
      const tangent = luma(mean(f.tangent!, 64, 64));
      // Light from +x: the flat quad is dim, the object-space normal leans toward the light, the mirrored tangent one away.
      expect(object).toBeGreaterThan(flat + 40);
      expect(tangent).toBeLessThan(flat - 20);
    });

    test(`environment map refraction bends the view ray through the surface by refractionRatio`, async ({ page }) => {
      const f = await run(page, server.origin, "refraction", backend);
      // 24 px above the sphere's centre. Environment channels: green = above the horizon, red = below, blue = camera side.
      const upper = [64, 40] as const;
      const reflection = mean(f.reflection!, ...upper);
      const straight = mean(f.straight!, ...upper);
      const bent = mean(f.bent!, ...upper);
      // Reflection: up and back toward the camera.
      expect(reflection[1]).toBeGreaterThan(245); expect(reflection[2]).toBeGreaterThan(245); expect(reflection[0]).toBeLessThan(10);
      // Refraction at 0.98: nearly the view ray, still upward, now away from the camera.
      expect(straight[1]).toBeGreaterThan(245); expect(straight[2]).toBeLessThan(10); expect(straight[0]).toBeLessThan(10);
      // Refraction at 0.5: bent below the horizon.
      expect(bent[0]).toBeGreaterThan(245); expect(bent[1]).toBeLessThan(10); expect(bent[2]).toBeLessThan(10);
    });

    test(`instanced nodes draw every instance of a classic material`, async ({ page }) => {
      const f = await run(page, server.origin, "instanced", backend);
      const left = mean(f.basic!, 40, 64);
      const right = mean(f.basic!, 88, 64);
      const gap = mean(f.basic!, 64, 64);
      expect(left[0]).toBeGreaterThan(245); expect(left[1]).toBeLessThan(10);
      expect(right[0]).toBeGreaterThan(245); expect(right[1]).toBeLessThan(10);
      expect(luma(gap)).toBeLessThan(10);
      expect(luma(mean(f.lambert!, 40, 64))).toBeGreaterThan(100);
      expect(luma(mean(f.lambert!, 88, 64))).toBeGreaterThan(100);
      expect(luma(mean(f.lambert!, 64, 64))).toBeLessThan(10);
    });

    test(`bump map tilts the shading normal where the height changes, scaled by bumpScale`, async ({ page }) => {
      const f = await run(page, server.origin, "bumpMap", backend);
      const flat = luma(mean(f.flat!, 64, 64));
      expect(flat).toBeGreaterThan(100);
      // Middle of the ramp: the normal tilts away from the light.
      expect(luma(mean(f.bumped!, 64, 64))).toBeLessThan(flat - 15);
      // Left edge (u below 0.25): the height is constant, the shading is unchanged.
      expect(Math.abs(luma(mean(f.bumped!, 20, 64)) - luma(mean(f.flat!, 20, 64)))).toBeLessThan(4);
      expect(Math.abs(luma(mean(f.zero!, 64, 64)) - flat)).toBeLessThan(3);
    });

    test(`toon shading is banded and follows the gradient map`, async ({ page }) => {
      const f = await run(page, server.origin, "toon", backend);
      // Four grey texels read with nearest filtering give at most four flat tones across the sphere.
      const banded = tonesOnRow(f.banded!, 64, 30, 98);
      expect(banded.length).toBeGreaterThanOrEqual(3);
      expect(banded.length).toBeLessThanOrEqual(8);
      // The same texture read with linear filtering is a smooth ramp: many more tones.
      const smooth = tonesOnRow(f.smooth!, 64, 30, 98);
      expect(smooth.length).toBeGreaterThan(banded.length * 2);
      // A red/blue gradient recolours the bands: red facing away from the light (left), blue facing it (right).
      const away = mean(f.twoTone!, 34, 64);
      const toward = mean(f.twoTone!, 94, 64);
      expect(away[0]).toBeGreaterThan(away[2] + 100);
      expect(toward[2]).toBeGreaterThan(toward[0] + 100);
      // `steps: 2` without a gradient map gives two tones.
      const steps = tonesOnRow(f.steps!, 64, 30, 98);
      expect(steps.length).toBeGreaterThanOrEqual(2);
      expect(steps.length).toBeLessThanOrEqual(5);
    });

    test(`environment map combines with the surface colour by combine mode`, async ({ page }) => {
      const f = await run(page, server.origin, "envMap", backend);
      const centre = [64, 64] as const;
      const mix = mean(f.mix!, ...centre);
      const multiply = mean(f.multiply!, ...centre);
      const add = mean(f.add!, ...centre);
      const halfMix = mean(f.halfMix!, ...centre);
      // mix at reflectivity 1: the environment (green) replaces the red surface.
      expect(mix[0]).toBeLessThan(10); expect(mix[1]).toBeGreaterThan(245);
      // multiply: red times green is black.
      expect(luma(multiply)).toBeLessThan(10);
      // add: red plus green.
      expect(add[0]).toBeGreaterThan(245); expect(add[1]).toBeGreaterThan(245); expect(add[2]).toBeLessThan(10);
      // mix at reflectivity 0.5: both present.
      expect(halfMix[0]).toBeGreaterThan(150); expect(halfMix[1]).toBeGreaterThan(150); expect(halfMix[2]).toBeLessThan(10);
    });

    test(`point, spot, ambient and hemisphere lights reach the lit classic models`, async ({ page }) => {
      const f = await run(page, server.origin, "lightTypes", backend);
      expect(luma(mean(f.behind!, 64, 64))).toBeLessThan(10);
      // Point light near the left edge: bright there, falling off to the right.
      expect(luma(mean(f.point!, 24, 64))).toBeGreaterThan(60);
      expect(luma(mean(f.point!, 24, 64))).toBeGreaterThan(luma(mean(f.point!, 104, 64)) + 40);
      // Spot cone of about 25 px radius around the centre.
      expect(luma(mean(f.spot!, 64, 64))).toBeGreaterThan(60);
      expect(luma(mean(f.spot!, 20, 64))).toBeLessThan(10);
      // Ambient light is flat.
      expect(luma(mean(f.ambient!, 64, 64))).toBeGreaterThan(40);
      expect(Math.abs(luma(mean(f.ambient!, 24, 64)) - luma(mean(f.ambient!, 104, 64)))).toBeLessThan(3);
      // Hemisphere: sky colour on top, ground colour underneath.
      const top = mean(f.hemisphere!, 64, 30);
      const bottom = mean(f.hemisphere!, 64, 98);
      expect(top[2]).toBeGreaterThan(top[0] + 30);
      expect(bottom[0]).toBeGreaterThan(bottom[2] + 30);
    });

    test(`scene fog covers the classic materials unless the material opts out`, async ({ page }) => {
      const f = await run(page, server.origin, "fog", backend);
      const centre = [64, 64] as const;
      expect(luma(mean(f.clear!, ...centre))).toBeGreaterThan(245);
      // Red fog over white: green and blue drop, red stays.
      for (const name of ["fogged", "litFogged"] as const) {
        const fogged = mean(f[name]!, ...centre);
        expect(fogged[0], name).toBeGreaterThan(fogged[1] + 40);
        expect(fogged[0], name).toBeGreaterThan(fogged[2] + 40);
      }
      const optOut = mean(f.optOut!, ...centre);
      expect(Math.abs(optOut[0] - optOut[1])).toBeLessThan(4);
      expect(luma(optOut)).toBeGreaterThan(245);
    });

    test(`a Lambert surface receives the key light's shadow and a Lambert mesh casts it`, async ({ page }) => {
      const f = await run(page, server.origin, "shadow", backend);
      // Darkest floor pixel under the box against the same pixel without shadows, and a floor pixel away from the box.
      let drop = 0;
      let dropped = 0;
      for (let y = 40; y < 120; y += 1) for (let x = 20; x < 108; x += 1) {
        const delta = luma(px(f.unshadowed!, x, y)) - luma(px(f.shadowed!, x, y));
        if (delta > 40) dropped += 1;
        drop = Math.max(drop, delta);
      }
      expect(drop).toBeGreaterThan(60);
      expect(dropped).toBeGreaterThan(60);
      // The shadow is local: most of the frame is unchanged.
      expect(dropped).toBeLessThan(SIZE * SIZE * 0.3);
      const edge = [14, 100] as const;
      expect(Math.abs(luma(mean(f.shadowed!, ...edge)) - luma(mean(f.unshadowed!, ...edge)))).toBeLessThan(6);
      expect(luma(mean(f.unshadowed!, ...edge))).toBeGreaterThan(60);
    });

    test(`a displaced mesh casts its shadow from the displaced shape`, async ({ page }) => {
      const f = await run(page, server.origin, "displacedShadow", backend);
      /** Centroid and size of the pixels the shadow darkens. */
      const shadow = (name: string): { x: number; y: number; count: number } => {
        let sumX = 0; let sumY = 0; let count = 0;
        for (let y = 0; y < SIZE; y += 1) for (let x = 0; x < SIZE; x += 1) {
          if (luma(px(f[`${name}Unshadowed`]!, x, y)) - luma(px(f[name]!, x, y)) > 40) { sumX += x; sumY += y; count += 1; }
        }
        return { x: count ? sumX / count : -1, y: count ? sumY / count : -1, count };
      };
      const base = shadow("base");
      const displaced = shadow("displaced");
      const moved = shadow("moved");
      expect(base.count).toBeGreaterThan(40);
      expect(displaced.count).toBeGreaterThan(40);
      // The shadow moved with the displacement...
      expect(displaced.x).toBeGreaterThan(base.x + 3);
      // ...to where the same mesh casts it when it is placed there without displacement.
      expect(Math.abs(displaced.x - moved.x)).toBeLessThan(2);
      expect(Math.abs(displaced.y - moved.y)).toBeLessThan(2);
      expect(Math.abs(displaced.count - moved.count)).toBeLessThan(moved.count * 0.15);
    });

    test(`shader hook changes the output colour, follows a runtime uniform, and moves vertices`, async ({ page }) => {
      const f = await run(page, server.origin, "shaderHook", backend);
      const centre = [64, 64] as const;
      expect(luma(mean(f.plain!, ...centre))).toBeGreaterThan(245);
      const recoloured = mean(f.plainAfter!, ...centre);
      expect(recoloured[0]).toBeLessThan(10); expect(recoloured[1]).toBeGreaterThan(245); expect(recoloured[2]).toBeLessThan(10);
      const tint = mean(f.tint!, ...centre);
      expect(tint[0]).toBeGreaterThan(245); expect(tint[1]).toBeLessThan(10); expect(tint[2]).toBeLessThan(10);
      const after = mean(f.tintAfter!, ...centre);
      expect(after[0]).toBeLessThan(10); expect(after[1]).toBeLessThan(10); expect(after[2]).toBeGreaterThan(245);
      // The vertex chunk moved the quad right by 0.9 units (about 37 px): its left strip is now background.
      expect(luma(mean(f.plain!, 24, 64))).toBeGreaterThan(245);
      expect(luma(mean(f.shift!, 24, 64))).toBeLessThan(10);
      expect(luma(mean(f.shift!, 120, 64))).toBeGreaterThan(245);
      // A replaced lighting chunk wins over the built-in Lambert term.
      const replaced = mean(f.replaced!, ...centre);
      expect(replaced[0]).toBeLessThan(10); expect(replaced[1]).toBeGreaterThan(245); expect(replaced[2]).toBeLessThan(10);
    });
  }
  });
}
