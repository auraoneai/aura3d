/**
 * three.js r187 parity (s11): `texture.contain / cover / fill`, `texture.byteLength`, half-float and sRGB conversion,
 * `texture.toDataURL` (three's TextureUtils, DataUtils and ImageUtils), and the stand-alone availability checks
 * (three's capabilities/WebGL.js and WebGPU.js).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { texture } from "../../../packages/engine/src/public/index";
import {
  WEBGL2_ERROR_TEXT, WEBGPU_ERROR_TEXT, getWebGL2ErrorMessage, getWebGPUErrorMessage, isWebGL2Available, isWebGPUAvailable, requestWebGPUAvailability
} from "../../../packages/engine/src/public/renderer";

const image = (width: number, height: number) => texture.data({ width, height, data: new Uint8Array(width * height * 4) });
/** Where a surface UV lands in the image: the transform the handle's repeat and offset describe. */
const sample = (handle: { repeat: readonly [number, number]; offset: readonly [number, number] }, u: number, v: number): [number, number] =>
  [handle.offset[0] + handle.repeat[0] * u, handle.offset[1] + handle.repeat[1] * v];

afterEach(() => { vi.unstubAllGlobals(); });

describe("texture.contain / cover / fill", () => {
  it("contain shows the whole image, centred, with bars on the short side", () => {
    // A 2:1 image on a square surface: full width, half the height, bars above and below.
    const wide = texture.contain(image(200, 100), 1);
    expect(wide.repeat).toEqual([1, 2]);
    expect(wide.offset).toEqual([0, -0.5]);
    expect(sample(wide, 0, 0.25)).toEqual([0, 0]);     // image bottom-left sits a quarter of the way up
    expect(sample(wide, 1, 0.75)).toEqual([1, 1]);     // image top-right sits three quarters of the way up
    expect(sample(wide, 0.5, 0.5)).toEqual([0.5, 0.5]); // centred
    expect(sample(wide, 0.5, 0)[1]).toBeLessThan(0);   // the bar samples outside the image
    // A 1:2 image on a square surface: bars left and right.
    const tall = texture.contain(image(100, 200), 1);
    expect(tall.repeat).toEqual([2, 1]);
    expect(tall.offset).toEqual([-0.5, 0]);
    // Same aspect: the identity.
    expect([texture.contain(image(160, 90), 16 / 9).repeat, texture.contain(image(160, 90), 16 / 9).offset]).toEqual([[1, 1], [0, 0]]);
  });

  it("cover fills the surface and crops the long side, centred", () => {
    // A 2:1 image on a square surface: the middle half of its width is shown.
    const wide = texture.cover(image(200, 100), 1);
    expect(wide.repeat).toEqual([0.5, 1]);
    expect(wide.offset).toEqual([0.25, 0]);
    expect(sample(wide, 0, 0)).toEqual([0.25, 0]);
    expect(sample(wide, 1, 1)).toEqual([0.75, 1]);
    // Every surface UV stays inside the image: nothing but image is visible.
    for (const [u, v] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) for (const value of sample(wide, u, v)) { expect(value).toBeGreaterThanOrEqual(0); expect(value).toBeLessThanOrEqual(1); }
    const tall = texture.cover(image(100, 200), 1);
    expect(tall.repeat).toEqual([1, 0.5]);
    expect(tall.offset).toEqual([0, 0.25]);
    // A square image on a 2:1 surface crops top and bottom.
    const square = texture.cover(image(64, 64), 2);
    expect(square.repeat).toEqual([1, 0.5]);
    expect(square.offset).toEqual([0, 0.25]);
  });

  it("fill resets to the identity, and all three clear rotation and centre and return the handle", () => {
    const handle = image(200, 100);
    handle.rotation = 1;
    handle.center = [0.5, 0.5];
    expect(texture.cover(handle, 1)).toBe(handle);
    expect([handle.rotation, handle.center]).toEqual([0, [0, 0]]);
    texture.fill(handle);
    expect([handle.repeat, handle.offset, handle.rotation, handle.center]).toEqual([[1, 1], [0, 0], 0, [0, 0]]);
    expect(() => texture.contain(handle, 0)).toThrow(/positive surface aspect/);
    expect(() => texture.cover(handle, Number.NaN)).toThrow(/positive surface aspect/);
  });
});

