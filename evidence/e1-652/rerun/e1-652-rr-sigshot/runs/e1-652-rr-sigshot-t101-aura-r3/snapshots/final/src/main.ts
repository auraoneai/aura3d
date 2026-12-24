import { camera, createAuraApp, looks, material, primitives, scene } from "@aura3d/engine";

type V3 = [number, number, number];

const PERIOD = 2; // seconds per full gait cycle
const BODY_Y = 1.05;
const L1 = 1.1;
const L2 = 1.5;
const R1 = 0.085;
const R2 = 0.065;
const FOOT_Y = 0.07;
const SWING = 0.4; // fraction of the cycle spent in the air
const STRIDE = 0.4;
const LIFT = 0.55;

// leg k = 0..3 front to back, side = +1 (right, +z) or -1 (left, -z)
const HIP_X = [0.62, 0.38, 0.14, -0.12];
const REST_X = [1.25, 0.6, -0.35, -1.25];
const REST_Z = [1.95, 2.2, 2.2, 1.9];

interface Leg {
  id: string;
  k: number;
  side: number;
  offset: number;
}
const legs: Leg[] = [];
for (const side of [-1, 1]) {
  for (let k = 0; k < 4; k += 1) {
    // diagonal gait: front-left, 2nd-right, 3rd-left, 4th-right move together
    const group = (k + (side > 0 ? 1 : 0)) % 2;
    legs.push({ id: `leg${side > 0 ? "R" : "L"}${k}`, k, side, offset: group * 0.5 });
  }
}

const smooth = (x: number): number => x * x * (3 - 2 * x);

function bodyY(t: number): number {
  return BODY_Y + 0.055 * Math.cos((4 * Math.PI * t) / PERIOD);
}

interface LegPose {
  hip: V3;
  knee: V3;
  foot: V3;
}

function legPose(leg: Leg, t: number): LegPose {
  const u = (((t / PERIOD + leg.offset) % 1) + 1) % 1;
  let s: number;
  let lift = 0;
  if (u < SWING) {
    const w = u / SWING;
    s = -1 + 2 * smooth(w);
    lift = Math.sin(Math.PI * w);
  } else {
    s = 1 - (2 * (u - SWING)) / (1 - SWING);
  }
  const hip: V3 = [HIP_X[leg.k]!, bodyY(t), leg.side * 0.35];
  const foot: V3 = [
    REST_X[leg.k]! + s * STRIDE,
    FOOT_Y + lift * LIFT,
    leg.side * (REST_Z[leg.k]! + lift * 0.2)
  ];
  // two-bone IK, knee bends upward
  const dx = foot[0] - hip[0];
  const dy = foot[1] - hip[1];
  const dz = foot[2] - hip[2];
  const d = Math.min(Math.hypot(dx, dy, dz), L1 + L2 - 0.01);
  const dir: V3 = [dx / d, dy / d, dz / d];
  const a = (L1 * L1 - L2 * L2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(L1 * L1 - a * a, 0));
  let ux = -dir[0] * dir[1];
  let uy = 1 - dir[1] * dir[1];
  let uz = -dir[2] * dir[1];
  const ul = Math.hypot(ux, uy, uz) || 1;
  ux /= ul;
  uy /= ul;
  uz /= ul;
  const knee: V3 = [
    hip[0] + dir[0] * a + ux * h,
    hip[1] + dir[1] * a + uy * h,
    hip[2] + dir[2] * a + uz * h
  ];
  return { hip, knee, foot };
}

// Transform for a Y-axis cylinder of given length spanning p -> q.
function span(p: V3, q: V3): { pos: V3; rot: V3 } {
  const dx = q[0] - p[0];
  const dy = q[1] - p[1];
  const dz = q[2] - p[2];
  const len = Math.hypot(dx, dy, dz) || 1;
  // Engine Euler order is ZYX (R = Rz * Ry * Rx). With y = 0: Rx tips +Y toward +Z, Rz then swings it in the XY plane.
  const c = Math.asin(Math.max(-1, Math.min(1, dz / len)));
  const a = Math.atan2(-dx, dy);
  return { pos: [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2], rot: [c, 0, a] };
}

const legMat = material.pbr({ color: "#3a2a22", roughness: 0.55 });
const jointMat = material.pbr({ color: "#c2552b", roughness: 0.4 });
const bodyMat = material.pbr({ color: "#4a2f26", roughness: 0.45 });
const markMat = material.pbr({ color: "#d9a441", roughness: 0.4 });
const eyeMat = material.pbr({ color: "#0b0b0d", roughness: 0.1 });

