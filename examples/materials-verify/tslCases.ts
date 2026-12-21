/**
 * TSL node-material cases of the materials verification route (gap rows 16 and 17), mounted by ./main.ts.
 *
 * Each case is a row of three spheres under the studio HDRI with one key light and a floor that receives shadows:
 * left is the control (the same lit material without the construct or slot), the middle and right spheres use it.
 * Every material is a lit `material.node` (it sets `roughnessNode` or another lighting slot), so it goes through the
 * scene-lit node-material program on both back ends; before 6.4.3 the constructs below were refused for lit
 * materials and the slots were rejected as unknown options.
 */
import { camera, environments, instances, lights, material, primitives, scene, texture, tsl, type AuraApp, type AuraMaterialSpec } from "@aura3d/engine";
import { NativeLightProbeGrid } from "@aura3d/engine/lighting";

type SceneBuilder = ReturnType<typeof scene>;

export interface TslVerifyCase {
  readonly id: string;
  readonly note: string;
  readonly build: () => SceneBuilder;
  /** What the captured frame must show (left = control, middle, right). */
  readonly mustShow: readonly string[];
  /**
   * Runtime setup for caller-owned GPU data (a light-probe grid). A case with `setup` mounts `mountScene()` first
   * (same nodes, materials that need no such data), then calls `setup(app)` once the app is ready; `setup` attaches
   * the data and sets the case's materials on the mounted nodes (`build()` is the resulting scene). Returns a disposer.
   */
  readonly mountScene?: () => SceneBuilder;
  readonly setup?: (app: AuraApp) => () => void;
}

/** A 2 x 2 x 2 probe grid spanning the sphere row: warm irradiance at the top probes, dark at the bottom. */
function attachWarmProbeGrid(app: AuraApp, materials: () => readonly AuraMaterialSpec[]): () => void {
  const grid = new NativeLightProbeGrid({ min: [-2.5, -0.7, -1], max: [2.5, 0.8, 1], dimensions: [2, 2, 2] });
  for (const x of [0, 1]) for (const z of [0, 1]) {
    grid.setProbeIrradiance(x, 1, z, [1.6, 0.9, 0.3]);
    grid.setProbeIrradiance(x, 0, z, [0.05, 0.05, 0.08]);
  }
  if (!app.lighting) throw new Error("tsl-probe-grid-statements needs app.lighting (a main-thread app)");
  const detach = app.lighting.attachIndirect({ kind: "probe-grid", grid });
  // The grid is attached to the mounted scene; the probe-reading materials then replace the placeholders in place.
  materials().forEach((spec, index) => app.nodes.require(`sphere-${index}`).setMaterial(spec));
  return () => { detach(); grid.dispose(); };
}

const t = tsl;
const red = t.vec3(0.85, 0.12, 0.08);

function stage(): SceneBuilder {
  return scene()
    .add(environments.hdri({ url: "hdri/studio_small_08_1k.hdr", intensity: 1, background: false }))
    .add(lights.directional({ name: "key", position: [3, 4, 5], target: [0, 0, 0], intensity: 2.2, castShadow: true }))
    .camera(camera.perspective({ position: [0, 0.35, 5.2], target: [0, 0.05, 0], fov: 40 }))
    .add(primitives.box({ name: "floor", size: [8, 0.05, 4], position: [0, -0.62, 0], receiveShadow: true,
      material: material.pbr({ color: "#8a909c", roughness: 0.75 }) }))
    .add(primitives.box({ name: "backdrop", size: [8, 4, 0.05], position: [0, 1.2, -1.6], material: material.pbr({ color: "#e8e8e8", roughness: 0.9 }) }));
}

function row(materials: readonly AuraMaterialSpec[]): SceneBuilder {
  let built = stage();
  materials.forEach((spec, index) => {
    built = built.add(primitives.sphere({ name: `sphere-${index}`, position: [(index - 1) * 1.3, 0, 0], scale: 0.55, castShadow: true, material: spec }).runtime({ id: `sphere-${index}` }));
  });
  return built;
}

const lit = (options: Record<string, unknown>): AuraMaterialSpec =>
  material.node({ colorNode: red, roughnessNode: 0.45, metalnessNode: 0, ...options } as Parameters<typeof material.node>[0]);

/** A roughness ramp written as a loop whose iteration count is a uniform (dynamic bound). */
function dynamicLoopRoughness(steps: number) {
  return t.Fn(() => {
    const value = t.float(0.05).toVar();
    t.Loop({ start: 0, end: t.int(t.uniform(steps, { type: "int" })) }, () => { value.addAssign(0.2); });
    return value;
  })();
}

