import { camera, createAuraApp, group, looks, material, primitives, scene } from "@aura3d/engine";

declare global {
  interface Window {
    __EVAL_READY__?: boolean;
    __TASK_STATE__?: { walking: boolean };
  }
}

const PERIOD = 2; // seconds per full gait cycle (every leg steps once)
const L1 = 0.95; // upper leg segment
const L2 = 1.15; // lower leg segment
const REACH = 1.45; // horizontal hip-to-foot distance
const BODY_Y = 0.78; // body height above ground
const BOB = 0.035;
const SWING = 0.24; // foot arc half-angle (radians) around the hip
const LIFT = 0.38; // foot lift height

const bodyMat = material.pbr({ color: "#3a2a26", roughness: 0.55 });
const abdMat = material.pbr({ color: "#5a3a2e", roughness: 0.6 });
const legMat = material.pbr({ color: "#e0873a", roughness: 0.5 });
const jointMat = material.pbr({ color: "#2b2220", roughness: 0.4 });
const eyeMat = material.pbr({ color: "#f4f1ea", roughness: 0.2 });
const pupilMat = material.pbr({ color: "#0b0b0b", roughness: 0.2 });

// Right-side legs, front to back: hip z offset and rest yaw (radians, 0 = straight out to +X, negative = forward).
const LEG_Z = [0.42, 0.18, -0.06, -0.3];
const LEG_YAW = [-0.95, -0.4, 0.3, 0.85];

interface LegDef {
  id: string;
  side: 1 | -1;
  yawRest: number;
  x: number;
  z: number;
  phase: number;
}

const legs: LegDef[] = [];
for (let i = 0; i < 4; i += 1) {
  for (const side of [1, -1] as const) {
    // Opposite diagonals move together: (right i even / left i odd) in one group.
    const groupB = (i + (side === 1 ? 0 : 1)) % 2 === 1;
    legs.push({
      id: `${side === 1 ? "r" : "l"}${i}`,
      side,
      yawRest: LEG_YAW[i]!,
      x: 0.3 * side,
      z: LEG_Z[i]!,
      phase: groupB ? 0.5 : 0
    });
  }
}

const smooth = (u: number): number => 0.5 - 0.5 * Math.cos(Math.PI * u);

interface LegPose {
  yaw: number;
  hip: number;
  knee: number;
}

function legPose(def: LegDef, time: number): LegPose {
  const p = (((time / PERIOD + def.phase) % 1) + 1) % 1;
  let swing: number;
  let lift: number;
  if (p < 0.5) {
    // swing: foot lifts and moves forward
    const u = p / 0.5;
    swing = -SWING + 2 * SWING * smooth(u);
    lift = Math.sin(Math.PI * u) * LIFT;
  } else {
    // stance: foot planted, slides backward relative to the body
    const u = (p - 0.5) / 0.5;
    swing = SWING - 2 * SWING * u;
    lift = 0;
  }
  const bodyY = BODY_Y + bobAt(time);
  const y = lift - bodyY;
  const d = Math.min(Math.hypot(REACH, y), L1 + L2 - 0.001);
  const base = Math.atan2(y, Math.sqrt(Math.max(d * d - y * y, 0.0001)));
  const alpha = Math.acos(Math.min(1, Math.max(-1, (L1 * L1 + d * d - L2 * L2) / (2 * L1 * d))));
  const gamma = Math.acos(Math.min(1, Math.max(-1, (L1 * L1 + L2 * L2 - d * d) / (2 * L1 * L2))));
  const yawR = def.yawRest - swing; // right-side yaw; forward = more negative
  return {
    yaw: def.side === 1 ? yawR : Math.PI - yawR,
    hip: base + alpha,
    knee: -(Math.PI - gamma)
  };
}

// Two steps (one per diagonal) per period: the body dips as each group plants.
function bobAt(time: number): number {
  return BOB * Math.cos((4 * Math.PI * time) / PERIOD);
}

