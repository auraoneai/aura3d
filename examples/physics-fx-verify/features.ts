/**
 * Scripted verification cases for the MPM collider, material and substep work, fluid surfacing and `bevelAuraMesh`:
 *   ?case=mpm-wheel | mpm-wheel-off | mpm-wet-sand | mpm-mixed | mpm-auto-substeps | fluid-dam-break | fluid-splash | mesh-bevel
 *
 * The app does not run its own loop here (`autoStart: false`). Each case is a script that steps fixed 1/60 s frames, so
 * a run is the same on every machine. `window.__diag()` stays synchronous: poll it until `done` is true, and read
 * `sim` and `error` then. `await window.__stepTo(seconds)` advances a finished case to a simulated time for a sequence.
 *
 * On WebGPU, MPM positions reach the CPU through an asynchronous readback, at most one at a time. `landedStep` first
 * drains the one in flight, so the next step schedules its own, then waits for that one. Positions and collider poses
 * therefore belong to the same step.
 */
import { camera, createAuraApp, geometry, lights, material, physics, points, pointStreamOf, primitives, scene, texture } from "@aura3d/engine";
import { bevelAuraMesh } from "@aura3d/engine/geometry-tools";

type Vec3 = [number, number, number];
type Backend = "webgl2" | "webgpu";
type App = ReturnType<typeof createAuraApp>;
type Scene = ReturnType<typeof scene>;
type Mpm = ReturnType<typeof physics.mpm>;
type StepMetrics = ReturnType<Mpm["solver"]["step"]>;

interface Run {
  readonly app: App;
  /** Step `count` frames, one per animation frame; `pose` places the kinematic bodies before each. */
  frames(count: number, pose?: (frame: number) => void): Promise<void>;
  /** Step one frame without waiting for an animation frame. */
  step(): Promise<void>;
  /** Intervals between animation frames and CPU time per step, collected since the last call. */
  takeTiming(): Record<string, unknown>;
}
interface FeatureCase {
  readonly scene: Scene;
  /** Live values, readable at any time. */
  readonly probe: () => Record<string, unknown>;
  /** Drives the case and returns the measurement. */
  readonly run: (run: Run) => Promise<Record<string, unknown>>;
}

const DT = 1 / 60;
const round = (value: number, digits = 4): number => Number(value.toFixed(digits));
const view = (position: Vec3, target: Vec3, fov = 45) => camera.perspective({ position, target, fov });
const floor = () => primitives.box({ name: "floor", size: [20, 0.2, 20], material: material.pbr({ color: "#7d848f", roughness: 0.9 }) })
  .position(0, -0.1, 0).physics({ type: "static", shape: "box", halfExtents: [10, 0.1, 10] });
const stage = () => scene({ background: "#46505e" }).add(floor())
  .add(lights.sun({ elevationDeg: 45, azimuthDeg: 35, intensity: 3 })).add(lights.ambient({ intensity: 0.6 }));

function summary(values: readonly number[]): { median: number; p95: number; samples: number } | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const at = (p: number) => round(sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]!, 3);
  return { median: at(0.5), p95: at(0.95), samples: sorted.length };
}

/* ------------------------------------------------------------------------- */
/* MPM                                                                       */
/* ------------------------------------------------------------------------- */

/** Keeps the metrics of the solver's latest step: the app loop discards them. */
function recordSteps(node: Mpm): { readonly last: () => StepMetrics | undefined } {
  let last: StepMetrics | undefined;
  const step = node.solver.step.bind(node.solver);
  node.solver.step = (dt) => (last = step(dt));
  return { last: () => last };
}

const solverState = (node: Mpm) => ({
  backend: node.solver.backend, gpuFallbackReason: node.solver.gpuFallbackReason ?? null, particles: node.solver.count,
  readbacksLanded: node.solver.gpuReadbacksLanded, simulatedSeconds: round(node.solver.time, 3)
});

