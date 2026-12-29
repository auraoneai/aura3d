import {
  ai, audio, camera, effects, environments, game, geometry, group, instances, lights, material, model, prefabs, primitives, scene, shadows, sky,
  type AuraTransformSpec, type AuraVec3
} from "@aura3d/engine";
import { bakeBevelledBoxes, type BevelledBox } from "../../showcase-port-shared/bevelledBoxes";
import { assets } from "./aura-assets";
import {
  buildTerminalNeonSign,
  createCoastalRainMaterial,
  createHarborParallaxFacadeMaterial,
  createPortLedSignMaterial,
  createSaltMistMaterial,
  createWetCoastalBlacktopMaterial
} from "./shaders";

// Shift change at a rain-slicked coastal freight terminal, just before dawn.
// Sodium-lit gantries, weathered marine steel tanks, parallax harbor dispatch offices,
// and enamel safety markings against rain-darkened blacktop and wet steel.
export const relays = [-6, -15, -24] as const;
export const portraitEye: AuraVec3 = [1.98, 1.40, 3.35];
export const portraitAim: AuraVec3 = [0, 0.98, 0];
const glow = (color: string, intensity = 2.0) => material.emissive({ color, emissive: color, emissiveIntensity: intensity });
const deckMaterials = {
  // Clean structural marine steel (replaces noisy voronoi galvanized zinc on arches & railings).
  frame: material.powderCoat({
    color: "#152834",
    roughness: 0.44,
    metalness: 0.56,
    clearcoat: 0.28,
    clearcoatRoughness: 0.26,
    normal: material.proceduralTextures.powderCoat({ scale: 28, strength: 0.16, contrast: 0.46 }),
    envMapIntensity: 0.76
  }),
  // Rain-slicked wet steel diamond-plate deck catches mirror-like SSR reflections of the amber gates and courier.
  floor: material.diamondPlate({
    color: "#0b1620",
    roughness: 0.11,
    metalness: 0.86,
    envMapIntensity: 0.54,
    normal: material.proceduralTextures.diamondPlate({ scale: 8, strength: 0.34, contrast: 0.70 })
  }),
  ledge: material.diamondPlate({ color: "#273e49", roughness: 0.28, metalness: 0.74, envMapIntensity: 0.86 }),
  black: material.powderCoat({
    color: "#0a141c",
    roughness: 0.42,
    metalness: 0.46,
    clearcoat: 0.34,
    clearcoatRoughness: 0.24,
    normal: material.proceduralTextures.powderCoat({ scale: 26, strength: 0.15, contrast: 0.44 }),
    envMapIntensity: 0.68
  }),
  crane: material.powderCoat({
    color: "#86462d",
    roughness: 0.42,
    metalness: 0.32,
    clearcoat: 0.42,
    clearcoatRoughness: 0.22,
    normal: material.proceduralTextures.powderCoat({ scale: 24, strength: 0.18, contrast: 0.48 }),
    envMapIntensity: 0.84
  }),
  stripe: material.powderCoat({
    color: "#c67b24",
    roughness: 0.30,
    metalness: 0.22,
    clearcoat: 0.55,
    clearcoatRoughness: 0.18,
    normal: material.proceduralTextures.powderCoat({ scale: 26, strength: 0.14, contrast: 0.42 }),
    envMapIntensity: 0.88
  }),
  gateAmber: material.emissive({ color: "#ff6614", emissive: "#ff4800", emissiveIntensity: 3.1 }),
  sodium: glow("#ffb454", 2.7),
  ice: glow("#7ceaff", 2.6),
  red: glow("#ff4428", 3.1),
  distant: material.pbr({ color: "#0b1822", roughness: 0.86, metalness: 0.12, envMapIntensity: 0.42 })
};

// Weathered marine-grade painted industrial steel materials for the dockside storage vessels.
// Matte powder-coat roughness (0.50-0.60) eliminates crumpled foil/voronoi artifacts while
// preserving subtle coastal damp sheen on upper rims and structural collar flanges.
const vesselMaterials = {
  navy: material.powderCoat({
    color: "#1e3547",
    roughness: 0.54,
    metalness: 0.18,
    clearcoat: 0.22,
    clearcoatRoughness: 0.34,
    normal: material.proceduralTextures.powderCoat({ scale: 30, strength: 0.14, contrast: 0.42 }),
    envMapIntensity: 0.62
  }),
  slate: material.powderCoat({
    color: "#1a2b37",
    roughness: 0.58,
    metalness: 0.22,
    clearcoat: 0.18,
    clearcoatRoughness: 0.38,
    normal: material.proceduralTextures.powderCoat({ scale: 28, strength: 0.15, contrast: 0.44 }),
    envMapIntensity: 0.58
  }),
  ochreBand: material.powderCoat({
    color: "#c87d22",
    roughness: 0.50,
    metalness: 0.14,
    clearcoat: 0.26,
    clearcoatRoughness: 0.28,
    normal: material.proceduralTextures.powderCoat({ scale: 32, strength: 0.12, contrast: 0.40 }),
    envMapIntensity: 0.72
  }),
  collar: material.brushedMetal({
    color: "#2b404e",
    roughness: 0.48,
    metalness: 0.62,
    anisotropy: 0.45,
    normal: material.proceduralTextures.brushedMetal({ scale: 38, strength: 0.22, contrast: 0.50 }),
    envMapIntensity: 0.66
  }),
  dampRim: material.powderCoat({
    color: "#253d4f",
    roughness: 0.26,
    metalness: 0.48,
    clearcoat: 0.62,
    clearcoatRoughness: 0.14,
    normal: material.proceduralTextures.powderCoat({ scale: 34, strength: 0.10, contrast: 0.38 }),
    envMapIntensity: 0.86
  })
};

