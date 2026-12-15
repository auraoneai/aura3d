import { camera, createAuraApp, effects, primitives, rippleMaterial, scene, skyDomeMaterial, texture } from "@aura3d/engine";
import type { StartFn } from "../../shared/glue";

const glsl = /* glsl */ `
void main() {
  vec4 c = texture(u_color, v_uv);
  float shade = 1.0 - smoothstep(.35, .85, distance(v_uv, vec2(.5))) * .6;
  outColor = vec4(c.rgb * shade * vec3(1.025, 1., .96), c.a);
}`;

export const start: StartFn = async canvas => {
  const sky = { sunDirection: [0.4, 0.35, -1], zenith: [0.06, 0.24, 0.52] } as const;
  const surface = rippleMaterial({
    ...sky, horizon: [0.42, 0.62, 0.78], sunRadiance: [2, 1.7, 1.2], sunPower: 220,
    color: [0.02, 0.10, 0.12], waveX: [0.7, 1.2, 0.18], waveZ: [0.9, -0.9, 0.14],
    noiseMap: texture.tileableNoise({
      r: [[8, 1, 0.6], [16, 2, 0.4]], g: [[8, 3, 0.6], [32, 4, 0.4]], b: [[4, 5]]
    }),
    scroll: [0.02, -0.03], scale: 0.08, detail: 2.3, strength: 0.7
  });
  const dome = skyDomeMaterial({
    ...sky, horizon: [0.78, 0.86, 0.92], sunRadiance: [3, 2.4, 1.5], sunPower: 600, falloff: 0.45
  });
  // Keep the sphere density A/B selectable without changing the default geometry.
  const segments = new URLSearchParams(globalThis.location?.search).get("skysegs");
  const [, width = 32, height = 16] = /^(\d+)x(\d+)$/.exec(segments ?? "") ?? [];
  const app = createAuraApp(canvas, {
    autoStart: false, effects: false,
    scene: scene().camera(camera.perspective({ fov: 55, far: 1000, position: [0, 2.2, 9], target: [0, 1, -10] }))
      .add(primitives.plane({ size: [80, 1, 80], params: { widthSegments: 96, heightSegments: 96 }, material: surface }).runtime({ id: "water" }))
      .add(primitives.sphere({ size: 600, params: { widthSegments: +width, heightSegments: +height }, castShadow: false, material: dome }))
  });
  await app.ready();
  app.post?.addPostPass?.(effects.shaderPass({ name: "grade", order: "before-tonemap", glsl }));
  const water = app.nodes.require("water");
  let t = 0;
  return { frame(dt) { t += dt; water.setUniform?.("waterTime", t); app.step(dt); } };
};