function buildLeg(def: LegDef) {
  const pose = legPose(def, 0);
  const segR = 0.07;
  const lower = group(
    `${def.id}-knee`,
    [
      primitives.sphere({ name: `${def.id}-knee-ball`, size: 0.2, material: jointMat }),
      primitives
        .cylinder({ name: `${def.id}-shin`, size: [segR * 1.5, L2, segR * 1.5], material: legMat })
        .position(L2 / 2, 0, 0)
        .rotation(0, 0, Math.PI / 2),
      primitives.sphere({ name: `${def.id}-foot`, size: 0.13, material: jointMat }).position(L2, 0, 0)
    ],
    { position: [L1, 0, 0], rotation: [0, 0, pose.knee] }
  ).runtime({ id: `${def.id}-knee`, mutable: true });

  const hip = group(
    `${def.id}-hip`,
    [
      primitives.sphere({ name: `${def.id}-hip-ball`, size: 0.22, material: jointMat }),
      primitives
        .cylinder({ name: `${def.id}-thigh`, size: [segR * 2, L1, segR * 2], material: legMat })
        .position(L1 / 2, 0, 0)
        .rotation(0, 0, Math.PI / 2),
      lower
    ],
    { rotation: [0, 0, pose.hip] }
  ).runtime({ id: `${def.id}-hip`, mutable: true });

  return group(`${def.id}-yaw`, [hip], { position: [def.x, 0, def.z], rotation: [0, pose.yaw, 0] }).runtime({
    id: `${def.id}-yaw`,
    mutable: true
  });
}

const body = group(
  "body",
  [
    primitives.sphere({ name: "thorax", size: [0.85, 0.6, 1.1], material: bodyMat }).position(0, 0, 0.1),
    primitives.sphere({ name: "head", size: 0.5, material: bodyMat }).position(0, 0.02, 0.72),
    primitives.sphere({ name: "abdomen", size: [1.1, 0.95, 1.35], material: abdMat }).position(0, 0.1, -0.85),
    primitives.sphere({ name: "eye-l", size: 0.15, material: eyeMat }).position(-0.12, 0.12, 0.93),
    primitives.sphere({ name: "eye-r", size: 0.15, material: eyeMat }).position(0.12, 0.12, 0.93),
    primitives.sphere({ name: "pupil-l", size: 0.07, material: pupilMat }).position(-0.12, 0.13, 1.0),
    primitives.sphere({ name: "pupil-r", size: 0.07, material: pupilMat }).position(0.12, 0.13, 1.0),
    primitives.sphere({ name: "eye-l2", size: 0.09, material: eyeMat }).position(-0.2, 0.2, 0.84),
    primitives.sphere({ name: "eye-r2", size: 0.09, material: eyeMat }).position(0.2, 0.2, 0.84),
    primitives.cylinder({ name: "fang-l", size: [0.07, 0.22, 0.07], material: jointMat }).position(-0.09, -0.12, 0.95),
    primitives.cylinder({ name: "fang-r", size: [0.07, 0.22, 0.07], material: jointMat }).position(0.09, -0.12, 0.95),
    ...legs.map(buildLeg)
  ],
  { position: [0, BODY_Y, 0] }
).runtime({ id: "body", mutable: true });

const app = createAuraApp("#app", {
  scene: scene()
    .add(looks.preset("product-studio", { exposureEv: -1.6 }))
    .add(
      primitives.plane({
        name: "floor",
        size: [14, 1, 14],
        material: material.pbr({ color: "#a9aeb8", roughness: 0.9 })
      })
    )
    .add(body)
    .camera(camera.auto({ fill: 0.8, azimuth: 0.7, elevation: 0.5 })),
  ...looks.appOptions("product-studio")
});

let ready = false;
let walking = true;
let gaitTime = 0; // advances only while walking, so pausing freezes the pose and resuming continues from it
window.__TASK_STATE__ = { walking };
window.addEventListener("keydown", (e) => {
  if (e.code === "Space" || e.key === " ") {
    e.preventDefault();
    if (e.repeat) return;
    walking = !walking;
    window.__TASK_STATE__ = { walking };
  }
});
app.onFrame((f) => {
  if (walking) gaitTime += f.dt;
  const t = gaitTime;
  app.nodes.require("body").setPosition(0, BODY_Y + bobAt(t), 0);
  for (const def of legs) {
    const pose = legPose(def, t);
    app.nodes.require(`${def.id}-yaw`).setRotation(0, pose.yaw, 0);
    app.nodes.require(`${def.id}-hip`).setRotation(0, 0, pose.hip);
    app.nodes.require(`${def.id}-knee`).setRotation(0, 0, pose.knee);
  }
  if (!ready) {
    ready = true;
    window.__EVAL_READY__ = true;
  }
});
void app.ready();
