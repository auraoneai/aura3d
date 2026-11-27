// Rooftop Buckets art direction: the authored court scene passes auditArtDirection
// and writes art/direction.audit.json for the `art-direction` game-check.
import { describe, expect, it } from "vitest";
import type { AuraApp } from "@aura3d/engine";
import { assetManifestLike, auditArtDirection, snapshotForAudit } from "@aura3d/game/art";
import direction from "../../art/direction";
import manifest from "../../aura.assets.json";
import { writeArtDirectionAudit } from "../../../../tools/game-checks/lib/art-direction.mjs";
import { COURT_SPOTS } from "../../src/gameplay/court";
import { buildRooftopScene } from "../../src/scene";

describe("rooftop-buckets art direction", () => {
  it("the authored court scene has no art-direction violations", () => {
    const authored = buildRooftopScene(COURT_SPOTS[1]!).toJSON();
    const snapshot = snapshotForAudit({ scene: authored } as unknown as AuraApp, assetManifestLike(manifest));
    const violations = auditArtDirection(direction, snapshot);
    writeArtDirectionAudit("apps/showcase-rooftop-buckets/art/direction.ts", { direction, snapshot, violations });
    expect(violations).toEqual([]);
    const keys = snapshot.models.map((m) => m.assetKey);
    expect(keys).toEqual(expect.arrayContaining(["rooftopShooterA", "rooftopDefenderA", "rooftopCourtProp", "rooftopBall"]));
    // The low-detail generated skyline blocks and the torn practice hoop are not mounted (procedural plant instead).
    expect(keys).not.toContain("rooftopSkylineProp");
    expect(keys).not.toContain("rooftopHoop");
    expect(keys).not.toContain("rooftopDefender");
    expect(keys).not.toContain("rooftopLayupScorer");
  });
});
