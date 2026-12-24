import { camera, createAuraApp, looks, material, primitives, scene } from "@aura3d/engine";

type Status = "playing" | "won" | "lost";

declare global {
  interface Window {
    __TASK_STATE__?: { status: Status; score: number; height: number; paused: boolean };
    __TASK_READY__?: boolean;
    __EVAL_READY__?: boolean;
  }
}

const LOOK = "illustrated";
const SLAB_H = 0.4;
const SLAB_D = 2.6;
const START_W = 3;
const AMP = 3.4;
const WIN_AT = 25;
const PERFECT_TOL = 0.1;
const POOL = WIN_AT + 3;
const DEBRIS = 24;

// ---- scene -----------------------------------------------------------------
let sceneBuilder = scene().add(looks.preset(LOOK, { exposureEv: -0.6 }));
sceneBuilder = sceneBuilder.add(
  primitives.plane({ name: "ground", size: [60, 1, 60], material: material.pbr({ color: "#2b3a4a", roughness: 0.9 }) })
);
for (let i = 0; i < POOL; i += 1) {
  sceneBuilder = sceneBuilder.add(
    primitives
      .box({ name: `slab${i}`, size: 1, material: material.pbr({ color: "#ffffff", roughness: 0.45 }) })
      .position(0, -50, 0)
      .runtime({ id: `s${i}`, mutable: true })
  );
}
for (let j = 0; j < DEBRIS; j += 1) {
  sceneBuilder = sceneBuilder.add(
    primitives
      .box({ name: `debris${j}`, size: 1, material: material.pbr({ color: "#ffffff", roughness: 0.45 }) })
      .position(0, -50, 0)
      .runtime({ id: `d${j}`, mutable: true })
  );
}
const app = createAuraApp("#app", {
  scene: sceneBuilder.camera(camera.perspective({ position: [7.5, 6, 7.5], target: [0, 1, 0], fov: 40 })),
  ...looks.appOptions(LOOK)
});

// ---- HUD (DOM, outside the canvas) -------------------------------------------
const hud = document.createElement("div");
hud.id = "hud";
hud.style.cssText =
  "width:640px;box-sizing:border-box;display:flex;gap:18px;align-items:center;padding:6px 10px;" +
  "background:#10121a;color:#e8ecff;font:14px/1.3 system-ui,sans-serif";
hud.innerHTML =
  '<span>Score: <b id="hud-score">0</b></span>' +
  '<span>Best: <b id="hud-best">0</b></span>' +
  '<span>Status: <b id="hud-status">playing</b></span>' +
  '<span style="margin-left:auto;opacity:.65;font-size:12px">Space / click: drop · P: pause · R: restart</span>';
document.body.appendChild(hud);
const elScore = document.getElementById("hud-score") as HTMLElement;
const elBest = document.getElementById("hud-best") as HTMLElement;
const elStatus = document.getElementById("hud-status") as HTMLElement;

// ---- game state --------------------------------------------------------------
interface Slab { x: number; w: number }
interface Piece { x: number; y: number; vx: number; vy: number; rz: number; vr: number; live: boolean }

let status: Status = "playing";
let paused = false;
let score = 0;
let best = 0;
let stack: Slab[] = [];
let phase = 0;
let moverX = 0;
let camY = 1;
let nextDebris = 0;
const pieces: Piece[] = Array.from({ length: DEBRIS }, () => ({ x: 0, y: -50, vx: 0, vy: 0, rz: 0, vr: 0, live: false }));
let initialised = false;

const colorFor = (level: number): string => `hsl(${(210 + level * 13) % 360}, 72%, ${56 + 6 * Math.sin(level * 0.35)}%)`;
const slabY = (level: number): number => SLAB_H * (level + 0.5);
const height = (): number => stack.length - 1;

function syncState(): void {
  best = Math.max(best, score);
  window.__TASK_STATE__ = { status, score, height: height(), paused };
  elScore.textContent = String(score);
  elBest.textContent = String(best);
  elStatus.textContent = paused ? "Paused" : status;
}

function placeSlab(level: number, x: number, w: number): void {
  const h = app.nodes.require(`s${level}`);
  h.setVisible(true);
  h.setPosition(x, slabY(level), 0);
  h.setScale([w, SLAB_H, SLAB_D]);
  h.setColor?.(colorFor(level));
}

function showMover(): void {
  const level = stack.length;
  const prev = stack[level - 1] as Slab;
  const h = app.nodes.require(`s${level}`);
  h.setVisible(true);
  h.setScale([prev.w, SLAB_H, SLAB_D]);
  h.setColor?.(colorFor(level));
  h.setPosition(moverX, slabY(level), 0);
}

