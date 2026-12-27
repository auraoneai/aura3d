// Look brief: late afternoon in a contractor's test yard. Low amber sun from the left, cool sky in the shadows.
// Palette: raw gravel, weathered timber, dark conifers; the plant yellow is the only accent. Mood: quiet, hands-on.
// Everything is procedural; the sky is the CC0 Poly Haven HDRI that the golden-hour look already ships.
import {
  camera, effects, geometry, group, instances, looks, material, physics, primitives, scene,
  type AuraCustomGeometrySpec, type AuraMaterialSpec, type AuraVec3
} from "@aura3d/engine";
import { seededRandom, sweepGeometry, type ComposePart } from "@aura3d/engine/procedural";
import { HEAPS, bedFill, bedParticles, bladeThickness, solidThickness, type YardBudget } from "./budgets";
import { BED_DEPTH, BED_SIZE, basin, bedBounds, beds, type Bed, type BedMaterial } from "./layout";
import { PourStream } from "./stream";
import { SIDEWAYS, beveledBox, beveledLathe, beveledPrism, compose, conifer, groundHeight, stockpile, yardGround } from "./shapes";
import { BedSkin, materialColors, type Rgb } from "./skin";
import { BLADE, TRACK, colliderPoses, writeLinkMatrices } from "./tracks";
import { DOZER, createDozer } from "./drive";
import { CAMERA } from "./view";

/** Solver material ids follow the engine's preset list. */
const MATERIAL_IDS: readonly (BedMaterial | undefined)[] = ["snow", "sand", undefined, undefined, "mud", "wet-sand"];
const materialId = (kind: BedMaterial): number => MATERIAL_IDS.indexOf(kind);
const colorOf = (id: number): Rgb => materialColors[MATERIAL_IDS[id] ?? "sand"];

const textures = material.proceduralTextures;
/** Smooth machine enamel. Fine scratches only change its gloss: a bump map on parts this small looks like crumpled foil. */
const paint = material.pbr({ color: "#d79f30", roughness: 0.42, metalness: 0, clearcoat: 0.45, clearcoatRoughness: 0.24, roughnessMap: textures.plastic({ scale: 5, strength: 0.3 }) });
const darkSteel = material.pbr({ color: "#2b2d2e", roughness: 0.55, metalness: 0.7 });
const wornSteel = material.brushedMetal({ color: "#8d8c86", roughness: 0.42, metalness: 0.85 });
const trackSteel = material.pbr({ color: "#4a4540", roughness: 0.62, metalness: 0.65 });
const cabGlass = material.pbr({ color: "#16211f", roughness: 0.06, metalness: 0.1, clearcoat: 1, clearcoatRoughness: 0.03 });
const timber = material.pbr({ color: "#6e5741", roughness: 0.86, normal: textures.rock({ scale: 5, strength: 0.35 }) });
const concrete = material.pbr({ color: "#8d897f", roughness: 0.88, normal: textures.rock({ scale: 3, strength: 0.3 }) });
const galvanised = material.pbr({ color: "#9aa3a5", roughness: 0.42, metalness: 0.8 });
const painted = material.pbr({ color: "#ffffff", vertexColors: "on", roughness: 0.6 });
const matte = material.pbr({ color: "#ffffff", vertexColors: "on", roughness: 0.93 });

/** Node names. Effect words in a mesh name make the engine suggest an effect node, so these avoid them. */
const nodeNames: Readonly<Record<BedMaterial, string>> = { sand: "Dry sand", "wet-sand": "Wet sand", snow: "White bed", mud: "Mud" };

/** Tank water. A thin, slightly clouded volume: the default clear water turns every falling drop into a lens. */
const waterMaterial: AuraMaterialSpec = {
  color: "#e8f6f7", roughness: 0.1, metallic: 0, transmission: 0.84, ior: 1.24, thickness: 0.12,
  attenuationColor: "#4fb0c8", attenuationDistance: 0.4, envMapIntensity: 1.25
};

