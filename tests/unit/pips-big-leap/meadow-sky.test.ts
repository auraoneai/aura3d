import { describe, expect, it } from "vitest";
import { sky } from "@aura3d/engine";
import { WORLD_IDS } from "../../../apps/showcase-pips-big-leap/src/game/looks";
import { MEADOW_SKY_LIGHT, buildMeadowStylisedSkyNode } from "../../../apps/showcase-pips-big-leap/src/game/wave3Meadow";

type Rgb = [number, number, number];
interface Dome { readonly name?: string; readonly material: { readonly custom: { readonly glsl: { readonly fragment: string }; readonly wgsl: { readonly fragment: string }; readonly uniforms: Record<string, { readonly value: readonly number[] }> } } }
const domes = WORLD_IDS.flatMap((id) => { const node = buildMeadowStylisedSkyNode(id); return node ? [[id, node.toJSON() as unknown as Dome] as const] : []; });
const engineDome = (hour: number): Dome => sky.stylised({ hour, weather: "fair", coverage: 0.42 }).toJSON() as unknown as Dome;

/** Relative luminance on screen after the look's AgX tone curve (packages/rendering/src/output/ToneMappingOperators.glsl.ts). */
function shown([r, g, b]: Rgb): number {
  const w = [0.6274 * r + 0.3293 * g + 0.0433 * b, 0.0691 * r + 0.9195 * g + 0.0113 * b, 0.0164 * r + 0.088 * g + 0.8956 * b] as const;
  const c = [0.856627 * w[0] + 0.095121 * w[1] + 0.048252 * w[2], 0.137319 * w[0] + 0.761242 * w[1] + 0.101439 * w[2], 0.111898 * w[0] + 0.076799 * w[1] + 0.811302 * w[2]]
    .map((v) => { const x = Math.min(1, Math.max(0, (Math.log2(Math.max(v, 1e-10)) + 12.47393) / 16.5)); return (((((15.5 * x - 40.14) * x + 31.96) * x - 6.868) * x + 0.4298) * x + 0.1191) * x - 0.00232; }) as Rgb;
  const d = [1.127101 * c[0] - 0.110607 * c[1] - 0.016494 * c[2], -0.14133 * c[0] + 1.157824 * c[1] - 0.016494 * c[2], -0.14133 * c[0] - 0.110607 * c[1] + 1.251936 * c[2]].map((v) => Math.max(0, v) ** 2.2) as Rgb;
  return 0.2126 * (1.6605 * d[0] - 0.5876 * d[1] - 0.0728 * d[2]) + 0.7152 * (-0.1246 * d[0] + 1.1329 * d[1] - 0.0083 * d[2]) + 0.0722 * (-0.0182 * d[0] - 0.1006 * d[1] + 1.1187 * d[2]);
}
const rgb = (dome: Dome, name: string): Rgb => dome.material.custom.uniforms[name]!.value.slice(0, 3) as Rgb;

describe("the painted sky behind the meadow worlds", () => {
  it("is clearly calmer than the engine's dome at the horizon, where trees cross it, and still a bright day", () => {
    expect(domes.map(([id]) => id)).toEqual(expect.arrayContaining(["academy", "w1", "w2", "w3"]));
    for (const [id, dome] of domes) {
      const ours = shown(rgb(dome, "skyHorizon")), full = shown(rgb(engineDome(id === "w2" ? 16.4 : 15.5), "skyHorizon"));
      // On the recorded 16:9 clips a sky at 0.70 to 0.85 of its brightness kept the flashing area under 0.18.
      expect(ours / full, id).toBeGreaterThan(0.7);
      expect(ours / full, id).toBeLessThan(0.85);
      expect(ours, id).toBeGreaterThan(0.3);
    }
  });

  it("dims every light of the dome alike and leaves its clouds, sun position and shaders alone", () => {
    for (const [id, dome] of domes) {
      const full = engineDome(id === "w2" ? 16.4 : 15.5), { uniforms } = dome.material.custom;
      const share = rgb(dome, "skyHorizon")[0] / rgb(full, "skyHorizon")[0];
      expect(Object.keys(uniforms)).toEqual(Object.keys(full.material.custom.uniforms));
      for (const [name, { value }] of Object.entries(uniforms)) {
        const before = full.material.custom.uniforms[name]!.value, lit = (MEADOW_SKY_LIGHT as readonly string[]).includes(name);
        value.forEach((v, i) => expect(v, `${id} ${name}[${i}]`).toBeCloseTo(before[i]! * (lit && i < 3 ? share : 1), 9));
      }
      expect(dome.material.custom.glsl).toEqual(full.material.custom.glsl);
      expect(dome.material.custom.wgsl).toEqual(full.material.custom.wgsl);
      expect(dome.name).toBe("pbl-stylised-sky");
    }
  });
});
