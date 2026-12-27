import { describe, expect, it } from "vitest";
import { createAuraApp, physics, scene } from "@aura3d/engine";
import { Collider, ParticleSurfaceField, RigidBody, Shape } from "@aura3d/physics/solverless";
import { extractMarchingCubesMesh } from "../../../packages/rendering/src/world/sdf/WebGpuMarchingCubes";
import { toSceneNode } from "../../../packages/engine/src/agent-api/nodes/builder";
import { simDriverOf, type AuraSimColliderWorld, type AuraSimFrameContext } from "../../../packages/engine/src/agent-api/physics/simDrivers";

const BOUNDS = { min: [-1, -1, -1], max: [1, 1, 1] } as const;

interface Mesh { readonly positions: Float32Array; readonly normals: Float32Array; readonly indices: ArrayLike<number> }

function meshOf(field: ParticleSurfaceField): Mesh {
  return extractMarchingCubesMesh(field.sample, { resolution: field.resolution, bounds: field.bounds, isoLevel: 0 });
}

/** Every directed edge must be matched by exactly one opposite edge. */
function isClosed(mesh: Mesh): boolean {
  const edges = new Map<string, number>();
  for (let t = 0; t < mesh.indices.length; t += 3) {
    for (let k = 0; k < 3; k++) {
      const key = `${mesh.indices[t + k]},${mesh.indices[t + ((k + 1) % 3)]}`;
      edges.set(key, (edges.get(key) ?? 0) + 1);
    }
  }
  if (edges.size === 0) return false;
  for (const [key, uses] of edges) {
    const [a, b] = key.split(",");
    if (edges.get(`${b},${a}`) !== uses) return false;
  }
  return true;
}

function signedVolume({ positions: p, indices }: Mesh): number {
  let volume = 0;
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t]! * 3, b = indices[t + 1]! * 3, c = indices[t + 2]! * 3;
    volume += p[a]! * (p[b + 1]! * p[c + 2]! - p[b + 2]! * p[c + 1]!)
      + p[a + 1]! * (p[b + 2]! * p[c]! - p[b]! * p[c + 2]!)
      + p[a + 2]! * (p[b]! * p[c + 1]! - p[b + 1]! * p[c]!);
  }
  return volume / 6;
}

interface Call { readonly name: string; readonly args: readonly unknown[] }
function recordingHandle(): { calls: Call[] } & Record<string, unknown> {
  const handle: { calls: Call[] } & Record<string, unknown> = {
    calls: [],
    getWorldPosition: () => [0, 0, 0],
    getWorldQuaternion: () => [0, 0, 0, 1],
    getWorldScale: () => [1, 1, 1]
  };
  for (const name of ["updateAttribute", "setGeometry"]) handle[name] = (...args: unknown[]) => { handle.calls.push({ name, args }); };
  return handle;
}

function frame(handle: unknown, extra: Partial<AuraSimFrameContext> = {}): AuraSimFrameContext {
  return {
    dt: 1 / 60, handle: handle as never, nodes: { get: () => undefined }, world: undefined, backend: "webgl2", gpuDevice: undefined,
    warn: (code, message) => { throw new Error(`${code}: ${message}`); },
    ...extra
  };
}

const POOL = { maxParticles: 512, smoothingRadius: 0.2, bounds: { min: [-0.8, 0, -0.8], max: [0.8, 1.6, 0.8] } } as const;

