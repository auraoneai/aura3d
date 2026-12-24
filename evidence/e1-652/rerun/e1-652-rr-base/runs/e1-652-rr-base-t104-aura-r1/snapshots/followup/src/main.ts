import { camera, createAuraApp, looks, material, primitives, scene } from "@aura3d/engine";

type Status = "playing" | "won" | "lost";
declare global {
  interface Window {
    __TASK_STATE__: { status: Status; score: number; height: number; paused: boolean };
    __TASK_READY__?: boolean;
    __EVAL_READY__?: boolean;
  }
}

const LOOK = "product-studio";
const SLAB_H = 0.4;
const BASE_W = 3;
const WIN_HEIGHT = 25;
const PERFECT_TOL = 0.12;
const RANGE = 3.6;
const POOL = WIN_HEIGHT + 1;
const FALLERS = 8;
const GROUND_Y = -0.02;

const slabId = (i: number): string => `slab${i}`;
const fallId = (i: number): string => `fall${i}`;
const colorFor = (level: number): string => `hsl(${(205 + level * 13) % 360}, 68%, ${58 + 6 * Math.sin(level * 0.35)}%)`;

let sc = scene();
sc = sc.add(looks.preset(LOOK, { exposureEv: -0.8 }));
sc = sc.add(
  primitives.plane({ name: "ground", size: [80, 1, 80], material: material.pbr({ color: "#3a4150", roughness: 0.95 }) })
    .position(0, GROUND_Y, 0)
);
const park = (id: string, color: string) =>
  primitives.box({ name: id, size: [1, 1, 1], material: material.pbr({ color, roughness: 0.45 }) })
    .position(0, -100, 0).runtime({ id, mutable: true });
for (let i = 0; i < POOL; i += 1) sc = sc.add(park(slabId(i), colorFor(i)));
for (let i = 0; i < FALLERS; i += 1) sc = sc.add(park(fallId(i), colorFor(0)));
sc = sc.camera(camera.perspective({ position: [7, 6, 9], target: [0, 1.5, 0], fov: 40 }));

const app = createAuraApp("#app", { scene: sc, ...looks.appOptions(LOOK) });

// ---------- HUD ----------
const hud = document.createElement("div");
hud.style.cssText =
  "position:absolute;left:8px;top:8px;padding:6px 10px;background:rgba(10,12,20,.6);color:#fff;" +
  "font:600 13px/1.5 system-ui,sans-serif;border-radius:6px;pointer-events:none;white-space:pre";
hud.id = "hud";
document.body.appendChild(hud);
const canvas = document.getElementById("app") as HTMLCanvasElement;

// ---------- Game state ----------
interface Slab { x: number; z: number; w: number; d: number; }
interface Faller { active: boolean; x: number; y: number; z: number; w: number; d: number; vy: number; vx: number; vz: number; rx: number; rz: number; wx: number; wz: number; }

let stack: Slab[] = [];
let status: Status = "playing";
let bonuses = 0;
let paused = false;
let best = 0;
let flash = "";
let flashT = 0;
// moving slab
let axis: "x" | "z" = "x";
let pos = -RANGE;
let dir = 1;
let mw = BASE_W;
let md = BASE_W;
let cx = 0;
let cz = 0;
let camY = 1.5;
let nextFaller = 0;
const fallers: Faller[] = Array.from({ length: FALLERS }, () => ({ active: false, x: 0, y: 0, z: 0, w: 1, d: 1, vy: 0, vx: 0, vz: 0, rx: 0, rz: 0, wx: 0, wz: 0 }));

const height = (): number => stack.length - 1;
const score = (): number => height() + bonuses;
const speed = (): number => Math.min(2.2 + 0.35 * Math.floor(height() / 3), 6);
const slabY = (level: number): number => level * SLAB_H + SLAB_H / 2;

