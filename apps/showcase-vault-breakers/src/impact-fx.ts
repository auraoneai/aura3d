import { fxKindCapacity, type GameFxLayerLike } from "@aura3d/engine/game";

export const IMPACT_FX = {
  bumper: { kind: "ring", color: "#ffd24d", count: 10 },
  sling: { kind: "spark", color: "#ff6a00", count: 8 }
} as const;

export function warmImpactFx(fx: Pick<GameFxLayerLike, "burst">): void {
  // createGame uses the high-tier pool. A single particle warms the shader
  // but leaves only 16 matrix slots. Overlapping impacts can use every slot.
  // Seed separately and keep the warm particles beneath the opaque playfield.
  const count = fxKindCapacity("high");
  for (const { kind, color } of Object.values(IMPACT_FX)) {
    fx.burst(kind, [0, -0.6, 0], { count, speed: 0, color, seed: 1 });
  }
}
