import { camera, createAuraApp, looks, material, primitives, scene } from "@aura3d/engine";

type Status = "playing" | "won" | "lost";

declare global {
  interface Window {
    __TASK_STATE__?: { status: Status; score: number; height: number; paused: boolean };
    __TASK_READY__?: boolean;
    __EVAL_READY__?: boolean;
  }
}

// ---- tuning -------------------------------------------------------------
const SLAB_H = 0.4;
const SLAB_D = 3;
const BASE_W = 3;
const RANGE = 3.4; // slider centre travels between -RANGE and RANGE
const WIN_HEIGHT = 25;
const PERFECT_TOL = 0.12;
const MIN_OVERLAP = 0.03;
const STEP = 1 / 120;
const POOL = WIN_HEIGHT + 2;
const DEBRIS_POOL = 14;
const GRAVITY = 16;

const slabColor = (level: number): string => `hsl(${(205 + level * 13) % 360}, 68%, ${54 + 6 * Math.sin(level * 0.35)}%)`;
const slabY = (index: number): number => SLAB_H / 2 + index * SLAB_H;
const speedFor = (height: number): number => 2.6 + 0.4 * Math.floor(height / 3);

// ---- game state ---------------------------------------------------------
interface Slab { x: number; w: number }
interface Debris { active: boolean; x: number; y: number; w: number; vx: number; vy: number; rot: number; spin: number; color: string; fresh: boolean }

let stack: Slab[] = [{ x: 0, w: BASE_W }];
let cur = { x: -RANGE, dir: 1, w: BASE_W };
let status: Status = "playing";
let paused = false;
let bonus = 0;
let best = 0;
let message = "";
let messageTime = 0;
const debris: Debris[] = Array.from({ length: DEBRIS_POOL }, () => ({ active: false, x: 0, y: 0, w: 1, vx: 0, vy: 0, rot: 0, spin: 0, color: "#fff", fresh: false }));
let debrisNext = 0;
let needsReset = true;
let camY = SLAB_H;
const dirtySlabs = new Set<number>();
let curDirty = true;

const height = (): number => stack.length - 1;
const score = (): number => height() + bonus;

// ---- HUD ----------------------------------------------------------------
const hud = document.createElement("div");
hud.id = "hud";
hud.style.cssText = "width:640px;box-sizing:border-box;padding:6px 10px;display:flex;gap:18px;font:14px/1.4 system-ui,sans-serif;background:#10141c;color:#e8edf5";
hud.innerHTML =
  'Score: <b id="hud-score">0</b> <span>Best: <b id="hud-best">0</b></span> <span>Status: <b id="hud-status">playing</b></span> <b id="hud-paused" style="color:#ff8f5a"></b> <span id="hud-msg" style="color:#ffd166"></span>';
document.body.appendChild(hud);
const elScore = document.getElementById("hud-score")!;
const elBest = document.getElementById("hud-best")!;
const elStatus = document.getElementById("hud-status")!;
const elMsg = document.getElementById("hud-msg")!;
const elPaused = document.getElementById("hud-paused")!;
const help = document.createElement("div");
help.style.cssText = "width:640px;box-sizing:border-box;padding:0 10px 6px;font:12px system-ui,sans-serif;background:#10141c;color:#8b97a8";
help.textContent = "Space / click: drop slab. P: pause. R (or click after game ends): restart. Reach 25 slabs to win.";
document.body.appendChild(help);

function publish(): void {
  if (score() > best) best = score();
  window.__TASK_STATE__ = { status, score: score(), height: height(), paused };
  elPaused.textContent = paused ? "Paused" : "";
  elScore.textContent = String(score());
  elBest.textContent = String(best);
  elStatus.textContent = status;
  elMsg.textContent = message;
}

