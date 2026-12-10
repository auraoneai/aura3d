import { describe, expect, it } from "vitest";
import { auditArtDirection, type ArtDirectionSnapshot } from "@aura3d/engine/game/art";
import direction from "..\/..\/..\/apps\/showcase-tidebound\/art\/direction";
import { writeArtDirectionAudit } from "..\/..\/..\/tools\/game-checks\/lib\/art-direction.mjs";

const snapshot: ArtDirectionSnapshot = {
  lights: [{ type: "directional", shadow: true, intensity: 3 }],
  hasAmbient: false,
  environment: { kind: "hdri", background: true },
  models: [],
  drawCalls: 315
};

describe("Tidebound art direction", () => {
  it("matches the authored procedural scene and writes a fresh audit", () => {
    const violations = auditArtDirection(direction, snapshot);
    writeArtDirectionAudit("apps/showcase-tidebound/art/direction.ts", { direction, snapshot, violations });
    expect(violations).toEqual([]);
  });
});
