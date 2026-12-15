import { afterEach, expect, it, vi } from "vitest";
import { texture } from "../../packages/engine/src/agent-api/nodes/texture";
import { CUBE_FACE_BASIS, sampleCube } from "../../packages/rendering/src/environment/workers/cpuPrefilter";

const urls = ["px", "nx", "py", "ny", "pz", "nz"].map((name) => `https://example.org/${name}.hdr`);
function face(index: number, width = 2, height = 2) {
  return new Response(Uint8Array.from([
    ...new TextEncoder().encode(`#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y ${height} +X ${width}\n`),
    ...Array.from({ length: width * height }, () => [64 + index * 16, 32, 16, 131]).flat()
  ]));
}
afterEach(() => { vi.unstubAllGlobals(); });

it("samples all six overbright cube axes in linear half floats with GGX mip levels", async () => {
  vi.stubGlobal("fetch", async (url: string) => face(urls.indexOf(url)));
  const handle = await texture.loadHdrCube(urls);
  try {
    expect(handle.texture).toMatchObject({ format: "rgba16f", dimension: "cube", colorSpace: "linear", flipY: false });
    const faces = handle.texture.cubeFaces.map(({ face, mipLevels }, index) => {
      expect(face).toBe(urls[index]!.split("/").pop()!.split(".")[0]);
      expect(mipLevels).toHaveLength(2);
      expect(mipLevels[1]!.data).toBeInstanceOf(Uint16Array);
      const pixels = mipLevels[0]!.data as Uint16Array;
      return Float32Array.from(pixels, (half) => (1 + (half & 1023) / 1024) * 2 ** ((half >> 10) - 15));
    });
    CUBE_FACE_BASIS.forEach(([axis], index) => {
      expect(sampleCube({ faceSize: 2, faces }, axis)).toEqual([2 + index / 2, 1, 0.5]);
    });
  } finally { handle.dispose(); }
});

it("rejects incomplete URL lists and inconsistent face dimensions", async () => {
  const fetch = vi.fn(async (url: string) => face(0, url === urls[2] ? 1 : 2));
  vi.stubGlobal("fetch", fetch);
  await expect(texture.loadHdrCube(urls.slice(1))).rejects.toThrow(/six URLs/);
  expect(fetch).not.toHaveBeenCalled();
  await expect(texture.loadHdrCube(urls)).rejects.toThrow(/square/);
});

it("cancels every pending face request on malformed Radiance bytes", async () => {
  const aborted = vi.fn();
  vi.stubGlobal("fetch", (url: string, init: RequestInit) => url === urls[0] ? Promise.resolve(new Response("bad")) :
    new Promise((_, reject) => init.signal!.addEventListener("abort", () => { aborted(); reject(init.signal!.reason); })));
  await expect(texture.loadHdrCube(urls)).rejects.toThrow(/Radiance/);
  expect(aborted).toHaveBeenCalledTimes(5);
});
