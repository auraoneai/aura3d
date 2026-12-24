import { camera, createAuraApp, looks, material, primitives, scene } from "@aura3d/engine";

type Status = "playing" | "won" | "lost";

declare global {
  interface Window {
    __TASK_STATE__: { status: Status; score: number; height: number; paused: boolean };
    __TASK_READY__?: boolean;
    __EVAL_READY__?: boolean;
  }
}

// ---- tuning -------------------------------------------------------------
const SLAB_H = 0.5;
const SLAB_D = 3;
const BASE_W = 3;
const RANGE = 3.6; // slide amplitude (slab centre)
const PERFECT_TOL = 0.1;
const PERFECT_BONUS = 1;
const WIN_HEIGHT = 25;
const MAX_SLABS = WIN_HEIGHT + 3;
const DEBRIS = 8;
const LOOK = "product-studio";

// ---- scene --------------------------------------------------------------
const PARK = -200;
let sceneBuilder = scene().add(looks.preset(LOOK, { exposureEv: -0.6 }));
for (let i = 0; i < MAX_SLABS; i += 1) {
  sceneBuilder = sceneBuilder.add(
    primitives.box({ name: `slab${i}`, size: 1, material: material.pbr({ color: "#4f8cff", roughness: 0.45 }) })
      .position(0, PARK, 0).runtime({ id: `slab${i}`, mutable: true })
  );
}
for (let i = 0; i < DEBRIS; i += 1) {
  sceneBuilder = sceneBuilder.add(
    primitives.box({ name: `debris${i}`, size: 1, material: material.pbr({ color: "#4f8cff", roughness: 0.45 }) })
      .position(0, PARK, 0).runtime({ id: `debris${i}`, mutable: true })
  );
}
sceneBuilder = sceneBuilder
  .add(primitives.plane({ name: "floor", size: [60, 1, 60], material: material.pbr({ color: "#3b4254", roughness: 0.9 }) }))
  .camera(camera.perspective({ position: [5.2, 4.8, 8.4], target: [0, 0.6, 0], fov: 40 }));

const app = createAuraApp("#app", { scene: sceneBuilder, ...looks.appOptions(LOOK) });

// ---- HUD ----------------------------------------------------------------
const hud = document.createElement("div");
hud.id = "hud";
hud.style.cssText = "display:flex;gap:24px;align-items:center;width:640px;box-sizing:border-box;padding:6px 12px;background:#111;color:#fff;font:14px system-ui,sans-serif;";
hud.innerHTML =
  'Score: <b id="hud-score">0</b>' +
  '<span>Best: <b id="hud-best">0</b></span>' +
  '<span>Status: <b id="hud-status">playing</b></span>' +
  '<b id="hud-paused" style="color:#ff9f43"></b>' +
  '<span id="hud-msg" style="color:#ffd75e"></span>' +
  '<span style="margin-left:auto;opacity:.6">Space/click: drop &nbsp; P: pause &nbsp; R: restart</span>';
document.body.appendChild(hud);
const elScore = document.getElementById("hud-score") as HTMLElement;
const elBest = document.getElementById("hud-best") as HTMLElement;
const elStatus = document.getElementById("hud-status") as HTMLElement;
const elMsg = document.getElementById("hud-msg") as HTMLElement;
const elPaused = document.getElementById("hud-paused") as HTMLElement;

// ---- game state ---------------------------------------------------------
interface Slab { x: number; w: number }
interface Debris { alive: boolean; x: number; y: number; z: number; vx: number; vy: number; rx: number; rz: number; sx: number; sz: number; w: number; ttl: number }

let status: Status = "playing";
let paused = false;
let score = 0;
let best = 0;
let height = 0; // stacked slabs, base excluded
let slabs: Slab[] = [];
let phase = 0;
let moveX = 0;
let moveW = BASE_W;
let camY = 0.6;
let msgTimer = 0;
const debris: Debris[] = Array.from({ length: DEBRIS }, () => ({ alive: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, rx: 0, rz: 0, sx: 0, sz: 0, w: 1, ttl: 0 }));
let nextDebris = 0;

function colorFor(level: number): string {
  return `hsl(${(205 + level * 13) % 360}, 68%, ${56 + 6 * Math.sin(level * 0.25)}%)`;
}
function slabY(index: number): number {
  return index * SLAB_H + SLAB_H / 2;
}
function speed(): number {
  return 1.9 * (1 + 0.12 * Math.floor(height / 3));
}
function slabNode(i: number) {
  return app.nodes.require(`slab${i}`);
}

function placeSlab(index: number, x: number, w: number): void {
  const n = slabNode(index);
  n.setVisible(true);
  n.setScale([Math.max(w, 0.001), SLAB_H, SLAB_D]);
  n.setPosition(x, slabY(index), 0);
}

function publish(): void {
  window.__TASK_STATE__ = { status, score, height, paused };
  elPaused.textContent = paused ? "Paused" : "";
  elScore.textContent = String(score);
  elBest.textContent = String(best);
  elStatus.textContent = status;
}

function showMsg(text: string): void {
  elMsg.textContent = text;
  msgTimer = 1.2;
}

function spawnDebris(index: number, cx: number, w: number, dir: number, color: string): void {
  const d = debris[nextDebris]!;
  nextDebris = (nextDebris + 1) % DEBRIS;
  d.alive = true;
  d.x = cx;
  d.y = slabY(index);
  d.z = 0;
  d.vx = dir * 1.2;
  d.vy = 0.5;
  d.rx = 0;
  d.rz = 0;
  d.sx = 0.4 * dir * (index % 2 === 0 ? 1 : -1) + 0.5 * dir;
  d.sz = -1.6 * dir;
  d.w = w;
  d.ttl = 3;
  const n = app.nodes.require(`debris${debris.indexOf(d)}`);
  n.setVisible(true);
  n.setColor?.(color);
  n.setScale([Math.max(w, 0.001), SLAB_H, SLAB_D]);
  n.setPosition(d.x, d.y, d.z);
  n.setRotation(0, 0, 0);
}