/** Surface finish per bed: dry sand scatters, mud and wet sand carry a sheen of the sky. */
const bedFinish: Readonly<Record<BedMaterial, AuraMaterialSpec>> = {
  sand: material.pbr({ color: "#ffffff", vertexColors: "on", roughness: 0.96, normal: textures.soil({ scale: 9, strength: 0.28 }) }),
  "wet-sand": material.pbr({ color: "#ffffff", vertexColors: "on", roughness: 0.66, normal: textures.soil({ scale: 5, strength: 0.4 }) }),
  snow: material.pbr({ color: "#ffffff", vertexColors: "on", roughness: 0.74, normal: textures.soil({ scale: 4, strength: 0.22 }) }),
  mud: material.pbr({ color: "#ffffff", vertexColors: "on", roughness: 0.34, normal: textures.soil({ scale: 4, strength: 0.6 }) })
};

const solid = (name: string, spec: AuraCustomGeometrySpec, mat: AuraMaterialSpec, position: AuraVec3 = [0, 0, 0], rotation: AuraVec3 = [0, 0, 0]) =>
  geometry.custom(spec, { name, material: mat, position, rotation, castShadow: true, receiveShadow: true });

function dozerBody() {
  const hood = beveledPrism([[0.02, 0.28], [0.44, 0.28], [0.44, 0.5], [0.38, 0.57], [0.02, 0.6]], 0.36, 0.018);
  const fender = beveledPrism([[-0.42, 0.31], [0.22, 0.31], [0.26, 0.335], [-0.42, 0.335]], 0.2, 0.008, 1);
  const paintParts: ComposePart[] = [
    { geometry: hood, rotation: SIDEWAYS },
    { geometry: beveledBox([0.4, 0.05, 0.46], 0.016), position: [0, 0.9, -0.17] },
    { geometry: beveledPrism([[-0.4, 0.3], [0.03, 0.3], [0.03, 0.5], [-0.4, 0.5]], 0.38, 0.016), rotation: SIDEWAYS },
    ...[-1, 1].map((side): ComposePart => ({ geometry: fender, rotation: SIDEWAYS, position: [side * DOZER.gauge / 2, 0, 0] }))
  ];
  const slat = beveledBox([0.28, 0.014, 0.016], 0.003, 1), post = beveledBox([0.03, 0.4, 0.03], 0.006, 1);
  const wheel = beveledLathe([[0, 0], [0.09, 0], [0.09, 0.16], [0, 0.16]], 0.012, 18);
  const steelParts: ComposePart[] = [
    { geometry: beveledBox([0.32, 0.2, 0.84], 0.014), position: [0, 0.22, 0] },
    ...[0, 1, 2, 3, 4].map((i): ComposePart => ({ geometry: slat, position: [0, 0.33 + i * 0.036, 0.447] })),
    ...[-1, 1].flatMap((x) => [-0.37, 0.02].map((z): ComposePart => ({ geometry: post, position: [x * 0.175, 0.69, z] }))),
    ...[-1, 1].flatMap((side) => [-0.31, -0.1, 0.1, 0.31].map((z): ComposePart => ({ geometry: wheel, rotation: [0, 0, Math.PI / 2], position: [side * DOZER.gauge / 2 + 0.08, 0.14, z] }))),
    { geometry: beveledLathe([[0, 0], [0.022, 0], [0.022, 0.2], [0.03, 0.2], [0.03, 0.26], [0, 0.26]], 0.003, 14), position: [0.11, 0.57, 0.24] },
    { geometry: beveledBox([0.26, 0.1, 0.08], 0.012), position: [0, 0.28, -0.46] },
    { geometry: beveledPrism([[-0.03, 0], [0.03, 0], [0.012, -0.16], [-0.004, -0.16]], 0.04, 0.005, 1), rotation: SIDEWAYS, position: [0, 0.27, -0.52] }
  ];
  const lamp = material.pbr({ color: "#fff1d0", emissive: "#ffd694", emissiveIntensity: 1.6, roughness: 0.3 });
  const beacon = material.pbr({ color: "#ff8a1f", emissive: "#ff7a10", emissiveIntensity: 1.4, roughness: 0.25 });
  const lens = beveledLathe([[0, 0], [0.028, 0], [0.028, 0.014], [0, 0.02]], 0.003, 16);
  return [
    solid("Dozer paint", compose(paintParts), paint),
    solid("Dozer frame", compose(steelParts), darkSteel),
    solid("Cab glazing", beveledBox([0.33, 0.37, 0.37], 0.012), cabGlass, [0, 0.69, -0.175]),
    ...[-1, 1].map((side) => solid("Work lamp", lens, lamp, [side * 0.13, 0.905, 0.065], [Math.PI / 2, 0, 0])),
    solid("Roof beacon", beveledLathe([[0, 0], [0.026, 0], [0.026, 0.045], [0, 0.055]], 0.004, 16), beacon, [-0.1, 0.925, -0.28])
  ];
}

