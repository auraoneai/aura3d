import { camera, createAuraApp, looks, material, primitives, racketSports, scene } from "@aura3d/engine";

type V3 = [number, number, number];

const PERIOD = 2; // seconds per full gait cycle
const BODY_Y = 0.85;
const L1 = 1.1; // upper leg segment
const L2 = 1.35; // lower leg segment
const R1 = 0.09;
const R2 = 0.065;
const STRIDE = 0.3;
const LIFT = 0.45;

const legMat = material.pbr({ color: "#3b2a24", roughness: 0.55 });
const kneeMat = material.pbr({ color: "#c8561e", roughness: 0.45 });
const bodyMat = material.pbr({ color: "#2e211d", roughness: 0.5 });
const markMat = material.pbr({ color: "#d9642a", roughness: 0.5 });
const eyeMat = material.pbr({ color: "#0b0b0d", roughness: 0.1, metallic: 0.2 });

interface Leg {
  side: number; // -1 left, +1 right
  hip: V3; // relative to body centre
  foot: V3; // rest foot position in world (y = 0)
  phase: number; // 0 or 0.5
  id: string;
}

const hipZ = [0.72, 0.52, 0.32, 0.12];
const footZ = [1.2, 0.5, -0.35, -1.15];
const footX = [1.55, 1.8, 1.8, 1.55];
const legs: Leg[] = [];
for (const side of [-1, 1]) {
  for (let k = 0; k < 4; k += 1) {
    const diagonal = (k + (side > 0 ? 1 : 0)) % 2; // opposite diagonals share a phase
    legs.push({
      side,
      hip: [side * 0.32, 0, hipZ[k]!],
      foot: [side * footX[k]!, 0, footZ[k]!],
      phase: diagonal * 0.5,
      id: `leg${side < 0 ? "L" : "R"}${k}`
    });
  }
}

let sc = scene()
  .add(looks.preset("product-studio", { exposureEv: -1.3 }))
  .add(primitives.plane({ name: "floor", size: [14, 1, 14], material: material.pbr({ color: "#b9bcc4", roughness: 0.85 }) }));

const part = (id: string, shape: "sphere" | "cylinder", size: number | V3, mat: ReturnType<typeof material.pbr>) => {
  const make = shape === "sphere" ? primitives.sphere : primitives.cylinder;
  return make({ name: id, size, material: mat, castShadow: true, receiveShadow: true }).runtime({ id, mutable: true });
};

// Body: cephalothorax, abdomen, abdomen marking, eyes
sc = sc
  .add(part("thorax", "sphere", [0.8, 0.6, 0.85], bodyMat))
  .add(part("abdomen", "sphere", [1.1, 0.95, 1.4], bodyMat))
  .add(part("mark", "sphere", [0.5, 0.3, 0.7], markMat))
  .add(part("eyeL", "sphere", 0.13, eyeMat))
  .add(part("eyeR", "sphere", 0.13, eyeMat))
  .add(part("eyeL2", "sphere", 0.09, eyeMat))
  .add(part("eyeR2", "sphere", 0.09, eyeMat));

for (const leg of legs) {
  sc = sc
    .add(part(`${leg.id}a`, "cylinder", 1, legMat))
    .add(part(`${leg.id}b`, "cylinder", 1, legMat))
    .add(part(`${leg.id}k`, "sphere", R1 * 2.5, kneeMat))
    .add(part(`${leg.id}h`, "sphere", R1 * 2.4, kneeMat));
}

const app = createAuraApp("#app", {
  scene: sc.camera(camera.perspective({ position: [4.4, 3.2, 5.4], target: [0, 0.6, 0], fov: 36 })),
  ...looks.appOptions("product-studio")
});

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);
const norm = (a: V3): V3 => mul(a, 1 / (len(a) || 1));

// Place a unit-height cylinder between two points (rotation order X, Y, Z with rx = 0).
function setSegment(id: string, p: V3, q: V3, radius: number) {
  racketSports.orientCylinderBetween(app.nodes.require(id), p, q, radius, radius);
}

function smooth(u: number) {
  return 0.5 - 0.5 * Math.cos(Math.PI * u);
}

function update(time: number) {
  const t = time / PERIOD;
  // Two steps per cycle (one per diagonal group), so bob at twice the gait frequency.
  const bob = 0.05 * Math.cos(4 * Math.PI * t);
  const cy = BODY_Y + bob;

  app.nodes.require("thorax").setPosition(0, cy, 0.45);
  app.nodes.require("abdomen").setPosition(0, cy + 0.12, -0.7).setRotation(0.18 + 0.02 * Math.sin(4 * Math.PI * t), 0, 0);
  app.nodes.require("mark").setPosition(0, cy + 0.5, -0.75).setRotation(0.18, 0, 0);
  app.nodes.require("eyeL").setPosition(-0.13, cy + 0.17, 0.85);
  app.nodes.require("eyeR").setPosition(0.13, cy + 0.17, 0.85);
  app.nodes.require("eyeL2").setPosition(-0.26, cy + 0.12, 0.74);
  app.nodes.require("eyeR2").setPosition(0.26, cy + 0.12, 0.74);

  for (const leg of legs) {
    const p = (((t + leg.phase) % 1) + 1) % 1;
    let zOff: number;
    let lift = 0;
    if (p < 0.5) {
      zOff = STRIDE * (1 - 4 * p); // stance: foot slides back
    } else {
      const u = (p - 0.5) * 2; // swing: lift, move forward, plant
      zOff = -STRIDE + 2 * STRIDE * smooth(u);
      lift = LIFT * Math.sin(Math.PI * u);
    }
    const foot: V3 = [leg.foot[0] + leg.side * 0.05 * lift, lift, leg.foot[2] + zOff];
    const hip: V3 = [leg.hip[0], cy, leg.hip[2]];

    // Two-bone IK with the knee pushed up and outward.
    const toFoot = sub(foot, hip);
    const dist = Math.min(len(toFoot), L1 + L2 - 0.01);
    const u = norm(toFoot);
    const a = (L1 * L1 - L2 * L2 + dist * dist) / (2 * dist);
    const h = Math.sqrt(Math.max(L1 * L1 - a * a, 0));
    const pole: V3 = [leg.side * 0.35, 1, 0];
    const n = norm(sub(pole, mul(u, dot(pole, u))));
    const knee = add(add(hip, mul(u, a)), mul(n, h));

    setSegment(`${leg.id}a`, hip, knee, R1);
    setSegment(`${leg.id}b`, knee, foot, R2);
    app.nodes.require(`${leg.id}k`).setPosition(knee[0], knee[1], knee[2]);
    app.nodes.require(`${leg.id}h`).setPosition(hip[0], hip[1], hip[2]);
  }
}

const taskState = { walking: true };
window.__TASK_STATE__ = taskState;
window.addEventListener("keydown", (e) => {
  if (e.code === "Space" || e.key === " ") {
    e.preventDefault();
    if (!e.repeat) taskState.walking = !taskState.walking;
  }
});

// Own gait clock: advances only while walking, so pausing freezes the pose and resuming continues from it.
let gaitTime = 0;
let ready = false;
app.onFrame((f) => {
  if (taskState.walking) gaitTime += f.dt;
  update(gaitTime);
  if (!ready) {
    ready = true;
    window.__EVAL_READY__ = true;
  }
});
void app.ready();

declare global {
  interface Window {
    __EVAL_READY__?: boolean;
    __TASK_STATE__?: { walking: boolean };
  }
}
