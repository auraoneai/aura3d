import { describe, expect, it } from "vitest";
import { webgpuShadowColorFormat } from "../../../packages/rendering/src/shadows/ShadowDepthColorFormat";

const device = (capabilities: readonly string[]) => ({ info: { backend: "webgpu", capabilities } }) as never;

/** Smallest representable step of a value just below 1 with `bits` explicit mantissa bits. */
const stepBelowOne = (bits: number): number => 2 ** -(bits + 1);

describe("WebGPU shadow depth colour format", () => {
  it("uses a single-channel 32-bit float target where the device filters float32, else half float", () => {
    expect(webgpuShadowColorFormat(device(["float32-filterable-textures"]))).toEqual({ format: "rgba32f", nativeFormatOverride: "r32float" });
    expect(webgpuShadowColorFormat(device([]))).toEqual({ format: "rgba16f" });
  });

  it("resolves millimetres where half float steps by decimetres (spot at 5 m, near 0.1, far 14)", () => {
    const near = 0.1, far = 14, distance = 4;
    // d(depth)/d(distance) of standard perspective depth.
    const slope = (far * near) / ((far - near) * distance * distance);
    expect(stepBelowOne(10) / slope).toBeGreaterThan(0.05);
    expect(stepBelowOne(23) / slope).toBeLessThan(1e-4);
  });
});