function spawnDebris(x: number, w: number, level: number, dir: number): void {
  const j = nextDebris;
  nextDebris = (nextDebris + 1) % DEBRIS;
  const p = pieces[j] as Piece;
  p.x = x;
  p.y = slabY(level);
  p.vx = dir * 1.6;
  p.vy = 1.5;
  p.rz = 0;
  p.vr = -dir * 1.8;
  p.live = true;
  const h = app.nodes.require(`d${j}`);
  h.setVisible(true);
  h.setScale([w, SLAB_H, SLAB_D]);
  h.setColor?.(colorFor(level));
  h.setPosition(x, p.y, 0);
  h.setRotation(0, 0, 0);
}

function reset(): void {
  for (let i = 0; i < POOL; i += 1) app.nodes.require(`s${i}`).setVisible(false);
  for (let j = 0; j < DEBRIS; j += 1) {
    (pieces[j] as Piece).live = false;
    app.nodes.require(`d${j}`).setVisible(false);
  }
  status = "playing";
  paused = false;
  score = 0;
  stack = [{ x: 0, w: START_W }];
  placeSlab(0, 0, START_W);
  phase = -Math.PI / 2;
  moverX = AMP * Math.sin(phase);
  camY = 1;
  showMover();
  syncState();
}

function speedFor(stacked: number): number {
  return Math.min(3.4, 1.4 + 0.16 * Math.floor(stacked / 3));
}

function togglePause(): void {
  if (status !== "playing") return;
  paused = !paused;
  syncState();
}

function drop(): void {
  if (status !== "playing" || paused) return;
  const level = stack.length;
  const prev = stack[level - 1] as Slab;
  const w = prev.w;
  const left = Math.max(moverX - w / 2, prev.x - prev.w / 2);
  const right = Math.min(moverX + w / 2, prev.x + prev.w / 2);
  const overlap = right - left;
  const mover = app.nodes.require(`s${level}`);

  if (overlap <= 0) {
    mover.setVisible(false);
    spawnDebris(moverX, w, level, moverX >= prev.x ? 1 : -1);
    status = "lost";
    syncState();
    return;
  }

  if (Math.abs(moverX - prev.x) <= PERFECT_TOL) {
    stack.push({ x: prev.x, w: prev.w });
    placeSlab(level, prev.x, prev.w);
    score += 2; // slab + perfect bonus
  } else {
    const cx = (left + right) / 2;
    stack.push({ x: cx, w: overlap });
    placeSlab(level, cx, overlap);
    const dir = moverX >= prev.x ? 1 : -1;
    const overW = w - overlap;
    const overX = dir > 0 ? right + overW / 2 : left - overW / 2;
    spawnDebris(overX, overW, level, dir);
    score += 1;
  }

  if (stack.length - 1 >= WIN_AT) {
    status = "won";
    syncState();
    return;
  }
  moverX = AMP * Math.sin(phase);
  showMover();
  syncState();
}

// ---- input -------------------------------------------------------------------
window.addEventListener("keydown", (e) => {
  if (!initialised) return;
  if (e.code === "Space") {
    e.preventDefault();
    if (!e.repeat) drop();
  } else if (e.code === "KeyR") {
    reset();
  } else if (e.code === "KeyP") {
    if (!e.repeat) togglePause();
  }
});
const canvas = document.getElementById("app") as HTMLCanvasElement;
canvas.addEventListener("pointerdown", (e) => {
  if (!initialised) return;
  e.preventDefault();
  if (status === "playing") drop();
  else reset();
  // while paused, drop() is a no-op
});

// ---- frame -------------------------------------------------------------------
let frames = 0;
app.onFrame((f) => {
  if (!initialised) {
    initialised = true;
    reset();
  }
  const dt = paused ? 0 : Math.min(f.dt, 0.05);

  if (status === "playing" && !paused) {
    phase += speedFor(height()) * dt;
    moverX = AMP * Math.sin(phase);
    app.nodes.require(`s${stack.length}`).setPosition(moverX, slabY(stack.length), 0);
  }

  for (let j = 0; j < DEBRIS; j += 1) {
    const p = pieces[j] as Piece;
    if (!p.live) continue;
    p.vy -= 18 * dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.rz += p.vr * dt;
    const h = app.nodes.require(`d${j}`);
    if (p.y < camY - 14) {
      p.live = false;
      h.setVisible(false);
    } else {
      h.setPosition(p.x, p.y, 0);
      h.setRotation(0, 0, p.rz);
    }
  }

  const focus = status === "playing" ? slabY(stack.length) : slabY(stack.length - 1);
  const targetY = Math.max(1, focus - 1.2);
  camY += (targetY - camY) * Math.min(1, dt * 3.5);
  app.camera?.setPose({ position: [2.5, camY + 4, 9.5], target: [0, camY, 0], fov: 40 }, { cut: true });

  frames += 1;
  if (frames === 2) {
    window.__TASK_READY__ = true;
    window.__EVAL_READY__ = true;
  }
});
void app.ready();
