import { afterEach, describe, expect, test, vi } from "vitest";
import { createAuraApp, defineAuraAssets, environments, scene, texture, type AuraEnvironmentNode } from "../../../packages/engine/src";
import { auraTextureRefTexture } from "../../../packages/engine/src/agent-api/nodes/texture";
import { decodeHdrTextureData, hdrFloatToHalf } from "../../../packages/engine/src/agent-api/loadHdrTexture";
import { decodeRadianceHDR } from "../../../packages/assets/src/loaders/HDRLoader";
import { decodeProductionEnvironmentImage } from "../../../packages/engine/src/agent-api/compiler/primitives";
import { registerAppAssetEventHandlers } from "../../../packages/engine/src/agent-api/assetEvents";

/** IEEE 754 binary16 to a number, written independently of the encoder under test. */
function halfToFloat(half: number): number {
  const exponent = (half >> 10) & 0x1f;
  const mantissa = half & 0x3ff;
  if (exponent === 0) return mantissa * 2 ** -24;
  return (1 + mantissa / 1024) * 2 ** (exponent - 15);
}

/** RGBE of a linear colour, by the Radiance definition: value = mantissa * 2^(e - 136). */
function rgbe(r: number, g: number, b: number): [number, number, number, number] {
  const peak = Math.max(r, g, b);
  if (peak <= 0) return [0, 0, 0, 0];
  const exponent = Math.ceil(Math.log2(peak) + 1e-12);
  const scale = 256 / 2 ** exponent;
  return [Math.min(255, Math.floor(r * scale)), Math.min(255, Math.floor(g * scale)), Math.min(255, Math.floor(b * scale)), exponent + 128];
}

/** A flat (not run-length encoded) Radiance file. Rows are given top row first, as the file stores them. */
function radianceFile(width: number, rows: readonly (readonly [number, number, number])[][], axes = ["-Y", "+X"], exposure?: number): Uint8Array {
  const header = new TextEncoder().encode(`#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n${exposure === undefined ? "" : `EXPOSURE=${exposure}\n`}\n${axes[0]} ${rows.length} ${axes[1]} ${width}\n`);
  const pixels = new Uint8Array(width * rows.length * 4);
  rows.flat().forEach((pixel, index) => pixels.set(rgbe(pixel[0], pixel[1], pixel[2]), index * 4));
  const file = new Uint8Array(header.length + pixels.length);
  file.set(header);
  file.set(pixels, header.length);
  return file;
}

const TOP_ROW: [number, number, number][] = [[1, 0.5, 0.25], [4, 2, 1]];
const BOTTOM_ROW: [number, number, number][] = [[0, 0, 0], [0.125, 0.125, 0.125]];
const FILE = radianceFile(2, [TOP_ROW, BOTTOM_ROW]);

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function serve(bytes: Uint8Array | undefined): string[] {
  const requested: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    requested.push(String(input));
    return bytes ? new Response(new Blob([bytes.slice()]), { status: 200 }) : new Response("not found", { status: 404 });
  }) as typeof fetch;
  return requested;
}

describe("half-float encoding", () => {
  test("encodes exact values, clamps the range and rounds to nearest", () => {
    expect(hdrFloatToHalf(0)).toBe(0);
    expect(hdrFloatToHalf(1)).toBe(0x3c00);
    expect(hdrFloatToHalf(0.5)).toBe(0x3800);
    expect(hdrFloatToHalf(2)).toBe(0x4000);
    expect(hdrFloatToHalf(-3)).toBe(0);
    expect(hdrFloatToHalf(Number.NaN)).toBe(0);
    expect(hdrFloatToHalf(1e9)).toBe(0x7bff);
    for (const value of [0.001, 0.1, 0.3333, 0.75, 1.5, 3.14159, 100, 1000, 60000, 1e-6]) {
      const decoded = halfToFloat(hdrFloatToHalf(value));
      expect(Math.abs(decoded - value) / value).toBeLessThan(value < 1e-4 ? 0.05 : 0.0006);
    }
  });
});

describe("Radiance .hdr decode to a texture", () => {
  test("decodes linear values above 1 and stores the bottom row first", () => {
    const decoded = decodeHdrTextureData(FILE);

    expect(decoded.width).toBe(2);
    expect(decoded.height).toBe(2);
    expect(decoded.data).toBeInstanceOf(Uint16Array);
    expect(decoded.data).toHaveLength(16);
    const pixel = (index: number) => Array.from(decoded.data.subarray(index * 4, index * 4 + 4), halfToFloat);
    // Texture row 0 is the file's last row.
    expect(pixel(0)).toEqual([0, 0, 0, 1]);
    expect(pixel(1)).toEqual([0.125, 0.125, 0.125, 1]);
    expect(pixel(2)).toEqual([1, 0.5, 0.25, 1]);
    expect(pixel(3)).toEqual([4, 2, 1, 1]);
  });

  test("rejects bytes that are not a Radiance file", () => {
    expect(() => decodeHdrTextureData(new TextEncoder().encode("<!doctype html><html></html>"))).toThrow(/Radiance|RGBE/);
  });
});

