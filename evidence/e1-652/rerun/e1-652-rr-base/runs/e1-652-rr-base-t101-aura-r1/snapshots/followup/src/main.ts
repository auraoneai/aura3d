import { camera, createAuraApp, group, looks, material, primitives, scene } from "@aura3d/engine";

// Spider built from primitives only. Joint hierarchy per leg:
//   yaw (static azimuth) > swing (rotY) > lift (rotZ, hip) > femur + knee (rotZ) > tibia + foot
// The spider faces +Z. Period of the whole loop: PERIOD seconds.
const PERIOD = 2;
const TAU = Math.PI * 2;

const shell = material.pbr({ color: "#4a3a33", roughness: 0.55, metallic: 0.05 });
const shellDark = material.pbr({ color: "#2b2321", roughness: 0.6, metallic: 0.05 });
const stripe = material.pbr({ color: "#c9733b", roughness: 0.5 });
const jointMat = material.pbr({ color: "#d98a4a", roughness: 0.45 });
const legMat = material.pbr({ color: "#3a2e29", roughness: 0.55 });
const eyeMat = material.pbr({ color: "#0c0c10", roughness: 0.15, metallic: 0.2 });

const HIP_Y = 0.5;
const FEMUR = 0.6;
const TIBIA = 0.94;
const FEMUR_ANGLE = 0.7;
const TIBIA_ANGLE = -1.15; // absolute pitch of the tibia
const KNEE = TIBIA_ANGLE - FEMUR_ANGLE;
const SWING = 0.3;
const LIFT = 0.55;

// capsule lying along local +X, starting at the origin
const rod = (name: string, length: number, radius: number, mat = legMat) =>
  primitives.capsule({ name, size: [radius * 2, length, radius * 2], material: mat }).position(length / 2, 0, 0).rotation(0, 0, -Math.PI / 2);

interface LegDef { id: string; side: 1 | -1; z: number; az: number; offset: number }

// side +1 = right (+X), -1 = left. az = forward angle of the leg from the sideways axis.
const azs = [0.85, 0.3, -0.3, -0.85];
const zs = [0.32, 0.12, -0.08, -0.28];
const legs: LegDef[] = [];
for (let i = 0; i < 4; i += 1) {
  for (const side of [1, -1] as const) {
    const diagonal = (i + (side === 1 ? 0 : 1)) % 2; // opposite diagonals alternate
    legs.push({ id: `${side === 1 ? "R" : "L"}${i + 1}`, side, z: zs[i]!, az: azs[i]!, offset: diagonal * 0.5 });
  }
}

const buildLeg = (d: LegDef) => {
  const yaw = d.side === 1 ? -d.az : Math.PI + d.az;
  return group(`yaw-${d.id}`, [
    group(`swing-${d.id}`, [
      group(`lift-${d.id}`, [
        primitives.sphere({ name: `hip-${d.id}`, size: 0.17, material: jointMat }),
        rod(`femur-${d.id}`, FEMUR, 0.045),
        group(`knee-${d.id}`, [
          primitives.sphere({ name: `kneeball-${d.id}`, size: 0.14, material: jointMat }),
          rod(`tibia-${d.id}`, TIBIA, 0.032),
          primitives.sphere({ name: `foot-${d.id}`, size: 0.08, material: shellDark }).position(TIBIA, 0, 0)
        ], { position: [FEMUR, 0, 0], rotation: [0, 0, KNEE] }).runtime({ id: `knee-${d.id}`, mutable: true })
      ], { rotation: [0, 0, FEMUR_ANGLE] }).runtime({ id: `lift-${d.id}`, mutable: true })
    ]).runtime({ id: `swing-${d.id}`, mutable: true })
  ], { position: [d.side * 0.2, HIP_Y, d.z], rotation: [0, yaw, 0] });
};

