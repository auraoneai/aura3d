import {
  audio, camera, effects, environments, game, geometry, group, lights, material, model, primitives, scene, shadows, surfaces, type AuraVec3
} from "@aura3d/engine";
import { assets } from "./aura-assets";
import { createAutomotiveCycloramaMaterial, createCarbonNeuralPbrMaterial, type CycloramaMoodUniforms } from "./shaders";

// Commercial automotive photo studio with a seamless floor-to-wall matte-graphite sweep,
// Heitz-style LTC strip softboxes tracing razor-sharp light lines across hood, roof & shoulder,
// deepened oxblood metallic clearcoat lacquer, smoked laminated glass, and jewel ruby prism tail-lamps.
export interface StudioLightSetup {
  readonly key: { readonly position: AuraVec3; readonly color: string; readonly intensity: number };
  readonly overhead: { readonly position: AuraVec3; readonly color: string; readonly intensity: number };
  readonly rim: { readonly position: AuraVec3; readonly color: string; readonly intensity: number };
  readonly side: { readonly position: AuraVec3; readonly color: string; readonly intensity: number };
  readonly bounce: { readonly skyColor: string; readonly groundColor: string; readonly intensity: number };
  readonly wash: { readonly color: string; readonly intensity: number };
  readonly kicker: { readonly color: string; readonly intensity: number };
  readonly ceilingStrip: { readonly color: string; readonly intensity: number };
  readonly cyclorama: CycloramaMoodUniforms;
}

export const lightSetups: Record<"daylight" | "tungsten" | "wet", StudioLightSetup> = {
  daylight: {
    key: { position: [2.2, 8.8, 1.8], color: "#f5f8ff", intensity: 0.96 },
    overhead: { position: [0.45, 3.55, 0.15], color: "#f6f9ff", intensity: 2.15 },
    rim: { position: [-3.25, 2.70, -3.15], color: "#d4e6ff", intensity: 1.55 },
    side: { position: [4.25, 1.88, 0.45], color: "#eff4fc", intensity: 1.85 },
    bounce: { skyColor: "#cad8ec", groundColor: "#32262c", intensity: 0.56 },
    wash: { color: "#7d96ba", intensity: 0.36 },
    kicker: { color: "#eef3fa", intensity: 2.45 },
    ceilingStrip: { color: "#eef4ff", intensity: 1.42 },
    cyclorama: {
      backdropTop: [0.0026, 0.0034, 0.0052],
      backdropHorizon: [0.015, 0.0195, 0.0285],
      floorColor: [0.0058, 0.0074, 0.0110],
      accentTint: [0.58, 0.68, 0.84],
      wetness: 0.0
    }
  },
  tungsten: {
    key: { position: [1.8, 8.2, 1.9], color: "#ffb870", intensity: 1.02 },
    overhead: { position: [0.42, 3.55, 0.15], color: "#ffd5a0", intensity: 2.25 },
    rim: { position: [-3.10, 2.68, -3.20], color: "#ffcf92", intensity: 1.62 },
    side: { position: [4.20, 1.86, 0.38], color: "#ffa85c", intensity: 1.92 },
    bounce: { skyColor: "#ecc08c", groundColor: "#3c2319", intensity: 0.58 },
    wash: { color: "#c98548", intensity: 0.38 },
    kicker: { color: "#ffca8a", intensity: 2.55 },
    ceilingStrip: { color: "#ffdbb0", intensity: 1.48 },
    cyclorama: {
      backdropTop: [0.0032, 0.0025, 0.0024],
      backdropHorizon: [0.021, 0.0155, 0.0125],
      floorColor: [0.0078, 0.0058, 0.0052],
      accentTint: [0.92, 0.64, 0.38],
      wetness: 0.0
    }
  },
  wet: {
    key: { position: [2.4, 8.6, 1.6], color: "#c8e0ff", intensity: 0.92 },
    overhead: { position: [0.45, 3.55, 0.15], color: "#d6ebff", intensity: 2.45 },
    rim: { position: [-3.25, 2.65, -3.15], color: "#ffb06a", intensity: 1.78 },
    side: { position: [4.25, 1.86, 0.45], color: "#c6e0fa", intensity: 2.05 },
    bounce: { skyColor: "#8eb2d8", groundColor: "#1d1a24", intensity: 0.48 },
    wash: { color: "#5f88b8", intensity: 0.34 },
    kicker: { color: "#d8ebff", intensity: 2.65 },
    ceilingStrip: { color: "#d8eeff", intensity: 1.62 },
    cyclorama: {
      backdropTop: [0.0018, 0.0028, 0.0048],
      backdropHorizon: [0.010, 0.0165, 0.028],
      floorColor: [0.0042, 0.0062, 0.0102],
      accentTint: [0.48, 0.72, 1.0],
      wetness: 0.88
    }
  }
};

