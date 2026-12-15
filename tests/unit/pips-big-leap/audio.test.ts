import { describe, expect, it } from "vitest";
import { canPlayRunCue } from "../../../apps/showcase-pips-big-leap/src/game/audio";

const locked = { evidence: { unlocked: false } };
const unlocked = { evidence: { unlocked: true } };

describe("Pip's transient gameplay sounds", () => {
  it("drops unattended demo sounds even when the browser permits audio without a gesture", () => {
    expect(canPlayRunCue(true, false, locked)).toBe(false);
    expect(canPlayRunCue(true, false, unlocked)).toBe(false);
  });

  it("preserves the first manual input and a player-activated demo while audio unlocks", () => {
    expect(canPlayRunCue(false, false, locked)).toBe(true);
    expect(canPlayRunCue(true, true, locked)).toBe(true);
    expect(canPlayRunCue(true, true, unlocked)).toBe(true);
  });

  it("uses the audio state on browsers without the activation API", () => {
    expect(canPlayRunCue(true, undefined, locked)).toBe(false);
    expect(canPlayRunCue(true, undefined, unlocked)).toBe(true);
  });
});
