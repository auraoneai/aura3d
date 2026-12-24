import { camera, createAuraApp, looks, material, primitives, scene } from "@aura3d/engine";

type Status = "playing" | "won" | "lost";

declare global {
  interface Window {
    __TASK_STATE__?: { status: Status; score: number; height: number; paused: boolean };
    __TASK_READY__?: boolean;
    __EVAL_READY__?: boolean;
  }
}

const SLAB_H = 0.5;
const BASE_W = 3;
const DEPTH = 3;
const RANGE = 4.2; // slide centre travels between -RANGE and +RANGE
const WIN_HEIGHT = 25;
const PERFECT_TOL = 0.08;
const BONUS = 1;
const POOL_STACK = WIN_HEIGHT + 1; // base + 25
const POOL_FALL = 12;
const LOOK = "outdoor-day";

const slabColor = (level: number): string => `hsl(${(200 + level * 11) % 360}, 68%, ${56 + 6 * Math.sin(level * 0.35)}%)`;

// ---------- scene ----------
const mkBox = (id: string, color: string) =>
  primitives
    .box({ name: id, size: 1, material: material.pbr({ color, roughness: 0.55 }) })
    .position(0, -50, 0)
    .runtime({ id, mutable: true });

let sc = scene().add(looks.preset(LOOK, { exposureEv: -0.8 })).add(
  primitives
    .plane({ name: "floor", size: [14, 1, 14], material: material.pbr({ color: "#4b5563", roughness: 0.95 }) })
    .position(0, -0.01, 0)
);
for (let i = 0; i < POOL_STACK; i += 1) sc = sc.add(mkBox(`s${i}`, "#4aa3ff"));
sc = sc.add(mkBox("mover", "#4aa3ff"));
for (let i = 0; i < POOL_FALL; i += 1) sc = sc.add(mkBox(`f${i}`, "#4aa3ff"));

const CAM_OFFSET: [number, number, number] = [6.5, 3.2, 6.5];
const app = createAuraApp("#app", {
  scene: sc.camera(camera.perspective({ position: [CAM_OFFSET[0], 3 + CAM_OFFSET[1], CAM_OFFSET[2]], target: [0, 3, 0], fov: 42 })),
  ...looks.appOptions(LOOK)
});

// ---------- HUD ----------
const hud = document.createElement("div");
hud.style.cssText = "width:640px;box-sizing:border-box;padding:6px 10px;display:flex;justify-content:space-between;background:#111827;color:#fff;font:14px system-ui,sans-serif";
const elScore = document.createElement("span");
const elBest = document.createElement("span");
const elStatus = document.createElement("span");
hud.append(elScore, elBest, elStatus);
document.body.appendChild(hud);
const hint = document.createElement("div");
hint.style.cssText = "width:640px;box-sizing:border-box;padding:2px 10px;color:#9ca3af;font:12px system-ui,sans-serif";
hint.textContent = "Space / click: drop slab. R or click after game over: restart. P: pause.";
document.body.appendChild(hint);

// ---------- game state ----------
interface Slab { x: number; w: number }
interface Piece { active: boolean; x: number; y: number; vx: number; vy: number; rx: number; rz: number; vrx: number; vrz: number; w: number; lvl: number }

let status: Status = "playing";
let score = 0;
let paused = false;
let best = 0;
let stack: Slab[] = [];
let moverX = 0;
let moverW = BASE_W;
let moverDir = 1;
let camY = 0;
const pieces: Piece[] = Array.from({ length: POOL_FALL }, () => ({ active: false, x: 0, y: 0, vx: 0, vy: 0, rx: 0, rz: 0, vrx: 0, vrz: 0, w: 1, lvl: 0 }));

const level = (): number => stack.length - 1; // stacked slabs, excluding base
const speed = (): number => Math.min(2.6 + Math.floor(level() / 3) * 0.45, 7.5);
const slabY = (i: number): number => i * SLAB_H + SLAB_H / 2;

function publish(): void {
  window.__TASK_STATE__ = { status, score, height: level(), paused };
  elScore.textContent = `Score: ${score}`;
  elBest.textContent = `Best: ${best}`;
  elStatus.textContent = paused ? `Status: ${status} (Paused)` : `Status: ${status}`;
}

function setSlab(i: number, s: Slab): void {
  app.nodes.require(`s${i}`).setPosition(s.x, slabY(i), 0).setScale([s.w, SLAB_H, DEPTH]).setColor?.(slabColor(i));
}

function showMover(): void {
  const i = stack.length;
  const h = app.nodes.require("mover");
  h.setPosition(moverX, slabY(i), 0).setScale([moverW, SLAB_H, DEPTH]).setColor?.(slabColor(i));
  h.setVisible(true);
}

