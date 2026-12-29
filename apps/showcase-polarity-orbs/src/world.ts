/**
 * Polarity Orbs world on the public `@aura3d/engine` surface:
 * - Sleek dark-studio magnetosphere lighting: `environments.nightCinematic`, 1 shadowed directional key, and a dynamic
 *   under-ball `lights.point` snapping cleanly between crimson `+` and cyan `−` (zero `lights.ambient`).
 * - Eevee post & atmosphere stack: `contactShadows`, `ambientOcclusion`, `screenSpaceReflections` on the ferrofluid
 *   dipole slate board, overhead `auroraRibbon`, hero `trail`, `cinematicBloom`, `colorGrade`, and `vignette`.
 * - Clearcoat `material.physical` borosilicate outer shell + `brushedMetal` equatorial collar + paired GLSL/WGSL `plasmaOrbSpec` dipole
 *   core (`180°` gyroscopic hemisphere flip + `0.18 m` micro-hop, zero muddy lavender blend), feathered `fluxRingSpec`
 *   shockwave & grounded reticle, sinusoidal `fluxArcSpec` magnet streams, `dualEnergyFieldSpec` shield, and 32-frame
 *   `createFlipbookAtlas("plasma")` + `createGradingLut("cyber-neon")` polarity-discharge bursts.
 */
import { camera, effects, environments, geometry, group, instances, lights, material, model, primitives, scene, sky, text, text3D, world, type AuraApp } from "@aura3d/engine";
import { MESHY_ASSETS } from "./meshy-assets";
import { createFlipbookAtlas, createGradingLut } from "@aura3d/engine/game";
import { labCameraOptions, readLabFlags } from "../../../examples/shared/lab-flags";
import { Batch, CORRIDOR_BOUNDS, OPEN_BOUNDS, Slots, scrollFrameZ, type MeshData } from "../../../examples/shared/runner-kit/batch";

/** Culling bounds for the unbounded scrolling road frame (see the road batches in `buildWorld`). */
export const ROAD_FRAME_BOUNDS = OPEN_BOUNDS;
import { hexToLinear, type Rgb } from "../../../examples/shared/runner-kit/look-utils";
import { flatSpec, shadowSpec, toonSpec, type CustomSpec } from "../../../examples/shared/runner-kit/shaders";
import { CONFIG, type PolarityOrbsSim, type PowerupKind } from "./sim";
import { LINEAR, LOOK, mixRgb } from "./look";
import {
  CLOUD_SEA_Y,
  LAYERS,
  cloudSeaGeometry,
  cloudSeaSpec,
  deckSpec,
  fluxArcSpec,
  fluxRingSpec,
  layerGeometry,
  layerScroll,
  plasmaBurstSpec,
  plasmaOrbSpec,
  reactiveHexShieldSpec,
  sceneSkySpec,
  sceneryGlowSpec,
  sceneryLitSpec
} from "./scenery";
import {
  BALL_RADIUS,
  DECK_WIDTH,
  GEM_RADIUS,
  ORB_RADIUS,
  SEG_LEN,
  dashMesh,
  deckHalfMesh,
  fluxArcMesh,
  fluxWaveMesh,
  orbMesh,
  particleMesh,
  plasmaQuadMesh,
  reticleRingMesh,
  shadowMesh,
  translateMesh
} from "./meshes";
import {
  arenaBezelRailMesh,
  buildHeroGyroCollarNode,
  buildHeroGyroGimbalNode,
  crownPrismGemMesh,
  dipoleCollectorOrbMesh,
  heroGyroOrbMesh,
  heroPolarityEmblemMesh,
  orbMinusHaloMesh,
  orbPlusCoronaMesh
} from "./art/proceduralModels";
import { CAMERA_FAR, chaseFov, type Shown } from "./presentation";
import { BACKDROP_GROUPS, addBackdrop, updateBackdrop } from "./backdrop";
import { BREAKS_NODE, OrbBreaks, breaksNode } from "./breaks";
import { detectSplashTier } from "../../../examples/shared/liquid-splash";
import { COLLECT_BURST_SECONDS, PYLON_BURST_HZ, passedScale } from "./comfort";

type NodeHandle = ReturnType<AuraApp["nodes"]["require"]>;
type SceneBuilder = ReturnType<typeof scene>;

export interface WorldOptions {
  readonly sim: PolarityOrbsSim;
  readonly aspect: number;
}

export interface WorldView {
  readonly shown?: Shown;
  readonly camera?: Shown["camera"];
  readonly reducedMotion?: boolean;
  readonly symbols?: boolean;
  readonly shakeOffset?: readonly [number, number, number];
  readonly shakeRoll?: number;
  readonly fovDeltaDeg?: number;
}

export interface World {
  readonly scene: SceneBuilder;
  bind(app: AuraApp): WorldRuntime;
}

export interface WorldRuntime {
  update(sim: PolarityOrbsSim, aspect: number, view?: WorldView): void;
  readonly nodeCount: number;
  readonly uploadedVertices: number;
  /** Show every pooled program at a parked spot so warmPrograms compiles them; false hides them again. */
  warm(on: boolean): void;
}

export const NODE_IDS = [
  "sky",
  "deck-warm",
  "deck-cool",
  "rails",
  "dashes",
  "ball",
  "ball-glass",
  "ball-collar",
  "ball-reticle",
  "ball-shadow",
  "ball-symbol",
  "polarity-light",
  "shield",
  "orbs",
  "orbs-plus",
  "orbs-minus",
  "orb-shadows",
  "powerups",
  "particles",
  "plasma-bursts",
  "plasma-flipbook",
  "shockwave",
  "streams",
  "cloud-sea",
  "scenery-near",
  "scenery-mid",
  "scenery-far",
  "scenery-motes",
  ...BACKDROP_GROUPS.map((g) => g.id)
] as const;

export const V64_NODE_IDS = [
  "po-arena-banner",
  "po-hero-bubble"
] as const;

/** Shared procedural 8x4 plasma flipbook sheet + 16^3 cyber-neon grading LUT (pure typed-array `texture.data`). */
const PLASMA_ATLAS = createFlipbookAtlas("plasma", [255, 236, 210]);
const CYBER_LUT = createGradingLut("cyber-neon", 16);

const PLASMA_POOL = 16;
const PLASMA_FRAMES: readonly MeshData[] = Array.from({ length: PLASMA_ATLAS.frameCount }, (_, frame) => {
  const base = plasmaQuadMesh(1);
  const col = frame % PLASMA_ATLAS.columns;
  const row = Math.floor(frame / PLASMA_ATLAS.columns);
  const u0 = col / PLASMA_ATLAS.columns;
  const u1 = (col + 1) / PLASMA_ATLAS.columns;
  const v0 = row / PLASMA_ATLAS.rows;
  const v1 = (row + 1) / PLASMA_ATLAS.rows;
  return {
    positions: base.positions,
    normals: base.normals,
    uvs: [u0, v1, u1, v1, u1, v0, u0, v0],
    indices: base.indices
  };
});

/** Crisp distant horizon fog per lit scenery layer (`near = 155, far >= 350`, zero foreground/midground haze). */
const LAYER_FOG: Record<string, readonly [number, number]> = {
  "scenery-near": [1 / 440, 380],
  "scenery-mid": [1 / 390, 365],
  "scenery-far": [1 / 340, 350]
};

/** Every distinct `material.custom` program the game draws with (compiled by `shaders-compile.test.ts`). */
export function allProgramSpecs(): readonly { readonly name: string; readonly spec: CustomSpec }[] {
  return [
    { name: "sky-blend", spec: sceneSkySpec() },
    { name: "scenery-lit", spec: sceneryLitSpec(1 / 400, 370) },
    { name: "scenery-glow", spec: sceneryGlowSpec() },
    { name: "cloud-sea", spec: cloudSeaSpec() },
    { name: "deck", spec: deckSpec() },
    { name: "plasma-orb", spec: plasmaOrbSpec({ splitPole: 1 }) },
    { name: "plasma-orb-tone", spec: plasmaOrbSpec({ withTone: true }) },
    { name: "flux-ring", spec: fluxRingSpec() },
    { name: "flux-arc", spec: fluxArcSpec() },
    {
      name: "energy-shield",
      spec: reactiveHexShieldSpec(LINEAR.mint, [0.75, 1.0, 0.96], 0.62)
    },
    { name: "plasma-burst", spec: plasmaBurstSpec(PLASMA_ATLAS.texture, CYBER_LUT.texture) },
    { name: "toon-tone", spec: toonSpec([1, 1, 1], undefined, [0, 0, 0], true) },
    { name: "flat-tone", spec: flatSpec([1, 1, 1], 0.95, true) },
    { name: "shadow", spec: shadowSpec() }
  ];
}

const POWERUP_TONES: Record<PowerupKind, Rgb> = {
  rainbow: LINEAR.gold,
  shield: LINEAR.mint,
  x2: LINEAR.gold,
  magnet: LINEAR.purple
};

