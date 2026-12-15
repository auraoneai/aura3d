import { describe, expect, it } from "vitest";
import { getRenderAttachmentIdentity, MockRenderDevice } from "../../../packages/rendering/src/RenderDevice";
import { createRenderTarget, resizeRenderTarget } from "../../../packages/engine/src/public/renderTarget";
import { texture } from "../../../packages/engine/src/agent-api/nodes/texture";

const axes = ["px", "nx", "py", "ny", "pz", "nz"] as const;
const high = 4_000_000_000;

describe("R187 retained texture pixels before device upload", () => {
  it("R187-444 commits two nonadjacent layers atomically without rounding the untouched ID", () => {
    const input = new Uint32Array([1, 2, high, 4, 5, 6]);
    const view = texture.dataArray({ width: 2, height: 1, depth: 3, format: "r32ui", data: input });
    try {
      const first = { layer: 0, data: new Uint32Array([10, 20]) };
      const last = { layer: 2, data: new Uint32Array([50, 60]) };
      const initial = view.texture.revision;
      for (const invalid of [first, { ...last, layer: 3 }, { ...last, data: new Uint32Array(1) }]) {
        expect(() => view.updateLayers([first, invalid])).toThrow();
        expect(view.texture.revision).toBe(initial);
        expect([...view.texture.getMipLevel(0)!.data]).toEqual([1, 2, high, 4, 5, 6]);
      }
      view.updateLayers([last, first]);
      expect([...view.texture.getMipLevel(0)!.data]).toEqual([10, 20, high, 4, 50, 60]);
      expect(view.minFilter).toBe("nearest");
      expect(view.magFilter).toBe("nearest");
    } finally { view.dispose(); }
  });

  it("R187-445 edits one voxel, keeping all other slices and independent mip IDs exact", () => {
    const mipmaps = [4, 2].map(width => ({
      width, height: width, depth: width,
      data: Uint32Array.from({ length: width ** 3 }, (_, i) => high + width * 100 + i)
    }));
    const volume = texture.data3d({ width: 4, height: 4, depth: 4, format: "r32ui", mipmaps });
    try {
      const expected = mipmaps.map(mip => mip.data.slice());
      const read = () => [0, 1].map(level => volume.texture.getMipLevel(level)!.data);
      expect(read()).toEqual(expected);
      const region = { x: 1, y: 2, z: 3, width: 1, height: 1, depth: 1 };
      expect(() => volume.updateMip(0, new Uint32Array([1]), { region: { ...region, z: 4 } })).toThrow();
      expect(read()).toEqual(expected);
      volume.updateMip(0, new Uint32Array([high + 1]), { region });
      expected[0]![3 * 16 + 2 * 4 + 1] = high + 1;
      expect(read()).toEqual(expected);
    } finally { volume.dispose(); }
  });

  it("R187-447/458 refreshes expanded and native red views without overwriting a later replacement", () => {
    const data = new Uint8Array([99, 22, 98]).subarray(1, 2);
    const input = { width: 1, height: 1, format: "r8" as const, data };
    const native = texture.data({ ...input, expand: false });
    const source = texture.source(input);
    const color = source.view({ colorSpace: "srgb" });
    const linear = source.view({ colorSpace: "linear" });
    source.dispose();
    try {
      data[0] = 55;
      native.needsUpdate = true;
      linear.needsUpdate = true;
      expect(native.texture.format).toBe("r8");
      expect([...native.texture.data!]).toEqual([55]);
      for (const handle of [color, linear]) expect([...handle.texture.data!]).toEqual([55, 55, 55, 255]);
      expect([color.colorSpace, linear.colorSpace]).toEqual(["srgb", "linear"]);
      color.update(new Uint8Array([1, 2, 3, 4]));
      color.dispose();
      data[0] = 88;
      linear.needsUpdate = true;
      expect([...linear.texture.data!]).toEqual([1, 2, 3, 4]);
    } finally { native.dispose(); color.dispose(); linear.dispose(); }
    expect(() => source.update()).toThrow(/closed/);
  });

  it("R187-449/451 edits one compressed block and its decoded texels only in layer one of mip one", () => {
    const mipmaps = [8, 4, 2].map(width => ({
      width, height: width, data: new Uint8Array(3 * 8 * Math.ceil(width / 4) ** 2).fill(width)
    }));
    const fallbackMipmaps = mipmaps.map(({ width }) => ({
      width, height: width, data: Uint8Array.from({ length: 3 * width * width * 4 }, (_, i) => i % 251)
    }));
    const options = { format: "bc1" as const, layers: 3, mipmaps, fallbackMipmaps };
    expect(() => texture.compressedArray({ ...options, fallbackMipmaps: fallbackMipmaps.slice(0, 2) })).toThrow();
    const view = texture.compressedArray(options);
    try {
      const expected = mipmaps.map(m => m.data.slice());
      const decoded = fallbackMipmaps.map(m => m.data.slice());
      const revision = view.texture.getMipRevision(1);
      const block = new Uint8Array(8).fill(37);
      const replacement = new Uint8Array(64).fill(101);
      view.updateMip(1, block, { layer: 1, fallbackData: replacement });
      expected[1]!.set(block, 8);
      decoded[1]!.set(replacement, 64);
      block.fill(0);
      replacement.fill(0);
      expect(view.texture.compressedRange(1, revision)).toMatchObject({ start: 1, count: 1 });
      expect(mipmaps.map((_, i) => view.texture.getMipLevel(i)!.data)).toEqual(expected);
      expect(view.texture.fallbackTextureLevels.map(level => level.data)).toEqual(decoded);
      expect(view.texture.fallbackByteLength).toBe(3 * 4 * (64 + 16 + 4));
    } finally { view.dispose(); }
  });

  it("R187-450 keeps opaque BC1 fallback alpha and the five untouched cube faces across a px mip edit", () => {
    const faces = axes.map((face, i) => ({ face, mipmaps: [4, 2].map(width => ({
      width, height: width, data: new Uint8Array(8).fill(i + width)
    })) }));
    const fallbackFaces = faces.map(({ face, mipmaps }, i) => ({ face, mipmaps: mipmaps.map(({ width }) => ({
      width, height: width, data: Uint8Array.from({ length: width * width * 4 }, (_, j) => j % 4 === 3 ? 255 : i + width)
    })) }));
    const cube = texture.compressedCube({ format: "bc1-rgb", faces, fallbackFaces });
    try {
      const expected = faces.map(f => f.mipmaps.map(m => m.data.slice()));
      const decoded = [0, 1].map(level => fallbackFaces.flatMap(f => [...f.mipmaps[level]!.data]));
      const block = new Uint8Array(8).fill(18);
      expect(() => cube.updateMip(1, block, { face: "px", fallbackData: new Uint8Array(16) })).toThrow(/opaque/);
      const red = new Uint8Array(Array(4).fill([255, 0, 0, 255]).flat());
      cube.updateMip(1, block, { face: "px", fallbackData: red });
      expected[0]![1] = block;
      decoded[1]!.splice(0, 16, ...red);
      expect(axes.map(face => [0, 1].map(level => cube.texture.getMipLevel(level, face)!.data))).toEqual(expected);
      expect(cube.texture.fallbackTextureLevels.map(m => [...m.data])).toEqual(decoded);
    } finally { cube.dispose(); }
  });

  it("R187-453 preserves asymmetric HDR face labels and radiance on all six axes", () => {
    const faces = axes.map((_, i) => Float32Array.from({ length: 16 }, (_, j) => [3, i, Math.floor(j / 4), 1][j % 4]!));
    const cube = texture.cube(faces);
    try {
      expect(cube.colorSpace).toBe("linear");
      expect(cube.texture.format).toBe("rgba32f");
      expect(axes.map(face => cube.texture.getMipLevel(0, face)!.data)).toEqual(faces);
    } finally { cube.dispose(); }
  });
  it("R187-452/455 preserves six distinct depth attachments and the active face across cube resize", () => {
    const device = new MockRenderDevice();
    const host = { device };
    const before = createRenderTarget(host, { width: 2, height: 2, dimension: "cube", depth: "texture", depthFormat: "depth24-stencil8" });
    try {
      device.setRenderTarget(before.layerTargets![4]!);
      expect(() => resizeRenderTarget(host, before, 4, 3)).toThrow();
      expect(device.getRenderTarget()).toBe(before.layerTargets![4]);
      const next = resizeRenderTarget(host, before, 4, 4);
      try {
        expect(device.getRenderTarget()).toBe(next.layerTargets![4]);
        expect(next.depthTexture).toMatchObject({ width: 4, height: 4, dimension: "cube" });
        expect(next.layerTargets!.map(face => getRenderAttachmentIdentity(face, "depth").layer)).toEqual([0, 1, 2, 3, 4, 5]);
        for (const face of next.layerTargets!) expect(getRenderAttachmentIdentity(face, "depth").texture).toBe(next.depthTexture);
        expect(before.depthTexture!.disposed).toBe(true);
        for (const face of before.layerTargets!) expect(() => getRenderAttachmentIdentity(face, "depth")).toThrow(/disposed/);
      } finally {
        device.setRenderTarget(null);
        next.dispose();
      }
    } finally { device.dispose(); }
  });

  it("R187-460 ignores late video callbacks and coalesces updates across a temporary readiness loss", () => {
    const callbacks = new Map<number, VideoFrameRequestCallback>();
    let id = 0;
    const video = {
      videoWidth: 3, videoHeight: 5, readyState: 4, currentTime: 0,
      requestVideoFrameCallback(fn: VideoFrameRequestCallback) { callbacks.set(++id, fn); return id; },
      cancelVideoFrameCallback(key: number) { callbacks.delete(key); }
    };
    const handle = texture.video({ video });
    const initial = handle.texture.revision;
    const poll = handle.texture.pollContentRevision!;
    const present = callbacks.get(1)!;
    callbacks.delete(1);
    video.readyState = 1;
    present(0, { presentedFrames: 1 } as VideoFrameCallbackMetadata);
    poll();
    expect(handle.texture.revision).toBe(initial);
    video.readyState = 4;
    poll();
    poll();
    expect(handle.texture.revision).toBe(initial + 1);
    const late = callbacks.get(2)!;
    handle.dispose();
    const finalRevision = handle.texture.revision;
    late(1, { presentedFrames: 2 } as VideoFrameCallbackMetadata);
    poll();
    expect(callbacks.size).toBe(0);
    expect(handle.texture.revision).toBe(finalRevision);
  });
});
