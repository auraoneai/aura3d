import { describe, expect, it } from "vitest";
import { createAuraRuntimeNodeRegistry, runtimeNodeParentedTransform } from "../../../packages/engine/src/agent-api/app/runtimeNodes.js";
import { POOL, ShapeShiftSim } from "../../../apps/showcase-shape-shift-sprint/src/sim";
import { buildWorld } from "../../../apps/showcase-shape-shift-sprint/src/world";

/**
 * Regression (production build rendered nothing): the morph mascot's eyes were placed at z = -Infinity on the block and
 * cone forms (an empty vertex band in morphFaceAnchor), and the engine refused to mount (PARENTED_TRANSFORM_NON_FINITE).
 * Every authored and per-frame transform must be finite for every form, and the engine's parented-transform compile
 * must accept every runtime node.
 */
type N = { position?: number[]; rotation?: number[]; scale?: number | number[]; quaternion?: number[]; children?: N[]; runtime?: { id?: string }; name?: string; instances?: { position?: number[]; rotation?: number[]; scale?: number | number[] }[] };
const finite = (v: unknown): boolean => v === undefined || (typeof v === "number" ? Number.isFinite(v) : (v as number[]).every(Number.isFinite));
function assertFiniteTree(nodes: readonly N[]): string[] {
  const ids: string[] = [];
  const walk = (n: N, path: string) => {
    const p = `${path}/${n.runtime?.id ?? n.name ?? "?"}`;
    for (const k of ["position", "rotation", "scale", "quaternion"] as const) expect(finite(n[k]), `${p}.${k}`).toBe(true);
    for (const t of n.instances ?? []) for (const k of ["position", "rotation", "scale"] as const) expect(finite(t[k]), `${p} instance.${k}`).toBe(true);
    if (n.runtime?.id) ids.push(n.runtime.id);
    for (const c of n.children ?? []) walk(c, p);
  };
  for (const n of nodes) walk(n, "");
  return ids;
}

describe("shape-shift-sprint transforms are finite (all forms)", () => {
  it("authored scene, engine parented compile, and live frames for ball / block / cone", () => {
    const sim = new ShapeShiftSim(7);
    const world = buildWorld({ sim, aspect: 16 / 9 } as never);
    const snapshot = world.scene.toJSON() as unknown as { nodes: N[] };
    const ids = assertFiniteTree(snapshot.nodes);
    const registry = createAuraRuntimeNodeRegistry(snapshot as never);
    for (const id of ids) expect(() => runtimeNodeParentedTransform(registry.require(id))).not.toThrow();

    const bad: string[] = [];
    const visible = new Set<string>();
    const positions = new Map<string, number[]>();
    const anything: unknown = new Proxy(function () {}, { get: () => anything, apply: () => anything });
    const handle = (id: string): unknown => new Proxy({}, {
      get(_t, key: string) {
        if (key === "setVisible") return (on: boolean) => {
          if (on) visible.add(id);
          else visible.delete(id);
          return handle(id);
        };
        if (key === "setPosition" || key === "setRotation" || key === "setScale") return (...a: unknown[]) => {
          const flat = a.flat() as unknown[];
          if (key === "setPosition") positions.set(id, flat as number[]);
          if (!flat.every((v) => typeof v !== "number" || Number.isFinite(v))) bad.push(`${id}.${key}(${JSON.stringify(a)})`);
          return handle(id);
        };
        if (key.startsWith("set")) return () => handle(id);
        return anything;
      }
    });
    const rt = world.bind({ nodes: { require: handle, get: handle }, camera: anything } as never);
    rt.warm(true);
    const portals = Array.from({ length: POOL.rows }, (_, i) => `gate-portal-${i}`);
    for (const id of [...portals, "player-0", "player-1", "player-2", "rival-0", "rival-1"]) {
      expect(visible.has(id), id).toBe(true);
      // All casters must exercise the shadow pass during warm-up, inside the authored corridor.
      const [x, y, z] = positions.get(id)!;
      expect(Math.max(Math.abs(x!), Math.abs(y!), Math.abs(z! + 14)), id).toBeLessThan(16);
    }
    rt.warmSingleLandmarks();
    expect([...visible].filter(id => id.startsWith("backdrop-")).sort()).toEqual(["backdrop-castle-0", "backdrop-castle-1", "backdrop-tower-0"]);
    expect([...visible].filter(id => id.startsWith("player-"))).toEqual(["player-0"]);
    expect([...visible].filter(id => id.startsWith("gate-portal-"))).toEqual(["gate-portal-0"]);
    expect([...visible].filter(id => id.startsWith("pillar-"))).toEqual(["pillar-0"]);
    expect(positions.get("shield")).toEqual(positions.get("player-0"));
    rt.warm(false);
    expect(visible.size).toBe(0);
    sim.begin();
    for (const shape of [0, 1, 2] as const) {
      (sim.o as { shapeIndex: number }).shapeIndex = shape;
      for (let f = 0; f < 20; f++) { sim.advance(); rt.update(sim, 16 / 9); }
    }
    expect(bad).toEqual([]);
  }, 60_000);
});