/** Step once and wait until every solver's CPU arrays hold the result of exactly that step. */
async function landedStep(run: Run, nodes: readonly Mpm[]): Promise<{ readbackOfMeasuredStep: boolean }> {
  await Promise.all(nodes.map((node) => node.solver.whenGpuIdle()));
  const before = nodes.map((node) => node.solver.gpuReadbacksLanded);
  await run.step();
  await Promise.all(nodes.map((node) => node.solver.whenGpuIdle()));
  // The CPU path is current when the step returns. On WebGPU exactly one more readback must have landed.
  return { readbackOfMeasuredStep: nodes.every((node, i) => node.solver.backend === "cpu" || node.solver.gpuReadbacksLanded === before[i]! + 1) };
}

const WHEEL = { hubRadius: 0.3, hubHalfHeight: 0.02, lugs: 12, lugOrbit: 0.36, lugRadius: 0.07, lugHalfHeight: 0.2 } as const;
/** A particle centre deeper than this inside a wheel capsule counts as inside (metres). */
const INSIDE_TOLERANCE = 0.005;

/**
 * A wheel along x through a sand bed. It is one hub capsule and 12 lug capsules, all parallel to the axle, so the bodies
 * only need positions: the lugs orbit the axle and carry the wheel's spin. With the floor that is 14 of the solver's 16.
 */
function wheel(backend: Backend, collide: boolean): FeatureCase {
  // The CPU solver holds at most 8,192 particles, so WebGL2 fills the same bed on a coarser grid.
  const gpu = backend === "webgpu";
  const counts: Vec3 = gpu ? [100, 20, 25] : [50, 10, 12];
  const spacing = gpu ? 0.034 : 0.068;
  const total = counts[0] * counts[1] * counts[2];
  const sand = physics.mpm({
    material: "sand", particles: total, cpuParticleCap: Math.min(total, 8192), gridResolution: gpu ? 64 : 34, substeps: "auto",
    bounds: { min: [-2, 0, -0.5], max: [2, 2, 0.5] }, coupling: { collide }
  });
  const steps = recordSteps(sand);
  const parts = [{ id: "wheel-hub", radius: WHEEL.hubRadius, half: WHEEL.hubHalfHeight, orbit: 0, phase: 0 },
    ...Array.from({ length: WHEEL.lugs }, (_, i) => ({ id: `wheel-lug-${i}`, radius: WHEEL.lugRadius, half: WHEEL.lugHalfHeight, orbit: WHEEL.lugOrbit, phase: (i / WHEEL.lugs) * Math.PI * 2 }))];
  const centres = parts.map((): Vec3 => [0, 0, 0]);
  const place = (x: number, y: number, spin: number) => parts.forEach((part, i) => {
    centres[i] = [x + Math.cos(part.phase + spin) * part.orbit, y + Math.sin(part.phase + spin) * part.orbit, 0];
  });
  const START_X = -1.2, HIGH = 1.6, LOW = 0.8, OUTER = WHEEL.lugOrbit + WHEEL.lugRadius;
  place(START_X, HIGH, 0);

  let world = stage();
  parts.forEach((part, i) => {
    world = world.add(primitives.capsule({ name: part.id, size: [part.radius * 2, (part.half + part.radius) * 2, part.radius * 2], material: material.pbr({ color: i === 0 ? "#2f3540" : "#d8572a", roughness: 0.6 }) })
      .position(...centres[i]!).rotate(Math.PI / 2, 0, 0).runtime({ id: part.id })
      .physics({ type: "kinematic", shape: "capsule", radius: part.radius, halfHeight: part.half, friction: 0.8 }));
  });

  const count = () => {
    const { positions, count: live } = sand.solver;
    let beyondTolerance = 0, beyondSurface = 0, deepest = 0;
    for (let p = 0; p < live; p++) {
      const x = positions[p * 3]!, y = positions[p * 3 + 1]!, z = positions[p * 3 + 2]!;
      let depth = 0;
      parts.forEach((part, i) => {
        const [cx, cy, cz] = centres[i]!;
        const along = Math.max(-part.half, Math.min(part.half, z - cz));
        depth = Math.max(depth, part.radius - Math.hypot(x - cx, y - cy, z - cz - along));
      });
      if (depth > INSIDE_TOLERANCE) beyondTolerance++;
      if (depth > 0) beyondSurface++;
      deepest = Math.max(deepest, depth);
    }
    return { beyondTolerance, beyondSurface, deepestMetres: round(deepest, 5) };
  };

  return {
    scene: world.add(sand).camera(view([1.6, 2.1, 3.6], [0, 0.5, 0])),
    probe: () => ({ ...solverState(sand), substeps: steps.last()?.substeps ?? null }),
    async run(run) {
      const { app } = run;
      const move = (x: number, y: number, spin: number) => {
        place(x, y, spin);
        parts.forEach((part, i) => {
          app.physics.bodies.require(part.id).setPosition(centres[i]!);
          app.nodes.require(part.id).setPosition(...centres[i]!);
        });
      };
      // The first frame attaches the WebGPU device; only then does the solver have room for all particles.
      await run.frames(1);
      const emitted = sand.emitBlock([0, spacing * counts[1] * 0.5 + 0.03, 0], counts, spacing);
      await run.frames(60);
      await run.frames(40, (f) => move(START_X, HIGH + (LOW - HIGH) * ((f + 1) / 40), 0));
      run.takeTiming();
      // 10 s: right, back and right again, turning 1.5 times faster than rolling so the lugs dig.
      const DRIVE = 600, checks: ReturnType<typeof count>[] = [];
      const substeps: number[] = [];
      let allLanded = true;
      const drive = (f: number) => {
        const x = START_X * Math.cos(((f + 1) / DRIVE) * Math.PI * 3);
        move(x, LOW, (-(x - START_X) / OUTER) * 1.5);
      };
      for (let f = 0; f < DRIVE;) {
        const paced = Math.min(29, DRIVE - f - 1);
        await run.frames(paced, (i) => { drive(f + i); substeps.push(steps.last()?.substeps ?? 0); });
        f += paced;
        drive(f);
        const landed = await landedStep(run, [sand]);
        allLanded &&= landed.readbackOfMeasuredStep;
        checks.push(count());
        f += 1;
      }
      const frameTime = run.takeTiming();
      // The animation-frame interval is capped by the display rate, so also time each step up to its landed readback.
      const toReadback: number[] = [];
      for (let i = 0; i < 60; i++) {
        const from = performance.now();
        await landedStep(run, [sand]);
        toReadback.push(performance.now() - from);
      }
      return {
        colliders: collide ? "on" : "off", requestedParticles: total, emittedParticles: emitted, particlesNow: sand.solver.count,
        acceptanceCase: emitted === 50_000 && sand.solver.backend === "webgpu",
        ...(gpu ? {} : { note: "WebGL2 runs the CPU solver, capped at 8,192 particles; this is not the 50,000 particle acceptance run." }),
        drivenSeconds: DRIVE * DT, insideToleranceMetres: INSIDE_TOLERANCE, checks: checks.length, everyCheckReadItsOwnStep: allLanded,
        inside: { last: checks.at(-1), worst: Math.max(...checks.map((c) => c.beyondTolerance)), perCheck: checks.map((c) => c.beyondTolerance), deepestMetres: Math.max(...checks.map((c) => c.deepestMetres)) },
        substeps: { min: Math.min(...substeps), max: Math.max(...substeps) }, frameTime, stepToReadbackMs: summary(toReadback)
      };
    }
  };
}