function startMoving(): void {
  const index = height + 1;
  slabNode(index).setColor?.(colorFor(index));
  moveW = slabs[height]!.w;
  phase = 0;
  moveX = 0;
  placeSlab(index, moveX, moveW);
}

function reset(): void {
  for (let i = 0; i < MAX_SLABS; i += 1) {
    const n = slabNode(i);
    n.setVisible(false);
    n.setPosition(0, PARK, 0);
  }
  for (let i = 0; i < DEBRIS; i += 1) {
    debris[i]!.alive = false;
    const n = app.nodes.require(`debris${i}`);
    n.setVisible(false);
    n.setPosition(0, PARK, 0);
  }
  status = "playing";
  paused = false;
  score = 0;
  height = 0;
  slabs = [{ x: 0, w: BASE_W }];
  slabNode(0).setColor?.(colorFor(0));
  placeSlab(0, 0, BASE_W);
  startMoving();
  elMsg.textContent = "";
  publish();
}

function drop(): void {
  if (status !== "playing" || paused) return;
  const below = slabs[height]!;
  const index = height + 1;
  const color = colorFor(index);
  const half = moveW / 2;
  const lo = Math.max(moveX - half, below.x - below.w / 2);
  const hi = Math.min(moveX + half, below.x + below.w / 2);
  const overlap = hi - lo;

  if (overlap <= 0) {
    // Missed entirely: the whole slab falls.
    spawnDebris(index, moveX, moveW, moveX >= below.x ? 1 : -1, color);
    slabNode(index).setVisible(false);
    status = "lost";
    showMsg("Missed!");
    publish();
    return;
  }

  let x: number;
  let w: number;
  let bonus = 0;
  if (Math.abs(moveX - below.x) <= PERFECT_TOL && Math.abs(moveW - below.w) <= PERFECT_TOL * 2) {
    x = below.x;
    w = below.w;
    bonus = PERFECT_BONUS;
    showMsg("Perfect! +" + PERFECT_BONUS);
  } else {
    x = (lo + hi) / 2;
    w = overlap;
    const leftCut = lo - (moveX - half);
    const rightCut = moveX + half - hi;
    if (leftCut > 1e-4) spawnDebris(index, (moveX - half + lo) / 2, leftCut, -1, color);
    if (rightCut > 1e-4) spawnDebris(index, (hi + moveX + half) / 2, rightCut, 1, color);
  }

  slabs.push({ x, w });
  placeSlab(index, x, w);
  height += 1;
  score += 1 + bonus;
  if (score > best) best = score;

  if (height >= WIN_HEIGHT) {
    status = "won";
    showMsg("You win!");
  } else {
    startMoving();
  }
  publish();
}

// ---- input --------------------------------------------------------------
window.addEventListener("keydown", (e) => {
  if (e.code === "Space") {
    e.preventDefault();
    if (!e.repeat) drop();
  } else if (e.code === "KeyR") {
    reset();
  } else if (e.code === "KeyP") {
    if (!e.repeat && status === "playing") {
      paused = !paused;
      publish();
    }
  }
});
const canvas = document.getElementById("app") as HTMLCanvasElement;
canvas.addEventListener("click", () => {
  if (paused) return;
  if (status === "playing") drop();
  else reset();
});

// ---- frame loop ---------------------------------------------------------
let firstFrame = true;
window.__TASK_STATE__ = { status, score, height, paused };

app.onFrame((f) => {
  if (firstFrame) reset();
  const dt = paused ? 0 : Math.min(f.dt, 0.05);
  const camDt = Math.min(f.dt, 0.05);

  if (status === "playing") {
    phase += speed() * dt;
    moveX = RANGE * Math.sin(phase);
    const n = slabNode(height + 1);
    n.setPosition(moveX, slabY(height + 1), 0);
  }

  for (let i = 0; i < DEBRIS; i += 1) {
    const d = debris[i]!;
    if (!d.alive) continue;
    d.vy -= 14 * dt;
    d.x += d.vx * dt;
    d.y += d.vy * dt;
    d.rx += d.sz * dt;
    d.rz += d.sx * dt;
    d.ttl -= dt;
    const n = app.nodes.require(`debris${i}`);
    if (d.ttl <= 0 || d.y < -12) {
      d.alive = false;
      n.setVisible(false);
      n.setPosition(0, PARK, 0);
    } else {
      n.setPosition(d.x, d.y, d.z);
      n.setRotation(d.rx, 0, d.rz);
    }
  }

  if (msgTimer > 0) {
    msgTimer -= dt;
    if (msgTimer <= 0 && status === "playing") elMsg.textContent = "";
  }

  // Camera rises with the tower.
  const topY = height * SLAB_H + SLAB_H;
  const wantY = Math.max(0.6, topY - 0.8);
  camY += (wantY - camY) * Math.min(1, camDt * 4);
  app.camera?.setPose({ position: [5.2, camY + 4.2, 8.4], target: [0, camY, 0] });

  if (firstFrame) {
    firstFrame = false;
    requestAnimationFrame(() => {
      window.__TASK_READY__ = true;
      window.__EVAL_READY__ = true;
    });
  }
});

void app.ready();