function publish(): void {
  window.__TASK_STATE__ = { status, score: score(), height: height(), paused };
  if (score() > best) best = score();
  const msg = paused ? "Paused (press P to resume)" : status === "won" ? "You won! Click or press R to restart" : status === "lost" ? "Missed! Click or press R to restart" : "Space / click to drop";
  hud.textContent = `Score: ${score()}   Best: ${best}\nStatus: ${status}${paused ? " (Paused)" : ""}   Height: ${height()}/${WIN_HEIGHT}\n${flashT > 0 && flash && !paused ? flash : msg}`;
}

function place(i: number, x: number, y: number, z: number, w: number, d: number): void {
  app.nodes.require(slabId(i)).setPosition(x, y, z).setScale([w, SLAB_H, d]);
}

function hideAll(): void {
  for (let i = 0; i < POOL; i += 1) app.nodes.require(slabId(i)).setPosition(0, -100, 0);
  for (let i = 0; i < FALLERS; i += 1) {
    fallers[i]!.active = false;
    app.nodes.require(fallId(i)).setPosition(0, -100, 0);
  }
}

function spawnFaller(x: number, y: number, z: number, w: number, d: number, level: number, outX: number, outZ: number): void {
  const idx = nextFaller;
  nextFaller = (nextFaller + 1) % FALLERS;
  const f = fallers[idx]!;
  Object.assign(f, { active: true, x, y, z, w, d, vy: 0, vx: outX * 1.2, vz: outZ * 1.2, rx: 0, rz: 0, wx: outZ * 1.6, wz: -outX * 1.6 });
  app.nodes.require(fallId(idx)).setColor?.(colorFor(level));
  syncFaller(idx);
}

function syncFaller(i: number): void {
  const f = fallers[i]!;
  app.nodes.require(fallId(i)).setPosition(f.x, f.y, f.z).setRotation(f.rx, 0, f.rz).setScale([f.w, SLAB_H, f.d]);
}

function startMover(): void {
  const top = stack[stack.length - 1]!;
  const level = stack.length;
  axis = level % 2 === 1 ? "x" : "z";
  pos = -RANGE;
  dir = 1;
  mw = top.w;
  md = top.d;
  cx = top.x;
  cz = top.z;
  app.nodes.require(slabId(level)).setColor?.(colorFor(level));
}

function moverWorld(): { x: number; z: number } {
  return axis === "x" ? { x: cx + pos, z: cz } : { x: cx, z: cz + pos };
}

function restart(): void {
  hideAll();
  paused = false;
  stack = [{ x: 0, z: 0, w: BASE_W, d: BASE_W }];
  bonuses = 0;
  status = "playing";
  flash = "";
  flashT = 0;
  place(0, 0, slabY(0), 0, BASE_W, BASE_W);
  app.nodes.require(slabId(0)).setColor?.(colorFor(0));
  startMover();
  publish();
}

