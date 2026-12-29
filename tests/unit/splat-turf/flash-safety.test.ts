import { describe, expect, it, vi } from "vitest";
import { contrastKept, screenSpeed } from "../../../examples/shared/motion-comfort";
import { PAINT_BUDGETS, PaintBlobs } from "../../../examples/shared/road-fx";
import { TurfComfort, thrownPaint, type PaintBox } from "../../../apps/showcase-splat-turf/src/comfort";
import { diffSounds, type FrameState, type TurfCue } from "../../../apps/showcase-splat-turf/src/audio";
import { AutoplayDriver } from "../../../apps/showcase-splat-turf/src/autopilot";
import { flashFor } from "../../../apps/showcase-splat-turf/src/fx";
import { CONFIG, SplatTurfSim } from "../../../apps/showcase-splat-turf/src/sim";
import { ISLET_FOLD, LAMP_FOLD, PENNANT_FOLD, standing } from "../../../apps/showcase-splat-turf/src/scenery";
import { roadsideFilm } from "./roadsideFilm";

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
function kept(comfort: TurfComfort, x: number, y: number, z: number): { u: number; v: number; depth: number; kept: number } {
  const { lens } = comfort.uniforms, pitch = Math.atan2(4.5, 19), dy = y - 5, dz = 9 - z;
  const depth = dz * Math.cos(pitch) - dy * Math.sin(pitch), up = dy * Math.cos(pitch) + dz * Math.sin(pitch);
  const u = 0.5 + x / depth / lens[0] / 2, v = 0.5 + up / depth / lens[1] / 2;
  return { u, v, depth, kept: contrastKept(screenSpeed(comfort.uniforms, u, v, depth)) };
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

  /** 0 at the middle of a sharp area; up to 0.75 of its reach (0.7 in depth) it is fully sharp. */
  const reach = (comfort: TurfComfort, at: { u: number; v: number; depth: number }, area: readonly number[], depth: readonly number[]): number =>
    Math.max(Math.hypot((at.u - area[0]!) / area[2]!, (at.v - area[1]!) / area[3]!) / 0.75, Math.abs(at.depth - depth[0]!) / depth[1]! / 0.7);

  it("keeps the whole kart and the first metre of its trail sharp in every lane", () => {
    const { comfort } = run(20);
    for (const lane of [-CONFIG.LANE_LIMIT, 0, CONFIG.LANE_LIMIT]) {
      comfort.update(DT, ASPECT, 2000, lane);
      for (const [name, x, y, z] of [["roller", 0, 1, -0.4], ["driver", 0, 0.9, 1], ["left wheel", -0.6, 0.15, 1.5], ["right wheel", 0.6, 0.15, 1.5], ["bumper", 0, 0.1, 1.75], ["trail", 0, 0, 2.8]] as const) {
        expect(reach(comfort, kept(comfort, lane + x, y, z), comfort.uniforms.subject, comfort.uniforms.subjectReach), `${name} in lane ${lane}`).toBeLessThan(1.05);
      }
    }
  });

  it("keeps the thrown paint sharp from the hit until it lands, then lets go", () => {
    const { comfort } = run(20), blobs = new PaintBlobs(PAINT_BUDGETS.full.blobs, 3.2, 0.05), box: PaintBox = { x: 0, y: 0, z: 0, halfWidth: 0, halfHeight: 0, halfDepth: 0 };
    blobs.hit({ x: 0.5, y: 0.4, road: -400, rgb: [1, 0.4, 0], speed: 20 }, PAINT_BUDGETS.full.perHit, false);
    let sharp = 0, all = 0;
    for (let f = 1; f <= 90; f++) {
      const road = 400 + (f * 20) / 60, m = blobs.matrices;
      blobs.step(DT, road);
      const up = thrownPaint(m, blobs.live > 0 ? blobs.capacity : 0, null, box);
      comfort.update(DT, ASPECT, road, 0, up ? box : null);
      if (f > 24) continue;
      for (let i = 0; i < blobs.capacity; i++) {
        if (m[i * 16 + 13]! < -1) continue;
        all++;
        if (reach(comfort, kept(comfort, m[i * 16 + 12]!, m[i * 16 + 13]!, m[i * 16 + 14]!), comfort.uniforms.second!, comfort.uniforms.secondReach!) < 1.1) sharp++;
      }
    }
    expect(all).toBeGreaterThan(300);
    expect(sharp / all).toBeGreaterThan(0.9);
    expect(comfort.uniforms.second![2]).toBeLessThan(0.01);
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

  it("folds lamps, pennants and can islands into the ground before they reach the camera", () => {
    for (const fold of [LAMP_FOLD, PENNANT_FOLD, ISLET_FOLD]) {
      expect(standing(fold, fold[0])).toBe(1);
      expect(standing(fold, fold[1])).toBe(0);
      expect(standing(fold, 5)).toBe(0);
    }
  });

  it.each([17, 24])("keeps the roadside at %i m/s well under the flash limit with its full colours", (speed) => {
    // The same film with nothing folding gives 0.38 to 0.48 of the window and is over the limit of 0.25 most of the time.
    const film = roadsideFilm(speed, 3);
    expect(film.seconds).toBe(0);
    expect(film.area).toBeLessThan(0.18);
    console.log("ROADSIDE", speed, film.area.toFixed(3));
  }, 60_000);
});