/** Height below which 98% of the particles lie, so one stray grain does not set it. */
function pileHeight(node: Mpm): number {
  const heights = Array.from({ length: node.solver.count }, (_, i) => node.solver.positions[i * 3 + 1]!).sort((a, b) => a - b);
  return round(heights[Math.floor(heights.length * 0.98)] ?? 0);
}

/** The same column in dry and wet sand, 1.5 s after release. */
function wetSand(): FeatureCase {
  const column = (kind: "sand" | "wet-sand", x: number) => {
    const node = physics.mpm({ material: kind, name: `column-${kind}`, particles: 1280, cpuParticleCap: 1280, gridResolution: 24, bounds: { min: [-1, 0, -1], max: [1, 2, 1] }, position: [x, 0, 0] });
    node.emitBlock([0, 0.5, 0], [8, 20, 8], 0.05);
    return node;
  };
  const dry = column("sand", -1.1), wet = column("wet-sand", 1.1);
  return {
    scene: stage().add(dry).add(wet).camera(view([0, 1.3, 4.2], [0, 0.4, 0])),
    probe: () => ({ dry: solverState(dry), wet: solverState(wet) }),
    async run(run) {
      const start = { dry: pileHeight(dry), wet: pileHeight(wet) };
      await run.frames(89);
      const landed = await landedStep(run, [dry, wet]);
      const height = { dry: pileHeight(dry), wet: pileHeight(wet) };
      return { ...landed, startHeightMetres: start, heightMetres: height, wetStandsHigher: height.wet > height.dry, layout: "dry on the left, wet on the right" };
    }
  };
}

