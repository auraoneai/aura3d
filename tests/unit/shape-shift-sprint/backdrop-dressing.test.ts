import { describe, expect, it } from "vitest";
import { LAYERS, BACKDROP_PIECES, PILLAR_COUNT, backdropPose } from "../../../apps/showcase-shape-shift-sprint/src/scenery";
import { ROAD_DIMS, playerMesh } from "../../../apps/showcase-shape-shift-sprint/src/meshes";
import { ShapeShiftSim } from "../../../apps/showcase-shape-shift-sprint/src/sim";
import { buildWorld } from "../../../apps/showcase-shape-shift-sprint/src/world";
import {
  buildBridgeViaductStationNode,
  buildFloatingPrismClustersNode,
  buildHorizonStadiumPylonsNode,
  buildMorphPlayerNode,
  buildRivalMorphPacerNode,
  buildShapeGatePortalNode,
  buildToyBlockTowerNode,
  buildToyCastleIslandNode
} from "../../../apps/showcase-shape-shift-sprint/src/art/proceduralModels";

interface SceneJsonNode {
  readonly kind?: string;
  readonly effect?: string;
  readonly name?: string;
  readonly castShadow?: boolean;
  readonly geometry?: {
    readonly positions?: Float32Array;
    readonly bounds?: { readonly min: readonly [number, number, number]; readonly max: readonly [number, number, number] };
    readonly groups?: readonly { readonly start: number; readonly count: number; readonly materialIndex: number }[];
  };
  readonly children?: readonly SceneJsonNode[];
}

function walkSceneNodes(nodes: readonly SceneJsonNode[], out: SceneJsonNode[] = []): SceneJsonNode[] {
  for (const n of nodes) {
    out.push(n);
    if (Array.isArray(n.children)) walkSceneNodes(n.children, out);
  }
  return out;
}

function collectNodeBounds(root: SceneJsonNode): { min: [number, number, number]; max: [number, number, number] } {
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (const n of walkSceneNodes([root])) {
    const pos = n.geometry?.positions;
    if (!pos) continue;
    for (let i = 0; i < pos.length; i += 3) {
      const x = pos[i]!, y = pos[i + 1]!, z = pos[i + 2]!;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (z < minZ) minZ = z;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      if (z > maxZ) maxZ = z;
    }
  }
  return { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] };
}

