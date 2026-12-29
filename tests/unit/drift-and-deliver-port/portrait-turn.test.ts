import { describe, expect, it } from "vitest";
import { FilmScanner } from "../../../packages/aura3d-cli/src/film-qa/scanner";
import { TURN_CALM, TurnCalm, installSpeedStreaks, speedStreakPass, turnCalmGain, type Vec3 } from "../../../examples/drift-and-deliver-port/speedStreaks";
import { encode } from "./facadeFilm";

const PHONE = 390 / 844, FPS = 40, EYE: Vec3 = [0, 3.4, 0];
const facing = (yaw: number): Vec3 => [Math.sin(yaw), 1, Math.cos(yaw)];

/** Pale and dark house fronts (0.28 and 0.11, as read from the GPU clips) every 0.25 rad, passing a phone screen in a turn. */
function turning(rate: number, calmed: boolean) {
  const w = 66, h = 143, scanner = new FilmScanner(w, h, FPS), frame = new Uint8Array(w * h * 3), calm = new TurnCalm(), reach = Math.tan((62 * Math.PI) / 360) * PHONE;
  for (let f = 0; f < FPS * 3; f++) {
    const yaw = (f * rate) / FPS, amount = calm.step(EYE, facing(yaw), PHONE, 1 / FPS);
    for (let x = 0; x < w; x++) {
      const at = yaw + Math.atan((((x + 0.5) / w) * 2 - 1) * reach), front = ((at / 0.25) % 1 + 1) % 1 < 0.5 ? 0.28 : 0.11, v = encode(front * (calmed ? turnCalmGain(front, amount) : 1));
      for (let y = 0; y < h; y++) frame.fill(v, (y * w + x) * 3, (y * w + x) * 3 + 3);
    }
    scanner.push(frame);
  }
  return scanner.finish("turn").flash.spans.filter((s) => s.violation).length;
}

describe("Gridlock Courier turns on a phone screen (WCAG 2.3.1)", () => {
  it("house fronts sweeping past flash without the turn calm and pass with it", () => {
    for (const rate of [1.5, 2.3, 2.9]) {
      expect(turning(rate, false), `${rate} rad/s`).toBeGreaterThan(0);
      expect(turning(rate, true), `${rate} rad/s`).toBe(0);
    }
  });

  it("does nothing on a wide screen, on a straight or at a camera cut, and lets go after a turn", () => {
    for (const aspect of [1, 16 / 9, 2.16]) { const wide = new TurnCalm(); for (let f = 0; f < 60; f++) expect(wide.step(EYE, facing(f * 0.05), aspect, 1 / 60)).toBe(0); }
    const calm = new TurnCalm();
    for (let f = 0; f < 60; f++) expect(calm.step(EYE, facing(0), PHONE, 1 / 60)).toBe(0);
    expect(calm.step(EYE, facing(2), PHONE, 1 / 60)).toBe(0);
    let last = 0;
    for (let f = 1; f <= 60; f++) last = calm.step(EYE, facing(2 + f * 0.04), PHONE, 1 / 60);
    expect(last).toBeCloseTo(TURN_CALM.share, 2);
    for (let f = 0; f < 600; f++) last = calm.step(EYE, facing(4.4), PHONE, 1 / 60);
    expect(last).toBe(0);
  });

  it("works across the turn of the compass, where the heading jumps from pi to -pi", () => {
    const calm = new TurnCalm();
    let least = 1;
    for (let f = 0; f < 120; f++) { const v = calm.step(EYE, facing(1.5 + f * 0.04), PHONE, 1 / 60); if (f > 40) least = Math.min(least, v); }
    expect(least).toBeGreaterThan(TURN_CALM.share * 0.95);
  });

  it("reaches the pass as u_lens.z: 0 at 16:9, so that picture is untouched, and set in a turn on a phone", () => {
    const sent: Record<string, number[]> = {}, post = { addPostPass: () => () => undefined, setPassUniform: (_p: string, key: string, value: number | readonly number[]) => { sent[key] = [...(value as readonly number[])]; } };
    for (const [aspect, on] of [[16 / 9, false], [PHONE, true]] as const) {
      const streaks = installSpeedStreaks({ post } as never, false);
      for (let f = 0; f < 40; f++) streaks.update({ dt: 1 / 60, eye: [0, 3.4, 0], look: facing(f * 0.04), fovDeg: 62, aspect, car: { x: 0, z: 8, heading: f * 0.04, speed: 12 } });
      expect(sent.u_lens![2]! > 0.3).toBe(on);
      if (!on) expect(sent.u_lens![2]).toBe(0);
    }
    const { glsl, wgsl } = (speedStreakPass(false) as unknown as { fragment: { glsl: string; wgsl: string } }).fragment;
    for (const code of [glsl, wgsl]) { expect(code).toContain("calm > 0.0"); expect(code).toContain(`${TURN_CALM.light} / max(`); }
  });
});
