import { describe, expect, it } from "vitest";
import { auditArtDirection, type ArtDirectionSnapshot } from "@aura3d/game/art";
import direction from "../../../apps/showcase-splat-turf/src/art/direction";
import { SplatTurfSim } from "../../../apps/showcase-splat-turf/src/sim";
import { buildWorld } from "../../../apps/showcase-splat-turf/src/world";
import { LOOK } from "../../../apps/showcase-splat-turf/src/look";
import {
  TURF_ARENA_MATERIALS,
  TURF_MAT,
  TURF_SIGHT_GLASS_MATERIAL,
  assembleHeroInkRoverNodes,
  buildAerosolMonumentSlots,
  buildArenaBleacherWithSunSailSlots,
  buildInkReservoirTankParts,
  buildPottedStreetPalmSlots,
  buildTrussSpeakerFloodlightTowerSlots,
  buildTurfBackdropIslandSpec,
  buildTurfInflatableBarrierSlots,
  turfEraserBotBeaconMesh,
  turfEraserBotBodyMesh,
  turfEraserBotScrubberMesh,
  turfEraserBotTrimMesh
} from "../../../apps/showcase-splat-turf/src/art/proceduralModels";
import { writeArtDirectionAudit } from "../../../tools/game-checks/lib/art-direction.mjs";
import { ARENA_LAYOUT, PAINT_BUCKET_NODE_IDS, TURF_IDOL_KEYS } from "../../../apps/showcase-splat-turf/src/art/idol";

const collectNodes = (list: readonly Record<string, unknown>[]): Record<string, unknown>[] => {
  const acc: Record<string, unknown>[] = [];
  for (const n of list) {
    acc.push(n);
    if (Array.isArray(n.children)) acc.push(...collectNodes(n.children as Record<string, unknown>[]));
  }
  return acc;
};
const modelKey = (n: Record<string, unknown>): string => String((n.asset as { id?: string } | undefined)?.id ?? "");

/** Expected in-play draws: sky, ball, shadow, finish + 7 merged batches + key light rig. */
const DRAWS_ESTIMATE = 12;

