import { describe, expect, it, vi } from "vitest";
import { MockRenderDevice } from "../../../packages/rendering/src/RenderDevice";
import { Texture } from "../../../packages/rendering/src/Texture";
import { GPUPMREMGenerator } from "../../../packages/rendering/src/environment/GPUPMREMGenerator";
import { filterProbeSync } from "../../../packages/rendering/src/environment/CubeCaptureFilter";
import { CUBE_FACE_ORDER } from "../../../packages/rendering/src/environment/probeBuild";
import { faceUvToDir, prefilterCubeGGX, type PrefilterCubeSource } from "../../../packages/rendering/src/environment/workers/cpuPrefilter";

const size = 64;
const pixels = (value: number) => new Float32Array(size * size * 4).fill(value);
const field = () => ({ faceSize: size, faces: CUBE_FACE_ORDER.map(() => pixels(1)) });

describe("live GGX prefilter", () => {
  it("shares the filter across probes, keeps ownership separate and refreshes replaced faces", () => {
    const device = new MockRenderDevice();
    const texture = new Texture({ width: size, height: size, format: "rgba32f",
      cubeFaces: CUBE_FACE_ORDER.map(face => ({ face, mipLevels: [{ width: size, height: size, data: pixels(1) }] })) });
    const prefilter = vi.fn((source: PrefilterCubeSource) => prefilterCubeGGX(source, { samples: 16 }));
    const generator = new GPUPMREMGenerator(device, { prefilter });
    const other = new GPUPMREMGenerator(device, { prefilter });
    const first = generator.fromCube(texture);
    const second = other.fromCube(texture);
    expect(prefilter).toHaveBeenCalledTimes(1);
    first.dispose();
    expect(second.specularCube.disposed).toBe(false);
    for (const face of second.specularCube.cubeFaces) {
      for (const level of face.mipLevels) expect(level.data.every(v => v === 0x3c00)).toBe(true);
    }
    texture.updateMip(0, pixels(2), { face: "pz" });
    const changed = other.fromCube(texture);
    expect(prefilter).toHaveBeenCalledTimes(2);
    expect(changed.specularCube.getMipLevel(0, "pz")!.data[0]).toBe(0x4000);
    expect(second.specularCube.getMipLevel(0, "pz")!.data[0]).toBe(0x3c00);
    expect(() => other.fromCube(texture, { signal: AbortSignal.abort() })).toThrow();
    second.dispose(); changed.dispose(); texture.dispose(); generator.dispose(); other.dispose(); device.dispose();
  });

  it("broadens a bright equatorial stripe monotonically in angular coordinates", () => {
    const source = field();
    source.faces.forEach((face, index) => {
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        const direction = faceUvToDir(index, (x + 0.5) * 2 / size - 1, (y + 0.5) * 2 / size - 1);
        face[(y * size + x) * 4] = Math.abs(direction[1]) < 0.05 ? 24 : 0;
      }
    });
    const widths = prefilterCubeGGX(source, { samples: 64 }).levels.map(({ faceSize: n, faces }) => {
      let energy = 0, variance = 0;
      for (let y = 0; y < n; y++) {
        const intensity = faces[4]![(y * n + n / 2) * 4]!;
        energy += intensity;
        variance += intensity * Math.atan((y + 0.5) * 2 / n - 1) ** 2;
      }
      return Math.sqrt(variance / energy);
    });
    expect(widths[1]).toBeGreaterThan(widths[0]!);
    expect(widths[2]).toBeGreaterThan(widths[1]!);
  });

  it("spreads a small bright light into one smooth lobe instead of separate sample spots", () => {
    const edge = 256;
    const faces = CUBE_FACE_ORDER.map(() => new Float32Array(edge * edge * 4));
    for (let y = 104; y < 120; y++) for (let x = 152; x < 168; x++) faces[4]!.fill(400, (y * edge + x) * 4, (y * edge + x) * 4 + 3);
    // Strict local maxima on the lit face, for roughness ~0.13, 0.29 and 0.5. One level for the whole lobe gave 1, 15, 12.
    const peaks = prefilterCubeGGX({ faceSize: edge, faces }, { samples: 64 }).levels.slice(1, 4).map(({ faceSize: n, faces: filtered }) => {
      const at = (x: number, y: number) => filtered[4]![(y * n + x) * 4]!;
      let top = 0, count = 0;
      for (let i = 0; i < n * n; i++) top = Math.max(top, at(i % n, Math.floor(i / n)));
      for (let y = 1; y < n - 1; y++) for (let x = 1; x < n - 1; x++) {
        const v = at(x, y);
        if (v > top * 0.05 && [-1, 0, 1].every(dy => [-1, 0, 1].every(dx => (dx === 0 && dy === 0) || v > at(x + dx, y + dy)))) count++;
      }
      return count;
    });
    expect(peaks).toEqual([1, 1, 1]);
  }, 20_000);

  it("submits only six faces per filtered level and restores the caller target on cancellation", () => {
    const device = new MockRenderDevice();
    const target = device.createRenderTarget({ width: 4, height: 4, format: "rgba16f" });
    device.setRenderTarget(target);
    const draw = vi.spyOn(device, "draw");
    const probe = filterProbeSync(device, field(), 32);
    expect(probe.levels.map(m => m.faceSize)).toEqual([64, 32, 16]);
    expect(draw).toHaveBeenCalledTimes(12);
    const settings = draw.mock.calls.map(([command]) => command.uniforms?.get("u_settings"));
    expect(settings.slice(6)).toEqual(CUBE_FACE_ORDER.map((_, f) => [f, 1, 32, 64]));
    expect(device.getRenderTarget()).toBe(target);
    const controller = new AbortController();
    vi.spyOn(device, "readFloatPixels").mockImplementationOnce(() => {
      controller.abort();
      return new Float32Array(32 * 32 * 4);
    });
    expect(() => filterProbeSync(device, field(), 16, controller.signal)).toThrow();
    expect(draw).toHaveBeenCalledTimes(13);
    expect(device.getRenderTarget()).toBe(target);
    device.setRenderTarget(null); target.dispose(); device.dispose();
  });
});
