import { describe, expect, it, vi } from "vitest";
import { contrastKept, screenSpeed } from "../../../examples/shared/motion-comfort";
import { COLLECT_BURST_SECONDS, PYLON_BURST_HZ, RoadComfort, SHARP, passedScale, sharpZone } from "../../../apps/showcase-polarity-orbs/src/comfort";
import { CHASE_HEIGHT, chaseFov } from "../../../apps/showcase-polarity-orbs/src/presentation";
import { deckSpec, fluxArcSpec, fluxRingSpec, reactiveHexShieldSpec } from "../../../apps/showcase-polarity-orbs/src/scenery";
import { CONFIG, contactRadius } from "../../../apps/showcase-polarity-orbs/src/sim";

const ASPECT = 16 / 9, STEP = 1 / 60;
/** Turns a second of every `sin(` / `cos(` term in a fragment shader, for a point that stays put on screen at `speed`. */
function waveRates(source: string, speed: number): number[] {
  return [...source.matchAll(/\b(?:sin|cos)\(([^()]*(?:\([^()]*\)[^()]*)*)\)/g)].map((m) => {
    const of = (name: RegExp) => { const hit = m[1]!.match(name); return hit ? (hit[1] === "-" ? -1 : 1) * Number(hit[2]) : 0; };
    const time = of(/([-+]?)\s*(?:aura\.u_)?(?:uTime|uDrift|u_uDrift|u_time|time|t) \* ([\d.]+)/), road = of(/([-+]?)\s*vLocal\.z \* ([\d.]+)/);
    return (Math.abs(time) + Math.abs(road) * speed) / (2 * Math.PI);
  });
}

describe("Polarity Orbs flash safety", () => {
  it("no wave on the slate, the rings, the arcs or the shield passes more than 3 times a second at top speed", () => {
    for (const [name, spec] of [["deck", deckSpec()], ["arc", fluxArcSpec()], ["shield", reactiveHexShieldSpec()]] as const) {
      for (const source of [spec.glsl.fragment, spec.wgsl!.fragment]) {
        const rates = waveRates(source!.replace(/aura\.u_uDrift/g, "uDrift").replace(/aura\.u_time/g, "uTime"), CONFIG.MAX_SPEED);
        expect(rates.length, name).toBeGreaterThan(0);
        expect(Math.max(...rates), name).toBeLessThan(3);
      }
    }
    // The rings multiply their phase by a whole turn, so this factor is already in turns a second.
    for (const source of [fluxRingSpec().glsl.fragment, fluxRingSpec().wgsl!.fragment]) {
      expect(Number(source!.match(/RingCount - (?:uTime|aura\.u_time) \* ([\d.]+)/)![1])).toBeLessThanOrEqual(1);
    }
  });

  it("keeps the near road readable: its pattern runs along the road, with one faint chevron every 16 m", () => {
    for (const source of [deckSpec().glsl.fragment, deckSpec().wgsl!.fragment]) {
      // Lengthwise lines stand still on screen; across the road only the far terraces and the chevrons remain.
      expect(source).toContain("bisCell.y * across");
      expect(source).toMatch(/isoCell\)\) \* up \* 0\.7;/);
      const spacing = 1 / Number(source!.match(/fract\(vLocal\.z \* ([\d.]+) \+ abs\(vWorld\.x\)/)![1]);
      expect(spacing).toBeCloseTo(16, 5);
      expect(CONFIG.MAX_SPEED / spacing).toBeLessThan(2);
    }
  });

  it("paces the bursts the game sets off itself", () => {
    expect(1 / COLLECT_BURST_SECONDS).toBeLessThan(1.5);
    expect(PYLON_BURST_HZ).toBeLessThanOrEqual(1);
  });

  it("shrinks an orb only after it can no longer touch the ball", () => {
    expect(passedScale(contactRadius(CONFIG.SCALE_CAP, CONFIG.ORB_RADIUS))).toBe(1);
    expect(passedScale(5.5)).toBeLessThan(0.01);
  });

  it("limits the pieces beside the ball in portrait too, and keeps the 16:9 zone as it was", () => {
    for (const aspect of [1.5, ASPECT, 844 / 390]) expect(sharpZone(aspect)).toEqual(SHARP);
    const zone = (aspect: number) => {
      const pose = { position: [0, CHASE_HEIGHT, 9], target: [0, 0.9, -10], fov: chaseFov(CONFIG.MAX_SPEED, false) };
      const comfort = new RoadComfort({ camera: { presented: () => pose }, post: { addPostPass: () => () => undefined, setPassUniform: () => undefined } });
      comfort.frame(1, { x: 0, y: 0.5, z: 0, scale: 1 }, STEP, aspect);
      return { halfWidth: comfort.uniforms.subject[2], lens: comfort.uniforms.lens[0], depth: comfort.uniforms.subjectReach[0] };
    };
    const phone = zone(390 / 844), ballHalf = CONFIG.BALL_RADIUS / phone.depth / phone.lens / 2;
    // With the 16:9 zone this was more than 0.4, so most of the width went without the brightness limit.
    expect(phone.halfWidth).toBeLessThan(0.25);
    // The zone is fully sharp up to 0.75 of its radius: the ball stays inside that.
    expect(phone.halfWidth * 0.75).toBeGreaterThan(ballHalf);
  });

  it("softens the near road and roadside at speed, keeps the way ahead and the ball sharp, and lets go when the road stops", () => {
    const setPassUniform = vi.fn(), release = vi.fn();
    const pose = { position: [0, CHASE_HEIGHT, 9], target: [0, 0.9, -10], fov: chaseFov(CONFIG.MAX_SPEED, false) };
    const comfort = new RoadComfort({ camera: { presented: () => pose }, post: { addPostPass: () => release, setPassUniform } });
    const ball = { x: 0, y: 0.5, z: 0, scale: 1 };
    let distance = 100;
    for (let i = 0; i < 60; i++) comfort.frame(distance += CONFIG.MAX_SPEED * STEP, ball, STEP, ASPECT);
    const kept = (u: number, v: number, depth: number) => contrastKept(screenSpeed(comfort.uniforms, u, v, depth));
    expect(kept(0.5, 0.05, 7.5)).toBeLessThan(0.45);
    expect(kept(0.92, 0.35, 9)).toBeLessThan(0.45);
    expect(kept(0.55, 0.62, 60)).toBe(1);
    const [u, , width] = comfort.uniforms.subject;
    expect(u).toBeCloseTo(0.5, 2);
    expect(width).toBeGreaterThan(0.02);
    for (let i = 0; i < 240; i++) comfort.frame(distance, ball, STEP, ASPECT);
    expect(kept(0.5, 0.05, 7.5)).toBe(1);
    comfort.frame(0, ball, STEP, ASPECT);
    expect(comfort.uniforms.move[2]).toBeLessThan(1);
    comfort.dispose();
    expect(release).toHaveBeenCalledTimes(4);
  });
});