function dozerBlade() {
  const { width, height, forward } = BLADE;
  // The mouldboard is three slabs that follow a curve, open to the front.
  const slab = beveledBox([width, height / 3 + 0.02, 0.026], 0.006, 1);
  const plates: ComposePart[] = [-1, 0, 1].map((i): ComposePart => ({ geometry: slab, position: [0, height / 2 + i * height / 3, 0.012 * i * i], rotation: [-i * 0.26, 0, 0] }));
  const ends = [-1, 1].map((x): ComposePart => ({ geometry: beveledBox([0.022, height, 0.09], 0.005, 1), position: [x * width / 2, height / 2, 0.02] }));
  const arm = beveledBox([0.045, 0.055, 0.52], 0.008, 1), ram = beveledLathe([[0, 0], [0.018, 0], [0.018, 0.3], [0, 0.3]], 0.003, 12);
  return group("Blade", [
    solid("Mouldboard", compose([...plates, ...ends]), paint, [0, 0, forward]),
    solid("Cutting edge", beveledBox([width + 0.02, 0.05, 0.03], 0.006, 1), wornSteel, [0, 0.025, forward + 0.02]),
    // Bare metal where material slides over the top of the blade.
    solid("Worn blade lip", beveledBox([width * 0.92, 0.014, 0.034], 0.004, 1), wornSteel, [0, height + 0.012, forward + 0.012]),
    solid("Push arms", compose([-1, 1].flatMap((x): ComposePart[] => [
      { geometry: arm, position: [x * 0.13, 0.12, forward - 0.27] },
      { geometry: ram, position: [x * 0.09, 0.2, forward - 0.02], rotation: [-1.15, 0, 0] }
    ])), darkSteel)
  ]).runtime({ id: "blade", mutable: true });
}

/**
 * Boxes the material collides with. They are kinematic root nodes: the app copies a pivoted node's position and
 * rotation to its body, which is the public way to turn a body by hand. main.ts hides them.
 */
function colliders(budget: YardBudget) {
  const depth = bladeThickness(budget), length = TRACK.straight + TRACK.radius * 2;
  return colliderPoses(createDozer(), depth).map(({ id, position }) => primitives.box({
    name: id, position, pivot: [0, 1e-5, 0], castShadow: false, receiveShadow: false,
    size: id === "collider-blade" ? [BLADE.width, BLADE.height, depth] : [solidThickness(budget, TRACK.width), TRACK.radius * 2 + TRACK.thickness, length],
    physics: { type: "kinematic", friction: id === "collider-blade" ? 0.5 : 0.25 }
  }).runtime({ id, mutable: true }));
}

function buildBed(bed: Bed, budget: YardBudget) {
  const particles = bedParticles(budget), { spacing } = bedFill(budget);
  const mpm = physics.mpm({
    name: `${nodeNames[bed.id]} simulation`, material: bed.id, particles, cpuParticleCap: Math.min(8192, particles),
    gridResolution: budget.gridResolution, substeps: "auto", bounds: bedBounds(bed), autoStep: false
  });
  return { mpm, spacing };
}

/**
 * Fill a bed through the public emitters. Call it once its solver has settled on a backend, which sets the capacity. A
 * solver that fell back to the CPU holds fewer particles, so the lattice spreads out to keep the bed full to its rim.
 */