const body = group("body", [
  // cephalothorax
  primitives.sphere({ name: "thorax", size: [0.62, 0.46, 0.7], material: shell }).position(0, 0, 0.1),
  primitives.sphere({ name: "head", size: [0.4, 0.34, 0.34], material: shellDark }).position(0, 0.04, 0.5),
  // abdomen
  primitives.sphere({ name: "abdomen", size: [0.9, 0.78, 1.1], material: shell }).position(0, 0.06, -0.62),
  primitives.sphere({ name: "abdomen-stripe", size: [0.5, 0.2, 0.9], material: stripe }).position(0, 0.4, -0.62),
  primitives.sphere({ name: "spinneret", size: 0.16, material: shellDark }).position(0, -0.05, -1.17),
  // eyes and fangs
  primitives.sphere({ name: "eye-l", size: 0.09, material: eyeMat }).position(-0.09, 0.14, 0.66),
  primitives.sphere({ name: "eye-r", size: 0.09, material: eyeMat }).position(0.09, 0.14, 0.66),
  primitives.sphere({ name: "eye-l2", size: 0.06, material: eyeMat }).position(-0.17, 0.1, 0.6),
  primitives.sphere({ name: "eye-r2", size: 0.06, material: eyeMat }).position(0.17, 0.1, 0.6),
  primitives.cone({ name: "fang-l", size: [0.06, 0.2, 0.06], material: jointMat }).position(-0.08, -0.12, 0.68).rotation(Math.PI * 0.85, 0, 0),
  primitives.cone({ name: "fang-r", size: [0.06, 0.2, 0.06], material: jointMat }).position(0.08, -0.12, 0.68).rotation(Math.PI * 0.85, 0, 0)
], { position: [0, HIP_Y + 0.05, 0] }).runtime({ id: "body", mutable: true });

const spider = group("spider", [body, ...legs.map(buildLeg)]);

const app = createAuraApp("#app", {
  scene: scene()
    .add(looks.preset("product-studio", { exposureEv: -1.8 }))
    .add(primitives.plane({ name: "floor", size: [14, 1, 14], material: material.pbr({ color: "#a9adb6", roughness: 0.9 }) }))
    .add(spider)
    .camera(camera.auto({ subject: "spider", angle: "three-quarter", fill: 0.7 })),
  ...looks.appOptions("product-studio")
});

const smooth = (u: number) => u * u * (3 - 2 * u);
const SWING_FRACTION = 0.4;

const taskState = { walking: true };
(window as unknown as { __TASK_STATE__: { walking: boolean } }).__TASK_STATE__ = taskState;
window.addEventListener("keydown", (e) => {
  if (e.code === "Space" || e.key === " ") {
    e.preventDefault();
    if (!e.repeat) taskState.walking = !taskState.walking;
  }
});

// Walk clock: advances only while walking, so pausing freezes the pose and resuming continues from it.
let walkTime = 0;

app.onFrame((f) => {
  if (taskState.walking) walkTime += f.dt;
  const cyc = walkTime / PERIOD;
  const bob = Math.cos(cyc * TAU * 2); // two steps per period
  app.nodes.require("body").setPosition(0, HIP_Y + 0.05 + 0.025 * bob, 0);
  for (const d of legs) {
    const p = (((cyc + d.offset) % 1) + 1) % 1;
    let fwd: number;
    let bump: number;
    if (p < SWING_FRACTION) {
      const u = p / SWING_FRACTION;
      fwd = -SWING + 2 * SWING * smooth(u);
      bump = Math.sin(Math.PI * u);
    } else {
      const u = (p - SWING_FRACTION) / (1 - SWING_FRACTION);
      fwd = SWING - 2 * SWING * u;
      bump = 0;
    }
    // right legs: positive rotY moves the tip backward; left legs (yawed by PI): forward
    app.nodes.require(`swing-${d.id}`).setRotation(0, d.side === 1 ? -fwd : fwd, 0);
    app.nodes.require(`lift-${d.id}`).setRotation(0, 0, FEMUR_ANGLE + LIFT * bump);
    app.nodes.require(`knee-${d.id}`).setRotation(0, 0, KNEE - 0.5 * bump);
  }
});

void app.ready();
requestAnimationFrame(() => requestAnimationFrame(() => {
  (window as unknown as { __EVAL_READY__?: boolean }).__EVAL_READY__ = true;
}));
