/**
 * How the shared motion pass (examples/shared/motion-comfort.ts) treats Pip's camera turns (flash safety, WCAG 2.3.1). The
 * player judges the next jump by the edges of trees, pillars and platforms, so the smear covers two frames of motion at
 * 60 Hz and at most 3.5% of the picture, half of `SHORT_SMEAR`. The brightness limit does the rest of the work.
 */
import type { ComfortStrength } from "../../../../examples/shared/motion-comfort";

export const TURN_COMFORT: ComfortStrength = {
  from: 0.25, full: 0.42, smear: { seconds: 0.03, longest: 0.035, spacing: 6, taps: 8, behind: 0.15 },
  limit: { knee: 0.006, bright: 0.02, dark: 0.03 }, gain: [0.25, 3], centre: 1
};