const MIXED = [
  { name: "snow", id: 0, x: -0.55, rgb: [0.9, 0.95, 1] },
  { name: "sand", id: 1, x: 0, rgb: [0.95, 0.55, 0.1] },
  { name: "mud", id: 4, x: 0.55, rgb: [0.2, 0.07, 0.02] }
] as const;

/** Snow, sand and mud in one solver. A node has one colour, so a second cloud on the right shows the material ids. */
function mixed(): FeatureCase {
  const counts: Vec3 = [8, 14, 12];
  const each = counts[0] * counts[1] * counts[2], capacity = each * MIXED.length;
  const node = physics.mpm({ material: "snow", name: "mixed", particles: capacity, cpuParticleCap: capacity, gridResolution: 28, substeps: "auto", bounds: { min: [-1.2, 0, -0.6], max: [1.2, 2, 0.6] }, position: [-1.35, 0, 0] });
  for (const { name, x } of MIXED) node.emitBlock([x, 0.75, 0], counts, 0.05, [-x * 2, 0, 0], name);
  const steps = recordSteps(node);
  const map = points.stream({ name: "material-map", capacity, colors: "f32x4", size: 0.09, sizeAttenuation: true, round: true, runtime: { id: "material-map" }, position: [1.35, 0, 0] });
  const colors = new Float32Array(capacity * 4);
  return {
    scene: stage().add(node).add(map).camera(view([0, 1.7, 4.8], [0, 0.4, 0])),
    probe: () => ({ ...solverState(node), substeps: steps.last()?.substeps ?? null }),
    async run(run) {
      const showMap = () => {
        const { materialIds, positions, count } = node.solver;
        for (let i = 0; i < count; i++) {
          const rgb = MIXED.find((m) => m.id === materialIds[i])?.rgb ?? [1, 0, 1];
          colors.set([...rgb, 1], i * 4);
        }
        pointStreamOf(run.app.nodes.require("material-map")).write(positions.subarray(0, count * 3), { count, colors: colors.subarray(0, count * 4) });
      };
      await run.frames(119, showMap);
      const landed = await landedStep(run, [node]);
      const { materialIds, positions, count } = node.solver;
      const perMaterial = Object.fromEntries(MIXED.map(({ name, id }) => {
        const mine = Array.from({ length: count }, (_, i) => i).filter((i) => materialIds[i] === id);
        const mean = (axis: number) => round(mine.reduce((sum, i) => sum + positions[i * 3 + axis]!, 0) / Math.max(1, mine.length));
        return [name, { particles: mine.length, expected: each, meanX: mean(0), meanY: mean(1) }];
      }));
      showMap();
      await run.step();
      return {
        ...landed, perMaterial, allFinite: positions.subarray(0, count * 3).every(Number.isFinite),
        layout: "left: the simulation (one colour per node); right: the same particles coloured by material id, one frame behind"
      };
    }
  };
}

