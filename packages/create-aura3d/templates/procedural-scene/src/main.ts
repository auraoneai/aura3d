// Procedural starter: a jointed robot built only from primitives, under a look preset, with an idle animation.
// No GLB and no admitted asset. Every joint is a `group` whose origin is the pivot, driven from onFrame.
// Replace the robot with your own subject, keep the look and the structure. More scenes with no models:
// https://github.com/auraoneai/aura3d/blob/main/docs/agents/recipes.md recipes 8 to 15.
// If you would write X in three.js: https://github.com/auraoneai/aura3d/blob/main/docs/agents/threejs-to-aura3d.md.
import { camera, createAuraApp, group, interactions, looks, material, primitives, scene } from "@aura3d/engine";

const LOOK_ID = "character-showcase" as const;

const steel = material.pbr({ color: "#b9c1ce", metallic: 0.55, roughness: 0.38 });
const dark = material.pbr({ color: "#2a2e39", metallic: 0.6, roughness: 0.5 });
const glow = material.emissive({ color: "#8fefff", emissive: "#46dcff", emissiveIntensity: 2.4 });

// A limb segment hangs down from its joint: a capsule centred half its length below the pivot.
const segment = (name: string, length: number, radius: number, mat = steel) =>
  primitives.capsule({ name, size: [radius * 2, length, radius * 2], material: mat }).position(0, -length / 2, 0);

const arm = (side: "l" | "r", x: number) =>
  group(`${side}-shoulder`, [
    primitives.sphere({ name: `${side}-shoulder-ball`, size: 0.2, material: dark }),
    segment(`${side}-upper-arm`, 0.34, 0.055),
    group(`${side}-elbow`, [
      primitives.sphere({ name: `${side}-elbow-ball`, size: 0.13, material: dark }),
      segment(`${side}-forearm`, 0.32, 0.048),
      primitives.sphere({ name: `${side}-hand`, size: 0.12, material: dark }).position(0, -0.37, 0)
    ], { position: [0, -0.36, 0] }).runtime({ id: `${side}-elbow`, mutable: true })
  ], { position: [x, 0.5, 0] }).runtime({ id: `${side}-shoulder`, mutable: true });

const leg = (side: "l" | "r", x: number) =>
  group(`${side}-hip`, [
    segment(`${side}-thigh`, 0.46, 0.07),
    group(`${side}-knee`, [
      primitives.sphere({ name: `${side}-knee-ball`, size: 0.15, material: dark }),
      segment(`${side}-shin`, 0.44, 0.06),
      primitives.box({ name: `${side}-foot`, size: [0.14, 0.07, 0.26], material: dark }).position(0, -0.48, 0.05)
    ], { position: [0, -0.47, 0] }).runtime({ id: `${side}-knee`, mutable: true })
  ], { position: [x, -0.03, 0] }).runtime({ id: `${side}-hip`, mutable: true });

const robot = group("robot", [
  group("hips", [
    primitives.box({ name: "pelvis", size: [0.34, 0.16, 0.2], material: dark }),
    leg("l", -0.1),
    leg("r", 0.1),
    group("chest", [
      primitives.box({ name: "torso", size: [0.46, 0.5, 0.25], material: steel }).position(0, 0.3, 0),
      primitives.box({ name: "core", size: [0.12, 0.12, 0.02], material: glow }).position(0, 0.32, 0.13),
      group("head", [
        primitives.cylinder({ name: "neck", size: [0.08, 0.1, 0.08], material: dark }).position(0, 0.04, 0),
        primitives.sphere({ name: "skull", size: 0.26, material: steel }).position(0, 0.2, 0),
        primitives.box({ name: "visor", size: [0.2, 0.05, 0.03], material: glow }).position(0, 0.21, 0.115)
      ], { position: [0, 0.58, 0] }).runtime({ id: "head", mutable: true }),
      arm("l", -0.31),
      arm("r", 0.31)
    ], { position: [0, 0.1, 0] }).runtime({ id: "chest", mutable: true })
  ], { position: [0, 1.0, 0] }).runtime({ id: "hips", mutable: true })
]);

// A chequered floor of thin tiles on the base plane: it gives the metal something to reflect and the frame some texture.
const tiles = Array.from({ length: 64 }, (_, i) => {
  const x = (i % 8) - 3.5;
  const z = Math.floor(i / 8) - 3.5;
  return primitives.box({ name: `tile ${i}`, size: [0.98, 0.02, 0.98], position: [x, 0.011, z], material: material.pbr({ color: (i + Math.floor(i / 8)) % 2 ? "#3c4558" : "#1d222d", roughness: 0.7 }), receiveShadow: true });
});

const app = createAuraApp("#app", {
  scene: scene()
    .add(looks.preset(LOOK_ID, { fogDensityScale: 0.2, exposureEv: -0.5, background: "#1f2635" })) // environment light, key shadow, fog, background and grade as one unit; a dark backdrop, light fog and trimmed exposure keep the metal readable
    .add(primitives.plane({ name: "floor", size: [14, 1, 14], material: material.pbr({ color: "#262a33", roughness: 0.85 }), receiveShadow: true }))
    .addMany(tiles)
    .add(robot)
    .add(interactions.orbit({ target: "floor" }))
    // No hand-placed camera: camera.auto frames the robot from its drawn bounds (the floor and tiles stay in shot without setting the size).
    .camera(camera.auto({ subject: "robot", fill: 0.7, fov: 36 })),
  ...looks.appOptions(LOOK_ID)
});

let t = 0;
app.onFrame((frame) => {
  t += frame.dt;
  const breathe = Math.sin(t * 1.6);
  app.nodes.require("hips").setPosition(0, 1.0 + 0.012 * breathe, 0);
  app.nodes.require("chest").setRotation(0.03 * breathe, 0.1 * Math.sin(t * 0.7), 0);
  app.nodes.require("head").setRotation(-0.04 * breathe, 0.35 * Math.sin(t * 0.5), 0);
  app.nodes.require("l-shoulder").setRotation(0.05 * breathe, 0, 0.1 + 0.03 * breathe);
  app.nodes.require("r-shoulder").setRotation(-0.05 * breathe, 0, -0.1 - 0.03 * breathe);
  app.nodes.require("l-elbow").setRotation(-0.25 - 0.05 * breathe, 0, 0);
  app.nodes.require("r-elbow").setRotation(-0.25 - 0.05 * breathe, 0, 0);
});

(window as unknown as { __AURA3D_PROCEDURAL_SCENE__?: unknown }).__AURA3D_PROCEDURAL_SCENE__ = {
  look: { id: LOOK_ID, category: looks.describe(LOOK_ID).category },
  hero: { procedural: true, source: "primitives and group joints, no admitted asset" }
};
