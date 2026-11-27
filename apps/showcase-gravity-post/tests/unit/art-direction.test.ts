// Gravity Post art direction passes auditArtDirection on the authored orbital
// chart and writes art/direction.audit.json for the `art-direction` game-check.
import { describe, expect, it } from "vitest";
import direction from "../../art/direction";
import { auditArtDirection, assetManifestLike, snapshotForAudit } from "@aura3d/game/art";
import { writeArtDirectionAudit } from "../../../../tools/game-checks/lib/art-direction.mjs";
import manifest from "../../aura.assets.json";
import { buildGravityWorld } from "../../src/world";
import { CONTRACTS } from "../../src/gameplay/contracts";
import { createPodRuntime, resetPodForContract } from "../../src/gameplay/pod";

describe("gravity-post art direction", () => {
  it("the authored orbital chart has no art-direction violations", () => {
    const pod = createPodRuntime(CONTRACTS[0]!.originStationId, 1);
    resetPodForContract(pod, CONTRACTS[0]!);
    const built = buildGravityWorld({ contractIndex: 0, pod, aimYaw: 0 }) as unknown as { nodes: unknown[] };
    const snapshot = snapshotForAudit({ scene: { nodes: built.nodes } } as never, assetManifestLike(manifest));
    const violations = auditArtDirection(direction, snapshot);
    writeArtDirectionAudit("apps/showcase-gravity-post/art/direction.ts", { direction, snapshot, violations });
    expect(snapshot.hasAmbient).toBe(false);
    const keys = snapshot.models.map((m) => m.assetKey);
    expect(keys).toEqual(expect.arrayContaining(["gravityPostalShipB", "gravityMailBuoy", "gravityServiceDrone"]));
    // Only route-local Idol assets are mounted: no third-party attribution is owed in-game.
    expect(keys.every((k) => (manifest as { assets: { id: string }[] }).assets.some((a) => a.id === k))).toBe(true);
    expect(violations).toEqual([]);
  });
});
