/**
 * Compile-only fixture: every code block of docs/api/parity-shading-models.md, type-checked against the public entry by
 * `pnpm typecheck`. It is not a test file and is never executed.
 */
import { camera, createAuraApp, defineAuraAssets, geometry, lights, material, primitives, scene, texture } from "@aura3d/engine";
import type { AuraClassicMaterialOptions, AuraShaderHook } from "@aura3d/engine";

const assets = defineAuraAssets({
  bricks: { type: "texture", format: "png", url: "/textures/bricks.png" },
  bake: { type: "texture", format: "png", url: "/textures/room-bake.png" },
  ao: { type: "texture", format: "png", url: "/textures/room-ao.png" },
  leafMask: { type: "texture", format: "png", url: "/textures/leaf-mask.png" },
  studio: { type: "texture", format: "jpg", url: "/textures/studio-equirect.jpg" },
  rockNormal: { type: "texture", format: "png", url: "/textures/rock-normal.png" },
  rockHeight: { type: "texture", format: "png", url: "/textures/rock-height.png" },
  lampGlow: { type: "texture", format: "png", url: "/textures/lamp-glow.png" }
});

// --- basic
const sign = material.basic({ color: "#ffffff", map: assets.bricks });

// --- alpha map
const leaf = material.basic({ color: "#3f8f3a", alphaMap: assets.leafMask, alphaTest: 0.5, side: "double" });
const haze = material.basic({ color: "#ffffff", alphaMap: assets.leafMask, transparent: true });

// --- light map and AO map
const wall = material.basic({
  map: assets.bricks,
  lightMap: assets.bake,
  lightMapIntensity: 1.5,
  aoMap: assets.ao,
  aoMapIntensity: 0.8,
  texCoords: { aoMap: 1 }
});
const room = geometry.custom(geometry.define({
  positions: [[-2, 0, 0], [2, 0, 0], [2, 3, 0], [-2, 3, 0]],
  uvs: [[0, 0], [4, 0], [4, 3], [0, 3]],
  uv1s: [[0.1, 0.1], [0.4, 0.1], [0.4, 0.3], [0.1, 0.3]],
  indices: [0, 1, 2, 0, 2, 3]
}), { name: "wall", material: wall });

// --- environment map
const chrome = material.basic({ color: "#ffffff", envMap: assets.studio, combine: "mix", reflectivity: 0.9 });
const tinted = material.phong({ color: "#b3261e", envMap: assets.studio, combine: "multiply", reflectivity: 0.4 });
const lens = material.basic({ envMap: assets.studio, combine: "mix", envMapMode: "refraction", refractionRatio: 0.9 });

// --- displacement
const terrain = material.lambert({
  color: "#7a6a55",
  displacementMap: assets.rockHeight,
  displacementScale: 0.4,
  displacementBias: -0.2
});
const ground = primitives.plane({ name: "ground", size: [10, 1, 10], params: { widthSegments: 128, heightSegments: 128 }, material: terrain });

// --- lambert
const clay = material.lambert({ color: "#c96f4a", emissive: "#200800", emissiveIntensity: 0.5 });
const lamp = material.lambert({ color: "#222222", emissiveMap: assets.lampGlow });

// --- phong
const plastic = material.phong({ color: "#2255cc", specular: "#ffffff", shininess: 80 });
const satin = material.phong({ color: "#2255cc", specular: "#404040", shininess: 12 });

// --- normal and bump
const rock = material.phong({ color: "#888888", normalMap: assets.rockNormal, normalScale: 1.5 });
const baked = material.lambert({ normalMap: assets.rockNormal, normalMapType: "object" });
const pitted = material.lambert({ color: "#888888", bumpMap: assets.rockHeight, bumpScale: 0.05 });

// --- toon
const threeTone = texture.data({ width: 3, height: 1, format: "r8", data: new Uint8Array([70, 160, 255]) });
const hero = material.toon({ color: "#ffb347", gradientMap: threeTone });
const soft = material.toon({ color: "#ffb347", gradientMap: threeTone, gradientMapFilter: "linear" });
const textured = material.toon({ map: assets.bricks, steps: 4, rim: { color: "#ffffff", power: 3 } });
const banded = material.toon({ color: "#ffb347", steps: 3, shadowColor: "#5a2a00" });

// --- shader hook
const pulse: AuraShaderHook = {
  uniforms: { tint: { type: "vec3", value: [1, 0.2, 0.2] }, wave: { type: "f32", value: 0.15 } },
  glsl: {
    vertex: { position: "transformed.y += sin(transformed.x * 4.0 + uTime) * wave;" },
    fragment: { color: "diffuseColor.rgb *= tint;" }
  },
  wgsl: {
    vertex: { position: "transformed.y = transformed.y + sin(transformed.x * 4.0 + aura.u_time) * aura.u_wave;" },
    fragment: { color: "diffuseColor = vec4<f32>(diffuseColor.rgb * aura.u_tint, diffuseColor.a);" }
  }
};
const flag = material.lambert({ color: "#ffffff", side: "double", shader: pulse });

const stripes = material.phong({
  color: "#ffffff",
  shader: {
    glsl: {
      fragment: {
        declarations: "float stripe(vec2 p) { return step(0.5, fract(p.x * 8.0)); }",
        lighting: { after: "outgoingLight *= mix(0.4, 1.0, stripe(uv0));" }
      }
    },
    wgsl: {
      fragment: {
        declarations: "fn stripe(p: vec2<f32>) -> f32 { return step(0.5, fract(p.x * 8.0)); }",
        lighting: { after: "outgoingLight = outgoingLight * mix(0.4, 1.0, stripe(uv0));" }
      }
    }
  }
});

const flat = material.lambert({
  shader: {
    glsl: { fragment: { lighting: { replace: "vec3 outgoingLight = diffuseColor.rgb * 0.5;" } } },
    wgsl: { fragment: { lighting: { replace: "var outgoingLight = diffuseColor.rgb * 0.5;" } } }
  }
});

// --- runtime
const app = createAuraApp("#app", {
  scene: scene()
    .camera(camera.perspective({ position: [0, 1.5, 5], target: [0, 1, 0], fov: 45 }))
    .add(lights.directional({ position: [3, 5, 2], intensity: 2, shadow: true }))
    .add(primitives.sphere({ name: "ball", material: plastic }).runtime({ id: "ball" }))
    .add(primitives.box({ name: "flag", material: flag }).runtime({ id: "flag" }))
});
await app.ready();
app.nodes.require("ball").setUniform?.("shininess", 200);
app.nodes.require("ball").setUniform?.("color", [0.1, 0.6, 0.2]);
app.nodes.require("flag").setUniform?.("wave", 0.3);

const options: AuraClassicMaterialOptions = { color: "#ffffff", fog: false };
export const all = [sign, leaf, haze, room, chrome, tinted, lens, ground, clay, lamp, satin, rock, baked, pitted, hero, soft, textured, banded, stripes, flat, material.basic(options)];