describe("texture.byteLength", () => {
  it("counts bytes per texel for uncompressed formats and whole blocks for compressed ones", () => {
    expect(texture.byteLength(256, 256, "rgba8")).toBe(262144);
    expect(texture.byteLength(256, 256, "rgba16f")).toBe(524288);
    expect(texture.byteLength(256, 256, "rgba32f")).toBe(1048576);
    expect(texture.byteLength(3, 2, "r8")).toBe(6);
    expect(texture.byteLength(3, 2, "rg16f")).toBe(24);
    expect(texture.byteLength(4, 4, "r11f_g11f_b10f")).toBe(64);
    expect(texture.byteLength(64, 64, "r8", 32)).toBe(131072);
    // Compressed: 4 x 4 blocks, rounded up.
    expect(texture.byteLength(256, 256, "bc1-rgb-unorm")).toBe(32768);
    expect(texture.byteLength(255, 255, "bc7-rgba-unorm")).toBe(65536);
    expect(texture.byteLength(5, 5, "astc-4x4-rgba-unorm", 2)).toBe(128);
    expect(() => texture.byteLength(0, 4, "rgba8")).toThrow(/positive integer/);
    expect(() => texture.byteLength(4, 4, "nope" as never)).toThrow(/does not know the format/);
  });
});

describe("half-float and sRGB conversion", () => {
  it("round-trips half floats, so an rgba16f data texture can be built without a hand-written encoder", () => {
    expect(texture.toHalfFloat(1)).toBe(0x3c00);
    expect(texture.fromHalfFloat(texture.toHalfFloat(4.5))).toBe(4.5);
    const data = new Uint16Array([4.5, 0.25, 0, 1].map(texture.toHalfFloat));
    const hdr = texture.data({ width: 1, height: 1, format: "rgba16f", data });
    expect(Array.from(hdr.texture.getMipLevel(0)!.data, texture.fromHalfFloat)).toEqual([4.5, 0.25, 0, 1]);
  });

  it("converts 8-bit and float RGBA pixels between sRGB and linear, leaving alpha and the input alone", () => {
    const srgb = { width: 2, height: 1, data: new Uint8Array([188, 128, 0, 200, 255, 0, 64, 7]) };
    const linear = texture.srgbToLinear(srgb);
    expect(linear.data).toBeInstanceOf(Uint8Array);
    expect(Array.from(linear.data)).toEqual([128, 55, 0, 200, 255, 0, 13, 7]);
    expect(Array.from(srgb.data)).toEqual([188, 128, 0, 200, 255, 0, 64, 7]);
    expect([linear.width, linear.height]).toEqual([2, 1]);
    // Back again, within one step of rounding.
    Array.from(texture.linearToSrgb(linear).data).forEach((value, index) => expect(Math.abs(value - srgb.data[index]!)).toBeLessThanOrEqual(3));

    const floats = texture.linearToSrgb({ width: 1, height: 1, data: new Float32Array([0.5, 0.2, 0, 0.3]) });
    expect(floats.data).toBeInstanceOf(Float32Array);
    expect(floats.data[0]).toBeCloseTo(0.7354, 3);
    expect(floats.data[1]).toBeCloseTo(0.4845, 3);
    expect([floats.data[2], floats.data[3]]).toEqual([0, expect.closeTo(0.3, 6)]);
    expect(texture.srgbToLinear(floats).data[0]).toBeCloseTo(0.5, 5);
    expect(texture.srgbToLinear({ width: 1, height: 1, data: new Uint8ClampedArray([188, 0, 0, 255]) }).data).toBeInstanceOf(Uint8ClampedArray);
    expect(() => texture.srgbToLinear({ width: 2, height: 2, data: new Uint8Array(4) })).toThrow(/width \* height RGBA/);
  });
});

