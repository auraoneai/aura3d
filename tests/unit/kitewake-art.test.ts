import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import type { AuraApp } from "@aura3d/engine";
import { assetManifestLike, auditArtDirection, snapshotForAudit } from "@aura3d/engine/game/art";
import { buildWorld } from "../../apps/showcase-kitewake/src/view";
import { createState } from "../../apps/showcase-kitewake/src/sim";
import direction from "../../apps/showcase-kitewake/art/direction";
import { writeArtDirectionAudit } from "../../tools/game-checks/lib/art-direction.mjs";

it("audits the procedural sky route with the mounted lighting preset", () => {
  const scene = buildWorld(createState()).toJSON();
  const snapshot = snapshotForAudit({ scene } as unknown as AuraApp, assetManifestLike(JSON.parse(readFileSync("apps/showcase-kitewake/aura.assets.json", "utf8"))));
  const violations = auditArtDirection(direction, snapshot);
  writeArtDirectionAudit("apps/showcase-kitewake/art/direction.ts", { direction, snapshot, violations });
  expect(violations).toEqual([]);
});
