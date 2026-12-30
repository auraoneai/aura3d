// Phone flash (WCAG 2.3.1): the GI lamps' mirror image in the clearcoat bed sat on the edge of a 390x844 screen, and its bloom
// flooded the table for single frames. On upright screens no part of the bed in view may mirror a lamp brightly enough to bloom.
import { describe, expect, it } from "vitest";
import { GI_LAMP_POSITION, GI_LAMP_UPRIGHT, VISUAL_Y_OFFSET, giLampPlacement, tableCameraPose } from "../../src/scene";
import { PRINT_HALF_WIDTH } from "../../src/playfield-art";

const BED = VISUAL_Y_OFFSET + 0.0015, INTENSITY = 22 * 1.08, FOV_PUNCH = 1.6, BLOOM_THRESHOLD = 1.12;
type V3 = readonly [number, number, number];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a: V3): V3 => { const l = Math.hypot(...a); return [a[0] / l, a[1] / l, a[2] / l]; };

/** Brightest mirror light (GGX, the print's roughness 0.16, F0 0.04) of the right lamp on the bed inside the picture. */
function brightest(aspect: number, lampX: number, gain: number, punch: number): number {
  let peak = 0;
  for (const follow of [-3.5, 0, 3.5]) {
    const pose = tableCameraPose(aspect, follow), eye = pose.position, ahead = unit(sub(pose.target, eye)), up: V3 = [0, -ahead[2], ahead[1]];
    const tan = Math.tan(((pose.fov + punch) * Math.PI) / 360), lamp: V3 = [lampX, GI_LAMP_POSITION[1], GI_LAMP_POSITION[2]];
    for (let x = 1.6; x <= PRINT_HALF_WIDTH; x += 0.005) for (let z = -0.6; z <= 1.6; z += 0.01) {
      const at: V3 = [x, BED, z], ray = sub(at, eye), depth = dot(ray, ahead);
      if (Math.abs(x) / depth > tan * aspect || Math.abs(dot(ray, up)) / depth > tan) continue;
      const to = sub(lamp, at), far = Math.hypot(...to), l = unit(to), v = unit(sub(eye, at)), h = unit([l[0] + v[0], l[1] + v[1], l[2] + v[2]]);
      const a2 = 0.16 ** 4, d = a2 / (Math.PI * (h[1] * h[1] * (a2 - 1) + 1) ** 2);
      peak = Math.max(peak, ((d * 0.04) / (4 * v[1])) * INTENSITY * gain * Math.max(0, 1 - (far / 4.5) ** 4) ** 2 / far ** 1.5);
    }
  }
  return peak;
}

describe("vault-breakers GI lamps on an upright screen", () => {
  it("their old place mirrored into a phone screen after the vault-open punch; the new one never blooms there", () => {
    const old = brightest(390 / 844, GI_LAMP_POSITION[0], 1, FOV_PUNCH);
    expect(old).toBeGreaterThan(8); // the bloom's clamp
    for (const aspect of [390 / 844, 412 / 915, 375 / 667, 3 / 4]) for (const punch of [0, FOV_PUNCH]) {
      const { x, gain } = giLampPlacement(aspect), now = brightest(aspect, x, gain, punch);
      if (process.env.FILM_TRACE) console.log("mirror", aspect.toFixed(3), punch, "old", brightest(aspect, GI_LAMP_POSITION[0], 1, punch).toFixed(2), "now", now.toFixed(3));
      expect(now, `aspect ${aspect}, punch ${punch}`).toBeLessThan(BLOOM_THRESHOLD / 2);
    }
  });

  it("keeps the lamps as they were on a wide screen, and the middle of the table as lit on an upright one", () => {
    for (const aspect of [1, 4 / 3, 16 / 9]) expect(giLampPlacement(aspect)).toEqual({ x: 2.78, gain: 1 });
    expect(GI_LAMP_POSITION).toEqual([2.78, VISUAL_Y_OFFSET + 0.22, 0.4]);
    const lit = (lampX: number, x: number): number => { const d = Math.hypot(lampX - x, GI_LAMP_POSITION[1] - BED); return (GI_LAMP_POSITION[1] - BED) / d * Math.max(0, 1 - (d / 4.5) ** 4) ** 2 / d ** 1.5; };
    for (const x of [0, 0.8, 1.5]) {
      const both = (lampX: number): number => lit(lampX, x) + lit(lampX, -x);
      expect(GI_LAMP_UPRIGHT.gain * both(GI_LAMP_UPRIGHT.x) / both(GI_LAMP_POSITION[0]), `x ${x}`).toBeGreaterThan(0.9);
      expect(GI_LAMP_UPRIGHT.gain * both(GI_LAMP_UPRIGHT.x) / both(GI_LAMP_POSITION[0]), `x ${x}`).toBeLessThan(1.15);
    }
  });
});