// ---- scene --------------------------------------------------------------
const LOOK = "outdoor-day";
let sc = scene().add(looks.preset(LOOK, { exposureEv: -0.8 }));
sc = sc.add(primitives.plane({ name: "floor", size: [40, 1, 40], material: material.pbr({ color: "#3d4452", roughness: 0.95 }) }));
for (let i = 0; i < POOL; i += 1) {
  sc = sc.add(
    primitives.box({ name: `slab${i}`, size: [1, 1, 1], material: material.pbr({ color: slabColor(i), roughness: 0.45 }) })
      .position(0, -50, 0).runtime({ id: `slab${i}`, mutable: true })
  );
}
for (let i = 0; i < DEBRIS_POOL; i += 1) {
  sc = sc.add(
    primitives.box({ name: `deb${i}`, size: [1, 1, 1], material: material.pbr({ color: "#cccccc", roughness: 0.45 }) })
      .position(0, -50, 0).runtime({ id: `deb${i}`, mutable: true })
  );
}
sc = sc.camera(camera.perspective({ position: [7, 5.5, 11], target: [0, 0, 0], fov: 40 }));

const app = createAuraApp("#app", { scene: sc, ...looks.appOptions(LOOK) });
void app.ready();

// ---- game logic ---------------------------------------------------------
function spawnDebris(x: number, w: number, y: number, color: string, vx: number): void {
  const d = debris[debrisNext]!;
  debrisNext = (debrisNext + 1) % DEBRIS_POOL;
  d.active = true; d.x = x; d.y = y; d.w = w; d.vx = vx; d.vy = 0.5; d.rot = 0;
  d.spin = vx === 0 ? 0.6 : -Math.sign(vx) * 2.2; d.color = color; d.fresh = true;
}

function resetGame(): void {
  stack = [{ x: 0, w: BASE_W }];
  cur = { x: -RANGE, dir: 1, w: BASE_W };
  status = "playing";
  paused = false;
  bonus = 0;
  message = "";
  messageTime = 0;
  for (const d of debris) d.active = false;
  needsReset = true;
  camY = SLAB_H;
  publish();
}

function togglePause(): void {
  if (status !== "playing") return;
  paused = !paused;
  publish();
}

function drop(): void {
  if (status !== "playing" || paused) return;
  const prev = stack[stack.length - 1]!;
  const index = stack.length;
  const color = slabColor(index);
  const curL = cur.x - cur.w / 2, curR = cur.x + cur.w / 2;
  const prevL = prev.x - prev.w / 2, prevR = prev.x + prev.w / 2;
  const overlap = Math.min(curR, prevR) - Math.max(curL, prevL);
  if (overlap < MIN_OVERLAP) {
    // complete miss: the whole slab falls away
    spawnDebris(cur.x, cur.w, slabY(index), color, cur.x >= prev.x ? 1.2 : -1.2);
    curDirty = true;
    status = "lost";
    message = "Missed!";
    messageTime = 99;
    publish();
    return;
  }
  const off = cur.x - prev.x;
  if (Math.abs(off) <= PERFECT_TOL) {
    stack.push({ x: prev.x, w: prev.w });
    bonus += 1;
    message = "PERFECT +1";
    messageTime = 1.2;
  } else {
    const nl = Math.max(curL, prevL), nr = Math.min(curR, prevR);
    stack.push({ x: (nl + nr) / 2, w: nr - nl });
    if (curR > prevR) spawnDebris((prevR + curR) / 2, curR - prevR, slabY(index), color, 1.2);
    else spawnDebris((curL + prevL) / 2, prevL - curL, slabY(index), color, -1.2);
  }
  dirtySlabs.add(index);
  if (height() >= WIN_HEIGHT) {
    status = "won";
    message = "You win!";
    messageTime = 99;
  } else {
    const top = stack[stack.length - 1]!;
    cur = { x: cur.x > 0 ? RANGE : -RANGE, dir: cur.x > 0 ? -1 : 1, w: top.w };
    curDirty = true;
    pendingColor = true;
  }
  publish();
}
let pendingColor = false;

