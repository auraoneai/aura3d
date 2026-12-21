/**
 * TSL node-material cases of the materials verification route (gap rows 16 and 17), mounted by ./main.ts.
 *
 * Each case is a row of three spheres under the studio HDRI with one key light and a floor that receives shadows:
 * left is the control (the same lit material without the construct or slot), the middle and right spheres use it.
 * Every material is a lit `material.node` (it sets `roughnessNode` or another lighting slot), so it goes through the
 * scene-lit node-material program on both back ends; before 6.4.3 the constructs below were refused for lit
 * materials and the slots were rejected as unknown options.
 */
import { camera, environments, lights, material, primitives, scene, tsl, type AuraMaterialSpec } from "@aura3d/engine";

type SceneBuilder = ReturnType<typeof scene>;

export interface TslVerifyCase {
  readonly id: string;
  readonly note: string;
  readonly build: () => SceneBuilder;
  /** What the captured frame must show (left = control, middle, right). */
  readonly mustShow: readonly string[];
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
    built = built.add(primitives.sphere({ name: `sphere-${index}`, position: [(index - 1) * 1.3, 0, 0], scale: 0.55, castShadow: true, material: spec }));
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
  }
];
