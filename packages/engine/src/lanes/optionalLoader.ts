/**
 * On-demand optional lane loader for raw JSON scenes that construct model, VFX,
 * instance, batched, world, or look nodes without statically importing their
 * authoring builders.
 */
import type { AuraSceneNode } from "../agent-api/nodes/types.js";

const loadedOptionalLanes = new Map<string, Promise<unknown>>();
const resolvedOptionalLanes = new Set<string>();
const LATE_APP_EXTENSION_SYNC = Symbol.for("aura3d.lateAppExtensionSync");

function flushLateAppExtensions(): void {
  const callbacks = (globalThis as Record<symbol, Set<() => void> | undefined>)[LATE_APP_EXTENSION_SYNC];
  if (!callbacks || callbacks.size === 0) return;
  for (const sync of [...callbacks]) {
    try { sync(); } catch { /* ignore late sync failure on disposed app */ }
  }
}

function loadLaneOnce(key: string, loader: () => Promise<unknown>): Promise<unknown> | null {
  if (resolvedOptionalLanes.has(key)) return null;
  const existing = loadedOptionalLanes.get(key);
  if (existing) return existing;
  const pending = loader().then(
    (mod) => {
      resolvedOptionalLanes.add(key);
      return mod;
    },
    (error) => {
      loadedOptionalLanes.delete(key);
      throw error;
    }
  );
  loadedOptionalLanes.set(key, pending);
  return pending;
}

function scanSceneForOptionalLanes(
  nodes: readonly AuraSceneNode[],
  needed: { models: boolean; materials: boolean; vfx: boolean; gpuParticles: boolean; instances: boolean; batched: boolean; world: boolean; looks: boolean }
): void {
  for (const raw of nodes) {
    const node = raw as unknown as Record<string, unknown> & { readonly kind?: string };
    const kind = node.kind;
    if (kind === "group") {
      const children = node.children as readonly AuraSceneNode[] | undefined;
      if (Array.isArray(children)) scanSceneForOptionalLanes(children, needed);
      continue;
    }
    if (kind === "model" || kind === "character") {
      needed.models = true;
      if (node.instances !== undefined) needed.instances = true;
      continue;
    }
    if (kind === "primitive") {
      if (node.instances !== undefined || node.instanceMatrices !== undefined) needed.instances = true;
      const mat = node.material as Record<string, unknown> | undefined;
      if (!mat || (mat.kind !== "custom" && mat.kind !== "unlit" && mat.kind !== "basic")) {
        needed.materials = true;
      }
      continue;
    }
    if (kind === "batched") {
      needed.batched = true;
      const mat = node.material as Record<string, unknown> | undefined;
      if (!mat || (mat.kind !== "custom" && mat.kind !== "unlit" && mat.kind !== "basic")) {
        needed.materials = true;
      }
      continue;
    }
    if (kind === "effect" || kind === "sky" || kind === "world-clouds" || kind === "fog" || kind === "weather" || kind === "particles" || kind === "decal") {
      needed.vfx = true;
      if (node.effect === "gpu-compute-particles") needed.gpuParticles = true;
      continue;
    }
    if (kind === "look") {
      needed.looks = true;
      needed.materials = true;
      needed.vfx = true;
      continue;
    }
    if (kind === "scatter") {
      // Lowered at flatten time to instances.model nodes (lanes/prd10 installs the lowering).
      needed.world = true;
      needed.models = true;
      needed.instances = true;
      continue;
    }
    if (
      kind === "terrain" ||
      kind === "water" ||
      kind === "grass" ||
      kind === "biome" ||
      kind === "time-of-day" ||
      kind === "wind" ||
      kind === "planet" ||
      kind === "spline" ||
      kind === "world"
    ) {
      needed.world = true;
      // Biomes (authored, by hour, or inferred from terrain and water) light the scene by capturing a sky,
      // which the effects lane draws. Without it the capture held only the clear colour.
      if (kind === "biome" || kind === "time-of-day" || kind === "terrain" || kind === "water") needed.vfx = true;
    }
  }
}

export async function ensureOptionalLanesForScene(nodes: readonly AuraSceneNode[]): Promise<void> {
  const needed = { models: false, materials: false, vfx: false, gpuParticles: false, instances: false, batched: false, world: false, looks: false };
  scanSceneForOptionalLanes(nodes, needed);
  const tasks: Promise<unknown>[] = [];
  if (needed.models) {
    const p4 = loadLaneOnce("prd04", () => import("./prd04.js"));
    const p5 = loadLaneOnce("prd05", () => import("./prd05.js"));
    const p6 = loadLaneOnce("prd06", () => import("./prd06.js"));
    if (p4) tasks.push(p4);
    if (p5) tasks.push(p5);
    if (p6) tasks.push(p6);
  } else if (needed.materials) {
    const p4 = loadLaneOnce("prd04", () => import("./prd04.js"));
    if (p4) tasks.push(p4);
  }
  if (needed.vfx) {
    const p7 = loadLaneOnce("prd07", () => import("./prd07.js"));
    if (p7) tasks.push(p7);
  }
  if (needed.gpuParticles) {
    const runner = loadLaneOnce("gpuParticles", async () => (await import("../production-runtime/effects/gpuParticleRunner.js")).loadGpuParticleRunner());
    if (runner) tasks.push(runner);
  }
  if (needed.instances) {
    const p9 = loadLaneOnce("prd09", () => import("./prd09.js"));
    const pi = loadLaneOnce("instancedMesh", () => import("../agent-api/nodes/instancedMesh.js"));
    if (p9) tasks.push(p9);
    if (pi) tasks.push(pi);
  }
  if (needed.batched) {
    const p9 = loadLaneOnce("prd09", () => import("./prd09.js"));
    const pb = loadLaneOnce("batched", () => import("../agent-api/nodes/batched.js"));
    if (p9) tasks.push(p9);
    if (pb) tasks.push(pb);
  }
  if (needed.world) {
    const p10 = loadLaneOnce("prd10", () => import("./prd10.js"));
    if (p10) tasks.push(p10);
  }
  if (needed.looks) {
    const p13 = loadLaneOnce("prd13", () => import("./prd13.js"));
    if (p13) tasks.push(p13);
  }
  if (tasks.length > 0) {
    await Promise.all(tasks);
    flushLateAppExtensions();
  }
}

/**
 * Load the prd07 effects lane for an app that uses `app.effects` at runtime without authoring an effect,
 * sky, fog or weather node (so the scene scan never requests it). Late extensions then replace the
 * `app.effects` stub with the pooled API.
 */
export async function ensureEffectsLane(): Promise<void> {
  const p7 = loadLaneOnce("prd07", () => import("./prd07.js"));
  if (p7) {
    await p7;
    flushLateAppExtensions();
  }
}