describe("ParticleSurfaceField", () => {
  it("turns a single particle into a closed sphere wherever it sits in a cell", () => {
    const field = new ParticleSurfaceField(BOUNDS, { smoothingRadius: 0.3, resolution: 32 });
    for (const center of [[0, 0, 0], [0.13, -0.21, 0.37], [0.999, 0.999, -0.999]] as const) {
      field.update(new Float32Array(center), 1);
      const mesh = meshOf(field);
      expect(isClosed(mesh)).toBe(true);
      expect(signedVolume(mesh)).toBeGreaterThan(0);
      let near = Infinity, far = 0;
      for (let o = 0; o < mesh.positions.length; o += 3) {
        const d = Math.hypot(mesh.positions[o]! - center[0], mesh.positions[o + 1]! - center[1], mesh.positions[o + 2]! - center[2]);
        near = Math.min(near, d);
        far = Math.max(far, d);
      }
      expect(far).toBeLessThan(0.3);
      expect(far / near).toBeLessThan(1.35);
    }
  });

  it("keeps a droplet far smaller than a grid cell visible", () => {
    const field = new ParticleSurfaceField(BOUNDS, { smoothingRadius: 0.02, resolution: 16 });
    for (let i = 0; i < 20; i++) {
      field.update(new Float32Array([i * 0.013, i * 0.007, i * 0.011]), 1);
      expect(isClosed(meshOf(field)), `offset ${i}`).toBe(true);
    }
  });

  it("draws a flat sheet flatter than spherical kernels do", () => {
    const side = 21, spacing = 0.07;
    const sheet = new Float32Array(side * side * 3);
    for (let i = 0; i < side; i++) for (let k = 0; k < side; k++) {
      const o = (i * side + k) * 3;
      sheet[o] = (i - (side - 1) / 2) * spacing;
      sheet[o + 2] = (k - (side - 1) / 2) * spacing;
    }
    const thickness = (maxStretch: number): number => {
      const field = new ParticleSurfaceField(BOUNDS, { smoothingRadius: 0.2, resolution: 64, maxStretch });
      field.update(sheet, side * side);
      expect(field.anisotropicCount).toBeGreaterThan(side * side / 2);
      const { positions } = meshOf(field);
      let top = 0;
      for (let o = 0; o < positions.length; o += 3) if (Math.hypot(positions[o]!, positions[o + 2]!) < 0.4) top = Math.max(top, positions[o + 1]!);
      return top;
    };
    const anisotropic = thickness(4), spherical = thickness(1);
    expect(anisotropic).toBeGreaterThan(0);
    // Continuous kernels give 0.57; interpolating on this grid (cell 0.04) thickens the thin sheet a little.
    expect(anisotropic).toBeLessThan(spherical * 0.75);
  });

  it("samples exactly the stored grid, contains the solver bounds and rejects bad options", () => {
    const field = new ParticleSurfaceField({ min: [0, 0, 0], max: [2, 1, 1] }, { smoothingRadius: 0.2, resolution: 16 });
    field.update(new Float32Array([1, 0.5, 0.5]), 1);
    const { min, max } = field.bounds;
    expect(max[0] - min[0]).toBeCloseTo(max[1] - min[1], 12);
    expect(min[0]).toBeLessThan(0);
    expect(max[0]).toBeGreaterThan(2);
    const cell = (max[0] - min[0]) / 16;
    for (const [x, y, z] of [[8, 8, 8], [7, 9, 8], [0, 0, 0], [16, 16, 16]] as const) {
      expect(field.sample(min[0] + x * cell, min[1] + y * cell, min[2] + z * cell)).toBeCloseTo(field.values[(z * 17 + y) * 17 + x]!, 5);
    }
    expect(field.sample(1, 0.5, 0.5)).toBeLessThan(0);
    expect(field.sample(99, 0, 0)).toBe(0.5);
    expect(() => new ParticleSurfaceField(BOUNDS, { smoothingRadius: 0.2, resolution: 97 })).toThrow(RangeError);
    expect(() => new ParticleSurfaceField(BOUNDS, { smoothingRadius: 0 })).toThrow(RangeError);
    expect(() => new ParticleSurfaceField(BOUNDS, { smoothingRadius: 0.2, isoLevel: 0 })).toThrow(RangeError);
    expect(() => new ParticleSurfaceField(BOUNDS, { smoothingRadius: 0.2, centerSmoothing: 2 })).toThrow(RangeError);
    expect(() => new ParticleSurfaceField(BOUNDS, { smoothingRadius: 0.2, maxStretch: 0.5 })).toThrow(RangeError);
  });

  it("evaluates the kernels to the stored grid values, with a matching gradient", () => {
    const field = new ParticleSurfaceField(BOUNDS, { smoothingRadius: 0.3, resolution: 24 });
    const block: number[] = [];
    for (let i = 0; i < 125; i++) block.push((i % 5) * 0.12 - 0.3, (Math.floor(i / 5) % 5) * 0.12 - 0.3, Math.floor(i / 25) * 0.12 - 0.3);
    // A lone particle as well, so both kinds of kernel are covered.
    field.update(new Float32Array([...block, 0.8, 0.8, 0.8]), 126);
    expect(field.anisotropicCount).toBeGreaterThan(0);
    expect(field.isotropicCount).toBeGreaterThan(0);
    const { min, max } = field.bounds, cell = (max[0] - min[0]) / 24;
    let worst = 0;
    for (let z = 1; z < 24; z++) for (let y = 1; y < 24; y++) for (let x = 1; x < 24; x++) {
      const stored = field.values[(z * 25 + y) * 25 + x]!;
      worst = Math.max(worst, Math.abs(field.evaluate(min[0] + x * cell, min[1] + y * cell, min[2] + z * cell) - stored));
    }
    expect(worst).toBeLessThan(1e-4);
    for (const [x, y, z] of [[0.27, 0.1, -0.05], [-0.31, -0.2, 0.12], [0.85, 0.83, 0.78]] as const) {
      field.evaluate(x, y, z);
      const gradient = [...field.gradient], step = 1e-5;
      const slope = [[step, 0, 0], [0, step, 0], [0, 0, step]].map(([dx, dy, dz]) =>
        (field.evaluate(x + dx!, y + dy!, z + dz!) - field.evaluate(x - dx!, y - dy!, z - dz!)) / (2 * step));
      expect(Math.hypot(...gradient)).toBeGreaterThan(0.1);
      for (let a = 0; a < 3; a++) expect(gradient[a]!).toBeCloseTo(slope[a]!, 3);
    }
  });
});