function step(dt: number): void {
  if (paused) return;
  if (status === "playing") {
    cur.x += cur.dir * speedFor(height()) * dt;
    if (cur.x > RANGE) { cur.x = 2 * RANGE - cur.x; cur.dir = -1; }
    else if (cur.x < -RANGE) { cur.x = -2 * RANGE - cur.x; cur.dir = 1; }
  }
  for (const d of debris) {
    if (!d.active) continue;
    d.vy -= GRAVITY * dt;
    d.y += d.vy * dt;
    d.x += d.vx * dt;
    d.rot += d.spin * dt;
    if (d.y < -30) d.active = false;
  }
  if (messageTime > 0) {
    messageTime -= dt;
    if (messageTime <= 0) { message = ""; elMsg.textContent = ""; }
  }
}

// ---- input --------------------------------------------------------------
window.addEventListener("keydown", (e) => {
  if (e.code === "Space" || e.key === " ") {
    e.preventDefault();
    if (!e.repeat) drop();
  } else if (e.code === "KeyR" || e.key === "r" || e.key === "R") {
    resetGame();
  } else if (e.code === "KeyP" || e.key === "p" || e.key === "P") {
    if (!e.repeat) togglePause();
  }
});
const canvas = document.getElementById("app") as HTMLCanvasElement;
canvas.addEventListener("click", () => {
  if (paused) return;
  if (status === "playing") drop(); else resetGame();
});

// ---- rendering sync -----------------------------------------------------
let acc = 0;
let frames = 0;

app.onFrame((f) => {
  const nodes = app.nodes;
  if (needsReset) {
    needsReset = false;
    for (let i = 0; i < POOL; i += 1) nodes.require(`slab${i}`).setVisible(false);
    for (let i = 0; i < DEBRIS_POOL; i += 1) nodes.require(`deb${i}`).setVisible(false);
    dirtySlabs.clear();
    dirtySlabs.add(0);
    curDirty = true;
    pendingColor = true;
  }
  acc += Math.min(f.dt, 0.1);
  while (acc >= STEP) { step(STEP); acc -= STEP; }

  for (const i of dirtySlabs) {
    const s = stack[i];
    if (!s) continue;
    nodes.require(`slab${i}`).setColor!(slabColor(i)).setPosition(s.x, slabY(i), 0).setScale([s.w, SLAB_H, SLAB_D]).setVisible(true);
  }
  dirtySlabs.clear();

  const curIndex = stack.length;
  const curNode = nodes.require(`slab${Math.min(curIndex, POOL - 1)}`);
  if (status === "playing") {
    if (pendingColor) { curNode.setColor!(slabColor(curIndex)); pendingColor = false; }
    curNode.setScale([cur.w, SLAB_H, SLAB_D]).setPosition(cur.x, slabY(curIndex), 0).setVisible(true);
    curDirty = false;
  } else if (curDirty) {
    if (status === "lost") curNode.setVisible(false);
    curDirty = false;
  }

  for (let i = 0; i < DEBRIS_POOL; i += 1) {
    const d = debris[i]!;
    const n = nodes.require(`deb${i}`);
    if (d.active) {
      if (d.fresh) { n.setColor!(d.color); n.setScale([d.w, SLAB_H, SLAB_D]); d.fresh = false; }
      n.setPosition(d.x, d.y, 0).setRotation(0, 0, d.rot).setVisible(true);
    } else if (!d.fresh) {
      n.setVisible(false);
    }
  }

  // camera rises with the tower
  const topY = status === "playing" ? slabY(stack.length) : slabY(stack.length - 1);
  const k = 1 - Math.exp(-4 * Math.min(f.dt, 0.1));
  camY += (topY - camY) * k;
  app.camera?.setPose({ position: [5, camY + 2.6, 8.2], target: [0, camY - 0.4, 0] }, { cut: true });

  frames += 1;
  if (frames === 2) {
    requestAnimationFrame(() => {
      window.__TASK_READY__ = true;
      window.__EVAL_READY__ = true;
    });
  }
});

publish();
