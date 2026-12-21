/**
 * PRD-10 §7.1.10 — the full `app.world` runtime handle type and world
 * diagnostics shape. `AuraWorldRuntime` extends the frozen C-26
 * `AuraWorldQueries`; `createWorldRuntime` is what the C-38 `world` extension
 * actually binds (flag-gated by `worldQueriesSlot.get(flags)` upstream).
 */
import type { AuraBiomeId, AuraWorldQueries } from "../../contracts/world.js";
import type { AuraApp } from "../index.js";
import type { AuraTerrainHandle } from "./terrain.js";
import { createTerrainHandle, terrainRecordFor, terrainRecordIds } from "./terrain.js";
import { waterRecordFor, waterRecordIds, createWaterHandle, type AuraWaterHandle } from "./water.js";
import { terrainHeightBilinear } from "@aura3d/rendering/world";
import type { AuraWindOptions } from "./wind.js";
import { createWorldQueries, registerTerrainProvider, setWorldWind, worldStateFor } from "./queries.js";
import { timeOfDayRecords } from "../compiler/world.js";
import { timeOfDayDriverForNodes, timeOfDayLastFrame } from "../../production-runtime/world/TimeOfDayRuntime.js";
import { solarPosition } from "../solarPosition.js";
import { sunLightState, worldSunId } from "./sunLowering.js";

export interface AuraWorldRuntime extends AuraWorldQueries {
  readonly timeOfDay: {
    set(hour: number): void;
    get(): number;
    animate(options: { readonly hoursPerSecond: number }): void;
    pause(): void;
  };
  /** `wind()` is the C-26 getter, so the setter is a method on the runtime. */
  setWind(options: AuraWindOptions): void;
  terrain(nameOrId: string): AuraTerrainHandle;
  water(nameOrId: string): AuraWaterHandle;
  /** Same object as `diagnostics().world` (C-31 section "world"). */
  diagnostics(): AuraWorldDiagnostics;
}

export type { AuraWaterHandle } from "./water.js";

/** Every number is measured from submitted draws in the last frame; unmeasurable = null. */
export interface AuraWorldDiagnostics {
  readonly drawPath: "S" | "G" | "safe-basic";
  readonly terrain: readonly {
    readonly id: string;
    readonly nodesDrawn: number;
    readonly trianglesDrawn: number;
    readonly layers: number;
    readonly degraded: boolean;
    /** Why a degraded terrain drew nothing (program failure, pass never ran, CDLOD empty). */
    readonly reason?: string;
  }[];
  readonly scatter: readonly {
    readonly name: string;
    readonly lod0: number;
    readonly lod1: number;
    readonly impostor: number;
    readonly culled: number;
    readonly shadowCasters: number | null;
    readonly draws: number;
    readonly checksum: string;
  }[];
  readonly grass: readonly {
    readonly bladesDrawn: number;
    readonly chunks: number;
    readonly mode: "blades" | "cards" | "off";
  }[];
  readonly water: readonly {
    readonly id: string;
    readonly reflection: "ibl" | "ssr" | "planar";
    readonly planarDraws: number;
    readonly refraction: boolean;
    readonly sceneCopy: "shared" | "prd10-fallback" | "none";
    readonly underwater: boolean;
  }[];
  readonly biome: {
    readonly id: AuraBiomeId | null;
    readonly environmentSource: string;
    readonly iblPixelBacked: boolean | null;
    readonly backgroundDrawn: boolean | null;
    readonly iblCrossfade: "on" | "pending-CCR-10-1";
  };
  readonly pending: readonly string[]; // e.g. "C-11:shadows", "C-02:generator", "C-21:sky-real" while stubs are active
  /** Builder-time `option-ignored` degradations queued by flag-off `environments.*` calls (drained once). */
  readonly envDegradations: readonly string[];
  readonly memoryMB: number;
  readonly gpuMs: Readonly<Record<string, number>> | null; // only when EXT_disjoint_timer_query_webgl2 is available (C-28)
}

export function emptyWorldDiagnostics(drawPath: AuraWorldDiagnostics["drawPath"]): AuraWorldDiagnostics {
  return {
    drawPath,
    terrain: [],
    scatter: [],
    grass: [],
    water: [],
    biome: {
      id: null,
      environmentSource: "none",
      iblPixelBacked: null,
      backgroundDrawn: null,
      iblCrossfade: "pending-CCR-10-1"
    },
    pending: ["C-11:shadows", "C-02:generator", "C-21:sky-real"],
    envDegradations: [],
    memoryMB: 0,
    gpuMs: null
  };
}