export function fillBed(bed: Bed, sim: BedSim, budget: YardBudget): number {
  const planned = bedFill(budget), wanted = bedParticles(budget);
  const capacity = sim.solver.particleCapacity - sim.solver.count;
  const spacing = planned.spacing * Math.cbrt(Math.max(1, wanted / Math.max(1, capacity)));
  const nx = Math.floor(BED_SIZE.x / spacing), ny = Math.max(2, Math.round(BED_DEPTH / spacing)), nz = Math.floor(BED_SIZE.z / spacing);
  const layerRows = bed.layer ? Math.max(1, Math.round(ny * bed.layer.share)) : 0;
  const bottom = -BED_DEPTH + spacing / 2;
  const row = (from: number, rows: number, kind: BedMaterial): number =>
    rows === 0 ? 0 : sim.emitBlock([bed.x, bottom + (from + (rows - 1) / 2) * spacing, bed.z], [nx, rows, nz], spacing, [0, 0, 0], kind);
  let added = bed.layer?.at === "bottom"
    ? row(0, layerRows, bed.layer.material) + row(layerRows, ny - layerRows, bed.id)
    : row(0, ny - layerRows, bed.id) + (bed.layer ? row(ny - layerRows, layerRows, bed.layer.material) : 0);
  for (const heap of HEAPS) {
    const n = Math.max(2, Math.round(heap.radius * 1.7 / spacing));
    added += bed.id === "wet-sand"
      ? sim.emitBlock([bed.x + heap.x, (n * spacing) / 2, bed.z + heap.z], [n, n, n], spacing, [0, 0, 0], bed.id)
      : sim.emitSphere([bed.x + heap.x, heap.radius * 0.8, bed.z + heap.z], heap.radius, spacing, [0, 0, 0], bed.id);
  }
  return added;
}

type MpmBuilder = ReturnType<typeof physics.mpm>;
export type BedSim = Pick<MpmBuilder, "solver" | "step" | "emitBlock" | "emitSphere">;

function kerbs() {
  const along = beveledBox([BED_SIZE.x + 0.24, 0.32, 0.12], 0.014), across = beveledBox([0.12, 0.32, BED_SIZE.z], 0.014);
  const floor = beveledBox([BED_SIZE.x + 0.1, 0.03, BED_SIZE.z + 0.1], 0.004, 1);
  // Without a floor, a gap at the edge of a bed would show the sky below the ground.
  const pits = solid("Pit floors", compose(beds.map((bed): ComposePart => ({ geometry: floor, position: [bed.x, -BED_DEPTH - 0.045, bed.z], color: [0.09, 0.06, 0.036, 1] }))), matte);
  const edging = solid("Timber bed edging", compose(beds.flatMap((bed) => [-1, 1].flatMap((s): ComposePart[] => [
    { geometry: along, position: [bed.x, -0.14, bed.z + s * (BED_SIZE.z / 2 + 0.06)] },
    { geometry: across, position: [bed.x + s * (BED_SIZE.x / 2 + 0.06), -0.14, bed.z] }
  ]))), timber);
  return [pits, edging];
}

function waterTank() {
  const { min, max } = basin.bounds, [ox, oy, oz] = basin.origin;
  const w = max[0] - min[0], d = max[2] - min[2], h = basin.rim;
  const frame = beveledBox([0.05, h + 0.06, 0.05], 0.008, 1), rail = beveledBox([w + 0.15, 0.045, 0.06], 0.008, 1), side = beveledBox([0.06, 0.045, d + 0.1], 0.008, 1);
  const pane = material.pbr({ color: "#d9efe9", roughness: 0.05, metalness: 0, opacity: 0.16, transparent: true, depthWrite: false });
  const lining = material.pbr({ color: "#3f7f86", roughness: 0.5 });
  const pipe = sweepGeometry({ path: [[-1.02, -0.1, -0.5], [-1.02, 0.6, -0.5], [-1.02, 1.08, -0.42], [-0.84, 1.22, -0.18], [-0.56, 1.19, 0], [-0.45, 1.03, 0]], steps: 36, radius: 0.052 });
  return group("Recirculating water tank", [
    solid("Tank plinth", beveledBox([w + 0.36, 0.14, d + 0.34], 0.025), concrete, [0, -0.07, 0]),
    solid("Tank lining", compose([
      { geometry: beveledBox([w, 0.02, d], 0.004, 1), position: [0, 0, 0] },
      { geometry: beveledBox([w, h, 0.03], 0.006, 1), position: [0, h / 2, min[2] - 0.015] },
      { geometry: beveledBox([0.03, h, d], 0.006, 1), position: [min[0] - 0.015, h / 2, 0] }
    ]), lining),
    solid("Tank frame", compose([
      ...[-1, 1].flatMap((x) => [-1, 1].map((z): ComposePart => ({ geometry: frame, position: [x * (w / 2 + 0.03), h / 2 + 0.01, z * (d / 2 + 0.03)] }))),
      ...[-1, 1].map((z): ComposePart => ({ geometry: rail, position: [0, h + 0.03, z * (d / 2 + 0.03)] })),
      ...[-1, 1].map((x): ComposePart => ({ geometry: side, position: [x * (w / 2 + 0.03), h + 0.03, 0] }))
    ]), galvanised),
    geometry.custom(beveledBox([w, h, 0.012], 0.003, 1), { name: "Front glazing", material: pane, position: [0, h / 2, max[2] + 0.02], castShadow: false }),
    geometry.custom(beveledBox([0.012, h, d], 0.003, 1), { name: "Side glazing", material: pane, position: [max[0] + 0.02, h / 2, 0], castShadow: false }),
    solid("Pump standpipe", pipe, paint),
    solid("Pump housing", compose([
      { geometry: beveledBox([0.34, 0.34, 0.4], 0.03), position: [-1.04, 0.05, -0.5] },
      { geometry: beveledLathe([[0, 0], [0.12, 0], [0.12, 0.2], [0.09, 0.24], [0, 0.24]], 0.01, 22), position: [-1.04, 0.2, -0.5] }
    ]), darkSteel)
  ], { position: [ox, oy, oz] });
}

