// Patrol Wing art direction passes auditArtDirection on the authored scene and
// writes art/direction.audit.json for the `art-direction` game-check.
import { describe, expect, it } from "vitest";
import direction from "../../art/direction";
import { auditArtDirection, assetManifestLike, snapshotForAudit } from "@aura3d/game/art";
import { writeArtDirectionAudit } from "../../../../tools/game-checks/lib/art-direction.mjs";
import manifest from "../../aura.assets.json";
import { buildPatrolScene } from "../../src/scene";

describe("patrol-wing art direction", () => {
  it("the authored island scene has no art-direction violations", () => {
    const built = buildPatrolScene() as unknown as { nodes: unknown[] };
    const snapshot = snapshotForAudit({ scene: { nodes: built.nodes } } as never, assetManifestLike(manifest));
    const violations = auditArtDirection(direction, snapshot);
    writeArtDirectionAudit("apps/showcase-patrol-wing/art/direction.ts", { direction, snapshot, violations });
    expect(snapshot.hasAmbient).toBe(false);
    expect(snapshot.lights.filter((l) => l.shadow)).toHaveLength(1);
    expect(snapshot.models.map((m) => m.assetKey)).toContain("patrolPlaneB");
    expect(violations).toEqual([]);
  });
});
