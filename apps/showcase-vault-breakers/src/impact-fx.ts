import type { GameFxLayerLike } from "@aura3d/engine/game";

export const IMPACT_FX = {
  bumper: { kind: "ring", color: "#ffd24d", count: 10 },
  sling: { kind: "spark", color: "#ff6a00", count: 8 }
} as const;

export function warmImpactFx(fx: Pick<GameFxLayerLike, "burst">): void {
  // The primitive pools start hidden. Draw one instance per shape below the opaque
  // playfield so first contact reuses its layout and shaders. A separate seed keeps
  // these particles from advancing the random stream for real hits.
  for (const { kind, color } of Object.values(IMPACT_FX)) {
    fx.burst(kind, [0, -0.6, 0], { count: 1, speed: 0, color, seed: 1 });
  }
}
