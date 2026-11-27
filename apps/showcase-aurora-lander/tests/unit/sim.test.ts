// Aurora Lander simulation: touchdown rules, autopilot campaign (objective /
// win), fail states, deterministic reset, and the crew beat the astronaut plays.
import { describe, expect, it } from "vitest";
import { createLanderState, stepLander, hspeedOf, type LanderState } from "../../src/gameplay/lander";
import { SITES } from "../../src/gameplay/sites";
import { createTerrainField, sampleGridHeight } from "../../src/gameplay/terrain";
import { gradeTouchdown, hullAfterTouchdown, scoreTouchdown, LANDER_MAX_HULL, HARD_LANDING_HULL_DAMAGE } from "../../src/gameplay/touchdown";
import { computeAutopilotControls, FOOT_DROP } from "../../src/gameplay/autopilot";
import { astronautBeat, astronautStation, PLANT_SECONDS, WALK_TO_PAD_SECONDS } from "../../src/gameplay/crew";
import { ASTRONAUT_CLIPS } from "../../src/art/astronaut-motion.generated";

const DT = 1 / 60;

function flySite(index: number, pilot: (s: LanderState, ground: number) => { thrust: number; rotate: number }) {
  const site = SITES[index]!;
  const field = createTerrainField({ site });
  let lander = createLanderState(site.spawn, site.fuelBudget);
  for (let frame = 0; frame < 60 * 120; frame += 1) {
    const ground = sampleGridHeight(field, lander.x, lander.z);
    lander = stepLander(lander, pilot(lander, ground), DT, site.gust);
    const g = sampleGridHeight(field, lander.x, lander.z);
    if (lander.y - FOOT_DROP <= g) {
      const pad = site.pads[0]!;
      const e = 0.65;
      const sx = (sampleGridHeight(field, lander.x + e, lander.z) - sampleGridHeight(field, lander.x - e, lander.z)) / (2 * e);
      const sz = (sampleGridHeight(field, lander.x, lander.z + e) - sampleGridHeight(field, lander.x, lander.z - e)) / (2 * e);
      return {
        frame,
        lander,
        graded: gradeTouchdown({
          vspeed: Math.abs(lander.vy),
          hspeed: hspeedOf(lander),
          attitudeDeg: Math.abs(lander.tiltDeg),
          insidePadZone: Math.hypot(lander.x - pad.x, lander.z - pad.z) <= pad.radius,
          slopeDeg: (Math.atan(Math.hypot(sx, sz)) * 180) / Math.PI
        })
      };
    }
  }
  return null;
}

describe("touchdown rules", () => {
  it("grades soft, hard and crash and scores fuel and site multiplier", () => {
    const base = { hspeed: 0, attitudeDeg: 0, insidePadZone: true, slopeDeg: 2 };
    expect(gradeTouchdown({ ...base, vspeed: 1 }).grade).toBe("soft");
    expect(gradeTouchdown({ ...base, vspeed: 3 }).grade).toBe("hard");
    expect(gradeTouchdown({ ...base, vspeed: 6 }).grade).toBe("crash");
    expect(gradeTouchdown({ ...base, vspeed: 1, insidePadZone: false }).crashReason).toBe("missed pad zone");
    expect(gradeTouchdown({ ...base, vspeed: 1, attitudeDeg: 30 }).grade).toBe("crash");
    expect(scoreTouchdown({ grade: "soft", basePoints: 1000, fuelFraction: 0.5, siteMultiplier: 2 }).total).toBe(3000);
    expect(scoreTouchdown({ grade: "crash", basePoints: 1000, fuelFraction: 1, siteMultiplier: 2 }).total).toBe(0);
    expect(hullAfterTouchdown(LANDER_MAX_HULL, "hard")).toBe(LANDER_MAX_HULL - HARD_LANDING_HULL_DAMAGE);
  });
});

describe("campaign (objective, win, fail, determinism)", () => {
  it("the autoplay pilot lands every site on the pad without crashing", () => {
    for (let i = 0; i < SITES.length; i += 1) {
      const site = SITES[i]!;
      const result = flySite(i, (l, g) => computeAutopilotControls(site, l, g));
      expect(result, `site ${site.id} reached the surface`).not.toBeNull();
      expect(result!.graded.grade, `site ${site.id}: ${result!.graded.crashReason}`).not.toBe("crash");
    }
  });
  it("an unflown lander free-falls into a crash (fail state)", () => {
    const result = flySite(0, () => ({ thrust: 0, rotate: 0 }));
    expect(result!.graded.grade).toBe("crash");
  });
  it("reset is deterministic: the same inputs give the same trajectory", () => {
    const site = SITES[1]!;
    const a = flySite(1, (l, g) => computeAutopilotControls(site, l, g))!;
    const b = flySite(1, (l, g) => computeAutopilotControls(site, l, g))!;
    expect(b.frame).toBe(a.frame);
    expect(b.lander).toEqual(a.lander);
    expect(createLanderState(site.spawn, site.fuelBudget)).toEqual(createLanderState(site.spawn, site.fuelBudget));
  });
});

describe("astronaut crew beat (motion, M19)", () => {
  it("every beat names a clip the paid HY-Motion set provides", () => {
    for (const t of [0, 1, 3.5, 5, 8]) expect(Object.keys(ASTRONAUT_CLIPS)).toContain(astronautBeat("descent", 0, t, null).clip);
    for (const t of [0, 1.5, 3, 6]) expect(Object.keys(ASTRONAUT_CLIPS)).toContain(astronautBeat("site-clear", t, 0, "soft").clip);
  });
  it("walks to the pad, plants the beacon once, then celebrates on touchdown", () => {
    expect(astronautBeat("site-clear", WALK_TO_PAD_SECONDS * 0.5, 0, "soft").clip).toBe("walk");
    const plant = astronautBeat("site-clear", WALK_TO_PAD_SECONDS + 0.4, 0, "soft");
    expect(plant.clip).toBe("plantBeacon");
    expect(plant.loop).toBe(false);
    expect(plant.time).toBeCloseTo(0.4);
    expect(astronautBeat("campaign-complete", WALK_TO_PAD_SECONDS + PLANT_SECONDS + 0.1, 0, "soft").clip).toBe("celebrate");
    expect(astronautBeat("crashed", 2, 0, "crash").clip).toBe("idle");
  });
  it("never stands inside the pad's descent circle while waiting, and faces its walk", () => {
    for (const site of SITES) {
      const pad = site.pads[0]!;
      for (let t = 0; t < 9; t += 0.25) {
        const beat = astronautBeat("descent", 0, t, null);
        const st = astronautStation(pad, beat);
        expect(Math.hypot(st.x - pad.x, st.z - pad.z)).toBeGreaterThan(pad.radius);
        if (beat.heading === 1) expect(st.yaw).toBeCloseTo(0);
        if (beat.heading === -1) expect(st.yaw).toBeCloseTo(Math.PI);
      }
    }
  });
  it("clips carry real motion (not a frozen T-pose)", () => {
    for (const clip of Object.values(ASTRONAUT_CLIPS)) {
      expect(clip.frameCount).toBeGreaterThan(30);
      expect(clip.duration).toBeGreaterThan(1);
    }
  });
});