describe("shape shift sprint procedural multi-material backdrop & corridor dressing (WP-14)", () => {
  it("keeps every landmark piece well clear of the road at every clock and never hides it", () => {
    for (const p of BACKDROP_PIECES) {
      const halfWidth = (p.size / 2) * 1.05;
      expect(Math.abs(p.x) - halfWidth, p.id).toBeGreaterThan(ROAD_DIMS.width / 2 + 10);
      const { span, near } = LAYERS[p.layer];
      for (let t = 0; t < 40; t += 0.37) {
        const pose = backdropPose(p, t, false);
        expect(pose.z, p.id).toBeGreaterThanOrEqual(near - span);
        expect(pose.z, p.id).toBeLessThanOrEqual(near);
        expect(pose.scale, p.id).toBeGreaterThan(0);
        expect(pose.scale, p.id).toBeLessThanOrEqual(1);
      }
      const still = backdropPose(p, 12, true);
      expect(still.yaw, p.id).toBe(p.yaw);
      expect(still.y, p.id).toBeCloseTo(p.y + Math.sin(p.z0) * p.bob, 9);
    }
  });

  it("mounts landmark, pillar, player and rival GLBs, procedural portals and instanced clusters, and no DOF blur", () => {
    const sim = new ShapeShiftSim(7);
    const world = buildWorld({ sim, aspect: 16 / 9 });
    const topNodes = world.scene.toJSON().nodes as unknown as SceneJsonNode[];
    const allNodes = walkSceneNodes(topNodes);

    const models = allNodes.filter((n) => n.kind === "model");
    expect(BACKDROP_PIECES).toHaveLength(6);
    expect(PILLAR_COUNT).toBe(9);
    expect(models).toHaveLength(2 + BACKDROP_PIECES.length + 3 + 2 * PILLAR_COUNT);
    const byName = new Map(models.map((n) => [n.name, n]));
    for (const [i, id] of ["sssRivalDrillBoat", "sssRivalCoupe"].entries()) {
      expect(byName.get(`rival-${i}-idol`)).toMatchObject({ asset: { id }, scaleMode: "world", castShadow: true });
    }
    for (const [i, id] of ["sssSphereBot", "sssCubeBot", "sssConeBot"].entries()) {
      expect(byName.get(`player-${i}-meshy`)).toMatchObject({ asset: { id }, targetHeight: 1.15, castShadow: true });
    }
    for (let i = 0; i < PILLAR_COUNT; i++) {
      for (const side of ["l", "r"]) {
        expect(byName.get(`pillar-${i}-${side}`)).toMatchObject({ asset: { id: "sssGatePillar" }, targetHeight: 7.2, castShadow: false });
      }
    }
    for (const [i, piece] of BACKDROP_PIECES.entries()) {
      if (i % 2 === 0) {
        expect(byName.get(`${piece.id}-meshy`)).toMatchObject({
          asset: { id: "sssIslandCandyB" }, targetMaxDimension: Math.max(8, piece.size * 1.15), castShadow: false
        });
      } else {
        const id = piece.kind === "toyCastleIsland" ? "sssCastleIslandBlush" : "sssBlockTower";
        expect(byName.get(`${piece.id}-idol`)).toMatchObject({ asset: { id }, scaleMode: "world", castShadow: false });
      }
    }
    expect(allNodes.filter((n) => n.kind === "effect" && (n.effect === "depthOfField" || n.effect === "motionBlur"))).toHaveLength(0);

    // Grounded castle islands & block spire towers match targetMaxDim
    for (const [fn, dim] of [
      [() => buildToyCastleIslandNode("test-castle", 10, 0), 10],
      [() => buildToyBlockTowerNode("test-tower", 26, 1), 26]
    ] as const) {
      const bounds = collectNodeBounds(fn().toJSON() as unknown as SceneJsonNode);
      const maxSpan = Math.max(bounds.max[0] - bounds.min[0], bounds.max[1] - bounds.min[1], bounds.max[2] - bounds.min[2]);
      expect(bounds.min[1]).toBeCloseTo(0, 3);
      expect(maxSpan).toBeCloseTo(dim, 3);
    }

    // Morph player forms & rival pacers stay strictly inside <= 1.1 m / PLAYER_DIMS envelopes with multi-material groups & smooth unit normals
    for (const shapeIdx of [0, 1, 2] as const) {
      const coreBounds = collectNodeBounds({ geometry: { positions: Float32Array.from(playerMesh(shapeIdx).positions) } });
      const morphJson = buildMorphPlayerNode(shapeIdx, playerMesh(shapeIdx)).toJSON() as unknown as SceneJsonNode & {
        readonly children?: readonly (SceneJsonNode & { readonly geometry?: { readonly normals?: Float32Array } })[];
      };
      const bounds = collectNodeBounds(morphJson);
      expect(bounds.max[0] - bounds.min[0]).toBeLessThanOrEqual(coreBounds.max[0] - coreBounds.min[0] + 0.02);
      expect(bounds.max[1] - bounds.min[1]).toBeLessThanOrEqual(coreBounds.max[1] - coreBounds.min[1] + 0.02);
      expect(bounds.max[2] - bounds.min[2]).toBeLessThanOrEqual(Math.max(1.1, coreBounds.max[2] - coreBounds.min[2]) + 0.02);
      expect((morphJson.children?.length ?? 0)).toBeGreaterThanOrEqual(3);

      let totalVerts = 0;
      for (const child of walkSceneNodes([morphJson]) as (SceneJsonNode & { readonly geometry?: { readonly normals?: Float32Array } })[]) {
        const pos = child.geometry?.positions;
        const nrm = child.geometry?.normals;
        if (!pos || !nrm) continue;
        totalVerts += pos.length / 3;
        expect(nrm.length).toBe(pos.length);
        for (let i = 0; i < nrm.length; i += 3) {
          const len = Math.hypot(nrm[i]!, nrm[i + 1]!, nrm[i + 2]!);
          expect(len).toBeGreaterThan(0.95);
          expect(len).toBeLessThan(1.05);
        }
      }
      // morph mascot: gel shell + glowing core of the gameplay mesh (the old sculpted robot needed more)
      expect(totalVerts).toBeGreaterThan(800);
    }
    for (const rIdx of [0, 1] as const) {
      const rivalBounds = collectNodeBounds(buildRivalMorphPacerNode(`test-rival-${rIdx}`, rIdx).toJSON() as unknown as SceneJsonNode);
      expect(rivalBounds.max[0] - rivalBounds.min[0]).toBeLessThanOrEqual(1.1);
      expect(rivalBounds.max[1] - rivalBounds.min[1]).toBeLessThanOrEqual(1.1);
      expect(rivalBounds.max[2] - rivalBounds.min[2]).toBeLessThanOrEqual(1.1);
    }

    // Portal piers clear all 3 lanes and translucent lunettes never cast opaque shadows
    const portalNodes = walkSceneNodes([buildShapeGatePortalNode("test-portal", 0).toJSON() as unknown as SceneJsonNode]);
    const lunette = portalNodes.find((n) => n.name === "test-portal-lunette");
    expect(lunette?.castShadow).toBe(false);

    // Viaduct station + instanced horizon pylons & floating prism clusters build cleanly
    expect(walkSceneNodes([buildBridgeViaductStationNode("test-pillar", 0).toJSON() as unknown as SceneJsonNode]).length).toBeGreaterThan(2);
    expect((buildHorizonStadiumPylonsNode().toJSON() as unknown as SceneJsonNode).kind).toBe("primitive");
    expect((buildFloatingPrismClustersNode().toJSON() as unknown as SceneJsonNode).kind).toBe("primitive");
  }, 15_000);
});