describe("texture.load of a .hdr URL", () => {
  test("returns a linear rgba16f data texture with no mipmaps", async () => {
    const requested = serve(FILE);

    const handle = await texture.load("/hdri/tiny.hdr?rev=2");

    expect(requested).toEqual(["/hdri/tiny.hdr?rev=2"]);
    const backing = auraTextureRefTexture(handle)!;
    expect(backing.format).toBe("rgba16f");
    expect(backing.width).toBe(2);
    expect(backing.height).toBe(2);
    expect(backing.colorSpace).toBe("linear");
    expect(backing.generateMipmaps).toBe(false);
    expect(backing.flipY).toBe(false);
    const data = backing.data as Uint16Array;
    expect(Array.from(data.subarray(12, 16), halfToFloat)).toEqual([4, 2, 1, 1]);
    handle.dispose();
  });

  test("rejects when the URL does not serve a Radiance file", async () => {
    serve(undefined);
    await expect(texture.load("/hdri/missing.hdr")).rejects.toThrow();
    serve(new TextEncoder().encode("<!doctype html>"));
    await expect(texture.load("/hdri/spa-fallback.hdr")).rejects.toThrow(/Radiance|RGBE/);
  });

  test.each([["-Y", "+X"], ["-Y", "-X"], ["+Y", "+X"], ["+Y", "-X"]])("R187-597 shares exposure and orientation for %s %s", async (y, x) => {
    const top = x === "+X" ? TOP_ROW : [...TOP_ROW].reverse();
    const bottom = x === "+X" ? BOTTOM_ROW : [...BOTTOM_ROW].reverse();
    const bytes = radianceFile(2, y === "-Y" ? [top, bottom] : [bottom, top], [y, x], 1.5);
    serve(bytes);
    const hdr = await decodeProductionEnvironmentImage(Uint8Array.from(bytes).buffer, "hdr");
    const topDown = [1.5, .75, .375, 1, 6, 3, 1.5, 1, 0, 0, 0, 1, .1875, .1875, .1875, 1];
    expect([...hdr.data]).toEqual(topDown);
    expect([...decodeRadianceHDR(bytes).data]).toEqual(topDown.filter((_, i) => i % 4 !== 3));
    const bottomUp = [...topDown.slice(8), ...topDown.slice(0, 8)];
    for (const hdrPrecision of ["half", "float"] as const) {
      const textureRef = await texture.load("/hdri/oriented.hdr", { hdrPrecision });
      try {
        const backing = auraTextureRefTexture(textureRef)!;
        expect(backing.format).toBe(hdrPrecision === "half" ? "rgba16f" : "rgba32f");
        expect(Array.from(backing.data as Uint16Array | Float32Array, hdrPrecision === "half" ? halfToFloat : n => n)).toEqual(bottomUp);
      } finally {
        textureRef.dispose();
      }
    }
  });
});