function yardDressing() {
  const random = seededRandom(20);
  const between = (a: number, b: number): number => a + (b - a) * random();
  const onGround = (x: number, z: number, sink = 0.06): AuraVec3 => [x, groundHeight(x, z) - sink, z];
  const barrier = beveledPrism([[-0.2, 0], [0.2, 0], [0.18, 0.1], [0.075, 0.3], [0.06, 0.62], [-0.06, 0.62], [-0.075, 0.3], [-0.18, 0.1]], 1.42, 0.018);
  const drum = beveledLathe([[0, 0], [0.19, 0], [0.19, 0.2], [0.2, 0.21], [0.2, 0.24], [0.19, 0.25], [0.19, 0.52], [0, 0.52]], 0.01, 24);
  const plank = beveledBox([1.5, 0.07, 0.16], 0.008, 1), bearer = beveledBox([0.09, 0.08, 0.72], 0.008, 1);
  const post = beveledBox([0.1, 1.15, 0.1], 0.012, 1);
  const cone = compose([
    { geometry: beveledBox([0.26, 0.025, 0.26], 0.006, 1), position: [0, 0.012, 0], color: [0.03, 0.03, 0.03, 1] },
    { geometry: beveledLathe([[0, 0], [0.095, 0], [0.062, 0.14], [0, 0.14]], 0.004, 18), position: [0, 0.024, 0], color: [0.78, 0.16, 0.025, 1] },
    { geometry: beveledLathe([[0, 0], [0.062, 0], [0.043, 0.08], [0, 0.08]], 0.003, 18), position: [0, 0.164, 0], color: [0.7, 0.68, 0.62, 1] },
    { geometry: beveledLathe([[0, 0], [0.043, 0], [0.017, 0.12], [0, 0.12]], 0.003, 18), position: [0, 0.244, 0], color: [0.78, 0.16, 0.025, 1] }
  ]);
  const boulders = [3, 7, 11].map((seed) => {
    const pick = seededRandom(seed);
    const points = Array.from({ length: 16 }, () => {
      const u = pick() * 2 - 1, a = pick() * Math.PI * 2, r = Math.sqrt(1 - u * u), k = 0.8 + 0.2 * pick();
      return [r * Math.cos(a) * 0.5 * k, u * 0.34 * k, r * Math.sin(a) * 0.42 * k] as const;
    });
    return geometry.convex(points);
  });
  const trees = Array.from({ length: 46 }, (_, i) => {
    const back = i < 34, x = back ? between(-21, 22) : (i % 2 ? between(-19, -8) : between(11, 20)), z = back ? between(-19, -6.6) : between(-6, 3);
    return { position: onGround(x, z, 0.1), rotation: [0, between(0, 6), 0] as AuraVec3, scale: between(0.95, 1.9) };
  });
  const ribs = Array.from({ length: 17 }, (_, i): ComposePart => ({ geometry: beveledBox([0.07, 1.36, 0.045], 0.01, 1), position: [-1.36 + i * 0.17, 0.86, 0.66] }));
  const cabin = group("Site cabin", [
    solid("Cabin shell", compose([{ geometry: beveledBox([2.95, 1.6, 1.3], 0.03), position: [0, 0.86, 0] }, ...ribs.filter((_, i) => i < 5 || i > 14)]),
      material.pbr({ color: "#3d5a5c", roughness: 0.6, metalness: 0.2 })),
    solid("Cabin roof", beveledBox([3.1, 0.08, 1.46], 0.02), galvanised, [0, 1.7, 0]),
    solid("Cabin window frame", beveledBox([0.98, 0.62, 0.05], 0.012, 1), darkSteel, [-0.02, 1.02, 0.665]),
    solid("Cabin window", beveledBox([0.88, 0.52, 0.03], 0.006, 1), material.pbr({ color: "#4a3620", emissive: "#ffb765", emissiveIntensity: 0.7, roughness: 0.12 }), [-0.02, 1.02, 0.685]),
    solid("Cabin door", beveledBox([0.62, 1.28, 0.05], 0.014, 1), paint, [0.92, 0.74, 0.67]),
    solid("Cabin step", beveledBox([0.8, 0.14, 0.4], 0.016, 1), concrete, [0.92, 0.05, 0.92])
  ], { position: [3.1, 0, -4.9], rotation: [0, -0.12, 0] });
  const at = (list: readonly (readonly [number, number, number])[]) => list.map(([x, z, turn]) => ({ position: onGround(x, z, 0), rotation: [0, turn, 0] as AuraVec3 }));
  const shared = { castShadow: true, receiveShadow: true } as const;
  return [
    cabin,
    solid("Sand stockpile", stockpile(5, 1.15, 0.95, materialColors.sand), matte, [-4.5, 0, -4.7]),
    solid("White stockpile", stockpile(9, 0.95, 0.66, materialColors.snow), matte, [-1.9, 0, -4.6]),
    solid("Spoil heap", stockpile(14, 0.85, 0.55, [0.13, 0.085, 0.05]), matte, [0.35, 0, -4.7]),
    instances.custom(barrier, { ...shared, name: "Concrete barriers", material: concrete, transforms: at([[-4.95, -2.6, 0.03], [-4.98, -1.08, -0.02], [-4.96, 0.44, 0.02], [6.55, -2.2, 0.02], [6.6, -0.68, -0.03]]) }),
    instances.custom(drum, { ...shared, name: "Fuel drums", material: painted, colors: ["#31536b", "#31536b", "#8d3a22"], transforms: at([[5.5, -3.7, 0], [5.98, -3.62, 1], [5.72, -4.12, 2]]) }),
    instances.custom(cone, { ...shared, name: "Traffic cones", material: painted, transforms: at([[-3.5, 2.95, 0.2], [0, 2.75, 0.5], [3.5, 2.85, 0.1], [3.42, -2.8, 0.7], [0.02, -2.72, 0.3], [-3.5, -2.85, 0]]) }),
    solid("Timber stack", compose([
      ...[-0.5, 0.5].map((x): ComposePart => ({ geometry: bearer, position: [x, 0.04, 0] })),
      ...Array.from({ length: 11 }, (_, i): ComposePart => ({ geometry: plank, position: [between(-0.03, 0.03), 0.115 + Math.floor(i / 4) * 0.075, -0.27 + (i % 4) * 0.18], rotation: [0, between(-0.015, 0.015), 0] }))
    ]), timber, [5.1, 0, 1.95], [0, -0.3, 0]),
    instances.custom(post, { ...shared, name: "Fence posts", material: timber, transforms: Array.from({ length: 13 }, (_, i) => ({ position: onGround(-8.4 + i * 1.5, -6.1, -0.5) })) }),
    ...[0.42, 0.86].map((y) => solid("Fence rail", beveledBox([18.2, 0.075, 0.04], 0.008, 1), timber, [0.6, groundHeight(0, -6.1) + y, -6.05])),
    ...boulders.map((spec, i) => instances.custom(spec, {
      ...shared, name: `Boulders ${i + 1}`, material: material.pbr({ color: "#77736a", roughness: 0.92, normal: textures.rock({ scale: 2.4, strength: 0.6 }) }),
      transforms: Array.from({ length: 9 }, () => {
        const left = random() < 0.5, x = left ? between(-9, -5.7) : between(7.3, 10.5), z = between(-6, 5);
        return { position: onGround(x, z, -0.08), rotation: [between(-0.3, 0.3), between(0, 6), 0] as AuraVec3, scale: between(0.4, 1.7) };
      })
    })),
    // The boughs carry their own shading; shadow-map lines across them read as banding.
    instances.custom(conifer(), { castShadow: true, receiveShadow: false, name: "Conifers", material: matte, transforms: trees, colors: trees.map((_, i) => ["#ffffff", "#dfe8cf", "#c9d8d2"][i % 3]!) }),
    instances.custom(beveledBox([0.21, 0.012, 0.028], 0.003, 1), {
      castShadow: false, receiveShadow: true, name: "Old track prints", material: material.pbr({ color: "#3a322a", roughness: 1 }),
      // Two rows of cleat marks that curve in from the foreground to the first bed.
      transforms: Array.from({ length: 136 }, (_, i) => {
        const s = Math.floor(i / 2) / 67, side = i % 2 ? 0.26 : -0.26, heading = 1.15 - 0.95 * s;
        const x = -3.6 + 3.45 * s - 0.9 * s * s, z = 6.4 - 3.7 * s;
        return { position: [x + Math.cos(heading) * side, 0.001, z + Math.sin(heading) * side] as AuraVec3, rotation: [0, -heading, 0] as AuraVec3 };
      })
    }),
    instances.custom(boulders[1]!, {
      ...shared, name: "Loose stones", material: material.pbr({ color: "#6d675c", roughness: 0.95 }),
      transforms: Array.from({ length: 90 }, () => {
        const front = random() < 0.65, x = between(-6, 7.5), z = front ? between(3, 6.6) : between(-4.4, -2.9);
        return { position: [x, 0.004, z] as AuraVec3, rotation: [0, between(0, 6), 0] as AuraVec3, scale: between(0.03, 0.13) };
      })
    }),
    solid("Cable reel", compose([
      { geometry: beveledLathe([[0, 0], [0.36, 0], [0.36, 0.05], [0, 0.05]], 0.008, 26), color: [0.24, 0.155, 0.085, 1] },
      { geometry: beveledLathe([[0, 0], [0.24, 0], [0.24, 0.32], [0, 0.32]], 0.03, 26), position: [0, 0.05, 0], color: [0.03, 0.032, 0.036, 1] },
      { geometry: beveledLathe([[0, 0], [0.36, 0], [0.36, 0.05], [0, 0.05]], 0.008, 26), position: [0, 0.37, 0], color: [0.27, 0.175, 0.1, 1] }
    ]), matte, [4.85, 0, -3.85], [0, 0.4, 0])
  ];
}

