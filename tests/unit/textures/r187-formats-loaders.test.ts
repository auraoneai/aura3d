import { describe, expect, it, vi } from "vitest";
import { registerAppAssetEventHandlers } from "../../../packages/engine/src/agent-api/assetEvents";
import { setTextureAssetManager, texture } from "../../../packages/engine/src/agent-api/nodes/texture";
import { textureUtilBuilders } from "../../../packages/engine/src/agent-api/textureUtils";
import { listColorTextureFormats, Sampler, Texture } from "../../../packages/rendering/src";
import { compressedLayout } from "../../../packages/rendering/src/textures/CompressedBlocks";
import type { WebGL2DeviceHost } from "../../../packages/rendering/src/webgl2/DeviceHost";
import { createFormatGlDouble } from "../rendering/parity-format-gl-double";

describe("R187-463 physical mip footprints", () => {
  // Expected columns/rows for a 19x11 base, a 9x5 mip, and a single texel.
  it.each([
    ["bc1-rgba-unorm", 8, [5, 3], [3, 2], [1, 1]],
    ["bc3-rgba-unorm", 16, [5, 3], [3, 2], [1, 1]],
    ["bc4-r-snorm", 8, [5, 3], [3, 2], [1, 1]],
    ["bc5-rg-unorm", 16, [5, 3], [3, 2], [1, 1]],
    ["bc6h-rgb-ufloat", 16, [5, 3], [3, 2], [1, 1]],
    ["bc7-rgba-unorm", 16, [5, 3], [3, 2], [1, 1]],
    ["etc2-rgb8unorm", 8, [5, 3], [3, 2], [1, 1]],
    ["etc2-rgba8unorm", 16, [5, 3], [3, 2], [1, 1]],
    ["astc-5x4-rgba-unorm", 16, [4, 3], [2, 2], [1, 1]],
    ["astc-10x6-rgba-unorm", 16, [2, 2], [1, 1], [1, 1]],
    ["pvrtc-2bpp-rgb-unorm", 8, [3, 3], [2, 2], [2, 2]],
    ["pvrtc-4bpp-rgba-unorm", 8, [5, 3], [3, 2], [2, 2]]
  ] as const)("%s accounts for each layer and complete block", (format, bytes, base, mip, tail) => {
    for (const [width, height, [columns, rows]] of [[19, 11, base], [9, 5, mip], [1, 1, tail]] as const) {
      const byteLength = columns * rows * bytes;
      expect(compressedLayout(width, height, format)).toMatchObject({ bytesPerRow: columns * bytes, rowsPerImage: rows, byteLength });
      expect(textureUtilBuilders.byteLength(width, height, format, 3)).toBe(byteLength * 3);
    }
  });
});

it("R187-466 rejects short packed and unpacked payloads at the public boundary for all 32 formats", () => {
  const entries = listColorTextureFormats();
  expect(entries).toHaveLength(32);
  for (const { format, array, elementsPerPixel } of entries) {
    const Data = {
      uint8: Uint8Array, int8: Int8Array, uint16: Uint16Array, int16: Int16Array,
      uint32: Uint32Array, int32: Int32Array, float32: Float32Array
    }[array];
    const options = { format, width: 2, height: 1, ...(format === "r8" ? { expand: false } : {}) };
    const valid = texture.data({ ...options, data: new Data(2 * elementsPerPixel) });
    try {
      expect(valid.texture.format).toBe(format);
      expect(() => texture.data({ ...options, data: new Data(2 * elementsPerPixel - 1) }), format)
        .toThrow(expect.objectContaining({ code: "unsupported-texture" }));
    } finally { valid.dispose(); }
  }
});

function recordingDevice() {
  const recording = createFormatGlDouble();
  const { host } = recording.device as unknown as { host: WebGL2DeviceHost };
  return { ...recording, host };
}