describe("texture.loadHdrCube", () => {
  const urls = ["px", "nx", "py", "ny", "pz", "nz"].map(face => `/sky/${face}.hdr`);
  const solid = (r: number): Uint8Array => radianceFile(1, [[[r, 0.5, 0.25]]]);

  test("preserves six distinct overbright half-float faces in axis order", async () => {
    globalThis.fetch = vi.fn(async input => new Response(new Blob([solid(2 + urls.indexOf(String(input))).slice()])));
    const handle = await texture.loadHdrCube(urls);
    try {
      const backing = auraTextureRefTexture(handle)!;
      expect(backing).toMatchObject({ dimension: "cube", format: "rgba16f", colorSpace: "linear", width: 1, height: 1 });
      expect(backing.cubeFaces.map(({ face }) => face)).toEqual(["px", "nx", "py", "ny", "pz", "nz"]);
      expect(backing.cubeFaces.map(({ mipLevels }) => Array.from(mipLevels[0]!.data as Uint16Array, halfToFloat)))
        .toEqual([2, 3, 4, 5, 6, 7].map(r => [r, 0.5, 0.25, 1]));
    } finally { handle.dispose(); }
  });

  test("rejects invalid face counts before fetching and reports a mismatched face once", async () => {
    const fetch = vi.fn(async (input: RequestInfo | URL) => new Response(new Blob([(String(input) === urls[3] ? FILE : solid(2)).slice()])));
    globalThis.fetch = fetch;
    await expect(texture.loadHdrCube(urls.slice(1))).rejects.toThrow(/six face URLs/);
    expect(fetch).not.toHaveBeenCalled();
    const errors: (string | undefined)[] = [];
    const unregister = registerAppAssetEventHandlers({ onAssetError: event => errors.push(event.url) });
    try {
      await expect(texture.loadHdrCube(urls)).rejects.toThrow(/identical dimensions/);
      expect(errors).toEqual([urls[3]]);
      expect(fetch).toHaveBeenCalledTimes(6);
    } finally { unregister(); }
  });

  test("prefilters a loaded Radiance cube without losing its face order or HDR range", async () => {
    globalThis.fetch = vi.fn(async input => new Response(new Blob([solid(2 + urls.indexOf(String(input))).slice()])));
    const handle = await texture.loadHdrCube(urls);
    const generator = environments.pmrem({ faceSize: 64, samples: 16 });
    try {
      const probe = generator.fromCubemap(handle);
      try {
        expect(probe.source).toBe("cube");
        expect(probe.texture).toMatchObject({ dimension: "cube", format: "rgba16f", mipLevelCount: 3 });
        expect(probe.readMip(0).faces.map(face => Array.from(face.subarray(0, 4)))).toEqual(
          [2, 3, 4, 5, 6, 7].map(r => [r, 0.5, 0.25, 1])
        );
        const rough = probe.readMip(2);
        expect(rough.roughness).toBe(1);
        expect(rough.faces[0]![0]).toBeGreaterThan(2);
      } finally { probe.dispose(); }
    } finally { generator.dispose(); handle.dispose(); }
  });
});

describe("environments.hdri", () => {
  const node = (built: { toJSON(): { nodes: readonly unknown[] } } | { build(): unknown }): AuraEnvironmentNode =>
    ("build" in built ? built.build() : built.toJSON().nodes[0]) as AuraEnvironmentNode;

  test("accepts a URL with no asset declaration and no cast", () => {
    const built = node(scene().add(environments.hdri({ url: "/hdri/studio_small_08_1k.hdr", intensity: 0.7, background: false })));

    expect(built.environment).toBe("hdri");
    expect(built.intensity).toBe(0.7);
    expect(built.texture).toMatchObject({ kind: "aura-asset-ref", type: "texture", format: "hdr", url: "/hdri/studio_small_08_1k.hdr" });
    expect(built.texture!.id).toMatch(/^hdri-[0-9a-f]{8}$/);
    expect(built.reflectionTexture).toBeUndefined();
  });

  test("reads the format from the URL, or from the option, and takes a reflection URL", () => {
    const exr = node(scene().add(environments.hdri({ url: "https://cdn.example.com/sky.exr?v=2" })));
    expect(exr.texture).toMatchObject({ format: "exr", url: "https://cdn.example.com/sky.exr?v=2" });

    const blob = node(scene().add(environments.hdri({ url: "blob:https://app.example.com/6f1c", format: "hdr", reflectionUrl: "/hdri/sharp.hdr" })));
    expect(blob.texture).toMatchObject({ format: "hdr" });
    expect(blob.reflectionTexture).toMatchObject({ kind: "aura-asset-ref", format: "hdr", url: "/hdri/sharp.hdr" });
    expect(blob.reflectionTexture!.id).not.toBe(blob.texture!.id);
  });

  test("rejects an empty URL with a named error", () => {
    expect(() => environments.hdri({ url: "" })).toThrow(/HDRI_URL_INVALID/);
  });

  test("a typed HDR texture asset still works, unchanged", () => {
    const assets = defineAuraAssets({ sky: { type: "texture", format: "hdr", url: "/aura-assets/sky.hdr", hash: `sha256-${"ab".repeat(32)}` } } as const);
    const built = node(scene().add(environments.hdri({ texture: assets.sky, background: true })));

    expect(built.texture).toBe(assets.sky);
    expect((built as { readonly background?: unknown }).background).toBe(true);
  });

  test("an app accepts the URL form and reports the environment in its scene", () => {
    const app = createAuraApp(null, { scene: scene().add(environments.hdri({ url: "/hdri/studio.hdr" })) });
    const environment = app.scene.nodes.find((entry) => entry.kind === "environment") as AuraEnvironmentNode;

    expect(environment.texture).toMatchObject({ url: "/hdri/studio.hdr", format: "hdr" });
    app.dispose();
  });
});