export const views = {
  body: { yaw: 1.13, pitch: 0.105, target: [0, 0.56, 0] as AuraVec3, width: 5.1 },
  wheel: { yaw: 1.39, pitch: 0.105, target: [0.96, 0.38, 1.375] as AuraVec3, width: 1.58 },
  tail: { yaw: 2.56, pitch: 0.115, target: [-0.04, 0.72, -1.86] as AuraVec3, width: 2.45 }
};

export const fov = 25;

export function eye(yaw: number, pitch: number, distance: number, target: AuraVec3): AuraVec3 {
  const span = distance * Math.cos(pitch);
  return [target[0] + Math.sin(yaw) * span, target[1] + Math.sin(pitch) * distance, target[2] + Math.cos(yaw) * span];
}

// A single concave mesh avoids the visible joint between separate floor and wall planes.
// Our paired GLSL/WGSL shader transitions smoothly from an SSR-guided satin/wet epoxy floor
// into a velvety matte dark-graphite gallery cyclorama with zero blown-out oval hotspots.
function studioSweep() {
  const rings = [[0.001, -0.006, 0], [5, -0.006, 0]];
  for (let step = 1; step <= 20; step++) {
    const angle = step * Math.PI / 40;
    rings.push([5 + 3 * Math.sin(angle), 3 * (1 - Math.cos(angle)) - 0.006, angle]);
  }
  rings.push([8, 9, Math.PI / 2]);
  const positions: number[] = [], normals: number[] = [], indices: number[] = [];
  const segments = 96;
  rings.forEach(([radius, height, slope], ring) => {
    for (let i = 0; i <= segments; i++) {
      const a = 2 * Math.PI * i / segments;
      const x = Math.sin(a), z = Math.cos(a);
      positions.push(radius * x, height, radius * z);
      normals.push(-Math.sin(slope) * x, Math.cos(slope), -Math.sin(slope) * z);
      if (ring && i) {
        const p = ring * (segments + 1) + i;
        indices.push(p - segments - 2, p - 1, p, p - segments - 2, p, p - segments - 1);
      }
    }
  });
  return geometry.custom(geometry.define({
    positions: Float32Array.from(positions),
    normals: Float32Array.from(normals),
    indices: Uint16Array.from(indices)
  }), {
    name: "seamless graphite cyclorama",
    material: createAutomotiveCycloramaMaterial(lightSetups.daylight.cyclorama),
    receiveShadow: true,
    castShadow: false
  }).runtime(game.runtimeNode("cyclorama"));
}

// Deepened oxblood metallic lacquer with burgundy-black shadow roll-off & liquid clearcoat,
// diamond-cut forged aluminum rims, deep vulcanized rubber, smoked laminated glass,
// and optical pingpong ruby prism tail-lamps (0% clipped white at exposure 1.04).
const coupeMaterials = [
  {
    target: "Oxblood | clearcoated gloss paint",
    color: "#a81a2b",
    colorMode: "multiply" as const,
    roughness: 0.18,
    metallic: 0.36,
    clearcoat: 1.0,
    clearcoatRoughness: 0.018,
    sheen: 0.18,
    sheenColor: "#d9213c",
    sheenRoughness: 0.34,
    envMapIntensity: 1.28
  },
  {
    target: "Wheel alloy | polished machined aluminum",
    roughness: 0.13,
    metallic: 0.96,
    clearcoat: 0.32,
    clearcoatRoughness: 0.05,
    envMapIntensity: 1.15
  },
  {
    target: "Tire | vulcanized rubber",
    color: "#15171b",
    colorMode: "multiply" as const,
    roughness: 0.86,
    metallic: 0.0,
    envMapIntensity: 0.24
  },
  {
    target: "Trim | graphite composite",
    roughness: 0.40,
    metallic: 0.18,
    clearcoat: 0.30,
    clearcoatRoughness: 0.16,
    envMapIntensity: 0.58
  },
  {
    target: "Canopy | smoked laminated glass",
    color: "#0e131c",
    colorMode: "replace" as const,
    roughness: 0.02,
    metallic: 0.04,
    clearcoat: 1.0,
    clearcoatRoughness: 0.015,
    transmission: 0.22,
    envMapIntensity: 0.92
  },
  {
    target: "Taillamp | ruby lens",
    material: surfaces.prismLens({ color: "#cc1120", emissiveIntensity: 1.12, facetScale: 38, housingDepth: 0.06 }),
    replaceTextures: true
  },
  {
    target: "Headlamp | amber LED lens",
    roughness: 0.04,
    clearcoat: 1.0,
    clearcoatRoughness: 0.02,
    emissive: "#ff9e32",
    emissiveIntensity: 1.02,
    envMapIntensity: 1.12
  }
];