/** Automatic substeps with sand at rest, then with a sphere swinging through it at up to 14 m/s. */
function autoSubsteps(): FeatureCase {
  const sand = physics.mpm({ material: "sand", particles: 3200, cpuParticleCap: 3200, gridResolution: 24, substeps: "auto", bounds: { min: [-1, 0, -1], max: [1, 2, 1] } });
  sand.emitBlock([0, 0.25, 0], [20, 8, 20], 0.05);
  const steps = recordSteps(sand);
  const AMPLITUDE = 0.7, RATE = 20;
  const ball = primitives.sphere({ name: "ball", size: [0.4, 0.4, 0.4], material: material.pbr({ color: "#d8572a", roughness: 0.5 }) })
    .position(0, 1.7, 0).runtime({ id: "ball" }).physics({ type: "kinematic", shape: "sphere", radius: 0.2 });
  return {
    scene: stage().add(ball).add(sand).camera(view([1.6, 1.7, 3], [0, 0.4, 0])),
    probe: () => ({ ...solverState(sand), substeps: steps.last()?.substeps ?? null }),
    async run(run) {
      const move = (x: number, y: number) => {
        run.app.physics.bodies.require("ball").setPosition([x, y, 0]);
        run.app.nodes.require("ball").setPosition(x, y, 0);
      };
      const collect = async (frames: number, pose: (f: number) => void) => {
        const used: number[] = [];
        for (let f = 0; f < frames; f++) { await run.frames(1, () => pose(f)); used.push(steps.last()?.substeps ?? 0); }
        return { min: Math.min(...used), max: Math.max(...used), last: used.at(-1) };
      };
      await run.frames(120);
      const rest = await collect(30, () => {});
      await run.frames(30, (f) => move(0, 1.7 - (1.35 * (f + 1)) / 30));
      const fast = await collect(60, (f) => move(AMPLITUDE * Math.sin((f + 1) * DT * RATE), 0.35));
      const onCpu = sand.solver.backend === "cpu";
      return {
        substepsAtRest: rest, substepsWithFastCollider: fast, colliderPeakSpeed: AMPLITUDE * RATE, ceiling: sand.solver.solverBudget.substeps,
        risesWithSpeed: fast.max > rest.max,
        ...(onCpu ? { note: "The CPU fallback caps automatic substeps at 2, so no rise is expected here." } : {})
      };
    }
  };
}

/* ------------------------------------------------------------------------- */
/* Fluid surface and whitewater                                              */
/* ------------------------------------------------------------------------- */

/** Straight lines behind and below the water make holes, lumps and shimmer show as broken refraction. */
function checker(): ReturnType<typeof texture.data> {
  const size = 256, data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const c = ((x >> 4) + (y >> 4)) % 2 === 0 ? [222, 226, 230] : [52, 74, 104];
    data.set([...c, 255], (y * size + x) * 4);
  }
  return texture.data({ width: size, height: size, data, colorSpace: "srgb" });
}

function fluid(kind: "dam-break" | "splash"): FeatureCase {
  const dam = kind === "dam-break";
  const bounds = dam ? { min: [-1.5, 0, -0.5] as Vec3, max: [1.5, 1.6, 0.5] as Vec3 } : { min: [-0.9, 0, -0.6] as Vec3, max: [0.9, 1.8, 0.6] as Vec3 };
  const water = physics.fluidSurface({ name: "water", bounds, smoothingRadius: dam ? 0.12 : 0.13, maxParticles: 2600, maxUpdatesPerSecond: 60, surface: { resolution: 64 } });
  if (dam) water.emitBlock([-1.05, 0.5, 0], [12, 14, 14]);
  else {
    water.emitBlock([0, 0.2, 0], [24, 5, 14]);
    water.emitBlock([0, 1.3, 0], [8, 8, 8]);
  }
  const foam = physics.whitewater({ source: water, maxParticles: 4096 });
  const tiles = material.pbr({ color: "#ffffff", texture: checker(), roughness: 0.7 });
  let world = scene({ background: "#8b97a6" })
    .add(primitives.plane({ name: "tiles", size: [6, 1, 6], material: tiles }).position(0, -0.002, 0))
    .add(primitives.box({ name: "back-wall", size: [6, 2.4, 0.1], material: tiles }).position(0, 1.2, -1.2))
    .add(lights.sun({ elevationDeg: 38, azimuthDeg: 50, intensity: 3 })).add(lights.ambient({ intensity: 0.5 }));
  if (dam) world = world.add(primitives.box({ name: "post", size: [0.24, 0.6, 0.3], material: material.pbr({ color: "#d8572a", roughness: 0.6 }) })
    .position(0.55, 0.3, 0).physics({ type: "static", shape: "box", halfExtents: [0.12, 0.3, 0.15] }));
  const probe = () => ({
    solver: "cpu (both backends)", particles: water.solver.count, whitewater: foam.solver.count, remeshes: water.driver.remeshes,
    finite: water.solver.positions.subarray(0, water.solver.count * 3).every(Number.isFinite)
  });
  return {
    scene: world.add(water).add(foam).camera(dam ? view([0.4, 1.5, 3.6], [0, 0.4, 0]) : view([0.3, 1.3, 3], [0, 0.5, 0])),
    probe,
    async run(run) {
      await run.frames(1);
      return { ...probe(), sequence: "call await __stepTo(seconds) for each time, then capture" };
    }
  };
}

