import { camera, createAuraApp, group, looks, material, primitives, scene } from "@aura3d/engine";

declare global {
  interface Window {
    __EVAL_READY__?: boolean;
    __TASK_STATE__?: { walking: boolean };
  }
}

const PERIOD = 2; // seconds per full gait cycle
const L1 = 1.0; // upper leg length
const L2 = 1.5; // lower leg length
const HIP_Y = 0.7; // body height above ground
const E0 = 0.65; // upper segment elevation at rest (rad)
const K0 = -1.7; // knee bend at rest (rad); lower segment points down
const SWING = 0.3; // half sweep of a leg (rad)
const BASE = [0.62, 0.22, -0.22, -0.62]; // leg direction relative to sideways, front to back

const bodyMat = material.pbr({ color: "#4a3326", roughness: 0.55 });
const legMat = material.pbr({ color: "#2f2a2a", roughness: 0.5 });
const jointMat = material.pbr({ color: "#b5472f", roughness: 0.45 });
const eyeMat = material.pbr({ color: "#f4efe6", roughness: 0.2 });
const markMat = material.pbr({ color: "#c0532f", roughness: 0.5 });

interface Leg {
  upper: string;
  knee: string;
  swing: string;
  side: number;
  index: number;
}
const legs: Leg[] = [];

function buildLeg(side: number, index: number) {
  const id = `leg${side > 0 ? "R" : "L"}${index}`;
  const a = BASE[index]!;
  const yaw = side > 0 ? -a : Math.PI + a;
  const hipX = side * 0.42;
  const hipZ = a * 0.55;
  legs.push({ upper: `${id}-up`, knee: `${id}-knee`, swing: `${id}-sw`, side, index });

  const lower = group(`${id}-lowerSeg`, [
    primitives.cylinder({ name: `${id}-lowerMesh`, size: [0.1, L2, 0.1], material: legMat }).position(L2 / 2, 0, 0).rotation(0, 0, -Math.PI / 2),
    primitives.sphere({ name: `${id}-foot`, size: 0.12, material: legMat }).position(L2, 0, 0)
  ]);
  const knee = group(`${id}-kneeJoint`, [
    primitives.sphere({ name: `${id}-kneeBall`, size: 0.2, material: jointMat }),
    lower
  ]).position(L1, 0, 0).runtime({ id: `${id}-knee`, mutable: true });
  const upper = group(`${id}-upperSeg`, [
    primitives.cylinder({ name: `${id}-upperMesh`, size: [0.14, L1, 0.14], material: legMat }).position(L1 / 2, 0, 0).rotation(0, 0, -Math.PI / 2),
    knee
  ]).runtime({ id: `${id}-up`, mutable: true });
  const swing = group(`${id}-swingPivot`, [
    primitives.sphere({ name: `${id}-hip`, size: 0.24, material: jointMat }),
    upper
  ]).runtime({ id: `${id}-sw`, mutable: true });
  return group(`${id}-root`, [swing], { position: [hipX, 0, hipZ], rotation: [0, yaw, 0] });
}

const legNodes = [1, -1].flatMap((side) => [0, 1, 2, 3].map((i) => buildLeg(side, i)));

const spider = group("spider", [
  primitives.sphere({ name: "thorax", size: [0.95, 0.7, 1.05], material: bodyMat }).position(0, 0, 0.0),
  primitives.sphere({ name: "head", size: [0.6, 0.5, 0.5], material: bodyMat }).position(0, 0.05, 0.7),
  primitives.sphere({ name: "abdomen", size: [1.25, 1.0, 1.6], material: bodyMat }).position(0, 0.15, -1.0),
  primitives.sphere({ name: "mark", size: [0.5, 0.2, 0.7], material: markMat }).position(0, 0.62, -1.0),
  primitives.sphere({ name: "eyeL", size: 0.13, material: eyeMat }).position(-0.14, 0.17, 0.93),
  primitives.sphere({ name: "eyeR", size: 0.13, material: eyeMat }).position(0.14, 0.17, 0.93),
  primitives.sphere({ name: "eyeL2", size: 0.09, material: eyeMat }).position(-0.24, 0.1, 0.88),
  primitives.sphere({ name: "eyeR2", size: 0.09, material: eyeMat }).position(0.24, 0.1, 0.88),
  ...legNodes
]).position(0, HIP_Y, 0).runtime({ id: "spider", mutable: true });

const app = createAuraApp("#app", {
  scene: scene()
    .add(looks.preset("product-studio", { exposureEv: -1.6 }))
    .add(primitives.plane({ name: "floor", size: [14, 1, 14], material: material.pbr({ color: "#9a9ea8", roughness: 0.9 }) }))
    .add(spider)
    .camera(camera.auto({ angle: "three-quarter", fill: 0.62 })),
  ...looks.appOptions("product-studio")
});

const TAU = Math.PI * 2;

const state = { walking: true };
window.__TASK_STATE__ = { walking: state.walking };
let gaitTime = 0;

window.addEventListener("keydown", (e) => {
  if (e.code !== "Space" && e.key !== " ") return;
  e.preventDefault();
  if (e.repeat) return;
  state.walking = !state.walking;
  window.__TASK_STATE__ = { walking: state.walking };
});

app.onFrame((f) => {
  if (state.walking) gaitTime = (gaitTime + f.dt) % PERIOD;
  const t = gaitTime / PERIOD;
  const bob = 0.035 * Math.cos(2 * TAU * t);
  app.nodes.require("spider").setPosition(0, HIP_Y + bob, 0);

  for (const leg of legs) {
    // Diagonal pairs: (R0, L1, R2, L3) vs (L0, R1, L2, R3).
    const diagonal = (leg.index + (leg.side > 0 ? 0 : 1)) % 2;
    const p = (((t + diagonal * 0.5) % 1) + 1) % 1;
    let fwd: number;
    let lift = 0;
    if (p < 0.5) {
      const q = p / 0.5; // swing: lift, move forward, plant
      fwd = -SWING * Math.cos(Math.PI * q);
      lift = Math.sin(Math.PI * q);
    } else {
      const q = (p - 0.5) / 0.5; // stance: foot slides back on the ground
      fwd = SWING - 2 * SWING * q;
    }
    const elev = E0 + lift * 0.45;
    const knee = K0 - lift * 0.2;
    app.nodes.require(leg.swing).setRotation(0, -leg.side * fwd, 0);
    app.nodes.require(leg.upper).setRotation(0, 0, elev);
    app.nodes.require(leg.knee).setRotation(0, 0, knee);
  }
  window.__EVAL_READY__ = true;
});

void app.ready();
