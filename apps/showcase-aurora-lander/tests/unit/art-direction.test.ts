// Aurora Lander art direction passes auditArtDirection on the authored scene
// and writes art/direction.audit.json for the `art-direction` game-check.
import { describe, expect, it } from "vitest";
import direction from "../../art/direction";
import { auditArtDirection, assetManifestLike, snapshotForAudit } from "@aura3d/game/art";
import { writeArtDirectionAudit } from "../../../../tools/game-checks/lib/art-direction.mjs";
import manifest from "../../aura.assets.json";
import { scene } from "@aura3d/engine";
import { buildScene } from "../../src/scene";
import { SITES } from "../../src/gameplay/sites";

describe("aurora-lander art direction", () => {
  it("the authored polar-night scene has no art-direction violations", () => {
    // Same composition the app mounts: scene().addMany(buildScene(...)).
    const { nodes } = scene().addMany(buildScene(SITES[0]!.spawn)) as unknown as { nodes: unknown[] };
    const snapshot = snapshotForAudit({ scene: { nodes } } as never, assetManifestLike(manifest));
    const violations = auditArtDirection(direction, snapshot);
    writeArtDirectionAudit("apps/showcase-aurora-lander/art/direction.ts", { direction, snapshot, violations });
    expect(snapshot.hasAmbient).toBe(false);
    expect(snapshot.lights.filter((l) => l.shadow)).toHaveLength(1);
    expect(snapshot.models.map((m) => m.assetKey)).toEqual(expect.arrayContaining(["auroraLanderB", "auroraAstronautA"]));
    expect(violations).toEqual([]);
  });
});
