import { describe, expect, it } from "vitest";
import { MockRenderDevice } from "../../../packages/rendering/src/RenderDevice";
import { QUALITY_TIERS, type AuraQualityTier } from "../../../packages/rendering/src/contracts/quality";
import { EnvironmentCache } from "../../../packages/rendering/src/environment/EnvironmentCache";
import { createEnvironmentProbeFactory } from "../../../packages/rendering/src/environment/EnvironmentProbeFactory";
import { buildNeutralFloorProbe, NEUTRAL_FLOOR_RADIANCE, probeToEquirectTexture, type Prd02EnvironmentProbe } from "../../../packages/rendering/src/environment/probeBuild";

/**
 * Parity step 3b (first frame): the synchronous neutral floor is built at 64 texels per face on every tier.
 *
 * The floor lights the first frame until the baked environment arrives. It is one constant radiance, so its resolution
 * carries no information, but it was built at the tier's environment size: six 512 x 512 half-float faces at `high`
 * (12.6 MB encoded, copied and uploaded before the first frame). These cases pin that the small floor is the same
 * picture: every texel and every lookup is the same value as in the tier-sized floor. Rendered proof (byte-identical
 * first frame and steady frame on five scenes, both routes) is in the step's record.
 */
const TIERS: readonly AuraQualityTier[] = ["low", "medium", "high", "ultra"];

function halfBits(texture: { cubeFaces: readonly { mipLevels: readonly { data: ArrayLike<number> }[] }[] }): Set<string> {
  const seen = new Set<string>();
  for (const face of texture.cubeFaces) {
    const data = face.mipLevels[0]!.data;
    for (let i = 0; i < data.length; i += 4) seen.add(`${data[i]},${data[i + 1]},${data[i + 2]},${data[i + 3]}`);
  }
  return seen;
}

describe("neutral floor probe: face size", () => {
  it("is 64 on every tier, one probe per tier, six faces and one mip", () => {
    const device = new MockRenderDevice();
    const cache = new EnvironmentCache(device, createEnvironmentProbeFactory(device));
    const probes = TIERS.map((tier) => cache.neutral(tier));
    for (const probe of probes) {
      expect(probe.faceSize).toBe(64);
      expect(probe.mipCount).toBe(1);
      expect(probe.source).toBe("neutral");
      expect(probe.specularCube.width).toBe(64);
      expect(probe.specularCube.height).toBe(64);
      expect(probe.specularCube.cubeFaces).toHaveLength(6);
    }
    expect(new Set(probes).size).toBe(TIERS.length);
    device.dispose();
  });

  it("holds exactly the texel the tier-sized floor held, in every face", () => {
    const device = new MockRenderDevice();
    const cache = new EnvironmentCache(device, createEnvironmentProbeFactory(device));
    const small = cache.neutral("high") as Prd02EnvironmentProbe;
    const tierSized = buildNeutralFloorProbe(QUALITY_TIERS.high.environmentSize);
    expect(tierSized.faceSize).toBe(512);
    const smallTexels = halfBits(small.specularCube);
    // One distinct texel value in the whole cube, and the same one as in the 512 floor.
    expect(smallTexels.size).toBe(1);
    expect([...smallTexels]).toEqual([...halfBits(tierSized.specularCube)]);
    expect(small.uniformRadiance).toBe(Math.fround(NEUTRAL_FLOOR_RADIANCE));
    expect(small.uniformRadiance).toBe(tierSized.uniformRadiance);
    // The diffuse term comes from the SH, which never depended on the face size.
    expect(Array.from(small.sh9)).toEqual(Array.from(tierSized.sh9));
    tierSized.dispose();
    device.dispose();
  });

  it("its equirect twin is the same constant at every mip as the tier-sized floor's", () => {
    const small = buildNeutralFloorProbe(64);
    const tierSized = buildNeutralFloorProbe(512);
    const a = probeToEquirectTexture(small);
    const b = probeToEquirectTexture(tierSized);
    const values = (texture: typeof a): Set<string> => {
      const seen = new Set<string>();
      for (const level of texture.mipLevels) {
        const data = level.data as ArrayLike<number>;
        for (let i = 0; i < data.length; i += 4) seen.add(`${data[i]},${data[i + 1]},${data[i + 2]},${data[i + 3]}`);
      }
      return seen;
    };
    expect(values(a).size).toBe(1);
    expect([...values(a)]).toEqual([...values(b)]);
    expect(a.width).toBe(128);
    expect(b.width).toBe(1024);
    small.dispose(); tierSized.dispose(); a.dispose(); b.dispose();
  });

  it("is 64 times smaller than the high-tier floor it replaces", () => {
    const small = buildNeutralFloorProbe(64);
    const bytes = (size: number): number => 6 * size * size * 4 * 2;
    expect(small.specularCube.cubeFaces.reduce((sum, face) => sum + (face.mipLevels[0]!.data as Uint16Array).byteLength, 0)).toBe(bytes(64));
    expect(bytes(64)).toBe(196_608);
    expect(bytes(QUALITY_TIERS.high.environmentSize)).toBe(12_582_912);
    small.dispose();
  });
});
