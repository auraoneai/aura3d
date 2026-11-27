// Audits the authored gallery scene against art/direction.ts and writes art/direction.audit.json for the
// `art-direction` game-check (recipe: docs/agents/art-direction.md section 9).
import { describe, expect, it } from "vitest";
import { auditArtDirection, assetManifestLike, snapshotForAudit } from "@aura3d/game/art";
import direction from "../../art/direction";
import manifest from "../../aura.assets.json";
import { writeArtDirectionAudit } from "../../../../tools/game-checks/lib/art-direction.mjs";
import { buildGalleryScene } from "../../src/scene";

describe("gallery shift art direction", () => {
  it("the authored two-floor gallery scene has no art-direction violations", () => {
    const authored = buildGalleryScene().toJSON() as unknown as { nodes: unknown[] };
    const snapshot = snapshotForAudit({ scene: { nodes: authored.nodes } } as never, assetManifestLike(manifest));
    const violations = auditArtDirection(direction, snapshot);
    writeArtDirectionAudit("apps/showcase-gallery-shift/art/direction.ts", { direction, snapshot, violations });
    expect(snapshot.hasAmbient).toBe(false);
    expect(snapshot.lights.filter((l) => l.shadow)).toHaveLength(1);
    expect(violations).toEqual([]);
  });

  it("mounts the paid idol parts and no free-library stand-ins", () => {
    const authored = JSON.stringify(buildGalleryScene().toJSON());
    for (const key of ["galleryThiefA", "galleryGuardA", "galleryLaserPost", "gallerySecurityCamera", "galleryDisplayCase", "galleryExhibitGem", "galleryExhibitMask", "galleryExhibitStatue", "galleryExhibitVase"]) expect(authored).toContain(key);
    expect(authored).not.toMatch(/quaternius/i);
  });
});