function spawnPiece(x: number, w: number, lvl: number, dirSign: number): void {
  const p = pieces.find((q) => !q.active) ?? pieces[0]!;
  p.active = true;
  p.x = x;
  p.y = slabY(lvl);
  p.vx = dirSign * 1.2;
  p.vy = 0.5;
  p.rx = 0;
  p.rz = 0;
  p.vrx = 0.6;
  p.vrz = -dirSign * 2.2;
  p.w = w;
  p.lvl = lvl;
  const idx = pieces.indexOf(p);
  app.nodes.require(`f${idx}`).setScale([w, SLAB_H, DEPTH]).setColor?.(slabColor(lvl)).setVisible(true);
}

function restart(): void {
  paused = false;
  status = "playing";
  score = 0;
  stack = [{ x: 0, w: BASE_W }];
  for (let i = 0; i < POOL_STACK; i += 1) {
    if (i === 0) setSlab(0, stack[0]!);
    else app.nodes.require(`s${i}`).setVisible(false);
  }
  pieces.forEach((p, i) => {
    p.active = false;
    app.nodes.require(`f${i}`).setVisible(false);
  });
  moverW = BASE_W;
  moverX = -RANGE;
  moverDir = 1;
  showMover();
  publish();
}

function drop(): void {
  if (status !== "playing" || paused) return;
  const prev = stack[stack.length - 1]!;
  const lvl = stack.length;
  const half = moverW / 2;
  const left = Math.max(moverX - half, prev.x - prev.w / 2);
  const right = Math.min(moverX + half, prev.x + prev.w / 2);
  const overlap = right - left;
  const mover = app.nodes.require("mover");

  if (overlap <= 0) {
    // complete miss: whole slab falls
    spawnPiece(moverX, moverW, lvl, moverX >= prev.x ? 1 : -1);
    mover.setVisible(false);
    status = "lost";
    best = Math.max(best, score);
    publish();
    return;
  }

  let placed: Slab;
  if (Math.abs(moverX - prev.x) <= PERFECT_TOL) {
    placed = { x: prev.x, w: prev.w };
    score += 1 + BONUS;
  } else {
    placed = { x: (left + right) / 2, w: overlap };
    const cutW = moverW - overlap;
    const side = moverX > prev.x ? 1 : -1;
    const cutX = side > 0 ? right + cutW / 2 : left - cutW / 2;
    spawnPiece(cutX, cutW, lvl, side);
    score += 1;
  }
  stack.push(placed);
  setSlab(lvl, placed);
  app.nodes.require(`s${lvl}`).setVisible(true);
  best = Math.max(best, score);

  if (level() >= WIN_HEIGHT) {
    status = "won";
    mover.setVisible(false);
    publish();
    return;
  }
  moverW = placed.w;
  moverX = moverDir > 0 ? -RANGE : RANGE; // enter from the side it is heading away from
  moverDir = -moverDir;
  showMover();
  publish();
}

function onAction(): void {
  if (paused) return;
  if (status === "playing") drop();
  else restart();
}

function togglePause(): void {
  if (status !== "playing") return;
  paused = !paused;
  publish();
}

window.addEventListener("keydown", (e) => {
  if (e.code === "Space") {
    e.preventDefault();
    if (e.repeat) return;
    drop();
  } else if (e.code === "KeyR") {
    restart();
  } else if (e.code === "KeyP") {
    if (!e.repeat) togglePause();
  }
});
const canvas = document.getElementById("app") as HTMLCanvasElement;
canvas.addEventListener("pointerdown", (e) => {
  e.preventDefault();
  onAction();
});

// ---------- frame ----------
let firstFrame = true;
app.onFrame((f) => {
  const dt = paused ? 0 : Math.min(f.dt, 0.05);

  if (status === "playing" && !paused) {
    moverX += moverDir * speed() * dt;
    if (moverX > RANGE) { moverX = RANGE; moverDir = -1; }
    else if (moverX < -RANGE) { moverX = -RANGE; moverDir = 1; }
    app.nodes.require("mover").setPosition(moverX, slabY(stack.length), 0);
  }

  pieces.forEach((p, i) => {
    if (!p.active) return;
    p.vy -= 18 * dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.rx += p.vrx * dt;
    p.rz += p.vrz * dt;
    const h = app.nodes.require(`f${i}`);
    h.setPosition(p.x, p.y, 0).setRotation(p.rx, 0, p.rz);
    if (p.y < -25) {
      p.active = false;
      h.setVisible(false);
    }
  });

  // camera rises with tower
  const topY = (stack.length + (status === "playing" ? 1 : 0)) * SLAB_H;
  const targetY = Math.max(0.9, topY - 1.4);
  camY += (targetY - camY) * Math.min(1, dt * 4);
  const dist = 1 + Math.max(0, level() - 10) * 0.012;
  app.camera?.setPose(
    { position: [CAM_OFFSET[0] * dist, camY + CAM_OFFSET[1], CAM_OFFSET[2] * dist], target: [0, camY, 0], fov: 42 },
    { cut: true }
  );

  if (firstFrame) {
    firstFrame = false;
    requestAnimationFrame(() => {
      window.__TASK_READY__ = true;
      window.__EVAL_READY__ = true;
    });
  }
});

restart();
camY = 0.9;
void app.ready();