/** Early return: the upper half of the sphere is glossy, the lower half matte. */
const splitRoughness = t.Fn(() => {
  t.If(t.positionLocal.y.greaterThan(0), () => { t.Return(t.float(0.08)); });
  return t.float(0.9);
})();

/** Switch on a band index of world height: three metalness bands. */
const bandMetalness = t.Fn(() => {
  const value = t.float(0).toVar();
  t.Switch(t.int(t.floor(t.positionLocal.y.mul(1.5).add(1.5)))).Case(0, () => { value.assign(0); }).Case(1, () => { value.assign(1); }).Default(() => { value.assign(0.4); });
  return value;
})();

// An attached grid lights every draw, so the control reads it too (graph-expressible), weighted by zero.
const probeMaterials = (): AuraMaterialSpec[] => [lit({ emissiveNode: t.lightProbeGrid().mul(t.uniform(0, { name: "probeOff" })) }),
  lit({ emissiveNode: t.lightProbeGrid().mul(t.varying(t.positionLocal.y.mul(0.5).add(0.5))) }),
  lit({ colorNode: t.vec3(0.9), emissiveNode: t.lightProbeGrid().mul(t.varying(t.positionLocal.y.mul(0.5).add(0.5))) })];
const probeRow = (): SceneBuilder => row(probeMaterials());