describe("physics.fluidSurface", () => {
  it("draws a lone particle as a round drop at the default resolution, wherever it sits in a cell", () => {
    const water = physics.fluidSurface({ maxParticles: 8 });
    for (let k = 0; k < 24; k++) {
      water.solver.clear();
      water.solver.addParticle(-0.4 + k * 0.0317, 0.7 + k * 0.0231, -0.3 + k * 0.0273);
      const center = water.solver.positions.slice(0, 3);
      const { positions, normals, indices } = water.driver.remesh();
      expect(isClosed({ positions, normals, indices }), `drop ${k}`).toBe(true);
      const local = (vertex: number): number[] => [0, 1, 2].map((a) => positions[vertex * 3 + a]! - center[a]!);
      let near = Infinity, far = 0, normalError = 0;
      for (let t = 0; t < indices.length; t += 3) {
        const corners = [0, 1, 2].map((q) => local(indices[t + q]!));
        // The middle of a flat facet is the closest it gets to the centre: this bounds the silhouette from any direction.
        const middle = [0, 1, 2].map((a) => (corners[0]![a]! + corners[1]![a]! + corners[2]![a]!) / 3);
        const shaded = [0, 1, 2].map((a) => normals[indices[t]! * 3 + a]! + normals[indices[t + 1]! * 3 + a]! + normals[indices[t + 2]! * 3 + a]!);
        const radius = Math.hypot(...middle);
        near = Math.min(near, radius);
        for (const corner of corners) far = Math.max(far, Math.hypot(...corner));
        const cosine = (middle[0]! * shaded[0]! + middle[1]! * shaded[1]! + middle[2]! * shaded[2]!) / (radius * Math.hypot(...shaded));
        normalError = Math.max(normalError, (Math.acos(Math.min(1, cosine)) * 180) / Math.PI);
      }
      expect(far / near, `drop ${k} roundness`).toBeLessThan(1.1);
      expect(normalError, `drop ${k} normal error in degrees`).toBeLessThan(5);
    }
  });

  it("rounds a separate drop without touching the body of liquid, and keeps both closed", () => {
    const water = physics.fluidSurface({ ...POOL, surface: { resolution: 40 } });
    water.emitBlock([0, 0.4, 0], [8, 6, 8]);
    const body = water.driver.remesh();
    const bodyVertices = body.positions.length / 3;
    water.solver.addParticle(0.03, 1.4, 0.02);
    const both = water.driver.remesh();
    expect(isClosed(both)).toBe(true);
    let drop = 0;
    for (let o = 1; o < both.positions.length; o += 3) if (both.positions[o]! > 1.1) drop++;
    expect(drop).toBeGreaterThan(100);
    expect(both.positions.length / 3 - drop).toBe(bodyVertices);
  });

  it("builds one closed mesh inside the grid that matches a whole-grid extraction", () => {
    const water = physics.fluidSurface({ ...POOL, surface: { resolution: 40 } });
    expect(water.emitBlock([0, 0.8, 0], [8, 8, 8])).toBe(512);
    for (let i = 0; i < 20; i++) water.step(1 / 60);
    const mesh = water.driver.remesh();
    const { field } = water.driver;
    const whole = extractMarchingCubesMesh(field.sample, { resolution: field.resolution, bounds: field.bounds, isoLevel: 0 });
    expect(isClosed(mesh)).toBe(true);
    // Merging across blocks may only drop zero-area triangles at grid points.
    expect(Math.abs(mesh.positions.length / 3 - whole.vertexCount)).toBeLessThanOrEqual(2);
    expect(signedVolume(mesh)).toBeCloseTo(signedVolume(whole), 4);
    for (let o = 0; o < mesh.positions.length; o++) {
      expect(mesh.positions[o]! >= field.bounds.min[o % 3]! && mesh.positions[o]! <= field.bounds.max[o % 3]!).toBe(true);
    }
    for (let o = 0; o < mesh.normals.length; o += 3) expect(Math.hypot(mesh.normals[o]!, mesh.normals[o + 1]!, mesh.normals[o + 2]!)).toBeCloseTo(1, 4);
  });

  it("gives the same mesh for the same input", () => {
    const run = (): Mesh => {
      const water = physics.fluidSurface(POOL);
      water.emitBlock([0.1, 0.8, 0], [7, 8, 7]);
      for (let i = 0; i < 15; i++) water.step(1 / 60);
      return water.driver.remesh();
    };
    const a = run(), b = run();
    expect(a.indices.length).toBeGreaterThan(0);
    expect(b.positions).toEqual(a.positions);
    expect(b.indices).toEqual(a.indices);
  });

  it("publishes an empty solver safely, before any liquid and after it is cleared", () => {
    const water = physics.fluidSurface(POOL);
    const handle = recordingHandle();
    const driver = simDriverOf(toSceneNode(water))!;
    driver.frame(frame(handle));
    water.emitBlock([0, 0.8, 0], [4, 4, 4]);
    driver.frame(frame(handle));
    water.solver.clear();
    water.driver.markDirty();
    driver.frame(frame(handle));
    const last = handle.calls.filter((call) => call.name === "setGeometry").at(-1)!.args[0] as Mesh;
    expect(last.positions).toHaveLength(9);
    expect(last.indices).toHaveLength(3);
    expect(signedVolume(last)).toBe(0);
    expect([...last.positions].every(Number.isFinite)).toBe(true);
  });

  it("steps every frame but remeshes at most maxUpdatesPerSecond times a second", () => {
    const water = physics.fluidSurface({ ...POOL, maxUpdatesPerSecond: 10 });
    water.emitBlock([0, 1, 0], [6, 6, 6]);
    const handle = recordingHandle();
    const driver = simDriverOf(toSceneNode(water))!;
    for (let i = 0; i < 60; i++) driver.frame(frame(handle));
    expect(water.solver.time).toBeCloseTo(1, 6);
    expect(water.driver.remeshes).toBeGreaterThanOrEqual(9);
    expect(water.driver.remeshes).toBeLessThanOrEqual(11);
  });

  it("keeps the last mesh while the liquid does not move", () => {
    const water = physics.fluidSurface({ ...POOL, autoStep: false });
    water.emitBlock([0, 0.8, 0], [4, 4, 4]);
    const handle = recordingHandle();
    const driver = simDriverOf(toSceneNode(water))!;
    driver.frame(frame(handle));
    const published = handle.calls.length;
    expect(published).toBeGreaterThan(0);
    for (let i = 0; i < 30; i++) { water.driver.markDirty(); driver.frame(frame(handle)); }
    expect(water.driver.remeshes).toBe(1);
    expect(handle.calls).toHaveLength(published);
  });

  it("updates attributes in place when only the vertices move, and replaces the geometry when the triangles change", () => {
    /** Moves one particle up and returns how many grid points changed side and what was published. */
    const nudge = (x: number, y: number, z: number): { readonly crossed: number; readonly calls: readonly string[] } => {
      const water = physics.fluidSurface({ ...POOL, surface: { resolution: 16 }, autoStep: false });
      water.solver.addParticle(x, y, z);
      const handle = recordingHandle();
      const driver = simDriverOf(toSceneNode(water))!;
      driver.frame(frame(handle));
      const inside = Array.from(water.driver.field.values, (value) => value < 0);
      handle.calls.length = 0;
      water.solver.positions[1] = water.solver.positions[1]! + 0.004;
      water.driver.markDirty();
      driver.frame(frame(handle));
      return { crossed: inside.filter((was, i) => was !== water.driver.field.values[i]! < 0).length, calls: handle.calls.map((call) => call.name) };
    };
    expect(nudge(0.05, 0.85, 0.05)).toEqual({ crossed: 0, calls: ["updateAttribute", "updateAttribute"] });
    expect(nudge(0.013, 0.811, 0.017)).toEqual({ crossed: 1, calls: ["setGeometry"] });
  });

  it("collides with the app's colliders", () => {
    const body = new RigidBody(1, { type: "static", position: [0, 0.3, 0] });
    const collider = new Collider(1, body.id, { shape: Shape.box(0.8, 0.3, 0.8) });
    const world: AuraSimColliderWorld = { colliders: () => [collider], getBody: () => body };
    const water = physics.fluidSurface(POOL);
    water.emitBlock([0, 1, 0], [5, 5, 5]);
    const handle = recordingHandle();
    const driver = simDriverOf(toSceneNode(water))!;
    for (let i = 0; i < 90; i++) driver.frame(frame(handle, { world }));
    let lowest = Infinity;
    for (let i = 0; i < water.solver.count; i++) lowest = Math.min(lowest, water.solver.positions[i * 3 + 1]!);
    expect(lowest).toBeGreaterThan(0.59);
  });

  it("mounts in an app with whitewater and is stepped by the app loop", async () => {
    const water = physics.fluidSurface(POOL);
    water.emitBlock([0, 0.8, 0], [5, 5, 5]);
    const foam = physics.whitewater({ source: water });
    const app = createAuraApp(undefined as never, { scene: scene().add(water).add(foam) });
    try {
      await app.ready();
      for (let i = 0; i < 6; i++) app.step(1 / 60);
      expect(water.solver.time).toBeGreaterThan(0);
      expect(water.driver.remeshes).toBeGreaterThan(0);
      expect([...app.diagnostics().warnings, ...app.diagnostics().errors].filter((line) => line.includes("PHYSICS_FX"))).toEqual([]);
    } finally {
      app.dispose();
    }
  });

  it("settles 1,024 particles into a smooth body with default options", () => {
    for (const [center, counts] of [[[-0.4, 1, 0], [8, 16, 8]], [[0, 1, 0], [16, 8, 8]]] as const) {
      const water = physics.fluidSurface();
      expect(water.emitBlock(center, counts)).toBe(1024);
      for (let i = 0; i < 150; i++) water.step(1 / 60);
      const { solver, driver: { field } } = water;
      // Half a second of the settled liquid, so a lucky frame cannot pass.
      for (let i = 0; i < 3; i++) {
        for (let k = 0; k < 10; k++) water.step(1 / 60);
        water.driver.remesh();
        expect(field.anisotropicCount + field.isotropicCount).toBe(1024);
        expect(field.anisotropicCount / 1024, `block ${counts.join("x")}, sample ${i}`).toBeGreaterThan(0.93);
      }
      let top = 0;
      for (let i = 0; i < solver.count; i++) top += solver.positions[i * 3 + 1]! / solver.count;
      // Mean particle height is half the depth: the body is deeper than one kernel radius.
      expect(2 * (top - solver.bounds.min[1])).toBeGreaterThan(solver.smoothingRadius);
    }
    // The point renderer keeps the solver's own, larger container.
    const points = physics.particleFluids().solver;
    expect([points.bounds, points.smoothingRadius]).toEqual([{ min: [-4, 0, -4], max: [4, 6, 4] }, 0.36]);
  }, 120_000);

  it("rejects a bad update rate", () => {
    expect(() => physics.fluidSurface({ maxUpdatesPerSecond: 0 })).toThrow(RangeError);
  });
});