it("R187-468 submits all 27 independent nearest U/V/W combinations without sampler cache collisions", () => {
  const { host, named, device } = recordingDevice();
  const modes = ["repeat", "clamp-to-edge", "mirror-repeat"] as const;
  const glMode = { repeat: "REPEAT", "clamp-to-edge": "CLAMP_TO_EDGE", "mirror-repeat": "MIRRORED_REPEAT" };
  const handles = new Set<WebGLSampler>();
  try {
    for (const addressU of modes) for (const addressV of modes) for (const addressW of modes) {
      const sampler = new Sampler({ addressU, addressV, addressW, minFilter: "nearest", magFilter: "nearest" });
      const handle = host.samplers.getSamplerHandle(sampler, host.gl.TEXTURE_3D);
      handles.add(handle);
      const params = Object.fromEntries(named("samplerParameteri").filter(call => call.args[0] === handle)
        .map(({ args }) => [String(args[1]), args[2]]));
      expect(params).toMatchObject({
        TEXTURE_MIN_FILTER: "NEAREST", TEXTURE_MAG_FILTER: "NEAREST",
        TEXTURE_WRAP_S: glMode[addressU], TEXTURE_WRAP_T: glMode[addressV], TEXTURE_WRAP_R: glMode[addressW]
      });
    }
    expect(handles.size).toBe(27);
  } finally { device.dispose(); }
});

it("R187-469 uploads exactly one patch, retains 3840 untouched bytes and skips the next unchanged frame", () => {
  const { host, calls, named, device } = recordingDevice();
  const original = Uint8Array.from({ length: 4096 }, (_, i) => i % 251);
  const map = new Texture({ width: 64, height: 64, format: "r8", data: original.slice(), dynamic: true, generateMipmaps: false });
  try {
    const resident = host.textureRegistry.getTextureHandle(map);
    calls.length = 0;
    const patch = new Uint8Array(256).fill(255);
    map.update(patch, { x: 11, y: 29, width: 16, height: 16 });
    expect(host.textureRegistry.getTextureHandle(map)).toBe(resident);
    const writes = named("texSubImage2D");
    expect(writes).toHaveLength(1);
    expect(writes[0]!.args.slice(2, 6)).toEqual([11, 29, 16, 16]);
    expect(writes[0]!.args.find(ArrayBuffer.isView)).toEqual(patch);
    for (let y = 29; y < 45; y++) original.fill(255, 64 * y + 11, 64 * y + 27);
    expect(map.getMipLevel(0)?.data).toEqual(original);
    calls.length = 0;
    expect(host.textureRegistry.getTextureHandle(map)).toBe(resident);
    expect(named("texSubImage2D")).toHaveLength(0);
    expect(named("texImage2D")).toHaveLength(0);
  } finally { map.dispose(); device.dispose(); }
});

it("R187-470 releases a late cancelled PNG lease exactly once and reports only genuine errors", async () => {
  let finish!: (asset: object) => void;
  const delayed = new Promise<object>(resolve => { finish = resolve; });
  const load = vi.fn().mockReturnValueOnce(delayed).mockRejectedValue(new Error("broken image"));
  const release = vi.fn();
  const onAssetError = vi.fn();
  const unsubscribe = registerAppAssetEventHandlers({ onAssetError });
  setTextureAssetManager({ load, release } as unknown as Parameters<typeof setTextureAssetManager>[0]);
  try {
    const controller = new AbortController();
    const pending = texture.load("late.png", { signal: controller.signal });
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    const lease = { value: { width: 2, height: 2 } };
    finish(lease);
    await delayed;
    expect(release).toHaveBeenCalledExactlyOnceWith(lease);
    expect(onAssetError).not.toHaveBeenCalled();
    for (const url of ["a.png", "b.png"]) await expect(texture.load(url)).rejects.toThrow();
    expect(onAssetError.mock.calls.map(([event]) => event.url)).toEqual(["a.png", "b.png"]);
    expect(release).toHaveBeenCalledTimes(1);
  } finally { unsubscribe(); setTextureAssetManager(null); }
});