export const TSL_CASES: readonly TslVerifyCase[] = [
  {
    id: "tsl-dynamic-loop",
    note: "Loop with a uniform bound driving roughnessNode: 0 / 2 / 4 iterations (roughness 0.05 / 0.45 / 0.85)",
    build: () => row([lit({ roughnessNode: dynamicLoopRoughness(0) }), lit({ roughnessNode: dynamicLoopRoughness(2) }), lit({ roughnessNode: dynamicLoopRoughness(4) })]),
    mustShow: [
      "three red lit spheres with a shadow each on the floor",
      "left sphere has a small sharp white key highlight and a crisp HDRI reflection",
      "highlight size grows left to right: middle broad and soft, right almost matte (peak highlight luma right < middle < left)"
    ]
  },
  {
    id: "tsl-early-return",
    note: "Fn with an early Return: upper hemisphere roughness 0.08, lower 0.9 (left control: uniform 0.45)",
    build: () => row([lit({}), lit({ roughnessNode: splitRoughness }), lit({ roughnessNode: splitRoughness, metalnessNode: 1 })]),
    mustShow: [
      "middle and right spheres show a hard horizontal boundary at the equator: glossy (sharp reflection) above, matte below",
      "the control sphere has a uniform highlight with no boundary"
    ]
  },
  {
    id: "tsl-switch",
    note: "Switch on a height band driving metalnessNode: dielectric / metal / 0.4 bands",
    build: () => row([lit({}), lit({ metalnessNode: bandMetalness }), lit({ metalnessNode: bandMetalness, roughnessNode: 0.2 })]),
    mustShow: [
      "middle and right spheres show three horizontal bands: the metal band is darker red with coloured HDRI reflections, the dielectric bands keep a white highlight",
      "the control is uniform"
    ]
  },
  {
    id: "tsl-noise",
    note: "MaterialX noise (mx_noise_float) in roughnessNode and colorNode of a lit material",
    build: () => row([lit({}),
      lit({ roughnessNode: t.mx_noise_float(t.positionWorld.mul(6)).mul(0.5).add(0.5) }),
      lit({ colorNode: t.mix(red, t.vec3(0.95, 0.85, 0.2), t.mx_noise_float(t.positionWorld.mul(4)).mul(0.5).add(0.5)), roughnessNode: 0.35 })]),
    mustShow: [
      "middle sphere: blotchy, cloud-like variation of gloss across the surface (patches of sharp and blurred reflection)",
      "right sphere: smooth red-to-yellow noise pattern, lit (shaded dark side, key highlight)",
      "no blocky/hash artefacts at cell size, no NaN black pixels"
    ]
  },
  {
    id: "tsl-varying",
    note: "varying(): roughness computed per vertex from local height and interpolated",
    build: () => row([lit({}), lit({ roughnessNode: t.varying(t.positionLocal.y.mul(0.9).add(0.5)).clamp(0.05, 1) }),
      lit({ colorNode: t.varying(t.normalLocal.mul(0.5).add(0.5)), roughnessNode: 0.4 })]),
    mustShow: [
      "middle sphere: glossy at the bottom fading smoothly to matte at the top (no faceting)",
      "right sphere: smooth normal-colour gradient (pink/green/blue) that is lit, with a highlight and a dark side"
    ]
  },
  {
    id: "tsl-matrix-derivatives",
    note: "mat3 truncation of modelWorldMatrix for the normal, dFdx/fwidth-driven edges and normalMap in a lit material",
    build: () => row([lit({}),
      lit({ normalNode: t.mat3(t.modelWorldMatrix).mul(t.normalLocal).normalize() }),
      lit({ normalNode: t.normalMap(t.vec3(t.sin(t.uv().x.mul(60)).mul(0.25).add(0.5), 0.5, 1)), roughnessNode: 0.3 })]),
    mustShow: [
      "middle sphere looks identical to the control (truncated world matrix gives the same normal)",
      "right sphere shows fine vertical ridges in its highlight and reflections (normal map)"
    ]
  },
  {
    id: "tsl-slot-ao-env",
    note: "aoNode (height-graded occlusion) and envNode (constant blue sky radiance) on lit spheres",
    build: () => row([lit({ roughnessNode: 0.2 }),
      lit({ roughnessNode: 0.2, aoNode: t.positionLocal.y.mul(0.9).add(0.55).clamp(0, 1) }),
      lit({ roughnessNode: 0.2, envNode: t.vec3(0.1, 0.25, 0.9) })]),
    mustShow: [
      "middle sphere: lower half visibly darker in its shadowed (indirect-lit) side than the control, direct key highlight unchanged",
      "right sphere: reflections and dark side tinted blue (studio HDRI reflections replaced), key highlight still white"
    ]
  },
  {
    id: "tsl-slot-lights-shadow",
    note: "lightsNode (direct light filtered to red) and shadowNode (received shadow at 0)",
    build: () => row([lit({ colorNode: t.vec3(0.8) }), lit({ colorNode: t.vec3(0.8), lightsNode: t.vec3(1, 0.15, 0.15) }),
      lit({ colorNode: t.vec3(0.8), shadowNode: 0 })]),
    mustShow: [
      "left: neutral grey lit sphere",
      "middle: lit side and key highlight tinted red, unlit side stays neutral grey (indirect light unaffected)",
      "right: identical to the control in open light (its own cast shadow on the floor is still drawn)"
    ]
  },
  {
    id: "tsl-slot-output-fragment",
    note: "outputNode posterizes the lit colour via tsl.output; fragmentNode replaces the colour outright",
    build: () => row([lit({}), lit({ outputNode: t.vec4(t.floor(t.output.rgb.mul(4)).div(4), t.output.a) }), lit({ fragmentNode: t.vec3(0.1, 0.8, 0.2) })]),
    mustShow: [
      "middle sphere: same lighting as the control but in 3-4 flat bands (posterized), hard steps between them",
      "right sphere: flat uniform green disc, no shading at all"
    ]
  },
  {
    id: "tsl-slot-vertex-depth",
    note: "vertexNode squashes the clip position vertically; depthNode writes depth 0.9999 so the right sphere falls behind the backdrop",
    build: () => row([lit({}),
      lit({ vertexNode: t.cameraProjectionMatrix.mul(t.cameraViewMatrix).mul(t.modelWorldMatrix).mul(t.vec4(t.positionLocal.mul(t.vec3(1.4, 0.6, 1.4)), 1)) }),
      lit({ depthNode: t.float(0.9999) })]),
    mustShow: [
      "middle sphere drawn as a wide flattened ellipse (about 2.3x wider than tall), still lit",
      "right sphere is hidden: its written depth 0.9999 lies behind the backdrop, so the backdrop shows where the sphere would be (its shadow on the floor remains, the shadow pass keeps rasterized depth)"
    ]
  },
  {
    id: "tsl-slot-backdrop",
    note: "backdropNode replaces the refracted scene behind a transmissive sphere with a constant orange",
    build: () => row([lit({ colorNode: t.vec3(1), roughnessNode: 0.05, transmissionNode: 1, thicknessNode: 0.6 }),
      lit({ colorNode: t.vec3(1), roughnessNode: 0.05, transmissionNode: 1, thicknessNode: 0.6, backdropNode: t.vec3(1, 0.45, 0.05) }),
      lit({ colorNode: t.vec3(1), roughnessNode: 0.05, transmissionNode: 1, thicknessNode: 0.6, attenuationColorNode: t.vec3(0.2, 0.4, 1), attenuationDistanceNode: 0.3, backdropNode: t.vec3(1, 0.45, 0.05) })]),
    mustShow: [
      "left: clear glass sphere showing a refracted (inverted) view of the backdrop and floor",
      "middle: sphere interior uniformly orange with white reflections/highlight at the rim",
      "right: same orange, darkened and shifted by the blue volume attenuation toward the centre (thicker path), brighter at the rim"
    ]
  },
  {
    id: "tsl-backdrop-dispersion",
    note: "backdropNode with dispersionNode: the white backdrop override is attenuated per spectral band (red/green/blue rays)",
    build: () => row([lit({ colorNode: t.vec3(1), roughnessNode: 0.05, transmissionNode: 1, thicknessNode: 1, backdropNode: t.vec3(1), attenuationColorNode: t.vec3(0.9, 0.6, 0.3), attenuationDistanceNode: 0.6 }),
      lit({ colorNode: t.vec3(1), roughnessNode: 0.05, transmissionNode: 1, thicknessNode: 1, iorNode: 1.6, dispersionNode: 8, backdropNode: t.vec3(1), attenuationColorNode: t.vec3(0.9, 0.6, 0.3), attenuationDistanceNode: 0.6 }),
      lit({ colorNode: t.vec3(1), roughnessNode: 0.05, transmissionNode: 1, thicknessNode: 1, iorNode: 1.6, dispersionNode: 20, backdropNode: t.vec3(1), attenuationColorNode: t.vec3(0.9, 0.6, 0.3), attenuationDistanceNode: 0.6 })]),
    mustShow: [
      "all three spheres: amber-tinted interior (Beer-Lambert of the attenuation colour) over a white backdrop override, no view of the real backdrop through them",
      "middle and right: the tint differs from the control toward the rim, where the per-band ray lengths diverge most (dispersion 20 more than 8)",
      "no NaN black or magenta pixels"
    ]
  },
  {
    id: "tsl-vertex-color-index",
    note: "vertexColor and vertexIndex in lit node materials (right: per-vertex index bands; middle: the geometry's colour stream)",
    build: () => row([lit({}),
      lit({ colorNode: t.mix(red, t.vec3(t.positionLocal.y.mul(0.5).add(0.5)), 0.5), roughnessNode: 0.3 }),
      lit({ colorNode: t.vec3(t.fract(t.vertexIndex.mul(0.013)), 0.3, 0.6), roughnessNode: 0.3 })]),
    mustShow: [
      "right sphere: flat-shaded horizontal bands of varying red per vertex ring (vertexIndex, flat interpolated), still lit with a highlight",
      "middle sphere: lit gradient; all spheres keep the key highlight and floor shadow"
    ]
  },
  {
    id: "tsl-probe-grid-statements",
    note: "lightProbeGrid inside spliced code: emissive = probe irradiance x an interpolated varying, next to automatic lighting (setup attaches a warm-top / dark-bottom 2x2x2 grid)",
    build: probeRow,
    // Generated-program spheres accept the attached grid; the probe-reading node materials replace them in place.
    mountScene: () => row([material.pbr({ color: "#d91f14", roughness: 0.45 }), material.pbr({ color: "#d91f14", roughness: 0.45 }), material.pbr({ color: "#e6e6e6", roughness: 0.45 })]),
    setup: (app) => attachWarmProbeGrid(app, probeMaterials),
    mustShow: [
      "middle and right spheres keep the key highlight and the HDRI reflection (automatic lighting stays on)",
      "middle and right spheres glow warm orange on their upper half (probe irradiance x varying), fading to no glow at the bottom; the control has no glow",
      "no console errors"
    ]
  },
  {
    id: "tsl-depth-shadow",
    note: "depthNode in the shadow pass: the right sphere writes a pushed-back depth in both passes, so it receives the floor plane's depth test and casts a shadow from that depth",
    build: () => row([lit({}), lit({ depthNode: t.varying(t.positionLocal.y.mul(0.0005).add(0.9985)) }),
      lit({ depthNode: t.float(0.9999) })]),
    mustShow: [
      "left: control sphere and its floor shadow",
      "middle: sphere drawn, its shadow on the floor still present (the caster writes the authored depth, close to the far plane in light space, so the shadow is weaker or offset relative to the control)",
      "right: sphere hidden behind the backdrop and its floor shadow gone or clearly weaker than the control's (authored depth 0.9999 in the light's depth map)"
    ]
  },
  {
    id: "tsl-instances",
    note: "instanceMatrix and instanceColor on a 3x3 instanced sphere grid (lit node material)",
    build: () => stage().add(instances.sphere({
      name: "grid", scale: 0.28,
      transforms: [-1, 0, 1].flatMap((x) => [-0.2, 0.45, 1.1].map((y) => ({ position: [x * 1.1, y - 0.2, 0] as [number, number, number] }))),
      colors: ["#ff3b30", "#ffcc00", "#34c759", "#0a84ff", "#5e5ce6", "#ff2d55", "#ffffff", "#8e8e93", "#30d158"],
      castShadow: true,
      material: lit({ colorNode: t.instanceColor.rgb.mul(t.fract(t.instanceMatrix.mul(t.vec4(0, 0, 0, 1)).x.mul(0.3).add(0.6))), roughnessNode: 0.35 })
    })),
    mustShow: [
      "nine lit spheres in a 3x3 grid at their own positions (not stacked at the origin), each with a key highlight",
      "each sphere has its own instance colour (red, yellow, green, blue, indigo, pink, white, grey, mint), modulated left to right by the instance x position",
      "WebGPU and WebGL2 frames match"
    ]
  },
  {
    id: "tsl-material-properties",
    note: "material property accessors: emissive reads materialColor x materialRoughness; metalness reads materialRoughness in a loop",
    build: () => row([lit({ roughnessNode: 0.3 }), lit({ roughnessNode: 0.3, emissiveNode: t.materialColor.mul(t.materialRoughness) }),
      lit({ roughnessNode: 0.6, metalnessNode: t.Fn(() => { const v = t.materialRoughness.toVar(); t.Loop({ start: 0, end: t.int(t.uniform(2, { type: "int" })) }, () => { v.addAssign(0.2); }); return v; })() })]),
    mustShow: [
      "middle sphere glows red (emissive 0.3 x the base colour): its shadowed side is clearly redder than the control's",
      "right sphere is fully metallic (0.6 + 2 x 0.2 = 1.0): dark red body with coloured HDRI reflections, no white diffuse"
    ]
  },
  {
    id: "tsl-textures",
    note: "cubeTexture as envNode (six coloured faces), texture3D as base colour, textureSize/textureLoad nearest texel read",
    build: () => {
      const face = (r: number, g: number, b: number) => ({ width: 1, height: 1, data: new Uint8Array([r, g, b, 255]) });
      const cube = texture.cube([face(255, 40, 40), face(40, 255, 40), face(40, 40, 255), face(255, 255, 40), face(40, 255, 255), face(255, 40, 255)]);
      const volumeData = new Uint8Array(4 * 4 * 4 * 4);
      for (let i = 0; i < 64; i += 1) volumeData.set([(i % 4) * 80, (Math.floor(i / 4) % 4) * 80, Math.floor(i / 16) * 80, 255], i * 4);
      const volume = texture.data3d({ width: 4, height: 4, depth: 4, data: volumeData });
      const checker = texture.data({ width: 2, height: 2, data: new Uint8Array([255, 255, 255, 255, 20, 20, 20, 255, 20, 20, 20, 255, 255, 255, 255, 255]) });
      const map = t.texture(checker, t.uv());
      return row([lit({ roughnessNode: 0.15, envNode: t.cubeTexture(cube, t.reflectVector).rgb }),
        lit({ colorNode: t.texture3D(volume, t.positionLocal.mul(0.5).add(0.5)).rgb, roughnessNode: 0.5 }),
        lit({ colorNode: t.textureLoad(map, t.ivec2(t.vec2(t.textureSize(map, 0)).mul(t.uv().mul(8).fract())), 0).rgb, roughnessNode: 0.5 })]);
    },
    mustShow: [
      "left: glossy sphere whose reflections show six flat colour regions (red, green, blue, yellow, cyan, magenta) from the cube faces",
      "middle: sphere coloured by position through the 4x4x4 volume: blocky colour cells varying in x (red), y (green) and z (blue)",
      "right: sharp black-and-white checker (8 x 8 repeats) with hard texel edges (no filtering)"
    ]
  },
  {
    id: "tsl-viewport-uv3-matrices",
    note: "viewportTexture (opaque scene capture behind the sphere, tinted), mat3 uniform swapping channels, uv(3)",
    build: () => row([lit({}), lit({ colorNode: t.vec3(0.1), emissiveNode: t.viewportTexture().rgb.mul(t.vec3(0.6, 0.9, 1.2)) }),
      lit({ colorNode: t.uniform([0, 1, 0, 1, 0, 0, 0, 0, 1]).mul(t.vec3(0.9, 0.1, 0.1)), roughnessNode: 0.4 })]),
    mustShow: [
      "middle sphere shows the backdrop and floor behind it (unrefracted, screen-aligned) tinted cyan, as if a window, plus its own highlight",
      "right sphere is green (the mat3 uniform swaps red into green), lit with a highlight"
    ]
  }
];
