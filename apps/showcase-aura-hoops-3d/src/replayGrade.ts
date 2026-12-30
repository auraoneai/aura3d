import type { AuraApp } from "@aura3d/engine";

/**
 * Flash safety (WCAG 2.3.1) of the Jam-dunk replay on a phone held upright. Its camera follows the ball up while it swings round, so
 * light bars, crowd, board and players sweep through a frame only 13 degrees wide and each spot went light and dark up to eight times
 * a second. Less contrast and half the light keep the same sweep under the limit; the extra saturation keeps the jerseys and the ball
 * in their own colours. Contrast alone was not enough: one recorded replay fell from 0.55 of the window to about 0.14, another still
 * reached 0.29 (limit 0.25). With the light halved too, both are estimated under 0.1.
 */
export const REPLAY_CONTRAST = 0.65, REPLAY_SATURATION = 1.25, REPLAY_LIGHT = 0.5;

/**
 * Live play on an upright screen. At Rucker Park the camera slides with the ball through a finish, and white lines, red paint and players
 * pass each spot up to seven times a second: two recorded runs flashed over 0.37 and 0.32 of the window, and over 0.27 and 0.31 in
 * saturated red. With this contrast both are estimated at 0.16 and no red. Held for the whole of play, so nothing switches at a finish.
 */
export const LIVE_CONTRAST = 0.75, LIVE_SATURATION = 1.1;
const LIVE_COURTS: ReadonlySet<string> = new Set(["rucker"]);

export interface CourtGrade { readonly contrast: number; readonly saturation: number }
/** `gain` scales the light before tone mapping. No court sets one, so 1 is every court's own. */
export interface DrawnGrade extends CourtGrade { readonly gain: number }

/** The court's grade, softened on an upright screen: in the replay on every court, in live play at Rucker Park. A wide screen keeps its own. */
export function replayGrade({ contrast, saturation }: CourtGrade, view: { readonly replay: boolean; readonly aspect: number; readonly court: string }): DrawnGrade {
  if (view.aspect < 1 && view.replay) return { contrast: contrast * REPLAY_CONTRAST, saturation: saturation * REPLAY_SATURATION, gain: REPLAY_LIGHT };
  if (view.aspect < 1 && LIVE_COURTS.has(view.court)) return { contrast: contrast * LIVE_CONTRAST, saturation: saturation * LIVE_SATURATION, gain: 1 };
  return { contrast, saturation, gain: 1 };
}

/**
 * Sends the grade to the colour-grade stage that already runs, only when it changes and never on a screen that stays wide. Call it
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
