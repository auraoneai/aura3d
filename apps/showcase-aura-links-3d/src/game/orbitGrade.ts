import type { AuraApp } from "@aura3d/engine";
import type { CamMode } from "./flow";
import type { CourseId } from "./types";

/**
 * Flash safety (WCAG 2.3.1) of the hole-out orbit on a phone held upright. The frame is only about 14 degrees wide there, so the
 * light and dark leaf clusters of the trees behind the green fill the top of it and sweep past: each spot went light and dark up to
 * seven times a second. With less contrast the same sweep stays under the limit. A 16:9 frame passes and keeps its grade.
 */
export const ORBIT_CONTRAST = 0.65;
/** The daylight courses with trees round the green. The night and black-sky courses would only turn grey. */
const WOODED: ReadonlySet<CourseId> = new Set<CourseId>(["stAuroras", "mapleHollow", "cloudTerrace"]);

/** The course's grade contrast, softened while the camera orbits; the ramp from landscape to portrait is the shot camera's. */
export function orbitContrast(contrast: number, view: { readonly course: CourseId; readonly mode: CamMode; readonly aspect: number; readonly reducedMotion: boolean }): number {
  if (view.mode !== "celebrate" || view.reducedMotion || !WOODED.has(view.course)) return contrast;
  const portrait = Math.max(0, Math.min(1, (1.15 - view.aspect) / 0.6));
  return contrast * (1 - (1 - ORBIT_CONTRAST) * portrait);
}

/** Sends the contrast to the grade that already runs, only when it changes, and never before an orbit first softened it. */
export function createOrbitGrade(): (post: Pick<NonNullable<AuraApp["post"]>, "setEffect"> | undefined, contrast: number, view: Parameters<typeof orbitContrast>[1]) => void {
  let sent: number | undefined;
  return (post, contrast, view) => {
    const want = orbitContrast(contrast, view);
    if (!post || want === (sent ?? contrast)) return;
    try {
      post.setEffect("colorGrade", { contrast: want });
      sent = want;
    } catch { /* a post surface without runtime control keeps the course grade */ }
  };
}
