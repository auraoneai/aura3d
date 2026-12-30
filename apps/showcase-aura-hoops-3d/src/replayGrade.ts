import type { AuraApp } from "@aura3d/engine";

/**
 * Flash safety (WCAG 2.3.1) of the Jam-dunk replay on a phone held upright. Its camera follows the ball up while it swings round, so
 * light bars, crowd, board and players sweep through a frame only 13 degrees wide and each spot went light and dark up to eight times
 * a second. With less contrast the same sweep stays under the limit; the extra saturation keeps the jerseys and the ball in their own
 * colours. On the recorded clip the flashing area fell from 0.55 of the window to about 0.13 (limit 0.25); x0.75 still failed.
 */
export const REPLAY_CONTRAST = 0.65, REPLAY_SATURATION = 1.25;

export interface CourtGrade { readonly contrast: number; readonly saturation: number }

/** The court's grade, softened while the replay draws on an upright screen. A wide screen passes and keeps its grade. */
export function replayGrade({ contrast, saturation }: CourtGrade, view: { readonly replay: boolean; readonly aspect: number }): CourtGrade {
  return view.replay && view.aspect < 1 ? { contrast: contrast * REPLAY_CONTRAST, saturation: saturation * REPLAY_SATURATION } : { contrast, saturation };
}

/**
 * Sends the grade to the colour-grade stage that already runs, only when it changes and never before a replay first softened it. Call it
 * for every drawn frame: the values sent stay until the next ones, also on another court.
 */
export function createReplayGrade(): (post: Pick<NonNullable<AuraApp["post"]>, "setEffect"> | undefined, court: CourtGrade, view: Parameters<typeof replayGrade>[1]) => void {
  let sent: CourtGrade | undefined;
  return (post, court, view) => {
    const want = replayGrade(court, view), now = sent ?? court;
    if (!post || (want.contrast === now.contrast && want.saturation === now.saturation)) return;
    try {
      post.setEffect("colorGrade", { contrast: want.contrast, saturation: want.saturation });
      sent = want;
    } catch { /* a post surface without runtime control keeps the court's grade */ }
  };
}
