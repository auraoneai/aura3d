// Leftovers physics cases.
//
// gpu-same-frame-*: a WebGPU solver (GPU AVBD fragments, MLS-MPM particles, neural deformable cloth) driven by the app
// loop. On WebGPU the node draws the solver's GPU-packed buffers in the same frame they are solved; `live()` exposes the
// driver's display evidence (solver step and app frame of the latest solve vs. the step and frame the renderer bound).
// On WebGL2 the same scenes run the CPU fallback and draw CPU data (mode "cpu").
//
// capsule-ray-inside: wheel rays that start inside a static capsule and end inside it, in many directions; every ray
// must return a deterministic hit (no throw), drawn as a short normal arrow at its origin.
import { camera, lights, lines, material, physics, primitives, scene, type AuraVec3 } from "@aura3d/engine";
import { buildBrickWallSpec } from "@aura3d/engine/physics";
import { Collider, RigidBody, Shape, nativeWheelRaycastCollider } from "@aura3d/physics/solverless";
import type { LeftoverCaseTable } from "./types";

const view = (position: AuraVec3, target: AuraVec3) => camera.perspective({ position, target, fov: 50 } as never);
const floor = () => primitives.box({ name: "floor", size: [20, 0.2, 20], material: material.pbr({ color: "#3a3f47", roughness: 0.9 }) })
  .position(0, -0.1, 0).physics({ type: "static", shape: "box", halfExtents: [10, 0.1, 10] });
const key = () => lights.sun({ elevationDeg: 45, azimuthDeg: 35, intensity: 3 });
const fill = () => lights.ambient({ intensity: 0.35 } as never);

type Display = { mode: string; solvedStep: number; solvedFrame: number; renderedStep: number; renderedFrame: number; binds: number };
const displayOf = (builder: unknown): Display | undefined => (builder as { driver?: { display?: Display } }).driver?.display;
/** Display evidence plus the derived lag (0 = drawn the frame it was solved). */
function liveDisplay(builder: unknown): Record<string, unknown> {
  const d = displayOf(builder);
  if (!d) return { mode: "missing" };
  return { ...d, stepLag: d.solvedStep - d.renderedStep, frameLag: d.solvedFrame - d.renderedFrame };
}
const physicsApp = { physics: { bindNodes: true } } as never;

