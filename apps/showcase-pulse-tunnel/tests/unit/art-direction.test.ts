// Pulse Tunnel art direction: the authored scene passes auditArtDirection and
// writes art/direction.audit.json for the `art-direction` game-check.
import { describe, expect, it } from "vitest";
import { assetManifestLike, auditArtDirection, snapshotForAudit } from "@aura3d/game/art";
import { writeArtDirectionAudit } from "../../../../tools/game-checks/lib/art-direction.mjs";
import direction from "../../art/direction";
import manifest from "../../aura.assets.json";
import { buildScene } from "../../src/scene";

describe("pulse tunnel art direction", () => {
  it("the authored tunnel scene has no art-direction violations", () => {
    const authored = buildScene().toJSON() as { nodes: unknown[] };
    const snapshot = snapshotForAudit({ scene: { nodes: authored.nodes } } as never, assetManifestLike(manifest));
    const violations = auditArtDirection(direction, snapshot);
    writeArtDirectionAudit("apps/showcase-pulse-tunnel/art/direction.ts", { direction, snapshot, violations });
    expect(snapshot.hasAmbient).toBe(false);
    expect(snapshot.lights.filter((light) => light.shadow)).toHaveLength(1);
    expect(violations).toEqual([]);
  });

  it("gameplay objects use the idol gate and the chosen rider; rejected and stand-in assets are gone", () => {
    const authored = buildScene().toJSON() as { nodes: unknown[] };
    const snapshot = snapshotForAudit({ scene: { nodes: authored.nodes } } as never, assetManifestLike(manifest));
    const mounted = new Set(snapshot.models.map((m) => m.assetKey));
    for (const id of ["pulseGate", "pulseRiderCraftC", "pulseSpeakerPylon"]) expect(mounted.has(id), id).toBe(true);
    for (const id of ["pulseTunnelRib", "pulseBeatPickup", "pulseObstacle", "pulseReactorEncounterWorld", "pulseTerminalSentry", "pulseRiderCraftA"]) expect(mounted.has(id), id).toBe(false);
    expect(direction.signatureEffect).toMatch(/Graze through a gate on the drop/);
  });
});
