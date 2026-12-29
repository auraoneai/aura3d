import { describe, expect, it, vi } from "vitest";
import { contrastKept, screenSpeed } from "../../../examples/shared/motion-comfort";
import { TurfComfort } from "../../../apps/showcase-splat-turf/src/comfort";
import { diffSounds, type FrameState, type TurfCue } from "../../../apps/showcase-splat-turf/src/audio";
import { AutoplayDriver } from "../../../apps/showcase-splat-turf/src/autopilot";
import { flashFor } from "../../../apps/showcase-splat-turf/src/fx";
import { CONFIG, SplatTurfSim } from "../../../apps/showcase-splat-turf/src/sim";
import { allProgramSpecs } from "../../../apps/showcase-splat-turf/src/world";

const DT = 1 / 60, ASPECT = 16 / 9;
/** The chase camera at rest (presentation.ts): it stays put while the world scrolls. */
const pose = { position: [0, 5, 9], target: [0, 0.5, -10], fov: 55 };

function run(speed: number, seconds = 1) {
  const release = vi.fn(), setPassUniform = vi.fn();
  const comfort = new TurfComfort({ camera: { presented: () => pose }, post: { addPostPass: () => release, setPassUniform } });
  for (let i = 0; i <= seconds / DT; i++) comfort.update(DT, ASPECT, i * speed * DT, 0);
  return { comfort, release, setPassUniform };
}
/** Contrast left for a still thing at world (x, y, z), and where it is on screen. */
function kept(comfort: TurfComfort, x: number, y: number, z: number): { u: number; v: number; kept: number } {
  const { lens } = comfort.uniforms, pitch = Math.atan2(4.5, 19), dy = y - 5, dz = 9 - z;
  const depth = dz * Math.cos(pitch) - dy * Math.sin(pitch), up = dy * Math.cos(pitch) + dz * Math.sin(pitch);
  const u = 0.5 + x / depth / lens[0] / 2, v = 0.5 + up / depth / lens[1] / 2;
  return { u, v, kept: contrastKept(screenSpeed(comfort.uniforms, u, v, depth)) };
}

describe("Splat Turf flash safety", () => {
  it("softens what streams past near the camera and leaves the road ahead alone", () => {
    for (const speed of [CONFIG.SPEED_INIT, CONFIG.MAX_SPEED]) {
      const { comfort } = run(speed);
      // Trail behind the kart, kerb, lamp post and can island as they leave the lower edge of the view.
      for (const [name, x, y, z] of [["trail", -1, 0, 1.5], ["kerb", -3.35, 0, 0], ["post", 3.4, 1.5, 1], ["island", 5.6, -0.4, -1]] as const) {
        const at = kept(comfort, x, y, z);
        expect(at.v, name).toBeGreaterThan(0);
        expect(at.kept, `${name} at ${speed} m/s`).toBeLessThan(0.6);
      }
      expect(kept(comfort, 0, 0, -25).kept).toBeGreaterThan(0.95);
      expect(kept(comfort, 3, 0, -40).kept).toBeGreaterThan(0.95);
    }
  });

  it("keeps the kart sharp in every lane", () => {
    const { comfort } = run(20);
    for (const lane of [-CONFIG.LANE_LIMIT, 0, CONFIG.LANE_LIMIT]) {
      comfort.update(DT, ASPECT, 2000, lane);
      const at = kept(comfort, lane, 0.75, 0), [u, v, w, h] = comfort.uniforms.subject;
      expect(Math.hypot((at.u - u) / w, (at.v - v) / h)).toBeLessThan(0.1);
      expect(w).toBeGreaterThan(0.03);
    }
  });

  it("fades nothing while the road stands still, and a restart is not a scroll", () => {
    const { comfort } = run(0);
    expect(kept(comfort, -1, 0, 1.5).kept).toBe(1);
    const fresh = run(0).comfort;
    fresh.update(DT, ASPECT, 900, 0);
    expect(Math.abs(fresh.uniforms.move[2])).toBeLessThanOrEqual(40);
    fresh.update(DT, ASPECT, 0, 0);
    expect(fresh.uniforms.move[2]).toBeGreaterThanOrEqual(0);
  });

  it("releases its passes with the app", () => {
    const { comfort, release, setPassUniform } = run(20);
    comfort.dispose();
    expect(release).toHaveBeenCalledTimes(4);
    setPassUniform.mockClear();
    comfort.update(DT, ASPECT, 0, 0);
    expect(setPassUniform).not.toHaveBeenCalled();
  });

  it("keeps the screen flashes of a run gentle", () => {
    for (const cue of ["can", "solvent", "eraser", "stretch", "milestone"] as TurfCue[]) expect(flashFor(cue)!.strength, cue).toBeLessThanOrEqual(0.14);
    const sim = new SplatTurfSim(7), driver = new AutoplayDriver(), cues = new Set<string>();
    const read = (): FrameState => { const o = sim.o; return { phase: o.phase, cansGrabbed: o.cansGrabbed, solventHits: o.solventHits, eraserHits: o.eraserHits, stretches: o.stretches, milestones: o.milestones, combo: o.combo }; };
    let before = read();
    for (let i = 0; i < 60 * 30; i++) {
      sim.advance(driver.next(sim));
      const now = read();
      for (const event of diffSounds(before, now)) if ((flashFor(event.sound)?.strength ?? 0) > 0) cues.add(event.sound);
      before = now;
    }
    expect(cues.has("milestone")).toBe(true);
  });

  it("fades the can islands towards the clouds in both shader languages", () => {
    const { spec } = allProgramSpecs().find((p) => p.name === "islet")!;
    expect((spec.uniforms!.nearMax as { value: number }).value).toBeGreaterThanOrEqual(0.7);
    expect(spec.glsl.fragment).toContain("nearMax");
    expect(spec.wgsl!.fragment).toContain("aura.u_nearMax");
  });
});