export function buildYard(budget: YardBudget, options: { readonly reducedMotion: boolean }) {
  const world = scene()
    .camera(camera.perspective({ position: CAMERA.eye, target: CAMERA.target, fov: CAMERA.fov, near: 0.1, far: 160 }))
    .add(looks.preset("golden-hour", {
      sun: { elevationDeg: 27, azimuthDeg: 278 },
      environmentIntensity: 0.52,
      key: {
        color: "#ffd2a1", intensity: 5.4,
        shadow: { mapSize: budget.shadowMap, filter: budget.softShadows ? "pcss" : "pcf", lightSize: 0.022, softness: 1, fit: { center: [0.8, 0.3, -0.6], extent: [9, 7] } }
      },
      rim: { color: "#b9d4ff", intensity: 0.4, azimuthDeg: 130 },
      fog: { color: "#b9a596", near: 28, far: 190 },
      grade: { contrast: 1.16, saturation: 1.1, temperature: 0.08 },
      post: { bloom: { intensity: 0.22, threshold: 1.25 } }
    }))
    .add(solid("Yard ground", yardGround(), material.pbr({ color: "#ffffff", vertexColors: "on", roughness: 0.95, normal: textures.soil({ scale: 9, strength: 0.5 }) })))
    .addMany(kerbs())
    .addMany(yardDressing())
    .add(waterTank())
    .add(group("Dozer", [...dozerBody(), dozerBlade()]).runtime({ id: "dozer", mutable: true }));

  const linkMatrices = new Float32Array(TRACK.links * 2 * 16);
  writeLinkMatrices(createDozer(), linkMatrices);
  const link = compose([
    { geometry: beveledBox([TRACK.width, TRACK.thickness, 0.05], 0.005, 1) },
    { geometry: beveledBox([TRACK.width, 0.022, 0.014], 0.003, 1), position: [0, TRACK.thickness / 2 + 0.008, 0] }
  ]);
  world.add(instances.custom(link, {
    name: "Track links", material: trackSteel, castShadow: true, receiveShadow: true, frustumCulled: false,
    transforms: Array.from({ length: TRACK.links * 2 }, () => ({}))
  }).runtime({ id: "links", mutable: true }));
  world.addMany(colliders(budget));

  // A lopsided lump of 12 triangles: thousands are drawn, a few pixels each.
  const grain = geometry.convex([[-0.5, -0.4, -0.35], [0.45, -0.5, -0.45], [0.5, -0.4, 0.4], [-0.4, -0.5, 0.5], [-0.35, 0.45, -0.4], [0.35, 0.4, -0.3], [0.4, 0.5, 0.35], [-0.45, 0.35, 0.3]]);
  const simulations = beds.map((bed) => {
    const { mpm, spacing } = buildBed(bed, budget);
    const skin = new BedSkin({ x: bed.x, z: bed.z, size: budget.skin, spacing, colorOf, baseId: materialId(bed.id), otherId: materialId(bed.layer?.material ?? bed.id) });
    // main.ts hides the solver's own unlit points; the lit surface and grains below draw the same particles.
    world.add(mpm.runtime({ id: `sim-${bed.id}`, mutable: true }));
    world.add(geometry.custom(geometry.dynamic({ positions: skin.positions, normals: skin.normals, colors: skin.colors, uvs: skin.uvs, indices: skin.indices }), {
      name: `${nodeNames[bed.id]} surface`, material: bedFinish[bed.id], castShadow: true, receiveShadow: true, frustumCulled: false
    }).runtime({ id: `skin-${bed.id}`, mutable: true }));
    world.add(instances.custom(grain, {
      name: `${nodeNames[bed.id]} crumbs`, material: material.pbr({ color: "#ffffff", roughness: bed.id === "mud" ? 0.4 : 0.9 }), castShadow: budget.softShadows, receiveShadow: true, frustumCulled: false,
      transforms: Array.from({ length: budget.grains }, () => ({ scale: 0.0001 }))
    }).runtime({ id: `grains-${bed.id}`, mutable: true }));
    return { bed, sim: mpm, skin, spacing };
  });

  const water = physics.fluidSurface({
    name: "Tank water", maxParticles: budget.water.particles, smoothingRadius: budget.water.smoothingRadius, bounds: basin.bounds, position: basin.origin,
    viscosity: 0.02, surface: { resolution: budget.water.resolution, smoothingRadius: budget.water.surfaceRadius }, material: waterMaterial, maxUpdatesPerSecond: budget.water.updatesPerSecond, autoStep: false, coupling: { collide: false }
  });
  // Added after the water, so spray and foam follow the same frame's motion.
  const spray = physics.whitewater({
    name: "Spray and foam", source: water, position: basin.origin, maxParticles: budget.spray, kineticEnergy: [0.6, 9], trappedAir: [3, 14],
    emission: options.reducedMotion ? 0.8 : 2.5, lifetimeSeconds: 2.4, particleSize: 0.026, seed: 7, coupling: { collide: false }
  });
  const stream = new PourStream(water.solver);
  world.add(geometry.custom(geometry.dynamic({ positions: stream.positions, normals: stream.normals, uvs: stream.uvs, indices: stream.indices }), {
    name: "Pour", material: { ...waterMaterial, transmission: 0.6, roughness: 0.16, thickness: 0.05 }, position: basin.origin, castShadow: true, receiveShadow: true, frustumCulled: false
  }).runtime({ id: "stream", mutable: true }));
  const patch = beveledLathe([[0, 0], [0.5, 0], [0.34, 0.3], [0, 0.42]], 0.05, 9);
  world.add(instances.custom(patch, {
    name: "Foam patches", material: material.pbr({ color: "#f4f9fa", roughness: 0.7 }), position: basin.origin, castShadow: false, receiveShadow: true, frustumCulled: false,
    transforms: Array.from({ length: budget.foam }, () => ({ scale: 0.0001 }))
  }).runtime({ id: "foam", mutable: true }));
  world.add(water).add(spray).add(effects.vignette({ intensity: 0.16, smoothness: 1.8 }));
  return { world, budget, beds: simulations, water, spray, stream };
}
export type Yard = ReturnType<typeof buildYard>;
