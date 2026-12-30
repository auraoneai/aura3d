import { describe, expect, it, vi } from "vitest";
import { COURT_RIGS, courtLookNodes } from "../../../apps/showcase-aura-hoops-3d/src/courtRigs";
import { LIVE_CONTRAST, LIVE_SATURATION, REPLAY_CONTRAST, REPLAY_LIGHT, createReplayGrade, replayGrade } from "../../../apps/showcase-aura-hoops-3d/src/replayGrade";
import { mergeLookColorGrade } from "../../../packages/engine/src/agent-api/looks/lookGrade";
import { checkRuntimePostEffect } from "../../../packages/engine/src/agent-api/postBridge";

const PHONE = 390 / 844, WIDE = 16 / 9, rucker = COURT_RIGS.rucker.grade, venice = COURT_RIGS.venice.grade, athens = COURT_RIGS.athens.grade;
const accept = () => vi.fn((name: string, patch: Record<string, number>) => checkRuntimePostEffect(name, patch, undefined));

describe("Jam-dunk replay grade on a phone (flash safety)", () => {
  it("softens only the replay, only on an upright screen", () => {
    const soft = replayGrade(rucker, { replay: true, aspect: PHONE, court: "rucker" });
    expect(soft.contrast).toBeCloseTo(rucker.contrast * REPLAY_CONTRAST, 9);
    // On the recorded clip x0.7 gave 0.22 of the window and x0.75 failed.
    expect(REPLAY_CONTRAST).toBeLessThan(0.7);
    expect(soft.saturation).toBeGreaterThan(rucker.saturation);
    // On a second recorded replay the contrast alone still failed (0.29); with 0.7 of the light it was 0.19, with half about 0.1.
    expect(soft.gain).toBe(REPLAY_LIGHT);
    expect(REPLAY_LIGHT).toBeLessThanOrEqual(0.5);
    for (const view of [{ replay: true, aspect: WIDE }, { replay: false, aspect: PHONE }, { replay: false, aspect: WIDE }]) {
      expect(replayGrade(venice, { ...view, court: "venice" })).toEqual({ contrast: venice.contrast, saturation: venice.saturation, gain: 1 });
    }
  });

  it("softens live play at Rucker Park on an upright screen, and nothing at 16:9", () => {
    const live = replayGrade(rucker, { replay: false, aspect: PHONE, court: "rucker" });
    expect(live).toEqual({ contrast: rucker.contrast * LIVE_CONTRAST, saturation: rucker.saturation * LIVE_SATURATION, gain: 1 });
    // On two recorded finishes 0.75 left 0.16 of the window, 0.8 about 0.21, 0.85 still failed.
    expect(LIVE_CONTRAST).toBeLessThanOrEqual(0.75);
    for (const replay of [true, false]) expect(replayGrade(rucker, { replay, aspect: WIDE, court: "rucker" })).toEqual({ contrast: rucker.contrast, saturation: rucker.saturation, gain: 1 });
  });

  it("goes from the live grade to the replay and back at Rucker Park, and to the court's own when the phone is turned", () => {
    const setEffect = accept(), grade = createReplayGrade(), live = replayGrade(rucker, { replay: false, aspect: PHONE, court: "rucker" });
    const frames = (replay: boolean, aspect: number) => { for (let i = 0; i < 4; i++) grade({ setEffect } as never, rucker, { replay, aspect, court: "rucker" }); };
    frames(false, PHONE);
    frames(true, PHONE);
    frames(false, PHONE);
    expect(setEffect).toHaveBeenCalledTimes(3);
    expect(setEffect).toHaveBeenLastCalledWith("colorGrade", live);
    frames(false, WIDE);
    expect(setEffect).toHaveBeenLastCalledWith("colorGrade", { contrast: rucker.contrast, saturation: rucker.saturation, gain: 1 });
  });

  it("writes once per change and restores the court's exact grade at the end, on a skip and when the phone is turned", () => {
    const setEffect = accept(), grade = createReplayGrade(), post = { setEffect } as never, own = { contrast: venice.contrast, saturation: venice.saturation, gain: 1 };
    const frames = (n: number, replay: boolean, aspect: number, court = venice, id = "venice") => { for (let i = 0; i < n; i++) grade(post, court, { replay, aspect, court: id }); };
    frames(5, false, PHONE);
    frames(5, true, WIDE);
    expect(setEffect).not.toHaveBeenCalled();
    frames(5, true, PHONE);
    frames(5, false, PHONE);
    expect(setEffect).toHaveBeenCalledTimes(2);
    expect(setEffect).toHaveBeenLastCalledWith("colorGrade", own);
    frames(2, true, PHONE);
    frames(2, true, WIDE);
    expect(setEffect).toHaveBeenCalledTimes(4);
    expect(setEffect).toHaveBeenLastCalledWith("colorGrade", own);
    // The values sent outlive a change of court, so the next court's own have to follow.
    frames(2, false, PHONE, athens, "athens");
    expect(setEffect).toHaveBeenLastCalledWith("colorGrade", { contrast: athens.contrast, saturation: athens.saturation, gain: 1 });
  });

  it("tries again after a refused write", () => {
    const setEffect = vi.fn().mockImplementationOnce(() => { throw new Error("busy"); }), grade = createReplayGrade();
    for (let i = 0; i < 3; i++) grade({ setEffect } as never, rucker, { replay: true, aspect: PHONE, court: "rucker" });
    expect(setEffect).toHaveBeenCalledTimes(2);
  });

  it("restores what each court's scene resolves to", () => {
    for (const rig of Object.values(COURT_RIGS)) {
      const grades = mergeLookColorGrade(courtLookNodes(rig).map((node) => node.toJSON())).filter((node) => (node as { effect?: string }).effect === "color-grade") as unknown as { contrast: number; saturation: number; gain?: unknown }[];
      expect(grades.length, rig.id).toBeGreaterThan(0);
      for (const g of grades) expect([g.contrast, g.saturation], rig.id).toEqual([rig.grade.contrast, rig.grade.saturation]);
      // A court that sets its own gain would need that value back instead of 1.
      for (const g of grades) expect([undefined, 1], rig.id).toContain(g.gain);
    }
  });
});
