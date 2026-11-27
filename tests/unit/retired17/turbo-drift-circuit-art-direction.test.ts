// Turbo Drift Circuit art direction: the direction validates, the authored
// scene the route mounts passes auditArtDirection, and the audit record the
// `art-direction` game-check reads is rewritten beside art/direction.ts.
import { describe, expect, it } from "vitest";
import type { AuraApp } from "@aura3d/engine";
import { game } from "@aura3d/engine";
import { assetManifestLike, auditArtDirection, defineArtDirection, snapshotForAudit } from "@aura3d/game/art";
import direction from "../../../apps/showcase-turbo-drift-circuit/art/direction";
import manifest from "../../../apps/showcase-turbo-drift-circuit/aura.assets.json";
import { PLAYER_START, TURBO_KIT_OPTIONS, buildTurboScene } from "../../../apps/showcase-turbo-drift-circuit/src/scene";
import { SEPARATE_WHEELS } from "../../../apps/showcase-turbo-drift-circuit/src/car-assembly";
import { writeArtDirectionAudit } from "../../../tools/game-checks/lib/art-direction.mjs";

describe("turbo-drift-circuit art direction", () => {
  it("is a valid racing direction with a shadowed directional key and IBL fill", () => {
    expect(() => defineArtDirection(direction)).not.toThrow();
    expect(direction.genre).toBe("racing");
    expect(direction.lighting.key.type).toBe("directional");
    expect(direction.lighting.fill).toBe("ibl");
    expect(direction.assets.map((a) => a.assetKey)).toContain("turboHeroCarC");
  });

  it("passes auditArtDirection on the authored scene and writes art/direction.audit.json", () => {
    const kit = game.racing({ ...TURBO_KIT_OPTIONS, startProgress: PLAYER_START });
    const built = buildTurboScene({ racingLine: kit.surfaceQuery, separateWheels: SEPARATE_WHEELS });
    const authored = built.toJSON() as AuraApp["scene"];
    const snapshot = snapshotForAudit({ scene: authored } as unknown as AuraApp, assetManifestLike(manifest));
    const violations = auditArtDirection(direction, snapshot);
    writeArtDirectionAudit("apps/showcase-turbo-drift-circuit/art/direction.ts", { direction, snapshot, violations });
    expect(snapshot.hasAmbient).toBe(false);
    expect(snapshot.environment.kind).not.toBe("none");
    // Paid idol set on screen as body-only cars plus their own cut wheels
    // (the baked body remains for the ghost); no free-library car. The
    // generated turboPitGantry is not mounted: its derived bytes render as
    // shattered chrome columns and its re-derive has not passed, so the start
    // line carries the procedural gantry (src/scene.ts startFinishGantry).
    const keys = snapshot.models.map((m) => m.assetKey);
    expect(keys).toEqual(expect.arrayContaining([
      "turboHeroCarCBody", "turboRivalCarABody", "turboHeroCarCWheel", "turboRivalCarAWheel",
      "turboHeroCarC", "turboCornerMarker", "turboWheel"
    ]));
    // The world is the original procedural circuit; the retired CC-BY kart-circuit GLB is not mounted.
    expect(keys).not.toContain("trackModel");
    expect(keys).not.toContain("turboPitGantry");
    expect(keys).not.toContain("carModel");
    expect(violations).toEqual([]);
  });

  it("the start-finish gantry is a multi-part, multi-material build with no lettering (PRD §7.8)", () => {
    const kit = game.racing({ ...TURBO_KIT_OPTIONS, startProgress: PLAYER_START });
    type Node = { name?: string; material?: { name?: string }; children?: Node[] };
    const nodes = (buildTurboScene({ racingLine: kit.surfaceQuery, separateWheels: SEPARATE_WHEELS }).toJSON() as { nodes: Node[] }).nodes;
    const gantry = nodes.find((n) => n.name === "start finish gantry");
    expect(gantry).toBeDefined();
    const parts = gantry!.children ?? [];
    const names = parts.map((p) => p.name ?? "");
    for (const part of ["gantry leg left", "gantry leg right", "gantry beam", "gantry lights bar", "gantry sign panel"]) expect(names).toContain(part);
    expect(new Set(parts.map((p) => p.material?.name)).size).toBeGreaterThanOrEqual(5);
    expect(JSON.stringify(gantry)).not.toMatch(/"text"|label\(/);
  });

  it("the route mounts body-only cars with four of their own cut wheels each (PRD §4.2.3)", () => {
    expect(SEPARATE_WHEELS).toEqual({ player: true, rival: true });
    const kit = game.racing({ ...TURBO_KIT_OPTIONS, startProgress: PLAYER_START });
    const json = JSON.stringify(buildTurboScene({ racingLine: kit.surfaceQuery, separateWheels: SEPARATE_WHEELS }).toJSON());
    for (const label of ["player", "rival"]) {
      for (const id of ["frontLeft", "frontRight", "rearLeft", "rearRight"]) expect(json).toContain(`${label} wheel hub ${id}`);
    }
    expect(json).toContain("turboHeroCarCBody");
    expect(json).toContain("turboRivalCarABody");
  });
});
