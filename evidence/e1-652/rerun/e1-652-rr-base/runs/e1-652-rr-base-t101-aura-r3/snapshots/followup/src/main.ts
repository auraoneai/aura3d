import { camera, createAuraApp, group, looks, material, primitives, scene } from "@aura3d/engine";

const PERIOD = 2; // seconds per full gait cycle
const BODY_Y = 1.05; // hip height above the ground
const L1 = 0.95; // upper leg segment
const L2 = 1.35; // lower leg segment
const REACH = 1.45; // horizontal foot distance from hip when planted
const FOOT_Y = 0.07; // foot tip height above the ground
const SWING = 0.3; // radians of fore/aft sweep
const LIFT = 0.45; // foot lift height

const bodyMat = material.pbr({ color: "#3b2a26", roughness: 0.55 });
const abdMat = material.pbr({ color: "#5a3a2e", roughness: 0.5 });
const legMat = material.pbr({ color: "#2e2320", roughness: 0.5 });
const jointMat = material.pbr({ color: "#d9792b", roughness: 0.4 });
const eyeMat = material.pbr({ color: "#f4f4f0", roughness: 0.2 });
const pupilMat = material.pbr({ color: "#0a0a0a", roughness: 0.2 });

// Leg slots: side, angle (radians) of the leg direction relative to straight out sideways, towards +Z (front)
const ANGLES = [0.75, 0.25, -0.25, -0.75];
const HIP_Z = [0.3, 0.1, -0.1, -0.3];
type Leg = { id: string; side: 1 | -1; a: number; z: number; diag: number };
const legs: Leg[] = [];
for (const side of [1, -1] as const) {
  ANGLES.forEach((a, k) => {
    legs.push({ id: `${side > 0 ? "r" : "l"}${k}`, side, a, z: HIP_Z[k]!, diag: (k + (side > 0 ? 0 : 1)) % 2 });
  });
}

const segment = (name: string, len: number, r: number) =>
  primitives.capsule({ name, size: [r * 2, len, r * 2], material: legMat }).position(len / 2, 0, 0).rotate(0, 0, Math.PI / 2);

const buildLeg = (l: Leg) =>
  group(`${l.id}-yaw`, [
    group(`${l.id}-hip`, [
      primitives.sphere({ name: `${l.id}-hipball`, size: 0.2, material: jointMat }),
      segment(`${l.id}-upper`, L1, 0.075),
      group(`${l.id}-knee`, [
        primitives.sphere({ name: `${l.id}-kneeball`, size: 0.18, material: jointMat }),
        segment(`${l.id}-lower`, L2, 0.055),
        primitives.sphere({ name: `${l.id}-foot`, size: 0.12, material: legMat }).position(L2, 0, 0)
      ], { position: [L1, 0, 0] }).runtime({ id: `${l.id}-knee`, mutable: true })
    ]).runtime({ id: `${l.id}-hip`, mutable: true })
  ], { position: [l.side * 0.33, 0, l.z] }).runtime({ id: `${l.id}-yaw`, mutable: true });

const spider = group("spider", [
  // cephalothorax
  primitives.sphere({ name: "thorax", size: [0.9, 0.55, 1.05], material: bodyMat }).position(0, 0, 0.05),
  primitives.sphere({ name: "head", size: [0.55, 0.42, 0.45], material: bodyMat }).position(0, 0.04, 0.6),
  // abdomen
  primitives.sphere({ name: "abdomen", size: [1.1, 0.95, 1.45], material: abdMat }).position(0, 0.1, -0.95),
  primitives.sphere({ name: "abdomen-spot", size: [0.5, 0.2, 0.6], material: jointMat }).position(0, 0.5, -0.95),
  // eyes
  primitives.sphere({ name: "eye-l", size: 0.15, material: eyeMat }).position(-0.14, 0.15, 0.83),
  primitives.sphere({ name: "eye-r", size: 0.15, material: eyeMat }).position(0.14, 0.15, 0.83),
  primitives.sphere({ name: "pupil-l", size: 0.07, material: pupilMat }).position(-0.14, 0.16, 0.9),
  primitives.sphere({ name: "pupil-r", size: 0.07, material: pupilMat }).position(0.14, 0.16, 0.9),
  // fangs
  primitives.cone({ name: "fang-l", size: [0.08, 0.2, 0.08], material: jointMat }).position(-0.1, -0.12, 0.82).rotate(Math.PI, 0, 0),
  primitives.cone({ name: "fang-r", size: [0.08, 0.2, 0.08], material: jointMat }).position(0.1, -0.12, 0.82).rotate(Math.PI, 0, 0),
  ...legs.map(buildLeg)
], { position: [0, BODY_Y, 0] }).runtime({ id: "spider", mutable: true });

const app = createAuraApp("#app", {
  scene: scene()
    .add(looks.preset("product-studio", { exposureEv: -1.3 }))
    .add(primitives.plane({ name: "floor", size: [14, 1, 14], material: material.pbr({ color: "#8f95a0", roughness: 0.9 }) }))
    .add(spider)
    .camera(camera.auto({ fill: 0.75, elevation: 0.5, azimuth: 0.7 })),
  ...looks.appOptions("product-studio")
});

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function pose(time: number): void {
  const T = (time / PERIOD) % 1;
  // two footfalls per cycle, body dips as feet plant and rises mid-swing
  const bob = 0.045 * Math.cos(4 * Math.PI * T);
  const hipY = BODY_Y + bob;
  app.nodes.require("spider").setPosition(0, hipY, 0).setRotation(0.02 * Math.sin(2 * Math.PI * T), 0.04 * Math.sin(2 * Math.PI * T), 0);

  for (const l of legs) {
    const phi = (T + l.diag * 0.5) % 1;
    let s: number;
    let lift = 0;
    if (phi < 0.5) {
      s = SWING * (1 - 4 * phi); // stance: foot slides backwards relative to body
    } else {
      const u = (phi - 0.5) * 2; // swing: foot lifts, moves forward, plants
      s = -SWING * Math.cos(Math.PI * u);
      lift = LIFT * Math.sin(Math.PI * u);
    }
    const yaw = l.side > 0 ? -(l.a + s) : Math.PI + l.a + s;
    const r = REACH - 0.15 * lift;
    const dy = FOOT_Y + lift - hipY;
    const d = clamp(Math.hypot(r, dy), 0.5, L1 + L2 - 0.01);
    const a = Math.atan2(dy, r);
    const alpha = Math.acos(clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1));
    const beta = Math.acos(clamp((L1 * L1 + L2 * L2 - d * d) / (2 * L1 * L2), -1, 1));
    app.nodes.require(`${l.id}-yaw`).setRotation(0, yaw, 0);
    app.nodes.require(`${l.id}-hip`).setRotation(0, 0, a + alpha);
    app.nodes.require(`${l.id}-knee`).setRotation(0, 0, -(Math.PI - beta));
  }
}

const w = window as unknown as { __EVAL_READY__?: boolean; __TASK_STATE__?: { walking: boolean } };
const state = { walking: true };
w.__TASK_STATE__ = { walking: state.walking };
let gaitTime = 0;

window.addEventListener("keydown", (e) => {
  if (e.code !== "Space" && e.key !== " ") return;
  e.preventDefault();
  if (e.repeat) return;
  state.walking = !state.walking;
  w.__TASK_STATE__ = { walking: state.walking };
});

app.onFrame((f) => {
  // the gait clock only advances while walking, so pausing freezes the pose and resuming continues from it
  if (state.walking) gaitTime += f.dt;
  pose(gaitTime);
  w.__EVAL_READY__ = true;
});
void app.ready();
