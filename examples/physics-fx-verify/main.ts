/**
 * Real-GPU verification route for the physics-FX builders (audit row 12): the solver state must drive the rendered
 * node from the app loop alone (no `onFrame` stepping in this file) and collide with static Rapier colliders.
 *   ?case=fluid | mpm | rope | destructible | gpu-avbd | deformable | cloth | coupling
 *   &backend=webgl2|webgpu (default webgl2; no fallback)
 * The scripted mpm-*, fluid-dam-break, fluid-splash and mesh-bevel cases are in features.ts.
 * Sets `data-aura3d-ready="true"` on <body> on the first frame after `app.ready()` and exposes `window.__diag()`
 * (diagnostics plus per-case sim probes: solver time, a probe position, published frame count, GPU/CPU mode).
 */
import { camera, createAuraApp, effects, lights, material, physics, primitives, scene } from "@aura3d/engine";
import { buildBrickWallSpec } from "@aura3d/engine/physics";
import { featureCases, runFeatureCase } from "./features";

type Vec3 = [number, number, number];
const q = new URLSearchParams(location.search);
const which = q.get("case") ?? "fluid";
const backend = (q.get("backend") === "webgpu" ? "webgpu" : "webgl2") as "webgl2" | "webgpu";
const w = window as unknown as Record<string, unknown>;
w.__v = { status: "boot", case: which, backend };

const view = (position: Vec3, target: Vec3, fov = 50) => camera.perspective({ position, target, fov } as never);
const floor = (y = 0) => primitives.box({ name: "floor", size: [20, 0.2, 20], material: material.pbr({ color: "#7d848f", roughness: 0.9 }) })
  .position(0, y - 0.1, 0).physics({ type: "static", shape: "box", halfExtents: [10, 0.1, 10] });
const key = () => lights.sun({ elevationDeg: 45, azimuthDeg: 35, intensity: 3 });
const fill = () => lights.ambient({ intensity: 0.6 } as never);

/** Per-case probe read by `__diag()`. */
let probe: () => Record<string, unknown> = () => ({});
const driverOf = (b: unknown) => (b as { driver?: { published?: number; lastCollision?: unknown; gpu?: { mode?: string } } }).driver;

