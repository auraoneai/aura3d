// Bank Shot art direction: the authored hall scene passes auditArtDirection and
// writes art/direction.audit.json for the `art-direction` game-check.
import { describe, expect, it } from "vitest";
import type { AuraApp } from "@aura3d/engine";
import { assetManifestLike, auditArtDirection, snapshotForAudit } from "@aura3d/game/art";
import direction from "../../art/direction";
import manifest from "../../aura.assets.json";
import { writeArtDirectionAudit } from "../../../../tools/game-checks/lib/art-direction.mjs";
import { buildBankScene } from "../../src/scene";

describe("bank-shot art direction", () => {
  it("the authored hall scene has no art-direction violations", () => {
    const authored = buildBankScene("/hdri.hdr").toJSON();
    const snapshot = snapshotForAudit({ scene: authored } as unknown as AuraApp, assetManifestLike(manifest));
    const violations = auditArtDirection(direction, snapshot);
    writeArtDirectionAudit("apps/showcase-bank-shot/art/direction.ts", { direction, snapshot, violations });
    expect(violations).toEqual([]);
    expect(snapshot.lights.filter((light) => light.shadow)).toHaveLength(1);
    expect(snapshot.hasAmbient).toBe(false);
  });
});