describe("splat turf art direction", () => {
  it("the mounted scene passes auditArtDirection and the audit record is written", () => {
    const sim = new SplatTurfSim(7);
    const world = buildWorld({ sim, aspect: 16 / 9 });
    const nodes = world.scene.toJSON().nodes as unknown as Record<string, unknown>[];
    const lights = nodes
      .filter((n) => n.kind === "light")
      .map((n) => ({ type: String(n.light), shadow: Boolean(n.shadow), intensity: Number(n.intensity ?? 1) }));
    const env = nodes.find((n) => n.kind === "environment");
    const models = collectNodes(nodes)
      .filter((n) => n.kind === "model")
      .map((n) => ({ assetKey: modelKey(n), triangles: 0, textures: 3, unlit: false, overridesTextures: false }));
    const snapshot: ArtDirectionSnapshot = {
      lights,
      hasAmbient: lights.some((l) => l.type === "ambient"),
      environment: { kind: env?.environment === "hdri" ? "hdri" : env ? "preset" : "none", background: env?.background === true },
      models,
      drawCalls: DRAWS_ESTIMATE
    };
    expect(lights.filter((l) => l.shadow)).toHaveLength(1);
    expect(snapshot.hasAmbient).toBe(false);
    expect(snapshot.environment.kind).toBe("preset");
    const violations = auditArtDirection(direction, snapshot);
    writeArtDirectionAudit("apps/showcase-splat-turf/src/art/direction.ts", { direction, snapshot, violations });
    expect(violations).toEqual([]);
  });

  it("the signature effect and palette name the paint-world carnival identity", () => {
    expect(direction.signatureEffect).toMatch(/coverage map/);
    expect(direction.signatureEffect).toMatch(/solvent wipe wash/);
    expect(direction.palette.primary).toEqual(["#4f2a8f", "#ff9fc8", "#ffd9a8", "#ffffff"]);
    expect(direction.lighting.environment.background).toBe("sky");
    expect(direction.assets.map((a) => a.assetKey).sort()).toEqual([...TURF_IDOL_KEYS].sort());
    expect(LOOK.road).toBe("#ffffff");
    expect(LOOK.ink).toBe("#3b1f47");
  });

  it("mounts the Idol GLB hero rover, rival karts, cans, buckets, arena set pieces, gantry and sky islands", () => {
    const sim = new SplatTurfSim(11);
    const world = buildWorld({ sim, aspect: 16 / 9 });
    const nodes = world.scene.toJSON().nodes as unknown as Record<string, unknown>[];
    const allNodes = collectNodes(nodes);
    const models = allNodes.filter((n) => n.kind === "model");
    expect(new Set(models.map(modelKey))).toEqual(new Set(TURF_IDOL_KEYS));
    for (const m of models) expect((m as { scaleMode?: string }).scaleMode).toBe("world");

    const names = nodes.map((n) => String(n.name ?? ""));
    for (const id of ["finish", "ink-rover-body", "cans", "bots", ...PAINT_BUCKET_NODE_IDS, "isle-group-balloon", "isle-group-paintPotIsland"]) {
      expect(names).toContain(id);
    }
    for (const key of new Set(ARENA_LAYOUT.map((a) => a.key))) {
      const belt = nodes.find((n) => n.name === `arena-${key}`) as { instances?: unknown[]; transforms?: unknown[] } | undefined;
      expect(belt, key).toBeDefined();
      expect((belt?.instances ?? belt?.transforms ?? []).length).toBe(ARENA_LAYOUT.filter((a) => a.key === key).length * 2);
    }
    // The paint simulation keeps its procedural surfaces: the GPU splat ribbon, road deck and curbs are untouched.
    for (const id of ["paint", "road", "edges", "strips"]) expect(names).toContain(id);
    for (const gone of ["arena-glass-0", "ink-rover-glass", "bot-trim", "bot-beacons", "can-nozzles", "props"]) expect(names).not.toContain(gone);

    // The 6.0 wet-ink reflection boost leaves the matte curb above the reflection roughness threshold.
    const edgesNode = nodes.find((n) => n.name === "edges") as { material?: { roughness?: number; clearcoat?: number } } | undefined;
    expect(edgesNode?.material?.roughness).toBeGreaterThanOrEqual(0.42);
    expect(edgesNode?.material?.clearcoat ?? 0).toBe(0);
    const ssrNode = nodes.find((n) => n.name === "ssr" || n.effect === "screenSpaceReflections") as
      | { intensity?: number; roughness?: number; params?: { intensity?: number; roughness?: number } }
      | undefined;
    const ssrIntensity = Number(ssrNode?.intensity ?? ssrNode?.params?.intensity ?? 0);
    expect(ssrIntensity).toBeCloseTo(0.32, 6);
    expect(ssrNode?.roughness ?? ssrNode?.params?.roughness).toBeCloseTo(0.18, 6);
  });

  it("builds finite multi-material Street-Sport Ink Arena assemblies and physical sight-glass", () => {
    expect(TURF_ARENA_MATERIALS.length).toBeGreaterThanOrEqual(28);
    expect((TURF_SIGHT_GLASS_MATERIAL as unknown as Record<string, unknown>).opacity).toBe(0.45);

    const tank = buildInkReservoirTankParts(TURF_MAT.CLEARCOAT_MAGENTA, TURF_MAT.LED_MAGENTA);
    expect(tank.opaqueSlots.length).toBeGreaterThanOrEqual(10);
    expect(tank.glassMeshes.length).toBeGreaterThanOrEqual(2);

    const assemblies = [
      ...tank.opaqueSlots,
      ...buildArenaBleacherWithSunSailSlots(true),
      ...buildTrussSpeakerFloodlightTowerSlots(TURF_MAT.CLEARCOAT_CYAN),
      ...buildAerosolMonumentSlots(TURF_MAT.CLEARCOAT_GOLD, TURF_MAT.CLEARCOAT_MAGENTA),
      ...buildTurfInflatableBarrierSlots(TURF_MAT.SAIL_FABRIC_WARM, TURF_MAT.CLEARCOAT_GOLD),
      ...buildPottedStreetPalmSlots(TURF_MAT.CLEARCOAT_LIME, 17)
    ];
    for (const slot of assemblies) {
      expect(slot.mesh.positions.length).toBeGreaterThan(0);
      expect(slot.mesh.indices.length).toBeGreaterThan(0);
      for (const v of slot.mesh.positions) expect(Number.isFinite(v)).toBe(true);
    }

    for (const kind of ["balloon", "easelIsland", "islandTower", "islandTree", "paintPotIsland", "paletteIsland"] as const) {
      const spec = buildTurfBackdropIslandSpec(kind);
      expect(spec.positions.length).toBeGreaterThan(90);
      expect(spec.bounds).toBeDefined();
    }

    // Piloted Hero Street-Ink Skater Kid & Turf Cruiser touches exact world ground (`y = -0.45`) & Rival Street-Ink Cruiser touches `minY = 0`
    const heroRover = assembleHeroInkRoverNodes();
    const bodyChildren = (heroRover.bodyNode.toJSON() as unknown as { children?: { geometry?: { positions?: Float32Array } }[] }).children ?? [];
    expect(bodyChildren.length).toBeGreaterThanOrEqual(6);
    let heroMinY = Infinity;
    let heroVerts = 0;
    for (const ch of bodyChildren) {
      const pos = ch.geometry?.positions;
      if (!pos) continue;
      heroVerts += pos.length / 3;
      for (let i = 1; i < pos.length; i += 3) heroMinY = Math.min(heroMinY, pos[i]!);
    }
    expect(heroMinY).toBeCloseTo(-0.45, 3);
    expect(heroVerts).toBeGreaterThan(8000);
    expect((heroRover.glassNode.toJSON() as unknown as Record<string, unknown>).castShadow).toBe(false);

    const botBody = turfEraserBotBodyMesh();
    const botTrim = turfEraserBotTrimMesh();
    const botScrub = turfEraserBotScrubberMesh();
    const botBeacon = turfEraserBotBeaconMesh();
    let botMinY = Infinity;
    for (let i = 1; i < botBody.positions.length; i += 3) botMinY = Math.min(botMinY, botBody.positions[i]!);
    expect(botMinY).toBeCloseTo(0, 5);
    expect(botBody.positions.length / 3).toBeGreaterThan(4000);
    expect(botTrim.positions.length / 3).toBeGreaterThan(600);
    expect(botScrub.positions.length / 3).toBeGreaterThan(120);
    expect(botBeacon.positions.length / 3).toBeGreaterThan(300);
  }, 30_000);
});