const cases: Record<string, () => ReturnType<typeof scene>> = {
  // PBF liquid poured onto a static ledge collider (Rapier box); particles must splash and spill off its edge.
  fluid: () => {
    const water = physics.particleFluids({ mode: "liquid", maxParticles: 3000, bounds: { min: [-2.5, 0, -1.5], max: [2.5, 4, 1.5] } });
    water.emitBlock([-1.2, 2.6, 0], [12, 12, 10]);
    probe = () => ({ time: water.solver.time, count: water.solver.count, p0: Array.from(water.solver.positions.subarray(0, 3)), published: driverOf(water)?.published, collision: driverOf(water)?.lastCollision });
    return scene({ background: "#46505e" })
      .add(primitives.box({ name: "ledge", size: [2, 0.3, 3], material: material.pbr({ color: "#8a8f98" }) }).position(-1.2, 1.2, 0)
        .physics({ type: "static", shape: "box", halfExtents: [1, 0.15, 1.5] }))
      .add(water).add(floor()).add(key()).add(fill())
      .camera(view([0, 2.4, 7.5], [0, 1.4, 0]));
  },
  // MLS-MPM snow block collapsing onto a static wedge (WebGPU compute, CPU fallback on WebGL2).
  mpm: () => {
    const snow = physics.mpm({ material: "snow", particles: 20000, cpuParticleCap: 6000, bounds: { min: [-2, 0, -1.5], max: [2, 4, 1.5] }, gridResolution: 32 });
    snow.emitBlock([0, 2.6, 0], [22, 22, 12], 0.06);
    probe = () => ({ time: (snow.solver as unknown as { time?: number }).time, count: snow.solver.count, backend: snow.solver.backend, published: driverOf(snow)?.published, collision: driverOf(snow)?.lastCollision });
    return scene({ background: "#46505e" })
      .add(primitives.sphere({ name: "boulder", size: [1.2, 1.2, 1.2], material: material.pbr({ color: "#6b6f78" }) }).position(0.4, 0.6, 0)
        .physics({ type: "static", shape: "sphere", radius: 0.6 }))
      .add(snow).add(floor()).add(key()).add(fill())
      .camera(view([0, 2.2, 6.5], [0, 1.2, 0]));
  },
  // Hose pinned at one end swings and drapes over a static Rapier capsule bar.
  rope: () => {
    const rope = physics.rope({ from: [-2, 3, 0], to: [1.8, 3, 0], segments: 40, style: "hose", radius: 0.06, color: "#3c4148", pinStart: true, pinEnd: false });
    probe = () => ({ breaks: rope.rope.breakEvents.length, tip: rope.rope.getNodePosition(rope.rope.nodeCount - 1), published: driverOf(rope)?.published, collision: driverOf(rope)?.lastCollision });
    return scene({ background: "#46505e" })
      .add(primitives.cylinder({ name: "bar", size: [0.3, 3, 0.3], material: material.pbr({ color: "#c9a227", metallic: 0.8, roughness: 0.3 }) })
        .position(0, 1.6, 0).rotate(Math.PI / 2, 0, 0).physics({ type: "static", shape: "capsule", radius: 0.15, halfHeight: 1.35 }))
      .add(rope).add(floor()).add(key()).add(fill())
      .camera(view([0, 2, 6], [0, 1.6, 0]));
  },
  // Brick wall blown apart at t≈0.3 s; fragments fall onto the static floor and a static block.
  destructible: () => {
    const wall = physics.destructible({ material: "brick", blocks: buildBrickWallSpec(6, 5, { staticBase: true }), breakThreshold: 0.4 });
    let blasted = false;
    probe = () => ({ blasted, b0: wall.solver.bodies[wall.solver.bodies.length - 1]?.position, published: driverOf(wall)?.published, broken: wall.solver.welds.filter((x) => x.broken).length });
    setTimeout(() => { wall.applyExplosion([0, 1.2, 0.6], 2.2, 60); blasted = true; }, 300);
    return scene({ background: "#46505e" })
      .add(primitives.box({ name: "block", size: [1, 0.6, 1], material: material.pbr({ color: "#55606e" }) }).position(0, 0.3, 1.6)
        .physics({ type: "static", shape: "box", halfExtents: [0.5, 0.3, 0.5] }))
      .add(wall).add(floor()).add(key()).add(fill())
      .camera(view([3.5, 2.4, 6.5], [0, 1, 0]));
  },
  // Same structure on the graph-coloured GPU AVBD solver (WebGPU compute; CPU fallback on WebGL2).
  "gpu-avbd": () => {
    const tower = physics.gpuAvbd({ solver: "auto", material: "concrete", blocks: buildBrickWallSpec(4, 7, { staticBase: true, material: "concrete" }), breakThreshold: 0.35 });
    let blasted = false;
    probe = () => ({ blasted, mode: (tower.solver as { backend?: string }).backend, top: tower.solver.bodies[tower.solver.bodies.length - 1]?.position, published: driverOf(tower)?.published });
    setTimeout(() => { tower.applyExplosion([0.2, 2.2, 0.5], 2, 50); blasted = true; }, 300);
    return scene({ background: "#46505e" })
      .add(tower).add(floor()).add(key()).add(fill())
      .camera(view([3.5, 2.6, 6.5], [0, 1.6, 0]));
  },
  // Tearing linen sheet pinned along its top edge, draped over a static Rapier sphere.
  deformable: () => {
    const n = 18, size = 2.4, positions: number[] = [], indices: number[] = [], pinned: number[] = [];
    for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) { positions.push(-size / 2 + (i / n) * size, 2.6, -size / 2 + (j / n) * size); if (j === 0) pinned.push(j * (n + 1) + i); }
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const a = j * (n + 1) + i; indices.push(a, a + n + 1, a + 1, a + 1, a + n + 1, a + n + 2); }
    const sheet = physics.deformable({ positions: new Float32Array(positions), indices: new Uint32Array(indices) }, { mode: "tearingCloth", weave: "linen", pinnedIndices: pinned, groundY: 0, wind: [0.5, 0, 1.2] });
    probe = () => ({ mode: sheet.solver.backend, v: Array.from(sheet.solver.positions.subarray(n * 3 * (n + 1), n * 3 * (n + 1) + 3)), published: driverOf(sheet)?.published, collision: driverOf(sheet)?.lastCollision });
    return scene({ background: "#46505e" })
      .add(primitives.sphere({ name: "ball", size: [1.4, 1.4, 1.4], material: material.pbr({ color: "#3d7ea6" }) }).position(0, 1.2, 0.2)
        .physics({ type: "static", shape: "sphere", radius: 0.7 }))
      .add(sheet).add(floor()).add(key()).add(fill())
      .camera(view([0, 2.4, 5.5], [0, 1.4, 0]));
  },
  // Flag in gusting wind next to a static post; must billow with shaded (normal-lit) folds.
  cloth: () => {
    const flag = effects.cloth({ preset: "flag", width: 2.4, height: 1.5, segmentsX: 24, segmentsY: 16, wind: [5, 0, 2], color: "#d42038", position: [1.15, 2.6, 0] });
    probe = () => ({ time: flag.simulation.time, v: Array.from(flag.simulation.positions.subarray(-3)), published: driverOf(flag)?.published });
    return scene({ background: "#46505e" })
      .add(primitives.cylinder({ name: "pole", size: [0.08, 3.6, 0.08], material: material.pbr({ color: "#d0d4da", metallic: 0.9, roughness: 0.25 }) }).position(-0.05, 1.8, 0))
      .add(flag).add(floor()).add(key()).add(fill())
      .camera(view([1.2, 2.2, 5], [1.1, 2.1, 0]));
  },
  // Two-way coupling: liquid poured onto a dynamic crate shoves it across the floor.
  coupling: () => {
    const water = physics.particleFluids({ mode: "liquid", maxParticles: 2500, bounds: { min: [-3, 0, -1.5], max: [3, 5, 1.5] }, coupling: { twoWay: true, particleMass: 0.05 } });
    water.emitBlock([-0.6, 3.4, 0], [10, 14, 8]);
    probe = () => ({ crate: (w.__app as { physics?: { bodies?: { get?(id: string): { position?: unknown } | undefined } } })?.physics?.bodies?.get?.("crate")?.position, published: driverOf(water)?.published });
    return scene({ background: "#46505e" })
      .add(primitives.box({ name: "crate", size: [0.8, 0.8, 0.8], material: material.pbr({ color: "#c98b4b" }) }).position(0, 0.4, 0)
        .runtime({ id: "crate" }).physics({ type: "dynamic", shape: "box", halfExtents: [0.4, 0.4, 0.4], mass: 1 }))
      .add(water).add(floor()).add(key()).add(fill())
      .camera(view([0, 2.2, 7], [0, 1.2, 0]));
  }
};