/** Calibrated subtle horizontal anamorphic streaks for the orange relay beacons, neon signs, and sodium dock lights. */
export function buildRelayAnamorphicFlare() {
  return effects.anamorphicFlare({
    name: "relay beacon anamorphic flare",
    intensity: 0.24,
    threshold: 1.42,
    streakLength: 0.44,
    antiFirefly: true
  });
}

/** Aura3D 6.4.2 Virtual Shadow Maps tuned for the night-shift harbor keylight. */
export function createHarborVsm() {
  return shadows.vsm({
    // Off: the sun keeps its ordinary cascades.
    enabled: false,
    name: "harbor virtual shadow maps",
    sunDirection: [-3.0, 5.6, 3.5],
    levels: 6,
    level0ExtentMeters: 18,
    poolProfile: "desktop",
    bias: 0.0012,
    normalBias: 0.015,
    pcfRadius: 1.4,
    intensity: 0.26
  });
}

/** Aura3D 6.4.2 night port metallic dockyard reverb acoustics modeling the container canyon & steel deck. */
export function createHarborAcoustics() {
  return audio.acoustics({
    rayCount: 160,
    maxBounces: 4,
    listenerRadiusMeters: 2.8,
    earlySplitSeconds: 0.22,
    walls: [
      { id: "steel-pier-deck", center: [0, 0, -13], normal: [0, 1, 0], widthMeters: 24, heightMeters: 44, material: "metal" },
      { id: "port-container-wall", center: [-8.4, 3.2, -13], normal: [1, 0, 0], widthMeters: 44, heightMeters: 8, material: "metal" },
      { id: "starboard-container-wall", center: [8.4, 3.2, -13], normal: [-1, 0, 0], widthMeters: 44, heightMeters: 8, material: "metal" },
      { id: "quay-wall-north", center: [0, 4.0, -34], normal: [0, 0, 1], widthMeters: 24, heightMeters: 10, material: "concrete" }
    ]
  });
}

