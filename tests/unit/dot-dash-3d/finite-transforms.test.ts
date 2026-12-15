import { describe, expect, it } from "vitest";
import { createAuraRuntimeNodeRegistry, runtimeNodeParentedTransform } from "../../../packages/engine/src/agent-api/app/runtimeNodes.js";
import { startRun, st } from "../../../apps/showcase-dot-dash-3d/src/game/sim";
import { bindApp, buildScene, syncVisuals, warmTunnelEchoes } from "../../../apps/showcase-dot-dash-3d/src/game/world";

/** Every authored transform, every runtime node through the engine's parented compile, and every per-frame write is finite. */
type N = { position?: number[]; rotation?: number[]; scale?: number | number[]; quaternion?: number[]; children?: N[]; runtime?: { id?: string }; name?: string };
const finite = (v: unknown): boolean => v === undefined || (typeof v === "number" ? Number.isFinite(v) : (v as number[]).every(Number.isFinite));

describe("dot-dash-3d transforms are finite", () => {
  it("authored scene, engine parented compile, live frames (pool matrices too)", () => {
    const snapshot = buildScene() as { nodes: N[] };
    const ids: string[] = [];
    const walk = (n: N, p: string) => {
      const path = `${p}/${n.runtime?.id ?? n.name ?? "?"}`;
      for (const k of ["position", "rotation", "scale", "quaternion"] as const) expect(finite(n[k]), `${path}.${k}`).toBe(true);
      if (n.runtime?.id) ids.push(n.runtime.id);
      for (const c of n.children ?? []) walk(c, path);
    };
    for (const n of snapshot.nodes) walk(n, "");
    const registry = createAuraRuntimeNodeRegistry(snapshot as never);
    for (const id of ids) expect(() => runtimeNodeParentedTransform(registry.require(id))).not.toThrow();
    const bad: string[] = [];
    const anything: unknown = new Proxy(function () {}, { get: (_t, k) => (k === Symbol.toPrimitive ? () => 0 : anything), apply: () => anything });
    const handle = (id: string): unknown => new Proxy({}, {
      get(_t, key: string) {
        if (["setPosition", "setRotation", "setScale", "setInstanceTransforms", "setInstances"].includes(key)) return (...a: unknown[]) => {
          const flat = a.flatMap((x) => (x instanceof Float32Array ? Array.from(x) : Array.isArray(x) ? x.flatMap((t) => (typeof t === "object" && t ? Object.values(t).flat() : t)) : [x]));
          if (!flat.every((v) => typeof v !== "number" || Number.isFinite(v))) bad.push(`${id}.${key}`);
          return handle(id);
        };
        if (key.startsWith("set")) return () => handle(id);
        return anything;
      }
    });
    bindApp({ nodes: { require: handle, get: handle }, camera: anything, canvas: null } as never);
    startRun("quick" as never, "classic" as never);
    for (let f = 0; f < 60; f++) { st.time += 1 / 60; syncVisuals(1 / 60); }
    expect(bad).toEqual([]);
  }, 60_000);
});

describe("Dot Dash tunnel warmup", () => {
  it("draws each courier and sentry echo and restores the original counts after a draw failure", async () => {
    const counts = new Map<string, number>();
    const writes: number[] = [];
    const spark = {
      visible: false,
      position: [0, -999, 0],
      setPosition(...xyz: number[]) { this.position = xyz; },
      setVisible(visible: boolean) { this.visible = visible; }
    };
    bindApp({ nodes: { get: (id: string) => id === "spark-burst-0" ? spark : undefined, require: (id: string) => ({
      setInstanceTransforms(matrix: Float32Array, count: number) {
        for (const v of matrix.subarray(0, count * 16)) expect(Number.isFinite(v)).toBe(true);
        counts.set(id, count);
        writes.push(count);
      }
    }) } } as never);
    const draw = async () => {
      for (const id of ["courier", "courierVisor", "sentryBlitz", "sentrySly", "sentryFlick", "sentryDim"]) {
        expect(counts.get("pool-" + id)).toBe(1);
      }
      expect(counts.get("pool-eye")).toBe(16);
      expect(spark.visible).toBe(true);
      expect(spark.position).toEqual([0, 0.5, 0]);
      throw new Error("draw rejected");
    };
    await expect(warmTunnelEchoes(draw, () => false)).rejects.toThrow("draw rejected");
    expect(spark.visible).toBe(false);
    expect(spark.position).toEqual([0, -999, 0]);
    expect([...counts.values()]).toEqual(Array(7).fill(0));
    writes.length = 0;
    await warmTunnelEchoes(draw, () => true);
    expect(writes).toEqual([]);
  });
});