function dirTo(from: AuraVec3, to: AuraVec3): AuraVec3 {
  const dx = to[0] - from[0], dy = to[1] - from[1], dz = to[2] - from[2];
  const len = Math.hypot(dx, dy, dz) || 1;
  return [dx / len, dy / len, dz / len];
}

export function createVesperStudioVsm() {
  return shadows.vsm({
    // Off: the sun keeps its ordinary cascades. Moving casters near the camera redraw too much of the clipmap here.
    enabled: false,
    name: "vesper studio vsm",
    sunDirection: lightSetups.daylight.key.position,
    levels: 6,
    level0ExtentMeters: 8,
    poolProfile: "desktop",
    bias: 0.001,
    normalBias: 0.01,
    pcfRadius: 1.35,
    intensity: 0.24
  });
}

export function createVesperStudioAcoustics() {
  return audio.acoustics({
    rayCount: 128,
    maxBounces: 4,
    listenerRadiusMeters: 1.5,
    earlySplitSeconds: 0.12,
    walls: [
      { id: "showroom-floor", center: [0, 0, 0], normal: [0, 1, 0], widthMeters: 16, heightMeters: 16, material: "concrete" },
      { id: "cyclorama-back", center: [0, 4.5, -7.8], normal: [0, 0, 1], widthMeters: 16, heightMeters: 9, material: "drywall" },
      { id: "studio-left", center: [-7.8, 4.5, 0], normal: [1, 0, 0], widthMeters: 16, heightMeters: 9, material: "acousticFoam" },
      { id: "studio-right", center: [7.8, 4.5, 0], normal: [-1, 0, 0], widthMeters: 16, heightMeters: 9, material: "acousticFoam" },
      { id: "lightbank-ceiling", center: [0, 5.2, 0], normal: [0, -1, 0], widthMeters: 16, heightMeters: 16, material: "acousticFoam" }
    ]
  });
}

function buildShowroomTireTrails() {
  // Subtle showroom floor roll-in marks leading beneath the coupe's left and right contact patches.
  const tireTrails = effects.tireTrails({
    id: "vesper-roll-in-trails",
    maxSegments: 64,
    width: 0.25,
    fadeSeconds: 3600,
    liftY: 0.004
  });
  for (const [trackId, x] of [["roll-left", -0.88], ["roll-right", 0.88]] as const) {
    tireTrails.handle.beginTrack(trackId);
    for (let i = 0; i <= 14; i += 1) {
      const t = i / 14;
      const z = -3.65 + t * 4.95;
      const sway = Math.sin(t * Math.PI) * 0.025 * Math.sign(x);
      tireTrails.handle.addSample({
        trackId,
        x: x + sway,
        y: 0.0,
        z,
        slip: 0.22 + 0.12 * (1 - t),
        surface: "tarmac",
        speed: 3.5
      });
    }
    tireTrails.handle.breakTrack(trackId);
  }
  const buf = tireTrails.handle.geometryBuffers();
  return geometry.custom(
    geometry.dynamic({
      positions: buf.positions,
      normals: buf.normals,
      uvs: buf.uvs,
      colors: buf.colors,
      indices: buf.indices,
      bounds: { min: [-3, -0.1, -5], max: [3, 0.2, 3] }
    }),
    {
      name: "showroom roll-in tire trails",
      material: material.custom(tireTrails.handle.shaderSpec({ treadContrast: 0.36, opacity: 0.34 })),
      castShadow: false,
      receiveShadow: false
    }
  );
}