describe("texture.srgbToLinear / linearToSrgb on an image or canvas", () => {
  it("draws the image into a new canvas and converts its colour channels there", () => {
    const stored: number[][] = [];
    const drawn: unknown[] = [];
    vi.stubGlobal("document", {
      createElement: () => ({
        width: 0, height: 0,
        getContext: () => ({
          drawImage: (...args: unknown[]) => { drawn.push(args); },
          getImageData: (_x: number, _y: number, width: number, height: number) => ({ width, height, data: new Uint8ClampedArray([188, 128, 0, 200, 255, 0, 64, 7]) }),
          putImageData: (image: { data: Uint8ClampedArray }) => { stored.push(Array.from(image.data)); }
        })
      })
    });
    const source = { naturalWidth: 2, naturalHeight: 1 } as unknown as HTMLImageElement;
    const linear = texture.srgbToLinear(source);
    expect([linear.width, linear.height]).toEqual([2, 1]);
    expect(drawn).toEqual([[source, 0, 0, 2, 1]]);
    // The same values the pixel-data form gives, alpha untouched.
    expect(stored).toEqual([[128, 55, 0, 200, 255, 0, 13, 7]]);
    texture.linearToSrgb(source);
    expect(stored[1]!.slice(0, 3)).toEqual([223, 188, 0]);
    expect(() => texture.srgbToLinear({ naturalWidth: 0, naturalHeight: 0 } as unknown as HTMLImageElement)).toThrow(/positive size/);
  });

  it("says a DOM is needed for the image form when there is none", () => {
    expect(() => texture.srgbToLinear({ naturalWidth: 2, naturalHeight: 1 } as unknown as HTMLImageElement)).toThrow(/needs a DOM/);
  });
});

describe("texture.toDataURL", () => {
  function stubDocument() {
    const drawn: unknown[] = [];
    const put: number[][] = [];
    vi.stubGlobal("document", {
      createElement: () => {
        const canvas = {
          width: 0, height: 0,
          getContext: () => ({
            createImageData: (width: number, height: number) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }),
            putImageData: (imageData: { data: Uint8ClampedArray }) => { put.push(Array.from(imageData.data)); },
            drawImage: (...args: unknown[]) => { drawn.push(args); }
          }),
          toDataURL(type?: string, quality?: number) { return `data:${type};size=${this.width}x${this.height};q=${quality}`; }
        };
        return canvas;
      }
    });
    return { drawn, put };
  }

  it("encodes a canvas directly, pixel data through a canvas, and an image by drawing it", () => {
    const { drawn, put } = stubDocument();
    expect(texture.toDataURL({ toDataURL: (type?: string) => `direct:${type}` } as unknown as HTMLCanvasElement)).toBe("direct:image/png");
    const pixels = { width: 2, height: 1, data: new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 255, 255]) };
    expect(texture.toDataURL(pixels)).toBe("data:image/png;size=2x1;q=undefined");
    expect(put).toEqual([[255, 0, 0, 255, 0, 0, 255, 255]]);
    const element = { naturalWidth: 8, naturalHeight: 4 } as unknown as HTMLImageElement;
    expect(texture.toDataURL(element, "image/jpeg", 0.8)).toBe("data:image/jpeg;size=8x4;q=0.8");
    expect(drawn).toEqual([[element, 0, 0, 8, 4]]);
    expect(() => texture.toDataURL({ naturalWidth: 0, naturalHeight: 0 } as unknown as HTMLImageElement)).toThrow(/positive size/);
    expect(() => texture.toDataURL({ width: 2, height: 2, data: new Uint8Array(4) })).toThrow(/8-bit RGBA/);
  });

  it("says a DOM is needed when there is none", () => {
    expect(() => texture.toDataURL({ width: 1, height: 1, data: new Uint8Array(4) })).toThrow(/needs a DOM/);
  });
});