const NORTH_EDGE: Rgb = [1.0, 0.78, 0.36];
const SOUTH_EDGE: Rgb = [0.46, 0.96, 1.0];

function dynamicFrom(m: MeshData) {
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < m.positions.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const v = m.positions[i + k] as number;
      if (v < (min[k] as number)) min[k] = v;
      if (v > (max[k] as number)) max[k] = v;
    }
  }
  return geometry.dynamic({
    positions: Float32Array.from(m.positions),
    normals: Float32Array.from(m.normals),
    uvs: Float32Array.from(m.uvs),
    indices: Uint32Array.from(m.indices),
    bounds: { min, max }
  });
}

export function buildWorld(_options: WorldOptions): World {
  const shieldSpec = reactiveHexShieldSpec(LINEAR.mint, [0.75, 1.0, 0.96], 0.62);

  const builder = scene()
    .background(LOOK.background)
    .camera(
      camera.perspective({
        ...labCameraOptions(readLabFlags(), "reversed"),
        position: [0, 5.4, 9],
        target: [0, 0.9, -10],
        fov: 60,
        near: 0.1,
        far: CAMERA_FAR
      })
    )
    /* High-contrast magnetosphere studio rig: 1 shadowed 3/4 front-left key + cool cyan rim/fill directional +
     * sky-to-deck hemisphere bounce + softbox specular IBL + dynamic under-ball polarity light (zero lights.ambient). */
    .add(
      lights.directional({
        name: "dusk-key",
        position: [LOOK.sun[0] * 42, LOOK.sun[1] * 42, LOOK.sun[2] * 42],
        target: [0, 0.8, -12],
        intensity: 2.35,
        color: "#ffe2c6",
        shadow: { cascades: 2, maxDistance: 95, mapSize: 2048, softness: 1.8 }
      })
    )
    .add(
      lights.directional({
        name: "coil-rim-fill",
        position: [24, 18, -16],
        target: [0, 1.4, -14],
        intensity: 1.35,
        color: "#9ee6ff"
      })
    )
    .add(
      lights.hemisphere({
        name: "magnetosphere-hemi",
        skyColor: "#b4dcff",
        groundColor: "#6e4258",
        intensity: 0.95
      })
    )
    .add(
      lights
        .point({
          name: "polarity-light",
          position: [0, 1.3, 0],
          intensity: 2.3,
          distance: 8.5,
          color: LOOK.red
        })
        .runtime({ id: "polarity-light" })
    )
    .add(
      environments.preset("softbox", {
        name: "dusk-environment",
        intensity: 1.18,
        diffuseIntensity: 0.92,
        specularIntensity: 1.58,
        background: false
      })
    )
    /* Crisp distant horizon fog (`near = 155, far = 380`, zero DOF, zero milky haze) + Eevee post stack. */
    .add(
      effects.fog({
        name: "magnetosphere-fog",
        mode: "linear",
        near: 155,
        far: 380,
        density: 0.0016,
        color: "#080c20",
        affectsBackground: false
      })
    )
    // 6.0 uplift: contact shadow and GTAO at production strength (were 0.6 / 0.36) so the ball, orbs, coils, arches and
    // crystal islands sit on the board; a wetter ferrofluid slate (SSR 0.42 -> 0.6).
    .add(effects.contactShadows({ length: 0.42, thickness: 0.18, steps: 12, intensity: 0.92 }))
    .add(effects.ambientOcclusion({ name: "ssao", intensity: 1, radius: 1.4, falloff: 0.75 }))
    .add(effects.screenSpaceReflections({ name: "deck-ssr", intensity: 0.6, roughness: 0.22, maxDistance: 28, thickness: 0.25 }))
    .add(
      effects.trail({
        name: "ball-trail",
        target: "ball",
        color: LOOK.red,
        intensity: 1.2,
        width: 0.38,
        maxPoints: 34,
        life: 0.3,
        minVertexDistance: 0.06
      })
    )
    // 6.0 uplift: production bloom on the plasma orbs, conduits and trail; a filmic cyber grade (cool teal shadows, warm
    // magnetic highlights, vibrance) re-tinted per polarity (syncPolarityGrade: warmer on the red pole, colder on the blue); a deeper vignette.
    .add(effects.cinematicBloom({ name: "bloom", intensity: 0.7, threshold: 0.76, radius: 0.48, color: "#cfe8ff" }))
    .add(
      effects.colorGrade({
        name: "cyber-grade",
        contrast: 1.17,
        saturation: 1.1,
        vibrance: 0.28,
        tint: 0.05,
        temperature: -0.07,
        lift: [0.0, 0.006, 0.022],
        gain: [1.05, 1.0, 0.97]
      })
    )
    .add(effects.vignette({ name: "vignette", intensity: 0.38, smoothness: 2 }));

  const add = (id: string, mesh: MeshData, spec: CustomSpec, castShadow = false, receiveShadow = false): void => {
    builder.add(
      geometry
        .custom(dynamicFrom(mesh), {
          name: id,
          material: material.custom(spec),
          castShadow,
          receiveShadow
        })
        .runtime({ id })
    );
  };
  const addBatch = (id: string, batch: Batch, spec: CustomSpec, castShadow = false, receiveShadow = false): void => {
    builder.add(
      geometry
        .custom(batch.geometry(), {
          name: id,
          material: material.custom(spec),
          castShadow,
          receiveShadow
        })
        .runtime({ id })
    );
  };
  const addMaterialBatch = (id: string, batch: Batch, mat: ReturnType<typeof material.pbr>, castShadow = false, receiveShadow = false): void => {
    builder.add(
      geometry
        .custom(batch.geometry(), {
          name: id,
          material: mat,
          castShadow,
          receiveShadow
        })
        .runtime({ id })
    );
  };

  add(
    "sky",
    (() => {
      const m = orbMesh();
      return {
        positions: m.positions.map((v) => v * (388 / 0.45)),
        normals: m.normals.slice(),
        uvs: m.uvs.slice(),
        indices: m.indices.slice()
      };
    })(),
    sceneSkySpec(),
    false,
    false
  );
  // Aura3D 6.4.2 dramatic cosmic polarity chamber backdrop: deep-violet emission nebula + Kerr black hole.
  builder.add(
    sky.nebula({
      name: "po-cosmic-nebula",
      palette: "deep-violet",
      milkyWay: 1.2,
      starDensity: 1.15,
      mode: "raymarched",
      seed: 6413
    }).scale(1.48)
  );
  builder.add(
    world.blackHole({
      name: "po-chamber-black-hole",
      radius: 6.2,
      position: [0, 34, -185],
      spin: 0.84,
      mode: "kerr",
      accretionDisk: { inner: 2.0, outer: 9.5, tempK: 7400, doppler: true }
    })
  );

  builder.add(
    geometry
      .custom(cloudSeaGeometry(), {
        name: "cloud-sea",
        material: material.custom(cloudSeaSpec()),
        castShadow: false,
        receiveShadow: false
      })
      .runtime({ id: "cloud-sea" })
  );
  for (const layer of LAYERS) {
    const fog = LAYER_FOG[layer.id] ?? [1 / 300, 380];
    const spec = layer.glow ? sceneryGlowSpec(layer.tile) : sceneryLitSpec(fog[0], fog[1], layer.tile);
    builder.add(
      geometry
        .custom(layerGeometry(layer).geometry, {
          name: layer.id,
          material: material.custom(spec),
          castShadow: false,
          receiveShadow: false
        })
        .runtime({ id: layer.id })
    );
  }
  addBackdrop(builder);

  /* Meshy-6 sculpted electromagnetic corridor arches, crystal islands, and copper Tesla pylons */
  const poArches: { position: [number, number, number]; rotation: [number, number, number]; scale: [number, number, number] }[] = [];
  const poIslandsWarm: { position: [number, number, number]; rotation: [number, number, number]; scale: [number, number, number] }[] = [];
  const poIslandsCool: { position: [number, number, number]; rotation: [number, number, number]; scale: [number, number, number] }[] = [];
  const poPylons: { position: [number, number, number]; rotation: [number, number, number]; scale: [number, number, number] }[] = [];
  for (let i = 0; i < 8; i++) {
    const z = -12 - i * 26;
    poArches.push({ position: [0, -0.55, z], rotation: [0, 0, 0], scale: [5.8, 4.8, 3.2] });
    poIslandsWarm.push({ position: [-14.5 - (i % 3) * 4, 2.5 + (i % 3) * 2.2, z - 8], rotation: [0, i * 0.9, 0], scale: [4.8, 4.8, 4.8] });
    poIslandsCool.push({ position: [14.5 + ((i + 1) % 3) * 4, 2.5 + ((i + 1) % 3) * 2.2, z - 16], rotation: [0, -i * 0.9, 0], scale: [4.8, 4.8, 4.8] });
    poPylons.push({ position: [-7.2, -0.2, z - 4], rotation: [0, 0, 0], scale: [2.2, 2.2, 2.2] });
    poPylons.push({ position: [7.2, -0.2, z - 14], rotation: [0, Math.PI, 0], scale: [2.2, 2.2, 2.2] });
  }
  builder.add(instances.model(MESHY_ASSETS.poFluxArch, { name: "meshy-po-arches", scaleMode: "world", role: "setDressing", castShadow: false, receiveShadow: false, transforms: poArches }));
  builder.add(instances.model(MESHY_ASSETS.poIslandCrystalA, { name: "meshy-po-islands-warm", scaleMode: "world", role: "setDressing", castShadow: false, receiveShadow: false, transforms: poIslandsWarm }));
  builder.add(instances.model(MESHY_ASSETS.poIslandCrystalB, { name: "meshy-po-islands-cool", scaleMode: "world", role: "setDressing", castShadow: false, receiveShadow: false, transforms: poIslandsCool }));
  builder.add(instances.model(MESHY_ASSETS.poTeslaPylon, { name: "meshy-po-pylons", scaleMode: "world", role: "setDressing", castShadow: false, receiveShadow: false, transforms: poPylons }));

  // Aura3D 6.4.2 material.soapBubble — iridescent polarity energy shells crowning trackside Tesla pylons & active orbs.
  const pylonBubbleMat = material.soapBubble({
    filmThicknessNm: [280, 740],
    swirlSpeed: 1.35,
    filmIor: 1.38,
    baseOpacity: 0.36
  });
  const pylonBubbleSpots: readonly [number, number, number][] = [
    [-7.2, 2.55, -16],
    [7.2, 2.55, -26],
    [-7.2, 2.55, -42],
    [7.2, 2.55, -52]
  ];
  for (let i = 0; i < pylonBubbleSpots.length; i++) {
    const spot = pylonBubbleSpots[i]!;
    builder.add(
      primitives.sphere({
        name: `po-pylon-bubble-${i}`,
        size: 1.65,
        params: { widthSegments: 24, heightSegments: 16 },
        position: [spot[0], spot[1], spot[2]],
        material: pylonBubbleMat,
        castShadow: false,
        receiveShadow: false
      })
    );
  }
  const ORB_BUBBLE_SLOTS = 3;
  for (let i = 0; i < ORB_BUBBLE_SLOTS; i++) {
    builder.add(
      primitives.sphere({
        name: `po-orb-bubble-${i}`,
        size: ORB_RADIUS * 2.75,
        params: { widthSegments: 20, heightSegments: 14 },
        position: [0, -60, 0],
        material: pylonBubbleMat,
        castShadow: false,
        receiveShadow: false
      }).runtime({ id: `po-orb-bubble-${i}` })
    );
  }

  // Aura3D 6.4.2 material.bioluminescent — pulsing dual-polarity magnetic conduits running along both track rails.
  const conduitWarmMat = material.bioluminescent({
    pulseHz: 0.5,
    veinColor: "#ff4f7a",
    baseColor: "#260b1d",
    translucency: 0.58,
    scale: 2.8
  });
  const conduitCoolMat = material.bioluminescent({
    pulseHz: 0.5,
    veinColor: "#2ce8ff",
    baseColor: "#0a1f36",
    translucency: 0.58,
    scale: 2.8
  });
  builder.add(
    primitives.cylinder({
      name: "po-magnetic-conduit-warm",
      size: [0.34, 130, 0.34],
      position: [-DECK_WIDTH / 2 - 0.44, 0.24, -56],
      material: conduitWarmMat,
      castShadow: false,
      receiveShadow: false
    }).rotate(Math.PI / 2, 0, 0)
  );
  builder.add(
    primitives.cylinder({
      name: "po-magnetic-conduit-cool",
      size: [0.34, 130, 0.34],
      position: [DECK_WIDTH / 2 + 0.44, 0.24, -56],
      material: conduitCoolMat,
      castShadow: false,
      receiveShadow: false
    }).rotate(Math.PI / 2, 0, 0)
  );

  // Aura3D 6.4.2 forward-facing 3D polarity score/chain banner backed by `text.gpu` + `reshape()` + SDF `text3D`.
  const polarityGpuBanner = text.gpu({
    content: "POLE +  X1  0",
    backend: "slug",
    size: 1.0,
    color: "#7ef6ff",
    outlineColor: "#080c20",
    align: "center",
    tabular: true,
    position: [0, 5.85, -24]
  });
  builder.add(
    text3D(polarityGpuBanner.layout.content, {
      name: "po-arena-banner",
      backend: "sdf",
      sdfGlyphAtlas: "shared",
      sdfOcclusion: "show",
      size: 0.88,
      depth: 0.02,
      material: material.emissive({
        color: "#7ef6ff",
        emissive: "#52e4ff",
        emissiveIntensity: 0.85,
        practical: true
      }),
      castShadow: false
    })
      .position(0, 5.85, -24)
      .runtime({ id: "po-arena-banner" })
  );

  /* Hero magnetic gyro-orb assembly: sculpted Meshy-6 gyro-core hover-drone + plasma core */
  add(
    "ball",
    heroGyroOrbMesh(BALL_RADIUS * 0.72),
    plasmaOrbSpec({ baseColor: LINEAR.red, poleSouthColor: LINEAR.blue, splitPole: 1, iridescence: 0.85 }),
    true,
    false
  );
  builder.add(
    group("ball-glass", [
      model(MESHY_ASSETS.poHeroCore, {
        name: "ball-meshy-core",
        targetMaxDimension: BALL_RADIUS * 2.35,
        role: "primaryCharacter",
        castShadow: true,
        receiveShadow: true
      }).position(0, -BALL_RADIUS * 1.15, 0)
    ]).runtime({ id: "ball-glass" })
  );
  builder.add(buildHeroGyroCollarNode(BALL_RADIUS));
  add("ball-reticle", reticleRingMesh(), fluxRingSpec(LINEAR.red, NORTH_EDGE, 0.72, 2.5), false, false);
  add("ball-shadow", shadowMesh(), shadowSpec(), false, false);
  add("shield", orbMesh(), shieldSpec, false, false);
  add("shockwave", fluxWaveMesh(), fluxRingSpec(LINEAR.red, NORTH_EDGE, LOOK.shockwave.alpha, 4.0), false, false);
  // Aura3D 6.4.2 magnetic containment force-field shell & polarity-flip refractive shockwave ring.
  const containmentField = material.forceField({
    pattern: "plasma",
    color: LOOK.red,
    opacity: 0.44,
    fresnelPower: 2.5,
    patternScale: 14,
    depthIntersect: false,
    rippleSpeed: 6.8,
    rippleDuration: 0.55
  });
  builder.add(
    primitives.sphere({
      name: "po-containment-shell",
      size: BALL_RADIUS * 2.55,
      material: containmentField,
      castShadow: false,
      receiveShadow: false
    })
      .position(0, BALL_RADIUS, 0)
      .runtime({ id: "po-containment-shell" })
  );
  builder.add(
    primitives.sphere({
      name: "po-hero-bubble",
      size: BALL_RADIUS * 2.95,
      params: { widthSegments: 24, heightSegments: 16 },
      material: material.soapBubble({
        filmThicknessNm: [320, 820],
        swirlSpeed: 1.75,
        filmIor: 1.4,
        baseOpacity: 0.28
      }),
      castShadow: false,
      receiveShadow: false
    })
      .position(0, BALL_RADIUS, 0)
      .runtime({ id: "po-hero-bubble" })
  );
  const flipShockwave = effects.shockwave({
    name: "po-flip-shockwave",
    origin: [0, -500, 0],
    maxRadius: 5.6,
    distortion: 0.42,
    duration: 0.46,
    ringWidth: 0.15,
    chromaticSplit: 0.26,
    tint: LOOK.red
  });
  flipShockwave.update(1.0);
  const poShockJson = flipShockwave.toJSON();
  const poShockMat = poShockJson.material?.kind === "custom" && poShockJson.material.custom
    ? (() => {
        const swU = flipShockwave.shockwave.getUniforms();
        return {
          ...poShockJson.material,
          custom: {
            ...poShockJson.material.custom,
            uniforms: {
              ...poShockJson.material.custom.uniforms,
              u_shockOrigin: { type: "vec3" as const, value: [...(swU.u_shockOrigin!.value as readonly number[])] },
              u_shockParams: { type: "vec4" as const, value: [...(swU.u_shockParams!.value as readonly number[])] }
            }
          }
        };
      })()
    : poShockJson.material;
  builder.add({ ...poShockJson, material: poShockMat, frustumCulled: false, runtime: { id: "po-flip-shockwave" } });

  /*
   * Road-frame batches (deck halves, rails, dashes) sit at local z = -segment * SEG_LEN under a node moved to +distance,
   * so local z grows without bound: the fixed corridor box (local z >= -420) culled the whole deck after ~420 m
   * (real-GPU full-run QA). They use ROAD_FRAME_BOUNDS (= OPEN_BOUNDS); entity batches below stay corridor-tight.
   */
  /* Scrolling road & entity batches with tight CORRIDOR_BOUNDS; road receives shadows without inflating shadow cascades */
  const deckWarm = new Batch(translateMesh(deckHalfMesh(), -DECK_WIDTH / 4, 0, 0), CONFIG.POOL_SEGMENTS, LINEAR.deckWarm, ROAD_FRAME_BOUNDS);
  const deckCool = new Batch(translateMesh(deckHalfMesh(), DECK_WIDTH / 4, 0, 0), CONFIG.POOL_SEGMENTS, LINEAR.deckCoolDim, ROAD_FRAME_BOUNDS);
  const rails = new Batch(arenaBezelRailMesh(SEG_LEN), CONFIG.POOL_SEGMENTS * 2, LINEAR.railWarm, ROAD_FRAME_BOUNDS);
  const dashes = new Batch(dashMesh(), 60, null, ROAD_FRAME_BOUNDS);
  addBatch("deck-warm", deckWarm, deckSpec(), false, true);
  addBatch("deck-cool", deckCool, deckSpec(), false, true);
  addBatch("rails", rails, toonSpec([1, 1, 1], undefined, [0, 0, 0], true), false, true);
  addMaterialBatch("dashes", dashes, material.ceramicTile({ color: LOOK.dash, roughness: 0.22, clearcoat: 0.65, envMapIntensity: 1.15 }), false, false);

  const orbs = new Batch(dipoleCollectorOrbMesh(ORB_RADIUS), CONFIG.POOL_ORBS, LINEAR.red, CORRIDOR_BOUNDS);
  addBatch("orbs", orbs, plasmaOrbSpec({ withTone: true, iridescence: 1 }), true, false);
  // Dual-coded incoming orb silhouettes: Red (+) spiked corona + top `+`, Blue (−) equatorial orbital halo + top `−`,
  // plus grounded contact-shadow discs (`y = 0.025`) beneath every incoming orb for figure-ground pop.
  const orbsPlus = new Batch(orbPlusCoronaMesh(ORB_RADIUS), CONFIG.POOL_ORBS, NORTH_EDGE, CORRIDOR_BOUNDS);
  addBatch("orbs-plus", orbsPlus, flatSpec([1, 1, 1], 0.96, true), false, false);
  const orbsMinus = new Batch(orbMinusHaloMesh(ORB_RADIUS), CONFIG.POOL_ORBS, SOUTH_EDGE, CORRIDOR_BOUNDS);
  addBatch("orbs-minus", orbsMinus, flatSpec([1, 1, 1], 0.96, true), false, false);
  const orbShadows = new Batch(shadowMesh(), CONFIG.POOL_ORBS, [1, 1, 1], CORRIDOR_BOUNDS);
  addBatch("orb-shadows", orbShadows, shadowSpec(), false, false);
  const powerups = new Batch(crownPrismGemMesh(GEM_RADIUS), CONFIG.POOL_POWERUPS, null, CORRIDOR_BOUNDS);
  addMaterialBatch("powerups", powerups, material.opal({ scale: 5.5, flash: 1.05, seed: 3, body: "#e8f4ff" }), true, false);
  const particles = new Batch(particleMesh(), CONFIG.POOL_PARTICLES, [1, 1, 1], CORRIDOR_BOUNDS);
  addBatch("particles", particles, toonSpec([1, 1, 1], undefined, [0, 0, 0], true), false, false);
  const breaksTier = detectSplashTier(false);
  builder.add(breaksNode(breaksTier));
  const plasmaBursts = new Batch(PLASMA_FRAMES[0]!, PLASMA_POOL, [1, 1, 1], CORRIDOR_BOUNDS);
  addBatch("plasma-bursts", plasmaBursts, plasmaBurstSpec(PLASMA_ATLAS.texture, CYBER_LUT.texture), false, false);
  // 5.7.0 live-texture plasma flipbook emitter (`effects.flipbook({ texture: PLASMA_ATLAS.texture })`)
  builder.add(
    effects
      .flipbook({
        name: "plasma-flipbook",
        texture: PLASMA_ATLAS.texture,
        spriteColumns: PLASMA_ATLAS.columns,
        spriteRows: PLASMA_ATLAS.rows,
        frameRate: 30,
        size: 1.75,
        intensity: 1.35,
        color: "#ffd6b0",
        blend: "additive",
        loop: true,
        position: [0, -60, 0]
      })
      .runtime({ id: "plasma-flipbook" })
  );
  // 6.3.0: procedural GPU elemental spell polarity-flip discharge pulses around the hero orb.
  builder.add(
    effects
      .spell("energy-ring", {
        name: "flip-spell-ring",
        color: LOOK.red,
        coreColor: "#fff4d8",
        scale: 1.15,
        intensity: 1.35,
        position: [0, -60, 0]
      })
      .runtime({ id: "flip-spell-ring" })
  );
  builder.add(
    effects
      .spell("lightning-arc", {
        name: "flip-spell-arc",
        color: LOOK.blue,
        coreColor: "#e6faff",
        scale: 0.95,
        intensity: 1.4,
        position: [0, -60, 0]
      })
      .runtime({ id: "flip-spell-arc" })
  );
  const streams = new Batch(fluxArcMesh(), LOOK.magnet.streams, [1, 1, 1], CORRIDOR_BOUNDS);
  addBatch("streams", streams, fluxArcSpec(), false, false);

  const plus = heroPolarityEmblemMesh("plus");
  const minus = heroPolarityEmblemMesh("minus");
  const ballSymbol = new Batch(plus, 1, [1, 1, 1], CORRIDOR_BOUNDS);
  addBatch("ball-symbol", ballSymbol, flatSpec([1, 1, 1], 0.95, true), false, false);

  const batchEntries: readonly { readonly id: string; readonly batch: Batch; readonly tonesOnly: boolean }[] = [
    { id: "deck-warm", batch: deckWarm, tonesOnly: true },
    { id: "deck-cool", batch: deckCool, tonesOnly: true },
    { id: "rails", batch: rails, tonesOnly: true },
    { id: "dashes", batch: dashes, tonesOnly: true },
    { id: "orbs", batch: orbs, tonesOnly: true },
    { id: "orbs-plus", batch: orbsPlus, tonesOnly: true },
    { id: "orbs-minus", batch: orbsMinus, tonesOnly: true },
    { id: "orb-shadows", batch: orbShadows, tonesOnly: false },
    { id: "powerups", batch: powerups, tonesOnly: true },
    { id: "particles", batch: particles, tonesOnly: true },
    { id: "plasma-bursts", batch: plasmaBursts, tonesOnly: false },
    { id: "streams", batch: streams, tonesOnly: false },
    { id: "ball-symbol", batch: ballSymbol, tonesOnly: false }
  ];

  return {
    scene: builder,
    bind(app: AuraApp): WorldRuntime {
      /* 6.0 uplift: the cyber grade follows the polarity: warm magenta-red pole (mix 0) to cold teal-blue pole (mix 1). */
      let gradeMix = -1;
      let gradeLive = true;
      const syncPolarityGrade = (m: number): void => {
        if (!gradeLive || Math.abs(m - gradeMix) < 0.02) return;
        gradeMix = m;
        try {
          app.post?.setEffect("colorGrade", { temperature: 0.06 - 0.2 * m, tint: 0.08 - 0.06 * m });
        } catch { gradeLive = false; /* no runtime grade on this chain */ }
      };
      const handles = new Map<string, NodeHandle>();
      const node = (id: string): NodeHandle => {
        let h = handles.get(id);
        if (!h) handles.set(id, (h = app.nodes.require(id)));
        return h;
      };
      const maybeController = app.camera;
      if (!maybeController) throw new Error("polarity-orbs: the app exposes no camera controller");
      const controller = maybeController;

      node("shield").setVisible(false);
      node("shockwave").setVisible(false);
      node("ball-symbol").setVisible(false);
      node("po-arena-banner");
      node("po-hero-bubble");
      for (let i = 0; i < ORB_BUBBLE_SLOTS; i++) node(`po-orb-bubble-${i}`).setVisible(false);
      let lastPoBannerText = polarityGpuBanner.layout.content;
      const flipSpellRing = app.nodes.get?.("flip-spell-ring");
      const flipSpellArc = app.nodes.get?.("flip-spell-arc");
      flipSpellRing?.setVisible(false);
      flipSpellArc?.setVisible(false);

      interface Seg {
        i: number;
      }
      interface PlasmaBurst {
        active: boolean;
        x: number;
        y: number;
        z: number;
        age: number;
        maxAge: number;
        size: number;
        rgb: Rgb;
      }

      const segPool = new Map<number, Seg>();
      const segSlots = new Slots<Seg>(CONFIG.POOL_SEGMENTS);
      const dashSlots = new Slots<Seg>(60);
      const live: Seg[] = [];
      const liveDashes: Seg[] = [];
      const staleSegKeys: number[] = [];
      const orbToneKey: string[] = Array.from({ length: CONFIG.POOL_ORBS }, () => "");
      const powerupToneKey: string[] = Array.from({ length: CONFIG.POOL_POWERUPS }, () => "");
      const particleToneKey: string[] = Array.from({ length: CONFIG.POOL_PARTICLES }, () => "");
      const bursts: PlasmaBurst[] = Array.from({ length: PLASMA_POOL }, () => ({
        active: false,
        x: 0,
        y: 0,
        z: 0,
        age: 0,
        maxAge: 0.4,
        size: 1,
        rgb: LINEAR.red
      }));
      let nextBurst = 0;
      let poShockActive = false;

      const spawnBurst = (x: number, y: number, z: number, size: number, maxAge: number, rgb: Rgb): void => {
        const slot = bursts[nextBurst % PLASMA_POOL]!;
        nextBurst = (nextBurst + 1) % PLASMA_POOL;
        slot.active = true;
        slot.x = x;
        slot.y = y;
        slot.z = z;
        slot.age = 0;
        slot.maxAge = maxAge;
        slot.size = size;
        slot.rgb = rgb;
        flipbookLeft = Math.max(flipbookLeft, maxAge);
        flipbookAt = [x, y, z];
        flipbookScale = size * 0.9;
      };
      let flipbookLeft = 0;
      let flipbookAt: [number, number, number] = [0, -60, 0];
      let flipbookScale = 1.5;

      const toneCache = new Map<number, Rgb>();
      const linearOfColor = (hex: number): Rgb => {
        let rgb = toneCache.get(hex);
        if (!rgb) {
          rgb = hexToLinear(`#${hex.toString(16).padStart(6, "0")}`);
          toneCache.set(hex, rgb);
        }
        return rgb;
      };

      let mix = 0;
      let appliedMix = -1;
      let lastTick = 0;
      let lastFlips = 0;
      let lastCollected = 0;
      let lastLives: number = CONFIG.MAX_LIVES;
      let lastShield = false;
      let calm = false;
      const breaks = new OrbBreaks(breaksTier, () => app.nodes.get?.(BREAKS_NODE), () => calm);
      let lastPylonPulse = -1;
      let lastCollectBurst = -Infinity;
      let ringT = Infinity;
      let spellT = Infinity;
      let spellPolarity = 1;
      let ringRgb: Rgb = LINEAR.red;
      let ringEdge: Rgb = NORTH_EDGE;
      let flipT = Infinity;
      let flipStartAngle = 0;
      let flipTargetAngle = 0;
      let flipAngle = 0;
      let snapArcTimer = 0;
      let shieldPulse = 0;
      let streamCount = 0;
      let ballModeKey = "";
      let lightKey = "";
      let reticleKey = "";

      function applyRoadTones(live: readonly Seg[], boost = 1): void {
        const warmBase = mixRgb(LINEAR.deckWarm, LINEAR.deckWarmDim, mix);
        const coolBase = mixRgb(LINEAR.deckCoolDim, LINEAR.deckCool, mix);
        const warmScale = mix < 0.5 ? boost : 1;
        const coolScale = mix >= 0.5 ? boost : 1;
        const warmTone: Rgb = [warmBase[0] * warmScale, warmBase[1] * warmScale, warmBase[2] * warmScale];
        const coolTone: Rgb = [coolBase[0] * coolScale, coolBase[1] * coolScale, coolBase[2] * coolScale];
        const railL = mixRgb(LINEAR.railWarm, LINEAR.railCool, mix);
        const railR = mixRgb(LINEAR.railCool, LINEAR.railWarm, mix);
        for (const s of live) {
          const slot = segSlots.use(s).slot;
          if (slot < 0) continue;
          deckWarm.setTone(slot, warmTone);
          deckCool.setTone(slot, coolTone);
          rails.setTone(slot * 2, railL);
          rails.setTone(slot * 2 + 1, railR);
        }
      }

      function update(simNow: PolarityOrbsSim, _aspect: number, view: WorldView = {}): void {
        const o = simNow.o;
        const shown = view.shown;
        const reducedMotion = view.reducedMotion ?? false;
        const elapsed = o.tick / 60;
        const rawDt = (o.tick - lastTick) / 60;
        const dt = rawDt < 0 ? 0 : Math.min(0.1, rawDt);
        if (rawDt < 0) {
          lastFlips = o.flips;
          lastCollected = o.orbsCollected;
          lastLives = o.lives;
          lastShield = o.shieldActive;
          lastPylonPulse = -1;
          lastCollectBurst = -Infinity;
          flipTargetAngle = o.polarity === 1 ? 0 : Math.PI;
          flipStartAngle = flipTargetAngle;
          flipAngle = flipTargetAngle;
          flipT = Infinity;
          ringT = Infinity;
          spellT = Infinity;
          for (const b of bursts) b.active = false;
          breaks.reset();
        }
        lastTick = o.tick;
        calm = reducedMotion;
        breaks.update(simNow, dt, o.distance);

        /* Dual-tone world blend: sky + deck dominance shifts smoothly while hero orb flips crisp 180° gyroscope */
        const target = o.polarity === 1 ? 0 : 1;
        mix += (target - mix) * Math.min(1, 6.5 * Math.max(dt, 1 / 60));
        node("sky").setUniform?.("uMix", mix);
        node("sky").setUniform?.("uDrift", elapsed);
        const clouds = node("cloud-sea");
        clouds.setUniform?.("uMix", mix);
        clouds.setUniform?.("uScroll", o.distance);
        clouds.setUniform?.("uDrift", elapsed);
        clouds.setPosition(0, CLOUD_SEA_Y, -250);
        node("deck-warm").setUniform?.("uMix", mix);
        node("deck-warm").setUniform?.("uDrift", elapsed);
        node("deck-cool").setUniform?.("uMix", mix);
        node("deck-cool").setUniform?.("uDrift", elapsed);
        for (const layer of LAYERS) {
          const h = node(layer.id);
          h.setUniform?.("uScroll", layerScroll(layer, o.distance));
          if (!layer.glow) h.setUniform?.("uMix", mix);
        }
        updateBackdrop(node, o.distance, elapsed, mix, reducedMotion);
        syncPolarityGrade(mix);

        /* Road in scrolling frame (zero per-frame array/spread allocations) */
        const distance = o.distance;
        const iMin = Math.floor((distance - 14) / SEG_LEN);
        const iMax = Math.floor((distance + CONFIG.SPAWN_AHEAD + 20) / SEG_LEN);
        live.length = 0;
        liveDashes.length = 0;
        for (let i = iMin; i <= iMax; i++) {
          let seg = segPool.get(i);
          if (!seg) {
            seg = { i };
            segPool.set(i, seg);
          }
          live.push(seg);
          // One dash every 16 m: at 8 m the pale dashes passed the camera more than 3 times a second (WCAG 2.3.1).
          if (((i % 8) + 8) % 8 === 0) liveDashes.push(seg);
        }
        staleSegKeys.length = 0;
        for (const key of segPool.keys()) {
          if (key < iMin || key > iMax) staleSegKeys.push(key);
        }
        for (let k = 0; k < staleSegKeys.length; k++) segPool.delete(staleSegKeys[k]!);
        segSlots.retain(live, (slot) => {
          deckWarm.collapse(slot);
          deckCool.collapse(slot);
          rails.collapse(slot * 2);
          rails.collapse(slot * 2 + 1);
        });
        dashSlots.retain(liveDashes, (slot) => dashes.collapse(slot));
        let hasFreshSeg = false;
        for (const s of live) {
          const { slot, fresh } = segSlots.use(s);
          if (slot < 0) continue;
          if (fresh) {
            hasFreshSeg = true;
            const z = scrollFrameZ(-s.i * SEG_LEN, 0);
            deckWarm.place(slot, 0, -0.15, z, 0, 1, 1, 1);
            deckCool.place(slot, 0, -0.15, z, 0, 1, 1, 1);
            rails.place(slot * 2, -DECK_WIDTH / 2 - 0.15, 0.05, z, 0, 1, 1, 1);
            rails.place(slot * 2 + 1, DECK_WIDTH / 2 + 0.15, 0.05, z, 0, 1, 1, 1);
          }
        }
        for (const s of liveDashes) {
          const { slot, fresh } = dashSlots.use(s);
          if (slot >= 0 && fresh) dashes.place(slot, 0, 0.01, scrollFrameZ(-s.i * SEG_LEN, 0), 0, 1, 1, 1);
        }
        const snappedEndpoint = Math.abs(target - mix) < 0.002 && Math.abs(appliedMix - target) > 0.002;
        if (hasFreshSeg || Math.abs(mix - appliedMix) > 0.032 || snappedEndpoint) {
          applyRoadTones(live);
          appliedMix = mix;
        }
        node("deck-warm").setPosition(0, 0, distance);
        node("deck-cool").setPosition(0, 0, distance);
        node("rails").setPosition(0, 0, distance);
        node("dashes").setPosition(0, 0, distance);

        /* Hero ball: crisp 180° gyroscopic shell flip + 0.18 m magnetic micro-hop + glass shell + brushed collar */
        const p = shown?.player ?? {
          x: o.laneOffset,
          y: BALL_RADIUS * o.ballScale,
          z: 0,
          rotX: -distance / BALL_RADIUS,
          scale: o.ballScale
        };
        if (o.flips !== lastFlips) {
          lastFlips = o.flips;
          ringT = 0;
          spellT = 0;
          spellPolarity = o.polarity;
          flipT = 0;
          flipStartAngle = flipAngle;
          flipTargetAngle = o.polarity === 1 ? 0 : Math.PI;
          if (Math.abs(flipTargetAngle - flipStartAngle) < 0.2) {
            flipStartAngle = o.polarity === 1 ? Math.PI : 0;
          }
          ringRgb = o.polarity === 1 ? LINEAR.red : LINEAR.blue;
          ringEdge = o.polarity === 1 ? NORTH_EDGE : SOUTH_EDGE;
          snapArcTimer = 0.28;
          shieldPulse = 1.0;
          node("shockwave").setUniform?.("baseColor", [...ringRgb]);
          node("shockwave").setUniform?.("edgeColor", [...ringEdge]);
          if (!reducedMotion) {
            spawnBurst(p.x, p.y + 0.12, p.z, 1.85 * p.scale, 0.34, ringRgb);
            containmentField.hit([p.x, p.y, p.z], 1.6);
            flipShockwave.trigger([p.x, 0.16, p.z]);
            poShockActive = true;
            const swNode = app.nodes.get("po-flip-shockwave");
            const sw = flipShockwave.shockwave;
            swNode?.setPosition(p.x, 0.16, p.z);
            swNode?.setUniform?.("u_shockTint", [ringRgb[0], ringRgb[1], ringRgb[2]]);
            swNode?.setUniform?.("u_shockOrigin", [p.x, 0.16, p.z]);
            swNode?.setUniform?.("u_shockParams", [Math.max(0.15, sw.getCurrentRadius()), sw.getProgress(), sw.getCurrentDistortion(), sw.ringWidth]);
          }
        }
        snapArcTimer = Math.max(0, snapArcTimer - dt);
        shieldPulse = Math.max(0, shieldPulse - dt * 2.8);
        flipT += dt;
        const flipDur = 0.18;
        let hopY = 0;
        if (flipT < flipDur && !reducedMotion) {
          const u = flipT / flipDur;
          const ease = 1 - Math.pow(1 - u, 3);
          flipAngle = flipStartAngle + (flipTargetAngle - flipStartAngle) * ease;
          hopY = 0.18 * Math.sin(Math.PI * u);
        } else {
          flipAngle = o.polarity === 1 ? 0 : Math.PI;
        }

        const ballY = p.y + hopY;
        const alive = o.phase !== "gameOver";
        const tau = Math.PI * 2;
        const ballSpinY = (-p.rotX * 0.08) % tau;
        const gimbalSpinY = (-elapsed * 1.35) % tau;
        const collarSpinY = (elapsed * 0.95) % tau;
        const ball = node("ball");
        // In @aura3d/engine "ZYX" Euler order (R = Rz * Ry * Rx), rx = 0 + axial Ry(spin) + Rz(-flipAngle)
        // spins cleanly around the polar symmetry axis without gimbal lock and tilts local +Y to
        // [sin(flipAngle), cos(flipAngle), 0] in exact lockstep with PLASMA_ORB_FRAGMENT's uFlipAngle.
        ball.setPosition(p.x, ballY, p.z).setRotation(0, ballSpinY, -flipAngle).setScale(p.scale).setVisible(alive);
        ball.setUniform?.("uFlipAngle", flipAngle);

        const nextBallMode = o.rainbowTimer > 0 ? "rainbow" : "split";
        if (nextBallMode !== ballModeKey) {
          if (nextBallMode === "rainbow") {
            ball.setUniform?.("baseColor", [...LINEAR.gold]);
            ball.setUniform?.("uSplitPole", 0);
          } else {
            ball.setUniform?.("baseColor", [...LINEAR.red]);
            ball.setUniform?.("poleSouthColor", [...LINEAR.blue]);
            ball.setUniform?.("uSplitPole", 1);
          }
          ballModeKey = nextBallMode;
        }

        node("ball-glass")
          .setVisible(alive)
          .setPosition(p.x, ballY, p.z)
          .setRotation(0, gimbalSpinY, -flipAngle * 0.5)
          .setScale(p.scale);
        node("ball-collar")
          .setVisible(alive)
          .setPosition(p.x, ballY, p.z)
          .setRotation(0, collarSpinY, -flipAngle)
          .setScale(p.scale);

        // Aura3D 6.4.2 magnetic containment shell, iridescent soap-bubble outer aura & polarity-flip shockwave update.
        const heroBubble = app.nodes.get("po-hero-bubble");
        if (heroBubble) {
          heroBubble
            .setVisible(alive)
            .setPosition(p.x, ballY, p.z)
            .setRotation(0, (elapsed * 0.8) % tau, 0)
            .setScale(p.scale * (1 + 0.06 * shieldPulse));
        }
        const shellNode = app.nodes.get("po-containment-shell");
        if (shellNode) {
          shellNode.setVisible(alive).setPosition(p.x, ballY, p.z).setScale(p.scale * (1 + 0.08 * shieldPulse));
          const poleRgb = o.rainbowTimer > 0 ? LINEAR.gold : o.polarity === 1 ? LINEAR.red : LINEAR.blue;
          containmentField.update(Math.max(0, Math.min(0.1, dt)));
          const ffU = containmentField.effect.getUniforms();
          shellNode.setUniform?.("u_ffColor", [poleRgb[0], poleRgb[1], poleRgb[2]]);
          shellNode.setUniform?.("u_ffParams1", [...(ffU.u_ffParams1!.value as readonly number[])]);
          for (let hi = 0; hi < 4; hi += 1) {
            const ho = ffU[`u_hitOrigin${hi}`];
            const hp = ffU[`u_hitParam${hi}`];
            if (ho) shellNode.setUniform?.(`u_hitOrigin${hi}`, [...(ho.value as readonly number[])]);
            if (hp) shellNode.setUniform?.(`u_hitParam${hi}`, [...(hp.value as readonly number[])]);
          }
        }
        if (poShockActive) {
          const progress = flipShockwave.update(Math.max(0, Math.min(0.1, dt)));
          const sw = flipShockwave.shockwave;
          const swNode = app.nodes.get("po-flip-shockwave");
          swNode?.setUniform?.("u_shockOrigin", [sw.origin[0], sw.origin[1], sw.origin[2]]);
          swNode?.setUniform?.("u_shockParams", [sw.getCurrentRadius(), progress, sw.getCurrentDistortion(), sw.ringWidth]);
          if (progress >= 1) poShockActive = false;
        }

        /* Dynamic under-ball polarity light (snaps cleanly to crimson +, cyan −, or gold rainbow) */
        const pLight = node("polarity-light");
        pLight.setVisible(alive).setPosition(p.x, ballY + 0.65, p.z - 0.15);
        const targetLightColor = o.rainbowTimer > 0 ? LOOK.gold : o.polarity === 1 ? LOOK.red : LOOK.blue;
        if (targetLightColor !== lightKey) {
          pLight.setLight?.({ color: targetLightColor, intensity: o.rainbowTimer > 0 ? 2.6 : 2.3 });
          lightKey = targetLightColor;
        }

        /* Grounded live magnetic polarity reticle ring at y = 0.03 */
        const reticle = node("ball-reticle");
        const reticleRgb = o.rainbowTimer > 0 ? LINEAR.gold : o.polarity === 1 ? LINEAR.red : LINEAR.blue;
        const reticleEdge = o.rainbowTimer > 0 ? ([1, 0.96, 0.72] as Rgb) : o.polarity === 1 ? NORTH_EDGE : SOUTH_EDGE;
        reticle
          .setVisible(alive)
          .setPosition(p.x, 0.03, p.z)
          .setScale([p.scale * 1.12, 1, p.scale * 1.12]);
        reticle.setUniform?.("uSpin", elapsed * (o.polarity === 1 ? 0.35 : -0.35));
        if (targetLightColor !== reticleKey) {
          reticle.setUniform?.("baseColor", [...reticleRgb]);
          reticle.setUniform?.("edgeColor", [...reticleEdge]);
          reticleKey = targetLightColor;
        }

        const shadow = node("ball-shadow");
        shadow.setVisible(alive).setPosition(p.x, 0.018, p.z).setScale(p.scale * (0.68 - 0.12 * hopY));

        const shield = node("shield");
        shield.setVisible(o.shieldActive && alive);
        if (o.shieldActive) {
          shield.setPosition(p.x, ballY, p.z).setScale(BALL_RADIUS * 2.65 * o.ballScale * (1 + 0.045 * Math.sin(8 * elapsed)));
          shield.setUniform?.("uImpactPulse", reducedMotion ? 0 : shieldPulse);
          const shieldEdge = o.rainbowTimer > 0 ? LINEAR.gold : o.polarity === 1 ? NORTH_EDGE : SOUTH_EDGE;
          shield.setUniform?.("edgeColor", [...mixRgb([0.75, 1.0, 0.96], shieldEdge, 0.38 + 0.42 * shieldPulse)]);
        }

        /* Live +/- polarity badge above hero orb */
        const wantSymbol = view.symbols !== false && alive;
        node("ball-symbol").setVisible(wantSymbol);
        if (wantSymbol) {
          const kind = o.polarity === 1 ? "plus" : "minus";
          ballSymbol.place(0, p.x, ballY + 0.86 * p.scale, p.z, 0, 1, 1, 1, kind === "plus" ? plus : minus);
          ballSymbol.setTone(0, reticleRgb);
        }

        /* Dual-coded incoming orbs: Red (+) spiked equatorial corona + `+` cap, Blue (−) horizontal orbital halo + `−` cap,
         * plus dark contact-shadow discs (`y = 0.025`) beneath every orb for crisp figure-ground separation over glowing dipole lines. */
        const rainbowOn = o.rainbowTimer > 0;
        let orbBubbleUsed = 0;
        for (let i = 0; i < simNow.orbs.length; i++) {
          const orb = simNow.orbs[i];
          if (!orb || !orb.active) {
            orbs.collapse(i);
            orbsPlus.collapse(i);
            orbsMinus.collapse(i);
            orbShadows.collapse(i);
            orbToneKey[i] = "";
            continue;
          }
          const passed = passedScale(orb.z), pulse = (1 + 0.05 * Math.sin(elapsed * 4 + i)) * passed;
          const spin = elapsed * 1.5 + i;
          orbs.place(i, orb.x, 0.9, orb.z, spin, pulse, pulse, pulse);
          orbShadows.place(i, orb.x, 0.025, orb.z, 0, 0.88 * passed, 1, 0.88 * passed);
          if (orbBubbleUsed < ORB_BUBBLE_SLOTS && orb.z < 1.5 && orb.z > -38) {
            node(`po-orb-bubble-${orbBubbleUsed}`)
              .setVisible(true)
              .setPosition(orb.x, 0.9, orb.z)
              .setRotation(0, spin * 0.6, 0)
              .setScale(pulse);
            orbBubbleUsed++;
          }
          if (orb.polarity === 1) {
            orbsPlus.place(i, orb.x, 0.9, orb.z, spin * 0.7, pulse, pulse, pulse);
            orbsMinus.collapse(i);
          } else {
            orbsMinus.place(i, orb.x, 0.9, orb.z, -spin * 0.5, pulse, pulse, pulse);
            orbsPlus.collapse(i);
          }
          const toneKey = rainbowOn ? `gold:${orb.polarity}` : orb.polarity === 1 ? "red" : "blue";
          if (toneKey !== orbToneKey[i]) {
            const coreRgb = rainbowOn ? LINEAR.gold : orb.polarity === 1 ? LINEAR.red : LINEAR.blue;
            orbs.setTone(i, coreRgb);
            if (orb.polarity === 1) orbsPlus.setTone(i, rainbowOn ? LINEAR.gold : NORTH_EDGE);
            else orbsMinus.setTone(i, rainbowOn ? LINEAR.gold : SOUTH_EDGE);
            orbToneKey[i] = toneKey;
          }
        }
        for (let b = orbBubbleUsed; b < ORB_BUBBLE_SLOTS; b++) {
          node(`po-orb-bubble-${b}`).setVisible(false);
        }

        const nextPoBannerText = `POLE ${o.polarity === 1 ? "+" : "-"}  X${o.mult}  ${Math.floor(o.score)}`;
        if (nextPoBannerText !== lastPoBannerText) {
          lastPoBannerText = nextPoBannerText;
          polarityGpuBanner.reshape(nextPoBannerText);
          (node("po-arena-banner") as NodeHandle & { setText?(value: string): void }).setText?.(nextPoBannerText);
        }

        /* Power-up gems */
        for (let i = 0; i < simNow.powerups.length; i++) {
          const pu = simNow.powerups[i];
          if (!pu || !pu.active) {
            powerups.collapse(i);
            powerupToneKey[i] = "";
            continue;
          }
          const passed = passedScale(pu.z);
          powerups.place(i, pu.x, 1 + 0.12 * Math.sin(elapsed * 3 + i), pu.z, elapsed * 2 + i, passed, passed, passed);
          if (pu.kind !== powerupToneKey[i]) {
            powerups.setTone(i, POWERUP_TONES[pu.kind]);
            powerupToneKey[i] = pu.kind;
          }
        }

        /* Sim-driven particles */
        for (let i = 0; i < simNow.particles.length; i++) {
          const pt = simNow.particles[i];
          if (!pt || !pt.active) {
            particles.collapse(i);
            particleToneKey[i] = "";
            continue;
          }
          const k = Math.max(0.15, pt.life / pt.maxLife);
          particles.place(i, pt.x, pt.y, pt.z, 0, k, k, k);
          const colorKey = String(pt.color);
          if (colorKey !== particleToneKey[i]) {
            particles.setTone(i, linearOfColor(pt.color));
            particleToneKey[i] = colorKey;
          }
        }

        /* Trigger `createFlipbookAtlas("plasma")` polarity-discharge bursts on absorption, shield block, wrong hit & trackside coils */
        if (o.orbsCollected > lastCollected) {
          if (elapsed - lastCollectBurst >= COLLECT_BURST_SECONDS) {
            lastCollectBurst = elapsed;
            snapArcTimer = Math.max(snapArcTimer, 0.24);
            shieldPulse = Math.max(shieldPulse, 0.5);
          }
          if (!reducedMotion && lastCollectBurst === elapsed) {
            const burstTone = o.rainbowTimer > 0 ? LINEAR.gold : o.polarity === 1 ? LINEAR.red : LINEAR.blue;
            spawnBurst(p.x, ballY + 0.15, p.z - 0.55, 1.55 + Math.min(0.8, o.mult * 0.12), 0.36, burstTone);
          }
          lastCollected = o.orbsCollected;
        }
        if (o.lives < lastLives) {
          if (!reducedMotion) spawnBurst(p.x, ballY + 0.2, p.z, 2.75, 0.48, [1.0, 0.28, 0.22]);
          lastLives = o.lives;
        } else if (o.lives > lastLives) {
          lastLives = o.lives;
        }
        if (lastShield && !o.shieldActive && o.phase === "playing") {
          if (!reducedMotion) spawnBurst(p.x, ballY + 0.2, p.z, 2.5, 0.44, LINEAR.mint);
        }
        lastShield = o.shieldActive;

        const pylonPulse = Math.floor(elapsed * PYLON_BURST_HZ);
        if (!reducedMotion && o.phase === "playing" && pylonPulse !== lastPylonPulse) {
          lastPylonPulse = pylonPulse;
          const side = pylonPulse % 2 === 0 ? -1 : 1;
          spawnBurst(side * 7.6, 2.1, -18 - ((pylonPulse * 13) % 28), 2.1, 0.42, side < 0 ? LINEAR.red : LINEAR.blue);
        }

        for (let i = 0; i < PLASMA_POOL; i++) {
          const b = bursts[i]!;
          if (!b.active) {
            plasmaBursts.collapse(i);
            continue;
          }
          b.age += Math.max(dt, 1 / 120);
          if (b.age >= b.maxAge) {
            b.active = false;
            plasmaBursts.collapse(i);
            continue;
          }
          const tNorm = b.age / b.maxAge;
          const frameIdx = Math.min(PLASMA_FRAMES.length - 1, Math.floor(tNorm * PLASMA_FRAMES.length));
          const scale = b.size * (0.65 + 0.75 * Math.pow(tNorm, 0.55));
          plasmaBursts.place(i, b.x, b.y, b.z, 0, scale, scale, scale, PLASMA_FRAMES[frameIdx]);
          plasmaBursts.setTone(i, b.rgb);
        }
        const fbNode = app.nodes.get?.("plasma-flipbook");
        if (fbNode) {
          if (flipbookLeft > 0 && !reducedMotion) {
            flipbookLeft = Math.max(0, flipbookLeft - Math.max(dt, 1 / 120));
            fbNode.setVisible(true);
            fbNode.setPosition(flipbookAt[0], flipbookAt[1], flipbookAt[2]);
            fbNode.setScale(flipbookScale);
          } else {
            flipbookLeft = 0;
            fbNode.setVisible(false);
            fbNode.setPosition(0, -60, 0);
          }
        }

        /* Feathered radial Fresnel flip shockwave ring + +15% dominant road polarity boost during shockwave */
        ringT += dt;
        const ring = node("shockwave");
        if (ringT < LOOK.shockwave.seconds && !reducedMotion) {
          const k = ringT / LOOK.shockwave.seconds;
          const ease = 1 - Math.pow(1 - k, 2.2);
          const radius = 0.65 + (LOOK.shockwave.maxRadius - 0.65) * ease;
          ring.setVisible(true).setPosition(p.x, 0.08, p.z).setScale([radius, 1, radius]);
          ring.setUniform?.("uAlpha", LOOK.shockwave.alpha * Math.pow(1 - k, 1.25));
          ring.setUniform?.("uSpin", elapsed * 0.5);
          applyRoadTones(live, 1 + 0.15 * (1 - k));
        } else {
          ring.setVisible(false);
        }

        /* 6.3.0: GPU elemental spell discharge pulse (`energy-ring` + `lightning-arc`) on polarity flip */
        spellT += dt;
        const spellDur = 0.36;
        if (spellT < spellDur && !reducedMotion && alive) {
          const u = spellT / spellDur;
          const ease = 1 - Math.pow(1 - u, 2.5);
          const ringScale = 0.72 + 1.45 * ease;
          const arcScale = 0.85 + 0.65 * Math.sin(Math.PI * u);
          flipSpellRing
            ?.setVisible(true)
            .setPosition(p.x, ballY, p.z)
            .setRotation(0, elapsed * 2.4 * spellPolarity, 0)
            .setScale([ringScale, 1, ringScale]);
          flipSpellArc
            ?.setVisible(true)
            .setPosition(p.x, ballY + 0.14, p.z)
            .setRotation(0.32 * spellPolarity, elapsed * 4.2, 0.25 * spellPolarity)
            .setScale([arcScale, arcScale, arcScale]);
        } else {
          flipSpellRing?.setVisible(false);
          flipSpellArc?.setVisible(false);
        }

        /* 6.4.2 Branching electric snap arcs: active during magnet pull AND during polarity flips / orb capture chains */
        let count = 0;
        const arcActive = o.magnetTimer > 0 || (snapArcTimer > 0 && !reducedMotion && alive);
        if (arcActive) {
          const arcCore = o.rainbowTimer > 0 ? LINEAR.gold : o.polarity === 1 ? LINEAR.red : LINEAR.blue;
          const arcEdge = o.rainbowTimer > 0 ? ([1, 0.96, 0.72] as Rgb) : o.polarity === 1 ? NORTH_EDGE : SOUTH_EDGE;
          node("streams").setUniform?.("coreColor", [...(o.magnetTimer > 0 ? mixRgb(LINEAR.purple, arcCore, 0.48) : arcCore)]);
          node("streams").setUniform?.("edgeColor", [...arcEdge]);
          node("streams").setUniform?.("uAlpha", o.magnetTimer > 0 ? LOOK.magnet.alpha : Math.min(0.95, 0.42 + snapArcTimer * 2.2));
          const maxRange = o.magnetTimer > 0 ? CONFIG.MAGNET_RADIUS : 9.2;
          for (const orb of simNow.orbs) {
            if (!orb.active || orb.z >= 0.4 || (orb.polarity !== o.polarity && o.rainbowTimer <= 0)) continue;
            const dx = p.x - orb.x, dz = p.z - orb.z;
            const len = Math.hypot(dx, dz);
            if (len > maxRange || len < 0.25 || count >= LOOK.magnet.streams) continue;
            const yaw = Math.atan2(dx, dz);
            streams.place(count, orb.x + dx / 2, 0.88, orb.z + dz / 2, yaw, 1, 1, len);
            count++;
          }
          // On a fresh polarity flip, snap twin lightning bolts sideways to the corridor energy rails if slots remain.
          if (snapArcTimer > 0.10 && count + 2 <= LOOK.magnet.streams) {
            const leftDx = p.x - (-DECK_WIDTH * 0.5);
            const rightDx = p.x - (DECK_WIDTH * 0.5);
            streams.place(count++, (-DECK_WIDTH * 0.5 + p.x) * 0.5, 0.56, p.z - 0.6, Math.atan2(leftDx, 0.6), 0.75, 0.75, Math.hypot(leftDx, 0.6));
            streams.place(count++, (DECK_WIDTH * 0.5 + p.x) * 0.5, 0.56, p.z - 0.6, Math.atan2(rightDx, 0.6), 0.75, 0.75, Math.hypot(rightDx, 0.6));
          }
        }
        for (let i = count; i < streamCount; i++) streams.collapse(i);
        streamCount = count;

        for (const entry of batchEntries) {
          entry.batch.flush(node(entry.id), entry.tonesOnly);
        }

        /* Chase camera + optional real-time impact shake / FOV kick */
        const c = view.camera ?? {
          x: 0.5 * o.laneOffset,
          y: 5.4,
          z: 9,
          lookX: o.laneOffset,
          lookY: 0.9,
          lookZ: -10
        };
        const sx = view.shakeOffset?.[0] ?? 0;
        const sy = view.shakeOffset?.[1] ?? 0;
        const roll = view.shakeRoll ?? 0;
        const fovDelta = view.fovDeltaDeg ?? 0;
        const up: [number, number, number] = roll !== 0 ? [Math.sin(roll), Math.cos(roll), 0] : [0, 1, 0];
        controller.setPose(
          {
            position: [c.x + sx, c.y + sy, c.z],
            target: [c.lookX + sx * 0.35, c.lookY + sy * 0.35, c.lookZ],
            up,
            fov: Math.min(82, Math.max(52, chaseFov(o.speed, reducedMotion) + fovDelta))
          },
          { cut: false }
        );
      }

      function warm(on: boolean): void {
        breaks.pieces.warm(on);
        if (on) {
          for (let i = 0; i < CONFIG.POOL_ORBS; i++) {
            orbs.place(i, (i % 3) * 2.3 - 2.3, 0.9, -40 - Math.floor(i / 3), 0, 1, 1, 1);
            orbs.setTone(i, i % 2 === 0 ? LINEAR.red : LINEAR.blue);
          }
          const kinds: PowerupKind[] = ["rainbow", "shield", "x2", "magnet"];
          for (let i = 0; i < CONFIG.POOL_POWERUPS; i++) {
            powerups.place(i, 0, 1, -50 - i, 0, 1, 1, 1);
            powerups.setTone(i, POWERUP_TONES[kinds[i % 4] as PowerupKind]);
          }
          for (let i = 0; i < 6; i++) {
            particles.place(i, 0, 1 + i * 0.2, -38, 0, 1, 1, 1);
            particles.setTone(i, LINEAR.gold);
          }
          plasmaBursts.place(0, 0, 1.4, -39, 0, 1.5, 1.5, 1.5, PLASMA_FRAMES[4]);
          plasmaBursts.setTone(0, LINEAR.red);
          streams.place(0, 0, 0.9, -36, 0, 1, 1, 2);
          ballSymbol.place(0, 0, 1.6, -34, 0, 1, 1, 1, plus);
          node("shockwave").setVisible(true).setPosition(0, 0.12, -35).setScale([2, 1, 2]);
          node("shield").setVisible(true).setPosition(0, 0.9, -37).setScale(1);
          node("ball-symbol").setVisible(true);
          flipSpellRing?.setVisible(true).setPosition(0, 0.8, -35).setScale([1, 1, 1]);
          flipSpellArc?.setVisible(true).setPosition(0, 1.0, -35).setScale([1, 1, 1]);
        } else {
          for (let i = 0; i < CONFIG.POOL_ORBS; i++) {
            orbs.collapse(i);
            orbToneKey[i] = "";
          }
          for (let i = 0; i < CONFIG.POOL_POWERUPS; i++) {
            powerups.collapse(i);
            powerupToneKey[i] = "";
          }
          for (let i = 0; i < CONFIG.POOL_PARTICLES; i++) {
            particles.collapse(i);
            particleToneKey[i] = "";
          }
          for (let i = 0; i < PLASMA_POOL; i++) {
            plasmaBursts.collapse(i);
            bursts[i]!.active = false;
          }
          for (let i = 0; i < LOOK.magnet.streams; i++) streams.collapse(i);
          streamCount = 0;
          ballSymbol.collapse(0);
          node("shockwave").setVisible(false);
          node("shield").setVisible(false);
          node("ball-symbol").setVisible(false);
          flipSpellRing?.setVisible(false);
          flipSpellArc?.setVisible(false);
        }
        for (const entry of batchEntries) {
          entry.batch.flush(node(entry.id), entry.tonesOnly);
        }
      }

      const runtime: WorldRuntime = {
        update,
        nodeCount: NODE_IDS.length,
        get uploadedVertices(): number {
          return batchEntries.reduce((sum, e) => sum + e.batch.uploadedVertices, 0);
        },
        warm
      };
      return runtime;
    }
  };
}