export const PHYSICS_CASES: LeftoverCaseTable = {
  "gpu-same-frame-avbd": () => {
    const tower = physics.gpuAvbd({ solver: "auto", material: "concrete", blocks: buildBrickWallSpec(4, 7, { staticBase: true }), breakThreshold: 0.35 });
    setTimeout(() => tower.applyExplosion([0.2, 2.2, 0.5], 2, 50), 300);
    return {
      scene: scene({ background: "#0f1218" }).add(tower).add(floor()).add(key()).add(fill()).camera(view([3.5, 2.6, 6.5], [0, 1.6, 0])),
      appOptions: physicsApp,
      live: () => ({ ...liveDisplay(tower), solverBackend: tower.solver instanceof Object ? (tower.solver as { backend?: string }).backend : undefined })
    };
  },
  "gpu-same-frame-mpm": () => {
    const snow = physics.mpm({ material: "snow", particles: 20000, cpuParticleCap: 6000, bounds: { min: [-2, 0, -1.5], max: [2, 4, 1.5] }, gridResolution: 32 });
    snow.emitBlock([0, 2.6, 0], [22, 22, 12], 0.06);
    return {
      scene: scene({ background: "#0d1118" })
        .add(primitives.sphere({ name: "boulder", size: [1.2, 1.2, 1.2], material: material.pbr({ color: "#6b6f78" }) }).position(0.4, 0.6, 0)
          .physics({ type: "static", shape: "sphere", radius: 0.6 }))
        .add(snow).add(floor()).add(key()).add(fill()).camera(view([0, 2.2, 6.5], [0, 1.2, 0])),
      appOptions: physicsApp,
      live: () => ({ ...liveDisplay(snow), solverBackend: snow.solver.backend, count: snow.solver.count })
    };
  },
  "gpu-same-frame-deformable": () => {
    const n = 18, size = 2.4, positions: number[] = [], indices: number[] = [], pinned: number[] = [];
    for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) { positions.push(-size / 2 + (i / n) * size, 2.6, -size / 2 + (j / n) * size); if (j === 0) pinned.push(j * (n + 1) + i); }
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const a = j * (n + 1) + i; indices.push(a, a + n + 1, a + 1, a + 1, a + n + 1, a + n + 2); }
    const sheet = physics.deformable({ positions: new Float32Array(positions), indices: new Uint32Array(indices) }, { mode: "tearingCloth", weave: "linen", pinnedIndices: pinned, groundY: 0, wind: [0.5, 0, 1.2] });
    return {
      scene: scene({ background: "#12141b" })
        .add(primitives.sphere({ name: "ball", size: [1.4, 1.4, 1.4], material: material.pbr({ color: "#3d7ea6" }) }).position(0, 1.2, 0.2)
          .physics({ type: "static", shape: "sphere", radius: 0.7 }))
        .add(sheet).add(floor()).add(key()).add(fill()).camera(view([0, 2.4, 5.5], [0, 1.4, 0])),
      appOptions: physicsApp,
      live: () => ({ ...liveDisplay(sheet), solverBackend: sheet.solver.backend })
    };
  },
  "capsule-ray-inside": () => {
    const radius = 0.5, halfHeight = 1;
    const body = new RigidBody(1, { type: "static" });
    const collider = new Collider(1, body.id, { shape: Shape.capsule(radius, halfHeight) });
    const origins: AuraVec3[] = [[0.2, 0.1, 0], [0, 0.4, 0.25], [-0.15, -0.7, 0.1], [0.1, 1.2, 0], [0, 0, 0], [0.5 - 1e-7, 0, 0]];
    const directions: AuraVec3[] = [];
    for (let k = 0; k < 12; k++) { const a = (k / 12) * Math.PI * 2; directions.push([Math.cos(a) * 0.8, Math.sin(a * 1.7) * 0.6 - 0.3, Math.sin(a) * 0.8]); }
    const results: { origin: AuraVec3; direction: AuraVec3; ok: boolean; distance?: number; normal?: AuraVec3; error?: string }[] = [];
    for (const origin of origins) for (const direction of directions) {
      try {
        // maxDistance 0.05: every ray ends inside the capsule.
        const first = nativeWheelRaycastCollider(origin, direction, collider, body, { maxDistance: 0.05 });
        const again = nativeWheelRaycastCollider(origin, direction, collider, body, { maxDistance: 0.05 });
        const deterministic = JSON.stringify(first) === JSON.stringify(again);
        results.push({ origin, direction, ok: Boolean(first) && first!.distance === 0 && deterministic, distance: first?.distance, normal: first?.normal as AuraVec3 | undefined });
      } catch (error) {
        results.push({ origin, direction, ok: false, error: error instanceof Error ? error.message : String(error) });
      }
    }
    // One arrow per origin (first direction): origin -> origin + 0.4 * normal, green when ok, red otherwise.
    let world = scene({ background: "#0e1117" })
      .add(primitives.capsule({ name: "capsule", size: [radius * 2, halfHeight * 2 + radius * 2, radius * 2], material: material.pbr({ color: "#8090a8", roughness: 0.6, opacity: 0.35, transparent: true } as never) } as never))
      .add(key()).add(fill()).camera(view([2.6, 1.4, 3.4], [0, 0, 0]));
    origins.forEach((origin, i) => {
      const r = results[i * directions.length]!;
      const n = r.normal ?? [0, 0, 0];
      world = world.add(lines.line({ name: `normal-${i}`, points: [origin, [origin[0] + n[0] * 0.4, origin[1] + n[1] * 0.4, origin[2] + n[2] * 0.4]], color: r.ok ? "#3ee07a" : "#ff3b3b" } as never));
    });
    const summary = { total: results.length, ok: results.filter((x) => x.ok).length, throws: results.filter((x) => x.error).length, failures: results.filter((x) => !x.ok).slice(0, 5) };
    return { scene: world, afterReady: () => summary, live: () => summary };
  }
};