function scanSceneTerrains(app: AuraApp, scene: unknown): void {
  // Scene nodes arrive as plain snapshots; a world node is any record whose
  // kind is "terrain". Registering early means `height()` works before compile.
  const nodes = (scene as { nodes?: readonly unknown[] } | null | undefined)?.nodes;
  if (!nodes) return;
  for (const raw of nodes) {
    const node = raw as { kind?: string; id?: string; options?: { origin?: readonly [number, number, number] } };
    if (node?.kind !== "terrain" || typeof node.id !== "string") continue;
    const record = terrainRecordFor(node.id);
    if (!record) continue;
    registerTerrainProvider(app, {
      nodeId: record.node.id,
      heightAt: (x, z) => {
        if (!record.grid) return null;
        const u = (x - record.origin[0]) / record.size[0];
        const v = (z - record.origin[2]) / record.size[1];
        if (u < 0 || u > 1 || v < 0 || v > 1) return null;
        return terrainHeightBilinear(record.grid, [u, v], record.heightScale);
      },
      normalAt: (x, z) => (record.grid ? createTerrainHandle(record).normalAt(x, z) : null)
    });
  }
}

/**
 * Real `app.world` (C-38): C-26 queries + terrain/water handles + timeOfDay +
 * diagnostics. Registers terrain providers found in `options.scene.nodes`.
 */
export function createWorldRuntime(
  app: AuraApp,
  options: { readonly scene?: unknown } = {}
): AuraWorldRuntime {
  scanSceneTerrains(app, options.scene);
  const queries = createWorldQueries(app);
  const state = worldStateFor(app);
  let following = false;
  /** From the first `set` / `animate` on, the sun light follows the hour of the last presented frame. */
  const followSun = (): void => {
    if (following) return;
    following = true;
    app.onFrame?.(() => {
      for (const node of timeOfDayRecords.values()) {
        const frame = timeOfDayLastFrame(node.id);
        const sun = frame?.rig.sunDetail;
        const handle = sun ? app.nodes?.get(worldSunId(node.id)) : undefined;
        if (!sun || !handle) continue;
        const up = solarPosition([0, 0, 0], Math.max(1, sun.elevationDeg), sun.azimuthDeg);
        handle.setPosition(up[0], up[1], up[2]);
        handle.setLight?.(sunLightState(sun));
      }
    });
  };
  return {
    ...queries,
    timeOfDay: {
      // §6.7: set/animate/pause write driver + query state only — uniform
      // updates, never a remount. When no time-of-day node compiled, the
      // queries-state mirror still answers `get()` deterministically.
      set(hour: number) {
        state.timeOfDay.hour = ((hour % 24) + 24) % 24;
        state.timeOfDay.hoursPerSecond = null;
        timeOfDayDriverForNodes(timeOfDayRecords.values())?.setHour(hour);
        followSun();
      },
      get() {
        return timeOfDayDriverForNodes(timeOfDayRecords.values())?.currentHour ?? state.timeOfDay.hour;
      },
      animate({ hoursPerSecond }) {
        state.timeOfDay.hoursPerSecond = hoursPerSecond;
        timeOfDayDriverForNodes(timeOfDayRecords.values())?.animate(hoursPerSecond * 3600);
        followSun();
      },
      pause() {
        state.timeOfDay.hoursPerSecond = null;
        timeOfDayDriverForNodes(timeOfDayRecords.values())?.pause();
      }
    },
    setWind(options) {
      setWorldWind(app, options);
    },
    terrain(nameOrId) {
      const record = terrainRecordFor(nameOrId);
      if (!record) {
        throw new Error(
          `world.terrain("${nameOrId}"): no terrain node with that id (have: ${terrainRecordIds().join(", ") || "none"})`
        );
      }
      return createTerrainHandle(record);
    },
    water(nameOrId) {
      const record = waterRecordFor(nameOrId);
      if (!record) {
        throw new Error(
          `world.water("${nameOrId}"): no water node with that id (have: ${waterRecordIds().join(", ") || "none"})`
        );
      }
      return createWaterHandle(record);
    },
    diagnostics() {
      return (state.diagnostics as AuraWorldDiagnostics | null) ?? emptyWorldDiagnostics("S");
    }
  };
}