let sc = scene().add(looks.preset("product-studio", { exposureEv: -1.3 }));
sc = sc.add(
  primitives.plane({
    name: "floor",
    size: [16, 1, 16],
    material: material.pbr({ color: "#b4b8c0", roughness: 0.9 })
  })
);

for (const leg of legs) {
  const p = legPose(leg, 0);
  const s1 = span(p.hip, p.knee);
  const s2 = span(p.knee, p.foot);
  sc = sc.add(
    primitives
      .cylinder({ name: `${leg.id}a`, size: [R1 * 2, L1, R1 * 2], material: legMat })
      .position(...s1.pos).rotation(...s1.rot)
      .runtime({ id: `${leg.id}a`, mutable: true })
  );
  sc = sc.add(
    primitives
      .cylinder({ name: `${leg.id}b`, size: [R2 * 2, L2, R2 * 2], material: legMat })
      .position(...s2.pos).rotation(...s2.rot)
      .runtime({ id: `${leg.id}b`, mutable: true })
  );
  sc = sc.add(
    primitives
      .sphere({ name: `${leg.id}k`, size: R1 * 2.6, material: jointMat })
      .position(...p.knee)
      .runtime({ id: `${leg.id}k`, mutable: true })
  );
  sc = sc.add(
    primitives
      .sphere({ name: `${leg.id}h`, size: R1 * 2.4, material: jointMat })
      .position(...p.hip)
      .runtime({ id: `${leg.id}h`, mutable: true })
  );
}

// Body parts: offsets relative to the bobbing body height.
interface Part {
  id: string;
  pos: V3; // x, y offset from BODY_Y, z
  size: V3;
  mat: ReturnType<typeof material.pbr>;
}
const parts: Part[] = [
  { id: "thorax", pos: [0.4, 0, 0], size: [1.1, 0.75, 0.9], mat: bodyMat },
  { id: "abdomen", pos: [-0.75, 0.12, 0], size: [1.6, 1.15, 1.25], mat: bodyMat },
  { id: "stripe", pos: [-0.75, 0.62, 0], size: [0.9, 0.3, 0.55], mat: markMat },
  { id: "jawL", pos: [0.95, -0.2, -0.2], size: [0.2, 0.3, 0.14], mat: jointMat },
  { id: "jawR", pos: [0.95, -0.2, 0.2], size: [0.2, 0.3, 0.14], mat: jointMat },
  { id: "eyeL1", pos: [0.83, 0.2, -0.17], size: [0.17, 0.17, 0.17], mat: eyeMat },
  { id: "eyeR1", pos: [0.83, 0.2, 0.17], size: [0.17, 0.17, 0.17], mat: eyeMat },
  { id: "eyeL2", pos: [0.72, 0.34, -0.3], size: [0.13, 0.13, 0.13], mat: eyeMat },
  { id: "eyeR2", pos: [0.72, 0.34, 0.3], size: [0.13, 0.13, 0.13], mat: eyeMat }
];
for (const part of parts) {
  sc = sc.add(
    primitives
      .sphere({ name: part.id, size: part.size, material: part.mat })
      .position(part.pos[0], BODY_Y + part.pos[1], part.pos[2])
      .runtime({ id: part.id, mutable: true })
  );
}

const app = createAuraApp("#app", {
  scene: sc.camera(camera.auto({ angle: "three-quarter", fill: 0.8 })),
  ...looks.appOptions("product-studio")
});

let ready = false;
let walking = true;
let animTime = 0;
const state = { walking };
(window as unknown as { __TASK_STATE__: { walking: boolean } }).__TASK_STATE__ = state;
window.addEventListener("keydown", (e) => {
  if (e.code === "Space" || e.key === " ") {
    e.preventDefault();
    if (e.repeat) return;
    walking = !walking;
    state.walking = walking;
  }
});

app.onFrame((f) => {
  if (walking) animTime += f.dt;
  const t = animTime;
  const by = bodyY(t) - BODY_Y;
  for (const part of parts) {
    app.nodes.require(part.id).setPosition(part.pos[0], BODY_Y + by + part.pos[1], part.pos[2]);
  }
  for (const leg of legs) {
    const p = legPose(leg, t);
    const s1 = span(p.hip, p.knee);
    const s2 = span(p.knee, p.foot);
    app.nodes.require(`${leg.id}a`).setPosition(...s1.pos).setRotation(...s1.rot);
    app.nodes.require(`${leg.id}b`).setPosition(...s2.pos).setRotation(...s2.rot);
    app.nodes.require(`${leg.id}k`).setPosition(...p.knee);
    app.nodes.require(`${leg.id}h`).setPosition(...p.hip);
  }
  if (!ready) {
    ready = true;
    (window as unknown as { __EVAL_READY__?: boolean }).__EVAL_READY__ = true;
  }
});
void app.ready();
