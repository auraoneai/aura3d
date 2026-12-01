/**
 * 5.0.3 A1: real loading progress for Cross Hop's 26 critter, traffic and prop GLBs (about 44 MB).
 *
 * The 5.0.2 pass only set the shell bar to 5 percent and then jumped to 100 percent. 5.0.3 watched resource timing for
 * finished `.glb` downloads; since 5.8.0 main.ts reads the app's own loading manager (`app.loading` item counts) and
 * maps them through these pure helpers. Nothing here touches the simulation, the scene or any asset id.
 */

/** Bar range owned by model downloads; 0..FLOOR is mount start, CEIL..1 is "first frame drawn". */
export const MODEL_PROGRESS_FLOOR = 0.08;
export const MODEL_PROGRESS_CEIL = 0.92;

/** Distinct GLB urls in an `aura-assets` style map. */
export function modelUrls(assetMap: Readonly<Record<string, unknown>>): string[] {
  const out = new Set<string>();
  for (const value of Object.values(assetMap)) {
    const url = (value as { url?: unknown } | null)?.url;
    if (typeof url === "string" && /\.glb(\?|#|$)/i.test(url)) out.add(url);
  }
  return [...out];
}

/** Bar fraction for `done` of `total` finished model downloads; never reaches CEIL by itself. */
export function modelProgressFraction(done: number, total: number): number {
  if (!(total > 0)) return MODEL_PROGRESS_FLOOR;
  const ratio = Math.min(1, Math.max(0, done / total));
  return MODEL_PROGRESS_FLOOR + (MODEL_PROGRESS_CEIL - MODEL_PROGRESS_FLOOR) * ratio;
}

export function modelLabel(done: number, total: number): string {
  return total > 0 ? `Loading Cross Hop (${Math.min(done, total)}/${total} models)` : "Loading Cross Hop";
}
