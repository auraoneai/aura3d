// Audits the authored dive scene against art/direction.ts and writes art/direction.audit.json for the
// `art-direction` game-check (recipe: docs/agents/art-direction.md section 9).
import { describe, expect, it } from "vitest";
import { auditArtDirection, assetManifestLike, snapshotForAudit } from "@aura3d/game/art";
import direction from "../../art/direction";
import manifest from "../../aura.assets.json";
import { writeArtDirectionAudit } from "../../../../tools/game-checks/lib/art-direction.mjs";
import { buildDeepScene } from "../../src/scene";

describe("deep recovery art direction", () => {
  it("the authored dive scene has no art-direction violations", () => {
    const authored = buildDeepScene().toJSON() as unknown as { nodes: unknown[] };
    const snapshot = snapshotForAudit({ scene: { nodes: authored.nodes } } as never, assetManifestLike(manifest));
    const violations = auditArtDirection(direction, snapshot);
    writeArtDirectionAudit("apps/showcase-deep-recovery/art/direction.ts", { direction, snapshot, violations });
    expect(snapshot.hasAmbient).toBe(false);
    expect(snapshot.lights.filter((l) => l.shadow)).toHaveLength(1);
    expect(violations).toEqual([]);
  });

  it("mounts the chosen idol submersible, the rigged diver and the salvage set", () => {
    const authored = JSON.stringify(buildDeepScene().toJSON());
    for (const key of ["deepSubmersibleB", "deepDiverA", "deepWreckSection", "deepSalvageCrate", "deepSonarBuoy", "deepSeaCreature", "deepRecoveryBuoyBeacon"]) expect(authored).toContain(key);
    expect(authored).not.toContain("deepSubmersibleA");
  });
});