/** Aura3D 6.4.2 Pure-TS Recast/Detour NavMesh over the freight deck with relay-pylon cutouts for patrol drone pathfinding. */
export function createFreightDeckNavMesh() {
  const positions: number[] = [];
  const indices: number[] = [];
  const step = 1.0;
  for (let x = -3.5; x < 3.5; x += step) {
    for (let z = -30; z < 5; z += step) {
      const cx = x + step * 0.5;
      const cz = z + step * 0.5;
      // Carve relay gate side pylons so the NavMesh routes cleanly through the arches & around obstacles.
      const blockedByPylon = relays.some(rz =>
        Math.abs(cz - rz) < 0.72 && (Math.abs(cx + 1.94) < 0.55 || Math.abs(cx - 1.94) < 0.55)
      );
      if (blockedByPylon) continue;
      const base = positions.length / 3;
      // CCW winding produces +Y upward walkable face normals.
      positions.push(
        x, 0, z,
        x, 0, z + step,
        x + step, 0, z + step,
        x + step, 0, z
      );
      indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }
  return ai.navMesh(
    { positions: Float32Array.from(positions), indices: Uint32Array.from(indices) },
    { cellSize: 0.5, walkableRadius: 0.30, walkableSlopeAngleDeg: 35 }
  );
}

/** Plates the courier runs past get rounded steel edges. Lamps have no edge to light, and the skyline is too far to show one. */
const bevelledSurfaces: ReadonlySet<keyof typeof deckMaterials> = new Set(["floor", "frame", "black", "crane", "stripe"]);
/** The deck plates lie 2 cm apart, so theirs is narrower than the one on posts, plinths and gates. Thin handrails stay plain: a bevel would notch every joint. */
const deckBevel = (key: keyof typeof deckMaterials) => ({ width: key === "floor" ? 0.02 : 0.032, segments: 2, minWidth: 0.015 });
const LANE_HALF_WIDTH = 5;
const asBevelledBox = ({ position, scale, rotation }: AuraTransformSpec): BevelledBox => ({
  size: scale as AuraVec3, position, rotation, ...(Math.abs(position![0]) > LANE_HALF_WIDTH ? { bevel: 0 } : {})
});

function hash01(seed: number): number {
  const s = Math.sin(seed * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

export function buildStage(vsmNode = createHarborVsm()) {
  const stage = scene().background("#09141d")
    .add(sky.gradient({ name: "blue hour over the terminal", zenith: "#040c16", horizon: "#172d40", ground: "#081219", captureEnvironment: false, affectsFog: false }))
    .camera(camera.perspective({ position: portraitEye, target: portraitAim, near: 0.09, far: 170, fov: 40 }))
    .add(environments.hdri({ name: "dockside steel reflections", texture: assets.studio, background: false, rotation: 1.2, intensity: 0.34 }))
    .add(lights.key({ position: [-3.0, 5.6, 3.5], target: [0, 1, -2], color: "#b6dcff", intensity: 1.48,
      shadow: { filter: "pcss", lightSize: 0.42, softness: 1.3, bias: 0.0012, intensity: 0.98, contactHardening: true } }))
    .add(lights.directional({ position: [4.2, 3.4, -4.5], target: [0, 1, 0], color: "#ff8c3a", intensity: 2.05 }))
    .add(lights.point({ name: "dispatch booth key", position: [-1.65, 2.65, 2.2], color: "#a8dcff", intensity: 2.6, distance: 5.8 }))
    .add(lights.point({ name: "courier shoulder kicker", position: [1.65, 2.2, -0.9], color: "#ff8838", intensity: 3.1, distance: 4.8 }))
    // This narrow port-side wash follows the courier. It catches the outside of the helmet,
    // backpack ribs and calf armour while leaving the terminal beyond its range unlit.
    .add(lights.spot({ name: "courier port rim", position: [-1.25, 2.45, 0.85], target: [0, 1.08, 0],
      angle: 0.53, penumbra: 0.63, distance: 3.8, color: "#9bdcff", intensity: 12.5, shadow: false })
      .runtime(game.runtimeNode("courier-rim")))
    .add(vsmNode)
    .add(effects.contactShadows({ length: 0.32, thickness: 0.09, steps: 12, intensity: 1.0, lights: "sun" }))
    .add(effects.ambientOcclusion({ name: "deck and gantry occlusion", intensity: 1.18, radius: 0.65, density: 0.88, falloff: 0.75 }))
    .add(effects.screenSpaceReflections({ name: "wet deck reflections", intensity: 0.74, roughness: 0.28, maxDistance: 20, thickness: 0.22 }))
    .add(effects.fog({ name: "salt haze", mode: "linear", color: "#122432", near: 14, far: 86, maxOpacity: 0.74, affectsBackground: false }))
    .add(effects.bloom({ name: "halation on port signals", intensity: 0.82, threshold: 0.94, knee: 0.40, scatter: 0.76, antiBlowout: true }))
    .add(effects.colorGrade({ name: "night-shift grade", contrast: 1.15, saturation: 1.18, vibrance: 0.22, shadows: [0.92, 0.97, 1.06], highlights: [1.05, 1.0, 0.94] }))
    .add(effects.vignette({ intensity: 0.24, smoothness: 0.65 }))
    .add(effects.antiAlias({ mode: "fxaa" }))
    .add(model(assets.courier, { name: "Ember Courier", scaleMode: "world", castShadow: true, receiveShadow: true })
      .scale(1.92).runtime(game.runtimeNode("courier", { tags: ["player"] })));

  // Rain-soaked dark coastal blacktop flanking lanes & freight apron with SSR puddle mirrors & live rain ripples.
  const wetBlacktop = createWetCoastalBlacktopMaterial();
  for (const side of [-1, 1] as const) {
    const label = side < 0 ? "port" : "starboard";
    stage.add(
      primitives
        .box({
          name: `wet flanking lane ${label}`,
          size: [1.96, 0.11, 42],
          material: wetBlacktop,
          castShadow: false,
          receiveShadow: true
        })
        .position(side * 3.12, -0.052, -13)
    );
    stage.add(
      primitives
        .box({
          name: `wet freight apron ${label}`,
          size: [20, 0.2, 78],
          material: wetBlacktop,
          castShadow: false,
          receiveShadow: true
        })
        .position(side * 14.2, -0.24, -18)
    );
  }

  const batches = new Map<keyof typeof deckMaterials, AuraTransformSpec[]>();
  function plate(surface: keyof typeof deckMaterials, x: number, y: number, z: number, w: number, h: number, d: number, roll = 0, yaw = 0) {
    const batch = batches.get(surface) ?? [];
    if (!batches.has(surface)) batches.set(surface, batch);
    batch.push({ position: [x, y, z], scale: [w, h, d], rotation: [0, yaw, roll] });
  }

  // Deck plates have bevel-like shadow gaps, inspection strips, edge lamps and inset expansion joints.
  plate("black", 0, -0.22, -12, 8.5, 0.36, 42);
  for (let i = 0; i < 21; i++) {
    const z = 7 - i * 2;
    for (const side of [-1, 1]) {
      plate("floor", side * 1.06, -0.05, z, 2.09, 0.1, 1.98);
      plate("stripe", side * 2.28, 0.007, z, 0.064, 0.014, 1.91);
      plate("black", side * 2.77, 0.005, z, 0.22, 0.013, 1.74);
      for (let j = 0; j < 7; j++) plate("ledge", side * 2.77, 0.015, z - 0.72 + j * 0.24, 0.21, 0.013, 0.065);
      plate("black", side * 4.11, 0.52, z, 0.09, 1.13, 0.12);
      plate("ledge", side * 4.11, 1.07, z, 0.09, 0.08, 2);
      plate("frame", side * 4.11, 0.46, z, 0.055, 0.045, 2);
      if (i % 2 === 0) plate("ice", side * 3.75, 0.017, z, 0.12, 0.02, 0.58);
    }
  }

  // Weathered marine-grade painted industrial storage vessels with safety-ochre hazard bands,
  // structural stiffener collars, damp upper rims, safety beacons, and bolted access ladders.
  const vesselNavyTransforms: AuraTransformSpec[] = [];
  const vesselSlateTransforms: AuraTransformSpec[] = [];
  const vesselOchreTransforms: AuraTransformSpec[] = [];
  const vesselCollarTransforms: AuraTransformSpec[] = [];
  const vesselRimTransforms: AuraTransformSpec[] = [];

  for (let i = 0; i < 16; i++) {
    const side = i % 2 ? 1 : -1;
    const x = side * (10 + (i * 7) % 12);
    const z = 5 - Math.floor(i / 2) * 6.5;
    const radius = 1.15 + (i % 3) * 0.5;
    const top = 1.5 + (i * 3) % 7;
    const height = top + 6;
    const cy = (top - 6) / 2;

    const bodyBucket = i % 2 === 0 ? vesselNavyTransforms : vesselSlateTransforms;
    bodyBucket.push({ position: [x, cy, z], scale: [radius * 2, height, radius * 2] });

    // Industrial safety-ochre hazard identification band around upper third of each tank.
    const bandY = top - 1.18;
    vesselOchreTransforms.push({ position: [x, bandY, z], scale: [radius * 2 + 0.028, 0.44, radius * 2 + 0.028] });

    // Structural welded steel stiffener collar rings.
    for (let j = 0; j < 4; j++) {
      vesselCollarTransforms.push({
        position: [x, top - 0.32 - j * 1.62, z],
        scale: [radius * 2 + 0.095, 0.11, radius * 2 + 0.095]
      });
    }

    // Damp metallic upper flange rim & top pressure dome catching blue-hour coastal wetness.
    vesselRimTransforms.push({ position: [x, top + 0.04, z], scale: [radius * 2 + 0.12, 0.10, radius * 2 + 0.12] });
    vesselRimTransforms.push({ position: [x, top + 0.18, z], scale: [radius * 1.38, 0.22, radius * 1.38] });

    // Beacon pedestal + glowing aviation safety beacon.
    plate("black", x, top + 0.34, z, 0.18, 0.14, 0.18);
    plate(i % 3 === 0 ? "sodium" : "red", x, top + 0.49, z, 0.11, 0.18, 0.11);

    // Side access ladder & rungs facing the terminal lane.
    const ladderX = x - side * (radius + 0.12);
    plate("black", ladderX, cy, z - 0.20, 0.055, height, 0.055);
    plate("black", ladderX, cy, z + 0.20, 0.055, height, 0.055);
    for (let j = 0; j < Math.ceil(top + 4); j++) {
      plate("ledge", ladderX - side * 0.04, top - 0.5 - j * 0.9, z, 0.08, 0.04, 0.44);
    }
  }

  stage.add(instances.cylinder({
    name: "marine storage vessels navy",
    params: { radialSegments: 28 },
    material: vesselMaterials.navy,
    transforms: vesselNavyTransforms,
    castShadow: true,
    receiveShadow: true
  }));
  stage.add(instances.cylinder({
    name: "marine storage vessels slate",
    params: { radialSegments: 28 },
    material: vesselMaterials.slate,
    transforms: vesselSlateTransforms,
    castShadow: true,
    receiveShadow: true
  }));
  stage.add(instances.cylinder({
    name: "vessel safety ochre bands",
    params: { radialSegments: 28 },
    material: vesselMaterials.ochreBand,
    transforms: vesselOchreTransforms,
    castShadow: false,
    receiveShadow: true
  }));
  stage.add(instances.cylinder({
    name: "vessel structural collars",
    params: { radialSegments: 28 },
    material: vesselMaterials.collar,
    transforms: vesselCollarTransforms,
    castShadow: true,
    receiveShadow: true
  }));
  stage.add(instances.cylinder({
    name: "vessel damp upper rims",
    params: { radialSegments: 28 },
    material: vesselMaterials.dampRim,
    transforms: vesselRimTransforms,
    castShadow: true,
    receiveShadow: true
  }));

  // Ship-to-shore gantries flank the lane, with triangular bracing, suspended spreaders, and boom beacons.
  for (const [x, z] of [[-19, -8], [18, -19], [-25, -33], [22, -44]] as const) {
    const s = Math.sign(x);
    for (const dz of [-2.3, 2.3]) {
      for (const ox of [-2, 2]) plate("crane", x + ox, 3.4, z + dz, 0.36, 13, 0.4, -ox * 0.05);
      plate("crane", x, 9.7, z + dz, 5, 0.5, 0.48);
      plate("frame", x, 5.5, z + dz, 0.18, 6.4, 0.22, 0.64);
      plate("frame", x, 5.5, z + dz, 0.18, 6.4, 0.22, -0.64);
    }
    plate("crane", x, 10, z, 4.7, 0.38, 5.25);
    plate("black", x, 10.9, z, 1.5, 1.6, 2.3);
    plate("ice", x - s * 0.78, 11, z, 0.06, 0.74, 1.95);
    plate("crane", x - s * 3.2, 11.2, z, 9.5, 0.34, 0.6, -s * 0.19);
    plate("red", x - s * 7.6, 12.25, z, 0.18, 0.26, 0.18);
    plate("sodium", x - s * 3.6, 10.82, z, 0.65, 0.12, 0.22);
    plate("frame", x - s * 5.5, 8.1, z, 0.055, 5.3, 0.055);
    plate("stripe", x - s * 5.5, 5.45, z, 1.4, 0.13, 0.38);
  }

  // 3D Parallax depth-mapped lit harbor office towers & dockside terminal buildings (1 instanced draw).
  const harborFacadeTransforms: AuraTransformSpec[] = [];
  // Closer dockside harbor operations & dispatch offices framing the berth in the hero view.
  const closeOffices: readonly [number, number, number, number, number][] = [
    [-16.5, -13.5, 6.2, 11.5, 5.4],
    [-18.0, -25.5, 7.0, 14.5, 5.8],
    [-15.5, -39.0, 6.6, 16.0, 5.6],
    [15.8, -11.5, 5.8, 12.5, 5.2],
    [16.8, -24.0, 6.8, 15.5, 5.8],
    [17.5, -38.0, 7.2, 18.0, 6.0]
  ];
  for (const [bx, bz, bw, bh, bd] of closeOffices) {
    harborFacadeTransforms.push({ position: [bx, bh / 2 - 2.2, bz], scale: [bw, bh, bd] });
    const topY = bh - 2.2;
    plate("distant", bx + bw * 0.08, topY + 0.55, bz, bw * 0.58, 1.1, bd * 0.62);
    plate("black", bx - bw * 0.18, topY + 1.65, bz, 0.12, 3.0, 0.12);
    plate("red", bx - bw * 0.18, topY + 3.2, bz, 0.12, 0.18, 0.12);
  }

  // Outer harbor skyline massing with parallax interior bays, rooftop penthouses, and obstruction beacons.
  for (let i = 0; i < 49; i++) {
    const flank = i < 16 ? -1 : i < 32 ? 1 : 0;
    const x = flank ? flank * (26 + (i * 5) % 23) : (i - 40) * 4.5;
    const z = flank ? 19 - (i % 16) * 4.8 : -58 - (i % 4) * 3.2;
    const h = 7 + (i * 17) % 23;
    const w = 3.4 + (i % 4) * 0.85;
    harborFacadeTransforms.push({ position: [x, h / 2 - 5, z], scale: [w, h, 4.4] });
    const towerTop = h - 5;
    plate("distant", x + w * 0.1, towerTop + 0.53, z, w * 0.65, 1.06, 2.9);
    if (i % 3 === 0) {
      plate("black", x, towerTop + 1.75, z, 0.11, 3.35, 0.11);
      plate("red", x, towerTop + 3.45, z, 0.11, 0.18, 0.11);
    }
  }
  stage.add(instances.box({
    name: "harbor parallax office towers",
    material: createHarborParallaxFacadeMaterial(),
    transforms: harborFacadeTransforms,
    castShadow: false,
    receiveShadow: false
  }));

  // 6.4.2 material.parallaxRoom lit apartment window bays mounted on the closest flanking facades along the corridor
  const apartmentBayQuad = geometry.define({
    positions: new Float32Array([-2.6, -2.4, 0, 2.6, -2.4, 0, 2.6, 2.4, 0, -2.6, 2.4, 0]),
    normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
    uvs: new Float32Array([0, 0, 3, 0, 3, 2, 0, 2]),
    indices: new Uint16Array([0, 1, 2, 0, 2, 3])
  });
  const apartmentBays: readonly { readonly id: string; readonly pos: AuraVec3; readonly yaw: number; readonly seed: number }[] = [
    { id: "ember-parallax-bay-0", pos: [-13.32, 4.9, -13.5], yaw: Math.PI / 2, seed: 3101 },
    { id: "ember-parallax-bay-1", pos: [-14.42, 5.6, -25.5], yaw: Math.PI / 2, seed: 3137 },
    { id: "ember-parallax-bay-2", pos: [12.82, 5.1, -11.5], yaw: -Math.PI / 2, seed: 3181 },
    { id: "ember-parallax-bay-3", pos: [13.32, 5.8, -24.0], yaw: -Math.PI / 2, seed: 3217 }
  ];
  for (const bay of apartmentBays) {
    stage.add(
      geometry.custom(apartmentBayQuad, {
        name: bay.id,
        position: bay.pos,
        rotation: [0, bay.yaw, 0],
        material: material.parallaxRoom({
          grid: [4, 4],
          depth: 1.25,
          blinds: 0.28,
          mullions: [2, 2],
          nightLitRatio: 0.78,
          midPlane: true,
          midPlaneDepth: 0.48,
          seed: bay.seed,
          glassRoughness: 0.08,
          glassIor: 1.52
        }),
        castShadow: false,
        receiveShadow: false
      })
    );
  }

  // 6.4.2 prefabs.neonSign warm street-market / lantern-district neon signage (real 3D tube strokes, tubeLight: false preserves 2-light contract)
  const marketNeonSpecs = [
    { id: "ember-neon-market", text: "MARKET", color: "#ff9636", pos: [-6.4, 3.65, -4.6] as AuraVec3, yaw: 0.48, seed: 411 },
    { id: "ember-neon-lantern", text: "LANTERN", color: "#ff6d42", pos: [6.4, 2.55, -13.2] as AuraVec3, yaw: -0.44, seed: 433 }
  ] as const;
  for (const cfg of marketNeonSpecs) {
    const neon = prefabs.neonSign({
      text: cfg.text,
      color: cfg.color,
      flicker: "buzz",
      emissive: 3.4,
      letterHeight: 0.52,
      tubeRadius: 0.018,
      backingFrame: true,
      tubeLight: false,
      seed: cfg.seed
    });
    const { tubeGeometry, backingGeometry } = neon.spec;
    const signParts = [
      ...(backingGeometry
        ? [
            geometry.custom(
              geometry.define({
                positions: backingGeometry.positions,
                normals: backingGeometry.normals,
                uvs: backingGeometry.uvs,
                indices: backingGeometry.indices
              }),
              {
                name: `${cfg.id}-backing`,
                material: deckMaterials.black,
                castShadow: false,
                receiveShadow: false
              }
            )
          ]
        : []),
      geometry.custom(
        geometry.define({
          positions: tubeGeometry.positions,
          normals: tubeGeometry.normals,
          uvs: tubeGeometry.uvs,
          indices: tubeGeometry.indices
        }),
        {
          name: `${cfg.id}-tubes`,
          material: material.emissive({ color: cfg.color, emissive: cfg.color, emissiveIntensity: 3.1, practical: true }),
          castShadow: false,
          receiveShadow: false
        }
      )
    ];
    stage.add(group(cfg.id, signParts, { position: cfg.pos, rotation: [0, cfg.yaw, 0] }));
  }

  // Crisp glowing industrial freight terminal neon & LED signage (catches calibrated anamorphic bloom).
  stage.add(buildTerminalNeonSign({
    name: "portside pier neon sign",
    text: "PIER 04",
    position: [-8.6, 4.55, -8.8],
    rotation: [0, 0.36, 0],
    color: "#52ecff",
    emissiveIntensity: 3.1,
    letterHeight: 0.64,
    frameMaterial: deckMaterials.black
  }));
  // Cantilevered steel truss supports anchoring the portside PIER 04 neon sign.
  plate("frame", -9.6, 2.3, -9.2, 0.16, 4.8, 0.16);
  plate("frame", -8.0, 2.3, -8.4, 0.16, 4.8, 0.16);

  stage.add(buildTerminalNeonSign({
    name: "starboard bay neon sign",
    text: "BAY 07",
    position: [9.4, 4.85, -15.8],
    rotation: [0, -0.32, 0],
    color: "#ff8c26",
    emissiveIntensity: 3.0,
    letterHeight: 0.68,
    frameMaterial: deckMaterials.black
  }));
  plate("frame", 10.2, 2.4, -16.1, 0.16, 5.2, 0.16);

  // Dockside SMD LED freight telemetry boards mounted on the closer harbor operations facades.
  stage.add(primitives.box({
    name: "portside dock LED board",
    position: [-13.2, 3.35, -13.5],
    rotation: [0, Math.PI * 0.5, 0],
    size: [3.8, 1.15, 0.12],
    material: createPortLedSignMaterial([0.16, 0.86, 1.18], [1.15, 0.52, 0.12], 2.15, 0.15),
    castShadow: false,
    receiveShadow: false
  }));
  stage.add(primitives.box({
    name: "starboard dock LED board",
    position: [12.75, 3.65, -11.5],
    rotation: [0, -Math.PI * 0.5, 0],
    size: [3.6, 1.12, 0.12],
    material: createPortLedSignMaterial([1.18, 0.48, 0.10], [0.22, 0.88, 1.18], 2.1, 0.62),
    castShadow: false,
    receiveShadow: false
  }));

  // Caged sodium dock lights give the return lane warm pools of local colour.
  for (const z of [3, -9, -21, -30]) {
    for (const side of [-1, 1]) {
      plate("black", side * 3.97, 0.8, z, 0.21, 0.33, 0.36);
      plate("sodium", side * 3.85, 0.8, z, 0.046, 0.14, 0.22);
    }
  }

  // Dockside steel port-flare braziers with zero-asset volumetric raymarched fire.
  // Preserves exact 6-group ("dock brazier ...") / 2-light contract tested in patch-primitives.test.ts.
  for (const [brazierIndex, z] of ([-3.2, -12.0, -21.0] as const).entries()) {
    for (const side of [-1, 1] as const) {
      const bx = side * 3.78;
      plate("black", bx, 0.31, z, 0.44, 0.62, 0.44);
      plate("frame", bx, 0.65, z, 0.54, 0.09, 0.54);
      stage.add(
        effects.fire({
          name: `dock brazier ${side < 0 ? "port" : "starboard"} ${brazierIndex}`,
          kind: "brazier",
          position: [bx, 0.7, z],
          scale: 0.72,
          intensity: 1.05,
          wind: [-0.26, -0.14],
          smoke: 0.65,
          light: brazierIndex === 0,
          lightIntensity: 3.4,
          lightDistance: 6.5
        })
      );
    }
  }

  for (const [index, z] of relays.entries()) {
    for (const side of [-1, 1]) {
      plate("black", side * 1.94, 0.16, z, 0.68, 0.32, 1.03);
      plate("stripe", side * 1.94, 0.34, z, 0.52, 0.09, 0.88);
      plate("frame", side * 1.94, 1.56, z, 0.26, 2.39, 0.41);
      plate("gateAmber", side * 1.78, 1.55, z, 0.065, 2.11, 0.43);
      plate("crane", side * 1.62, 2.95, z, 0.23, 1, 0.4, -side * -0.71);
      plate("gateAmber", side * 1.5, 2.94, z + 0.21, 0.085, 0.88, 0.025, -side * -0.71);
    }
    plate("frame", 0, 3.28, z, 2.78, 0.25, 0.42);
    for (let j = 0; j <= index; j++) plate("gateAmber", (j - index / 2) * 0.23, 3.28, z + 0.225, 0.11, 0.14, 0.035);
    for (let j = 0; j < 7; j++) plate("stripe", (j - 3) * 0.49, 0.02, z, 0.29, 0.018, 0.18, 0, 0.43);
    stage.add(primitives.box({ name: "relay confirmation " + index, size: [1.86, 0.065, 0.43], material: deckMaterials.ice })
      .position(0, 3.11, z).runtime(game.runtimeNode("confirmed-" + index)));
  }

  // Falling coastal rain streaks (1 instanced draw, backlit by sodium/cyan port lights, occluded under canopies).
  const rainTransforms: AuraTransformSpec[] = [];
  for (let i = 0; i < 420; i++) {
    const rx = (hash01(i * 3.17 + 1.1) - 0.5) * 32.0;
    const rz = 7.5 - hash01(i * 7.31 + 2.7) * 44.0;
    rainTransforms.push({ position: [rx, 0, rz] });
  }
  stage.add(instances.plane({
    name: "falling coastal rain streaks",
    size: [1, 1, 1],
    material: createCoastalRainMaterial(),
    transforms: rainTransforms,
    castShadow: false,
    receiveShadow: false,
    frustumCulled: false
  }));

  // Subtle rising dockside salt-mist wisps hovering around the amber relay gates & flanking pier edges.
  const mistTransforms: AuraTransformSpec[] = [];
  for (const gz of relays) {
    mistTransforms.push({ position: [-2.4, 0.02, gz + 0.8], scale: [4.2, 1, 2.2] });
    mistTransforms.push({ position: [2.4, 0.02, gz - 0.7], scale: [4.0, 1, 2.1] });
    mistTransforms.push({ position: [0.0, 0.02, gz - 2.6], scale: [5.4, 1, 2.4] });
  }
  for (let i = 0; i < 12; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const mx = side * (6.2 + hash01(i * 5.3) * 7.5);
    const mz = 2.0 - i * 3.1;
    mistTransforms.push({ position: [mx, 0.0, mz], scale: [5.2 + hash01(i * 2.9) * 2.8, 1, 2.5] });
  }
  stage.add(instances.plane({
    name: "dockside salt mist wisps",
    size: [1, 1, 1],
    material: createSaltMistMaterial(),
    transforms: mistTransforms,
    castShadow: false,
    receiveShadow: false,
    frustumCulled: false
  }));

  // 6.4.2 world.fireflies floating warm embers (56 Kuramoto oscillators in 1 instanced draw)
  stage.add(
    instances
      .sphere({
        name: "ember-warm-fireflies",
        size: 0.085,
        params: { widthSegments: 5, heightSegments: 4 },
        transforms: Array.from({ length: 56 }, (_, i) => ({
          position: [((i % 7) - 3) * 1.4, 0.8 + (i % 5) * 0.65, 2 - Math.floor(i / 2) * 1.1] as AuraVec3
        })),
        material: material.emissive({ color: "#ffa242", emissive: "#ff6d1f", emissiveIntensity: 3.2, practical: true }),
        castShadow: false,
        receiveShadow: false,
        frustumCulled: false
      })
      .runtime(game.runtimeNode("ember-warm-fireflies"))
  );

  // 6.4.2 world.leaves drifting warm lantern-district autumn leaves (48 leaves in 1 instanced draw)
  const emberLeafPalette = ["#d96b27", "#c4421d", "#e6a435", "#9f3a1e"] as const;
  stage.add(
    instances
      .plane({
        name: "ember-drifting-leaves",
        size: [0.15, 1, 0.12],
        transforms: Array.from({ length: 48 }, (_, i) => ({
          position: [((i % 6) - 2.5) * 1.8, 1.2 + (i % 4) * 0.85, 2 - Math.floor(i / 2) * 1.2] as AuraVec3
        })),
        colors: Array.from({ length: 48 }, (_, i) => emberLeafPalette[i % emberLeafPalette.length]!),
        material: material.pbr({ color: "#ffffff", roughness: 0.72, metalness: 0.0, doubleSided: true }),
        castShadow: false,
        receiveShadow: false,
        frustumCulled: false
      })
      .runtime(game.runtimeNode("ember-drifting-leaves"))
  );

  // Aura3D 6.4.2 `material.wearLayer` salt-spray rusted cargo containers & grimed cast-iron harbor mooring bollards.
  const weatheredCargoMat = material.wearLayer(undefined, {
    kind: "rust",
    amount: 0.44,
    seed: 507,
    scale: 2.2,
    baseColor: "#1d3544",
    color: "#6e361c",
    baseRoughness: 0.56,
    baseMetallic: 0.42
  });
  const grimedBollardMat = material.wearLayer(undefined, {
    kind: "oil-grime",
    amount: 0.38,
    seed: 613,
    scale: 3.4,
    baseColor: "#243038",
    color: "#12181c",
    baseRoughness: 0.52,
    baseMetallic: 0.58
  });
  const cargoTransforms: AuraTransformSpec[] = [
    { position: [-7.9, 1.12, -3.5], scale: [2.45, 2.52, 6.0], rotation: [0, 0.04, 0] },
    { position: [-7.9, 3.64, -3.5], scale: [2.45, 2.52, 6.0], rotation: [0, -0.02, 0] },
    { position: [-8.2, 1.12, -16.8], scale: [2.45, 2.52, 6.0], rotation: [0, -0.03, 0] },
    { position: [7.9, 1.12, -5.2], scale: [2.45, 2.52, 6.0], rotation: [0, -0.03, 0] },
    { position: [8.1, 1.12, -21.5], scale: [2.45, 2.52, 6.0], rotation: [0, 0.03, 0] },
    { position: [8.1, 3.64, -21.5], scale: [2.45, 2.52, 6.0], rotation: [0, 0.01, 0] }
  ];
  stage.add(geometry.custom(bakeBevelledBoxes(cargoTransforms.map(({ position, scale, rotation }) => ({ size: scale as AuraVec3, position, rotation })), { width: 0.07, segments: 2 }), {
    name: "weathered salt-spray cargo containers",
    material: weatheredCargoMat,
    castShadow: true,
    receiveShadow: true
  }));

  const bollardTransforms: AuraTransformSpec[] = [];
  for (const z of [2, -4, -10, -16, -22, -28]) {
    for (const side of [-1, 1] as const) {
      bollardTransforms.push({ position: [side * 4.55, 0.24, z], scale: [0.34, 0.58, 0.34] });
    }
  }
  stage.add(instances.cylinder({
    name: "weathered harbor mooring bollards",
    params: { radialSegments: 16 },
    material: grimedBollardMat,
    transforms: bollardTransforms,
    castShadow: true,
    receiveShadow: true
  }));

  // Aura3D 6.4.2 `material.silhouetteRelief` deep parallax masonry / riveted dockside quay retaining walls.
  const quayReliefMat = material.silhouetteRelief({
    baseColor: "#223340",
    depth: 0.048,
    steps: 20,
    refinementSteps: 5,
    tileScale: 3.0,
    selfShadow: true,
    roughness: 0.74,
    clipSilhouette: false
  });
  for (const side of [-1, 1] as const) {
    stage.add(primitives.box({
      name: `dockside silhouette-relief quay wall ${side < 0 ? "port" : "starboard"}`,
      position: [side * 11.4, 0.96, -15],
      size: [0.65, 2.2, 46],
      material: quayReliefMat,
      castShadow: false,
      receiveShadow: true
    }));
  }

  // Aura3D 6.4.2 `ai.navMesh`-driven autonomous harbor patrol drone scouting the freight deck relay gates.
  const patrolDrone = group("harbor-patrol-drone", [
    geometry.custom(bakeBevelledBoxes([{ size: [0.46, 0.16, 0.62] }], { width: 0.04, segments: 2 }), {
      name: "patrol drone chassis",
      material: deckMaterials.frame,
      castShadow: true,
      receiveShadow: true
    }),
    primitives.box({
      name: "patrol drone scanner visor",
      position: [0, -0.01, 0.32],
      size: [0.30, 0.075, 0.04],
      material: deckMaterials.gateAmber,
      castShadow: false,
      receiveShadow: false
    }),
    primitives.torus({
      name: "patrol drone duct port",
      position: [-0.34, 0.03, 0],
      rotation: [Math.PI / 2, 0, 0],
      size: 0.18,
      material: deckMaterials.ice,
      castShadow: false,
      receiveShadow: false
    }),
    primitives.torus({
      name: "patrol drone duct starboard",
      position: [0.34, 0.03, 0],
      rotation: [Math.PI / 2, 0, 0],
      size: 0.18,
      material: deckMaterials.ice,
      castShadow: false,
      receiveShadow: false
    })
  ], { position: [-1.4, 2.05, -5.5] }).runtime(game.runtimeNode("harbor-patrol-drone"));
  stage.add(patrolDrone);

  for (const [key, transforms] of batches) {
    const castShadow = key === "crane" || key === "frame";
    if (bevelledSurfaces.has(key)) {
      stage.add(geometry.custom(bakeBevelledBoxes(transforms.map(asBevelledBox), deckBevel(key)), {
        name: "terminal " + key, material: deckMaterials[key], castShadow, receiveShadow: true
      }));
      continue;
    }
    stage.add(instances.box({ name: "terminal " + key, material: deckMaterials[key], transforms, castShadow, receiveShadow: true }));
  }
  return stage;
}