/* ------------------------------------------------------------------------- */
/* Mesh bevel                                                                */
/* ------------------------------------------------------------------------- */

type Geometry = ReturnType<typeof geometry.define>;

/** An L-shaped prism with one concave edge, hard normals and separate vertices per triangle. */
function lPrism(): Geometry {
  const outline = [[1, 1], [1, 2], [0, 2], [0, 0], [2, 0], [2, 1]].map(([x, y]) => [x! * 0.5 - 0.5, y! * 0.5] as const);
  const half = 0.35, positions: number[] = [];
  const triangle = (...corners: Vec3[]) => corners.forEach((corner) => positions.push(...corner));
  const at = (i: number, z: number): Vec3 => [outline[i % outline.length]![0], outline[i % outline.length]![1], z];
  for (let i = 1; i + 1 < outline.length; i++) {
    triangle(at(0, half), at(i, half), at(i + 1, half));
    triangle(at(0, -half), at(i + 1, -half), at(i, -half));
  }
  for (let i = 0; i < outline.length; i++) {
    triangle(at(i, -half), at(i + 1, -half), at(i + 1, half));
    triangle(at(i, -half), at(i + 1, half), at(i, half));
  }
  const indices = Array.from({ length: positions.length / 3 }, (_, i) => i);
  return geometry.define({ positions, indices, normals: geometry.computeNormals({ positions, indices }) });
}

/** Triangles, enclosed volume, and edges that are not shared by exactly two opposite triangles once positions are welded. */
function meshFacts(spec: Geometry) {
  const p = Array.from(spec.positions as ArrayLike<number>), index = spec.indices ? Array.from(spec.indices as ArrayLike<number>) : p.map((_, i) => i).slice(0, p.length / 3);
  const key = (v: number) => [0, 1, 2].map((a) => Math.round(p[v * 3 + a]! * 1e5)).join(",");
  const edges = new Map<string, number>();
  let volume = 0;
  for (let t = 0; t < index.length; t += 3) {
    const [a, b, c] = [index[t]! * 3, index[t + 1]! * 3, index[t + 2]! * 3];
    volume += (p[a]! * (p[b + 1]! * p[c + 2]! - p[b + 2]! * p[c + 1]!) + p[a + 1]! * (p[b + 2]! * p[c]! - p[b]! * p[c + 2]!) + p[a + 2]! * (p[b]! * p[c + 1]! - p[b + 1]! * p[c]!)) / 6;
    for (let e = 0; e < 3; e++) {
      const from = key(index[t + e]!), to = key(index[t + ((e + 1) % 3)]!);
      edges.set(`${from}|${to}`, (edges.get(`${from}|${to}`) ?? 0) + 1);
    }
  }
  const openEdges = [...edges].filter(([edge, uses]) => edges.get(edge.split("|").reverse().join("|")) !== uses).length;
  return { triangles: index.length / 3, volume: round(volume, 5), openEdges };
}

function meshBevel(): FeatureCase {
  const source = lPrism();
  const chamfer = bevelAuraMesh(source, { width: 0.06 }), rounded = bevelAuraMesh(source, { width: 0.06, segments: 5 });
  const paint = () => material.pbr({ color: "#b9c0c9", roughness: 0.32, metallic: 0.1 });
  const place = (name: string, spec: Geometry, x: number) => geometry.custom(spec, { name, material: paint() }).position(x, 0.01, 0).rotate(0, 0.55, 0);
  const facts = { source: meshFacts(source), chamfer: meshFacts(chamfer.geometry), rounded: meshFacts(rounded.geometry) };
  return {
    scene: scene({ background: "#1c2129" })
      .add(primitives.plane({ name: "ground", size: [12, 1, 12], material: material.pbr({ color: "#4a515c", roughness: 0.9 }) }))
      .add(place("hard", source, -1.35)).add(place("chamfer", chamfer.geometry, 0)).add(place("rounded", rounded.geometry, 1.35))
      // Grazing light: bevels catch a highlight, and a flipped or missing triangle shows as a black notch.
      .add(lights.sun({ elevationDeg: 14, azimuthDeg: 62, intensity: 4 })).add(lights.ambient({ intensity: 0.35 }))
      .camera(view([0, 1.9, 4.4], [0, 0.45, 0], 40)),
    probe: () => facts,
    async run(run) {
      await run.frames(2);
      return {
        ...facts, closed: facts.chamfer.openEdges === 0 && facts.rounded.openEdges === 0, diagnostics: { chamfer: chamfer.diagnostics, rounded: rounded.diagnostics },
        layout: "left: hard-edged source; middle: chamfer (1 segment); right: rounded (5 segments)"
      };
    }
  };
}

