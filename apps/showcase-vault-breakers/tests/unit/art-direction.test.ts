// Vault Breakers art direction: the authored table scene passes auditArtDirection
// and writes art/direction.audit.json for the `art-direction` game-check.
import { describe, expect, it } from "vitest";
import type { AuraApp } from "@aura3d/engine";
import { assetManifestLike, auditArtDirection, snapshotForAudit } from "@aura3d/game/art";
import direction from "../../art/direction";
import manifest from "../../aura.assets.json";
import { writeArtDirectionAudit } from "../../../../tools/game-checks/lib/art-direction.mjs";
import { createTableSimulation } from "../../src/gameplay/table";
import { buildVaultScene } from "../../src/scene";

describe("vault-breakers art direction", () => {
  it("the authored table scene has no art-direction violations", () => {
    const authored = buildVaultScene(createTableSimulation()).toJSON();
    const snapshot = snapshotForAudit({ scene: authored } as unknown as AuraApp, assetManifestLike(manifest));
    const violations = auditArtDirection(direction, snapshot);
    writeArtDirectionAudit("apps/showcase-vault-breakers/art/direction.ts", { direction, snapshot, violations });
    expect(violations).toEqual([]);
    expect(snapshot.models.map((m) => m.assetKey)).toEqual(expect.arrayContaining(["vaultPremiumTable", "vaultFlipperTrim", "vaultDoorMassive"]));
  });
});
