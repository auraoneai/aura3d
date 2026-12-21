/**
 * terrain-route — a heightfield (real DEM via `world.terrainDem(...).loadFromBytes` when
 * `demTile` is given, the same input path the history-diorama stage uses; seeded procedural relief
 * otherwise) with a route polyline draped on it and drawn on by `t`, plus an optional flyover
 * camera rail that follows the drawing head.
 */
import { geometry, lines, material, primitives, world, type AuraSceneNode } from "@aura3d/engine";
import {
  buildHeightfieldMesh,
  chunkPolyline,
  clamp01,
  drapeRoute,
  drawOnCount,
  easeInOutCubic,
  hashStringSeed,
  normalizeGrid,
  orbitPose,
  polylineAt,
  proceduralHeightGrid,
  sampleGrid,
  v3add,
  v3normalize,
  v3scale,
  v3sub,
  type Vec3
} from "./math.js";
import {
  rigNodeId,
  setRigVisible,
  type Explainer3DBeat,
  type Explainer3DParamsOf,
  type Explainer3DPlan,
  type RigNodeHandle
} from "./types.js";

const TERRAIN_SIZE = 6;
const HEIGHT_SCALE = 1.1;
const GRID_RES = 96;
const ROUTE_CHUNKS = 24;

async function loadDemGrid(demTile: string): Promise<{ readonly grid: Float32Array; readonly w: number; readonly h: number }> {
  const spec = world.terrainDem({ dem: demTile, targetResolution: [GRID_RES, GRID_RES], verticalExaggeration: 1 });
  const res = await fetch(demTile);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const loaded = await spec.loadFromBytes(await res.arrayBuffer());
  const tile = loaded.tile;
  if (!tile || tile.width < 3 || tile.height < 3) throw new Error("DEM tile has fewer than 3×3 samples");
  return { grid: normalizeGrid(tile.elevations), w: tile.width, h: tile.height };
}

export async function planTerrainRoute(beat: Explainer3DBeat, p: Explainer3DParamsOf<"terrain-route">, anchor: Vec3): Promise<Explainer3DPlan> {
  const id = (part: string): string => rigNodeId(beat.id, part);
  const warnings: string[] = [];
  let grid: Float32Array;
  let w = GRID_RES;
  let h = GRID_RES;
  if (p.demTile) {
    try {
      ({ grid, w, h } = await loadDemGrid(p.demTile));
    } catch (error) {
      warnings.push(`terrain-route ${beat.id}: DEM "${p.demTile}" unavailable (${(error as Error).message}); using seeded procedural relief`);
      grid = proceduralHeightGrid(GRID_RES, beat.seed ?? hashStringSeed(beat.id));
    }
  } else {
    grid = proceduralHeightGrid(GRID_RES, beat.seed ?? hashStringSeed(beat.id));
  }
  const mesh = buildHeightfieldMesh(grid, w, h, TERRAIN_SIZE, HEIGHT_SCALE);
  const heightAt = (u: number, v: number): number => sampleGrid(grid, w, h, u, v) * HEIGHT_SCALE;
  const route = drapeRoute(p.route, heightAt, TERRAIN_SIZE, 0.04).map((q) => v3add(anchor, q));
  const color = p.lineColor ?? "#ff5a36";
  const terrainId = id("terrain");
  const nodes: AuraSceneNode[] = [
    geometry
      .custom(geometry.define({ positions: mesh.positions, normals: mesh.normals, uvs: mesh.uvs, indices: mesh.indices }), {
        name: terrainId,
        position: [...anchor],
        material: material.pbr({ color: "#8d9b6a", roughness: 0.92, metallic: 0 }),
        receiveShadow: true
      })
      .runtime({ id: terrainId })
      .toJSON()
  ];
  const ids = [terrainId];
  const chunkIds: string[] = [];
  chunkPolyline(route, ROUTE_CHUNKS).forEach((chunk, c) => {
    const cid = id(`route${c}`);
    nodes.push(
      lines
        .fat({ name: cid, points: chunk.map((q) => [...q] as [number, number, number]), width: 0.05, worldUnits: true, cap: "round", join: "round", material: material.emissive({ color, emissive: color, emissiveIntensity: 1.4 }) })
        .runtime({ id: cid })
        .toJSON()
    );
    chunkIds.push(cid);
    ids.push(cid);
  });
  const startId = id("start");
  const headId = id("head");
  const marker = (nid: string, at: Vec3, c: string): AuraSceneNode =>
    primitives
      .sphere({ name: nid, size: [0.12, 0.12, 0.12], position: [...at], material: material.emissive({ color: c, emissive: c, emissiveIntensity: 2 }), castShadow: false })
      .runtime({ id: nid })
      .toJSON();
  nodes.push(marker(startId, route[0]!, "#f8fafc"), marker(headId, route[0]!, color));
  ids.push(startId, headId);
  const duration = beat.endSec - beat.startSec;
  const progressAt = (t: number): number => easeInOutCubic((t - beat.startSec - 0.2) / Math.max(0.3, duration * 0.7));

  return {
    beatId: beat.id,
    kind: beat.kind,
    startSec: beat.startSec,
    endSec: beat.endSec,
    nodes,
    ids,
    labels: [],
    warnings,
    bind(app) {
      const get = (nid: string): RigNodeHandle | undefined => app.nodes.get(nid);
      const terrain = get(terrainId);
      const chunks = chunkIds.map(get);
      const start = get(startId);
      const head = get(headId);
      return {
        warnings,
        update(t) {
          const k = progressAt(t);
          const shown = drawOnCount(k, chunks.length);
          setRigVisible(terrain, true);
          setRigVisible(start, true);
          chunks.forEach((c, i) => setRigVisible(c, i < shown));
          const at = polylineAt(route, k);
          setRigVisible(head, k > 0 && k < 1);
          head?.setPosition(at[0], at[1], at[2]);
        },
        suggestedCamera(t) {
          const k = progressAt(t);
          if (p.flyover) {
            const at = polylineAt(route, k);
            const ahead = polylineAt(route, Math.min(1, k + 0.08));
            const behind = polylineAt(route, Math.max(0, k - 0.08));
            const dir = v3normalize(v3sub(ahead, behind));
            const back = v3length2(dir) > 0 ? v3scale(dir, -1.6) : ([0, 0, 1.6] as Vec3);
            return { position: v3add(v3add(at, back), [0, 1.4, 0]), target: ahead, fov: 50 };
          }
          return orbitPose(v3add(anchor, [0, HEIGHT_SCALE * 0.4, 0]), TERRAIN_SIZE * 1.25, 25 + 10 * clamp01(k), 38, 40);
        },
        dispose() {
          for (const nid of ids) setRigVisible(get(nid), false);
        }
      };
    }
  };
}

function v3length2(a: Vec3): number {
  return a[0] * a[0] + a[1] * a[1] + a[2] * a[2];
}