const build = cases[which];
const t0 = performance.now();
if (Object.hasOwn(featureCases, which)) {
  try {
    runFeatureCase(which, backend);
  } catch (e) {
    w.__v = { status: "throw", error: String((e as Error)?.stack ?? e) };
    document.body.setAttribute("data-aura3d-ready", "error");
  }
} else if (!build) {
  w.__v = { status: "unknown-case", case: which, cases: [...Object.keys(cases), ...Object.keys(featureCases)] };
  document.body.setAttribute("data-aura3d-ready", "error");
} else {
  try {
    const app = createAuraApp("#app", {
      scene: build(),
      physics: { bindNodes: true },
      renderer: { backend, allowFallback: false }
    } as never);
    w.__app = app;
    let frames = 0;
    let ready = false;
    // Only readiness bookkeeping here: every sim is stepped by the app loop, never by this route.
    (app as unknown as { onFrame(cb: () => void): void }).onFrame(() => {
      frames++;
      if (frames === 1) (w.__v as Record<string, unknown>).firstFrameMs = Math.round(performance.now() - t0);
      if (ready && document.body.getAttribute("data-aura3d-ready") !== "true") document.body.setAttribute("data-aura3d-ready", "true");
    });
    void (app as unknown as { ready(): Promise<void> }).ready().then(() => {
      ready = true;
      w.__v = { ...(w.__v as object), status: "ready", readyMs: Math.round(performance.now() - t0) };
    }, (e: unknown) => {
      w.__v = { status: "ready-error", error: String((e as Error)?.stack ?? e) };
      document.body.setAttribute("data-aura3d-ready", "error");
    });
    w.__diag = () => {
      const d = (app as unknown as { diagnostics(): Record<string, any> }).diagnostics();
      return { case: which, backend: d.backend, errors: d.errors, warnings: (d.warnings as string[]).filter((x) => /PHYSICS_FX|POINT|GEOMETRY|INSTANCE/.test(x)), drawCalls: d.drawCalls, frames, sim: probe() };
    };
  } catch (e) {
    w.__v = { status: "throw", error: String((e as Error)?.stack ?? e) };
    document.body.setAttribute("data-aura3d-ready", "error");
  }
}