/** Optional dual GLSL/WGSL optical lens, wet-lacquer, and calibrated studio anamorphic specs (0% clipped white). */
export function createVesperStudioShaderSpecs() {
  return {
    tailLens: surfaces.prismLens({ color: "#cc1120", emissiveIntensity: 1.12, facetScale: 38, housingDepth: 0.06 }),
    wetLacquer: material.wetCarPaint({ color: "#6e1118", rainBeads: 0.42, roadSpray: 0.06, flakes: true, clearcoat: 1.0 }),
    anamorphic: effects.anamorphicFlare({ threshold: 1.68, intensity: 0.14, streakLength: 0.30, antiFirefly: true })
  };
}

export function buildStudio(position: AuraVec3, vsmNode = createVesperStudioVsm()) {
  const target = views.body.target;
  const wheel = views.wheel.target;
  const { material: carbonNeuralMat, albedoTexture: carbonAlbedoTex } = createCarbonNeuralPbrMaterial();
  const coupeOverridesWithCarbon = coupeMaterials.map(entry =>
    entry.target === "Trim | graphite composite"
      ? { ...entry, texture: carbonAlbedoTex }
      : entry
  );
  // Subtle showroom floor turntable apron with wearLayer dust-track patina seated cleanly above the sweep.
  const turntableFloorMat = material.wearLayer(undefined, {
    kind: "dust-tracks",
    amount: 0.22,
    seed: 204,
    scale: 2.8,
    baseColor: "#12161e",
    color: "#222936",
    baseRoughness: 0.44,
    baseMetallic: 0.14
  });
  // Metallic-flake oxblood & rain-wet clearcoat paint-inspection speedforms on a carbon plinth beside the coupe.
  const oxbloodFlakeMat = material.carPaint({
    color: "#8f1625",
    roughness: 0.17,
    metallic: 0.36,
    clearcoat: 1.0,
    clearcoatRoughness: 0.018,
    envMapIntensity: 1.24,
    flakes: { size: 128, density: 0.32, normalStrength: 0.58 }
  });
  const wetOxbloodMat = material.wetCarPaint({
    color: "#6e1118",
    rainBeads: 0.12,
    roadSpray: 0.04,
    flakes: true,
    clearcoat: 1.0
  });
  const paintSamplePlinth = group("showroom finish inspection plinth", [
    primitives.cylinder({
      name: "carbon neural-pbr sample plinth",
      position: [0, 0.13, 0],
      size: [0.58, 0.26, 0.58],
      params: { radialSegments: 32 },
      material: carbonNeuralMat,
      castShadow: true,
      receiveShadow: true
    }),
    primitives.sphere({
      name: "oxblood flake carPaint speedform",
      position: [-0.11, 0.34, 0.03],
      size: 0.16,
      material: oxbloodFlakeMat,
      castShadow: true,
      receiveShadow: true
    }),
    primitives.sphere({
      name: "wetCarPaint showroom speedform",
      position: [0.11, 0.34, -0.03],
      size: 0.16,
      material: wetOxbloodMat,
      castShadow: true,
      receiveShadow: true
    }).runtime(game.runtimeNode("wet-paint-swatch"))
  ], { position: [-2.45, 0, 1.85] });

  return scene().background("#0b0f16")
    .camera(camera.perspective({ position, target, fov, near: 0.035, far: 75 }))
    .add(environments.hdri({ name: "photography studio", texture: assets.studio, intensity: 0.42, rotation: 1.12, background: false }))
    .add(lights.hemisphere({ name: "studio bounce", ...lightSetups.daylight.bounce }).runtime(game.runtimeNode("bounce")))
    .add(studioSweep())
    .add(primitives.cylinder({
      name: "showroom turntable wear apron",
      position: [0, -0.0025, 0],
      size: [6.1, 0.005, 6.1],
      params: { radialSegments: 72 },
      material: turntableFloorMat,
      castShadow: false,
      receiveShadow: true
    }))
    .add(buildShowroomTireTrails())
    .add(paintSamplePlinth)
    // Out-of-frame overhead studio lightbank reflector (y = 4.05, completely above the 25-deg camera frustum)
    // tracing a crisp longitudinal gallery reflection line over hood, windshield, roof & wet showroom floor.
    .add(primitives.box({
      name: "overhead softbox diffuser strip",
      position: [0.35, 4.05, 0.10],
      size: [0.52, 0.04, 6.2],
      material: material.emissive({
        color: lightSetups.daylight.ceilingStrip.color,
        emissive: lightSetups.daylight.ceilingStrip.color,
        emissiveIntensity: lightSetups.daylight.ceilingStrip.intensity
      }),
      castShadow: false,
      receiveShadow: false
    }).runtime(game.runtimeNode("ceiling-strip")))
    .add(lights.key({
      name: "studio key",
      target,
      shadow: { filter: "pcss", lightSize: 0.44, softness: 1.4, bias: 0.0012, intensity: 0.98, contactHardening: true },
      ...lightSetups.daylight.key
    }).runtime(game.runtimeNode("key")))
    // Aura3D 6.4.1 analytic Heitz LTC rectangular studio softbox area lights matching the calibrated 3-strip rig.
    .add(lights.area({
      name: "overhead longitudinal strip softbox",
      shape: "rect",
      size: [6.8, 0.62],
      position: lightSetups.daylight.overhead.position,
      direction: dirTo(lightSetups.daylight.overhead.position, target),
      up: [0, 0, -1],
      color: lightSetups.daylight.overhead.color,
      intensity: lightSetups.daylight.overhead.intensity
    }).runtime(game.runtimeNode("overhead")))
    .add(lights.area({
      name: "rear diffusion strip",
      shape: "rect",
      size: [5.0, 0.70],
      position: lightSetups.daylight.rim.position,
      direction: dirTo(lightSetups.daylight.rim.position, [0, 0.62, 0]),
      up: [0, 1, 0],
      color: lightSetups.daylight.rim.color,
      intensity: lightSetups.daylight.rim.intensity
    }).runtime(game.runtimeNode("rim")))
    .add(lights.area({
      name: "long side shoulder softbox",
      shape: "rect",
      size: [7.4, 0.60],
      position: lightSetups.daylight.side.position,
      direction: dirTo(lightSetups.daylight.side.position, [0, 0.55, 0]),
      up: [0, 1, 0],
      color: lightSetups.daylight.side.color,
      intensity: lightSetups.daylight.side.intensity
    }).runtime(game.runtimeNode("side")))
    .add(lights.spot({
      name: "backdrop wash",
      position: [-1.4, 3.6, -2.0],
      target: [-4.8, 1.8, -5.8],
      angle: 1.15,
      penumbra: 1,
      distance: 13,
      ...lightSetups.daylight.wash
    }).runtime(game.runtimeNode("wash")))
    // A low, tight kicker into the front wheel well: rim spokes, lip and brake disc read in the wheel macro.
    .add(lights.spot({
      name: "wheel inspection kicker",
      position: [2.5, 0.58, 2.5],
      target: wheel,
      angle: 0.28,
      penumbra: 0.88,
      distance: 4.5,
      ...lightSetups.daylight.kicker,
      shadow: false
    }).runtime(game.runtimeNode("kicker")))
    .add(model(assets.coupe, {
      name: "Vesper GT",
      scaleMode: "world",
      castShadow: true,
      receiveShadow: true,
      materialOverrides: coupeOverridesWithCarbon
    }))
    .add(vsmNode)
    .add(effects.contactShadows({ length: 0.24, thickness: 0.07, intensity: 0.96, steps: 12 }))
    .add(effects.ambientOcclusion({ name: "underbody and arch occlusion", intensity: 1.16, radius: 0.52, density: 0.88, falloff: 0.76 }))
    .add(effects.screenSpaceReflections({ name: "epoxy floor reflections", intensity: 0.76, roughness: 0.24, maxDistance: 7.2, thickness: 0.18 }))
    .add(effects.bloom({ name: "clearcoat highlight bloom", intensity: 0.10, threshold: 1.62, knee: 0.30, scatter: 0.52, antiBlowout: true }))
    .add(effects.colorGrade({ name: "filmic studio grade", contrast: 1.08, saturation: 1.14, vibrance: 0.18, shadows: [0.96, 0.97, 1.02], highlights: [1.0, 1.0, 0.99] }))
    .add(effects.vignette({ intensity: 0.20, smoothness: 0.68 }))
    .add(effects.antiAlias({ mode: "fxaa" }));
}