function drop(): void {
  if (status !== "playing" || paused) return;
  const top = stack[stack.length - 1]!;
  const level = stack.length;
  const m = moverWorld();
  const y = slabY(level);
  const size = axis === "x" ? mw : md;
  const topSize = axis === "x" ? top.w : top.d;
  const topC = axis === "x" ? top.x : top.z;
  const mC = axis === "x" ? m.x : m.z;
  const delta = mC - topC;
  const overlap = topSize - Math.abs(delta);
  const sgn = delta >= 0 ? 1 : -1;

  if (overlap <= 0) {
    // Complete miss: the whole slab falls.
    status = "lost";
    place(level, 0, -100, 0, 1, 1);
    spawnFaller(m.x, y, m.z, mw, md, level, axis === "x" ? sgn : 0, axis === "z" ? sgn : 0);
    publish();
    return;
  }

  let newSlab: Slab;
  if (Math.abs(delta) <= PERFECT_TOL) {
    bonuses += 1;
    flash = "Perfect! +1";
    flashT = 1.5;
    newSlab = { x: top.x, z: top.z, w: top.w, d: top.d };
  } else {
    // Overlap interval is [max(left edges), min(right edges)] along the sliding axis.
    const lo = Math.max(mC - size / 2, topC - topSize / 2);
    const hi = Math.min(mC + size / 2, topC + topSize / 2);
    const keep = hi - lo;
    const keepCenter = (lo + hi) / 2;
    const cutLo = sgn > 0 ? hi : mC - size / 2;
    const cutHi = sgn > 0 ? mC + size / 2 : lo;
    const cutW = cutHi - cutLo;
    const cutCenter = (cutLo + cutHi) / 2;
    if (axis === "x") {
      newSlab = { x: keepCenter, z: top.z, w: keep, d: md };
      if (cutW > 0.001) spawnFaller(cutCenter, y, m.z, cutW, md, level, sgn, 0);
    } else {
      newSlab = { x: top.x, z: keepCenter, w: mw, d: keep };
      if (cutW > 0.001) spawnFaller(m.x, y, cutCenter, mw, cutW, level, 0, sgn);
    }
    flash = "";
    flashT = 0;
  }
  stack.push(newSlab);
  place(level, newSlab.x, y, newSlab.z, newSlab.w, newSlab.d);
  app.nodes.require(slabId(level)).setColor?.(colorFor(level));
  if (height() >= WIN_HEIGHT) {
    status = "won";
  } else {
    startMover();
    place(stack.length, 0, -100, 0, 1, 1);
  }
  publish();
}

// ---------- Input ----------
window.addEventListener("keydown", (e) => {
  if (e.code === "Space" || e.key === " ") {
    e.preventDefault();
    if (!e.repeat) drop();
  } else if (e.code === "KeyR" || e.key === "r" || e.key === "R") {
    restart();
  } else if ((e.code === "KeyP" || e.key === "p" || e.key === "P") && !e.repeat) {
    if (status === "playing") {
      paused = !paused;
      publish();
    }
  }
});
canvas.addEventListener("click", () => {
  if (paused) return;
  if (status === "playing") drop();
  else restart();
});

// ---------- Frame ----------
let ready = false;
app.onFrame((f) => {
  const dt = paused ? 0 : Math.min(f.dt, 0.05);
  if (status === "playing" && !paused) {
    pos += dir * speed() * dt;
    if (pos > RANGE) { pos = 2 * RANGE - pos; dir = -1; }
    else if (pos < -RANGE) { pos = -2 * RANGE - pos; dir = 1; }
    const m = moverWorld();
    place(stack.length, m.x, slabY(stack.length), m.z, mw, md);
  }
  if (flashT > 0) {
    flashT -= dt;
    if (flashT <= 0) publish();
  }
  for (let i = 0; i < FALLERS; i += 1) {
    const fl = fallers[i]!;
    if (!fl.active) continue;
    fl.vy -= 18 * dt;
    fl.y += fl.vy * dt;
    fl.x += fl.vx * dt;
    fl.z += fl.vz * dt;
    fl.rx += fl.wx * dt;
    fl.rz += fl.wz * dt;
    if (fl.y < -14) {
      fl.active = false;
      app.nodes.require(fallId(i)).setPosition(0, -100, 0);
    } else {
      syncFaller(i);
    }
  }
  // Camera follows the top of the tower.
  const topY = (status === "playing" ? stack.length : stack.length - 1) * SLAB_H;
  const wantY = Math.max(1.2, topY - 1.2);
  camY += (wantY - camY) * Math.min(1, dt * 3.5);
  const az = 0.75, el = 0.5, dist = 9.5;
  app.camera?.setPose({
    position: [Math.sin(az) * Math.cos(el) * dist, camY + Math.sin(el) * dist, Math.cos(az) * Math.cos(el) * dist],
    target: [0, camY, 0],
    fov: 40
  });
  if (!ready) {
    ready = true;
    requestAnimationFrame(() => {
      window.__TASK_READY__ = true;
      window.__EVAL_READY__ = true;
    });
  }
});

restart();
void app.ready();