/* ------------------------------------------------------------------------- */
/* Runner                                                                    */
/* ------------------------------------------------------------------------- */

export const featureCases: Record<string, (backend: Backend) => FeatureCase> = {
  "mpm-wheel": (backend) => wheel(backend, true),
  "mpm-wheel-off": (backend) => wheel(backend, false),
  "mpm-wet-sand": wetSand,
  "mpm-mixed": mixed,
  "mpm-auto-substeps": autoSubsteps,
  "fluid-dam-break": () => fluid("dam-break"),
  "fluid-splash": () => fluid("splash"),
  "mesh-bevel": meshBevel
};

export function runFeatureCase(which: string, backend: Backend): void {
  const w = window as unknown as Record<string, unknown>;
  const began = performance.now();
  const current = featureCases[which]!(backend);
  // A fixed backing size keeps frame times and captures comparable between runs.
  const app = createAuraApp("#app", {
    scene: current.scene, autoStart: false, pixelRatio: 1, physics: { bindNodes: true },
    renderer: { backend, allowFallback: false, resolution: { dynamic: false } }
  });
  w.__app = app;
  let frames = 0, done = false, measurement: Record<string, unknown> | null = null, failure: string | null = null;
  let intervals: number[] = [], cpu: number[] = [], lastTick = 0;
  const step = async () => {
    const from = performance.now();
    const pending = app.stepAsync(DT);
    await pending;
    cpu.push(performance.now() - from);
    frames++;
  };
  const run: Run = {
    app,
    step,
    async frames(count, pose) {
      lastTick = 0;
      for (let f = 0; f < count; f++) {
        const now = await new Promise<number>((resolve) => requestAnimationFrame(resolve));
        if (lastTick > 0) intervals.push(now - lastTick);
        lastTick = now;
        pose?.(f);
        await step();
      }
    },
    takeTiming() {
      const timing = { frameIntervalMs: summary(intervals), stepAndSubmitMs: summary(cpu), note: "frameIntervalMs is capped by the display rate unless Chrome runs with --disable-frame-rate-limit" };
      intervals = []; cpu = [];
      return timing;
    }
  };
  const fail = (error: unknown) => {
    failure = String((error as Error)?.stack ?? error);
    w.__v = { ...(w.__v as object), status: "case-error", error: failure };
    done = true;
    document.body.setAttribute("data-aura3d-ready", "error");
  };
  const diag = () => {
    const d = app.diagnostics();
    return { case: which, backend: d.backend, backendSelection: d.renderer?.backendSelection ?? null, done, error: failure, errors: d.errors, warnings: d.warnings, drawCalls: d.drawCalls, frames, simulatedSeconds: round(frames * DT, 4), sim: current.probe(), measurement };
  };
  w.__diag = diag;
  const finished = app.ready().then(async () => {
    w.__v = { ...(w.__v as object), status: "ready", readyMs: Math.round(performance.now() - began) };
    await run.frames(0);
    measurement = await current.run(run);
    done = true;
    document.body.setAttribute("data-aura3d-ready", "true");
  }).catch(fail);
  w.__stepTo = async (seconds: number) => {
    await finished;
    if (failure) throw new Error(failure);
    const target = Math.round(seconds / DT);
    if (target < frames) throw new RangeError(`the case is already at ${round(frames * DT, 3)} s; ask for increasing times`);
    await run.frames(target - frames);
    await new Promise((resolve) => requestAnimationFrame(resolve));
    return diag();
  };
}
