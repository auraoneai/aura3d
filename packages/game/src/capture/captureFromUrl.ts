/**
 * capture/captureFromUrl.ts — PRD-09 day-0.
 *
 * Parses the C-24 scenario params (`scenario`, `seed`, `freezeAt`,
 * `cameraPose`). The legacy `?capture=review|overview` lens is gone: it is
 * never read, so it has no effect and the route renders its shipped (play)
 * view. Not reading it matters — the capture harness's forbidden-param probe
 * (PRD-12 §6.6 / T5.2) fails any game that reads `capture`, `review`,
 * `overview` or the debug params (T0-29 crash table, #979).
 */

import type { CaptureContext } from "@aura3d/engine";

/**
 * Reads the capture parameters of a page URL: `?scenario=`, `?seed=`, `?freezeAt=` and `?cameraPose=`. With none of
 * them (or no URL) it returns `{ mode: "play" }`; otherwise `mode` is `"scenario"` and each present parameter is
 * filled in, `seed` and `freezeAt` converted with `Number` (so a non-numeric value becomes `NaN`). Pure: it never
 * reads `location` itself. `createGame` calls it once and exposes the result as `game.capture`.
 * @example
 * ```ts
 * import { captureFromUrl } from "@aura3d/engine/game/capture";
 *
 * const capture = captureFromUrl(new URL(location.href));
 * if (capture.mode === "scenario") {
 *   console.log(capture.scenario, capture.seed); // "?scenario=boss&seed=42" gives "boss", 42
 * }
 * ```
 */
export function captureFromUrl(url?: URL): CaptureContext {
  if (url === undefined || typeof URL === "undefined") return { mode: "play" };
  const params = url.searchParams;
  const scenario = params.get("scenario") ?? undefined;
  const seedRaw = params.get("seed");
  const freezeAtRaw = params.get("freezeAt");
  const cameraPose = params.get("cameraPose") ?? undefined;
  if (scenario === undefined && seedRaw === null && freezeAtRaw === null && cameraPose === undefined) {
    return { mode: "play" };
  }
  return {
    mode: "scenario",
    scenario,
    seed: seedRaw !== null ? Number(seedRaw) : undefined,
    freezeAt: freezeAtRaw !== null ? Number(freezeAtRaw) : undefined,
    cameraPose
  };
}
