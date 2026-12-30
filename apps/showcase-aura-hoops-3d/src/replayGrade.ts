import type { AuraApp } from "@aura3d/engine";

/**
 * Flash safety (WCAG 2.3.1) of the Jam-dunk replay on a phone held upright. Its camera follows the ball up while it swings round, so
 * light bars, crowd, board and players sweep through a frame only 13 degrees wide and each spot went light and dark up to eight times
 * a second. Less contrast and half the light keep the same sweep under the limit; the extra saturation keeps the jerseys and the ball
 * in their own colours. Contrast alone was not enough: one recorded replay fell from 0.55 of the window to about 0.14, another still
 * reached 0.29 (limit 0.25). With the light halved too, both are estimated under 0.1.
 */
export const REPLAY_CONTRAST = 0.65, REPLAY_SATURATION = 1.25, REPLAY_LIGHT = 0.5;

export interface CourtGrade { readonly contrast: number; readonly saturation: number }
/** `gain` scales the light before tone mapping. No court sets one, so 1 is every court's own. */
export interface DrawnGrade extends CourtGrade { readonly gain: number }

/** The court's grade, softened while the replay draws on an upright screen. A wide screen passes and keeps its grade. */
export function replayGrade({ contrast, saturation }: CourtGrade, view: { readonly replay: boolean; readonly aspect: number }): DrawnGrade {
  return view.replay && view.aspect < 1
    ? { contrast: contrast * REPLAY_CONTRAST, saturation: saturation * REPLAY_SATURATION, gain: REPLAY_LIGHT }
    : { contrast, saturation, gain: 1 };
}

/**
 * Sends the grade to the colour-grade stage that already runs, only when it changes and never before a replay first softened it. Call it
 * for every drawn frame: the values sent stay until the next ones, also on another court.
 */
export function createReplayGrade(): (post: Pick<NonNullable<AuraApp["post"]>, "setEffect"> | undefined, court: CourtGrade, view: Parameters<typeof replayGrade>[1]) => void {
  let sent: DrawnGrade | undefined;
  return (post, court, view) => {
    const want = replayGrade(court, view), now = sent ?? { ...court, gain: 1 };
    if (!post || (want.contrast === now.contrast && want.saturation === now.saturation && want.gain === now.gain)) return;
    try {
      post.setEffect("colorGrade", { contrast: want.contrast, saturation: want.saturation, gain: want.gain });
      sent = want;
    } catch { /* a post surface without runtime control keeps the court's grade */ }
  };
}