describe("availability checks", () => {
  it("reports WebGL 2 from a scratch canvas, releases the context, and is false without a DOM", () => {
    expect(isWebGL2Available()).toBe(false); // no document, no OffscreenCanvas in this environment
    const requested: unknown[] = [];
    let released = 0;
    const context = { getExtension: (name: string) => (name === "WEBGL_lose_context" ? { loseContext: () => { released += 1; } } : null) };
    vi.stubGlobal("document", { createElement: () => ({ getContext: (kind: string, attributes: unknown) => { requested.push([kind, attributes]); return kind === "webgl2" ? context : null; } }) });
    expect(isWebGL2Available()).toBe(true);
    expect(requested).toEqual([["webgl2", { stencil: true }]]);
    expect(released).toBe(1);
    vi.stubGlobal("document", { createElement: () => ({ getContext: () => null }) });
    expect(isWebGL2Available()).toBe(false);
    vi.stubGlobal("document", { createElement: () => ({ getContext: () => { throw new Error("blocked"); } }) });
    expect(isWebGL2Available()).toBe(false);
  });

  it("reports WebGPU from navigator.gpu, and asks for an adapter when a definite answer is needed", async () => {
    vi.stubGlobal("navigator", {});
    expect(isWebGPUAvailable()).toBe(false);
    expect(await requestWebGPUAvailability()).toBe(false);
    vi.stubGlobal("navigator", { gpu: { requestAdapter: async () => null } });
    expect(isWebGPUAvailable()).toBe(true);
    expect(await requestWebGPUAvailability()).toBe(false); // the API exists, the device has no adapter
    vi.stubGlobal("navigator", { gpu: { requestAdapter: async () => ({}) } });
    expect(await requestWebGPUAvailability()).toBe(true);
    vi.stubGlobal("navigator", { gpu: { requestAdapter: async () => { throw new Error("denied"); } } });
    expect(await requestWebGPUAvailability()).toBe(false);
  });

  it("builds a message element with an explanation and a link", () => {
    const make = (tag: string) => {
      const children: unknown[] = [];
      return { tag, id: "", href: "", textContent: "", style: {} as Record<string, string>, attributes: {} as Record<string, string>, children,
        setAttribute(name: string, value: string) { this.attributes[name] = value; }, append(...nodes: unknown[]) { children.push(...nodes); } };
    };
    vi.stubGlobal("document", { createElement: make, createTextNode: (text: string) => ({ text }) });
    const webgl = getWebGL2ErrorMessage() as unknown as ReturnType<typeof make>;
    expect([webgl.tag, webgl.id, webgl.attributes.role]).toEqual(["div", "aura3d-webgl2-message", "alert"]);
    expect((webgl.children[0] as { text: string }).text).toBe(`${WEBGL2_ERROR_TEXT} `);
    expect(webgl.children[1]).toMatchObject({ tag: "a", href: "https://get.webgl.org/webgl2/", textContent: "How to enable WebGL 2" });
    const webgpu = getWebGPUErrorMessage() as unknown as ReturnType<typeof make>;
    expect(webgpu.id).toBe("aura3d-webgpu-message");
    expect((webgpu.children[0] as { text: string }).text).toBe(`${WEBGPU_ERROR_TEXT} `);
    expect((webgpu.children[1] as { href: string }).href).toContain("WebGPU_API");
    expect(WEBGL2_ERROR_TEXT).toContain("WebGL 2");
    expect(WEBGPU_ERROR_TEXT).toContain("WebGPU");
  });

  it("says a DOM is needed for a message element when there is none", () => {
    expect(() => getWebGL2ErrorMessage()).toThrow(/needs a DOM/);
  });
});
