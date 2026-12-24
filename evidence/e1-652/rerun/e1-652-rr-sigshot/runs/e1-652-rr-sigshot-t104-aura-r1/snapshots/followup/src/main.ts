import { camera, createAuraApp, environments, lights, material, primitives, scene } from "@aura3d/engine";

declare global {
  interface Window {
    __TASK_STATE__: { status: "playing" | "won" | "lost"; score: number; height: number; paused: boolean };
    __TASK_READY__?: boolean;
    __EVAL_READY__?: boolean;
  }
}

const MAX_LEVEL = 25;
const SLAB_H = 0.5;
const BASE_SIZE = 3;
const RANGE = 3.4; // slide amplitude around the slab below
const TOLERANCE = 0.12; // perfect-drop tolerance (world units)
const BONUS = 1;
const POOL_DEBRIS = 14;
const GRAVITY = 20;

type Status = "playing" | "won" | "lost";
type Handle = ReturnType<ReturnType<typeof createAuraApp>["nodes"]["require"]>;

interface Slab { x: number; z: number; w: number; d: number }
interface Debris { alive: boolean; x: number; y: number; z: number; vx: number; vy: number; vz: number; rx: number; rz: number; wx: number; wz: number }

const slabColor = (level: number): string => `hsl(${(205 + level * 13) % 360}, 68%, ${52 + 6 * Math.sin(level * 0.5)}%)`;
const slabY = (level: number): number => SLAB_H / 2 + level * SLAB_H;

// ---------- scene ----------
let sceneBuilder = scene({ background: "#26325a" })
  .add(environments.neutral({ intensity: 1.3, background: false }))
  .add(lights.key({ position: [5, 12, 7], target: [0, 0, 0], intensity: 3.5 }));

for (let i = 0; i <= MAX_LEVEL + 1; i += 1) {
  sceneBuilder = sceneBuilder.add(
    primitives.box({ name: `slab${i}`, size: 1, material: material.pbr({ color: slabColor(i), roughness: 0.45, metalness: 0.05 }) })
      .position(0, slabY(i), 0).scale([BASE_SIZE, SLAB_H, BASE_SIZE]).runtime({ id: `slab${i}`, mutable: true })
  );
}
for (let i = 0; i < POOL_DEBRIS; i += 1) {
  sceneBuilder = sceneBuilder.add(
    primitives.box({ name: `debris${i}`, size: 1, material: material.pbr({ color: "#888888", roughness: 0.45 }) })
      .position(0, -100, 0).scale([1, SLAB_H, 1]).runtime({ id: `debris${i}`, mutable: true })
  );
}

const CAM_DIST = 10.5;
const CAM_ELEV = 0.5;
const CAM_AZ = Math.PI / 4;
const framing = (ty: number) => {
  const base = camera.framePose({ min: [-3, ty - 2, -3], max: [3, ty + 2, 3] }, { azimuth: CAM_AZ, elevation: CAM_ELEV, aspect: 16 / 9, fov: 40 });
  const c = Math.cos(CAM_ELEV) * CAM_DIST;
  return {
    ...base,
    target: [0, ty, 0] as [number, number, number],
    position: [Math.sin(CAM_AZ) * c, ty + Math.sin(CAM_ELEV) * CAM_DIST, Math.cos(CAM_AZ) * c] as [number, number, number]
  };
};

const initialPose = framing(-0.5);
const app = createAuraApp("#app", {
  scene: sceneBuilder.camera(camera.perspective({ position: initialPose.position, target: initialPose.target, fov: 40 }))
});

// ---------- HUD (DOM, outside the canvas) ----------
const hud = document.createElement("div");
hud.style.cssText = "width:640px;box-sizing:border-box;display:flex;justify-content:space-between;padding:6px 12px;background:#0b0f1c;color:#e8ecf8;font:14px/1.4 system-ui,sans-serif;";
const scoreEl = document.createElement("span");
const bestEl = document.createElement("span");
const statusEl = document.createElement("span");
const helpEl = document.createElement("div");
helpEl.style.cssText = "width:640px;box-sizing:border-box;padding:0 12px 6px;background:#0b0f1c;color:#8d97b5;font:12px system-ui,sans-serif;";
helpEl.textContent = "Space / click: drop. P: pause. R or click after the game ends: restart. Reach 25 slabs to win.";
hud.append(scoreEl, bestEl, statusEl);
document.body.append(hud, helpEl);

// ---------- game state ----------
let status: Status = "playing";
let score = 0;
let paused = false;
let best = 0;
let tower: Slab[] = [];
let axis: 0 | 1 = 0; // 0: slides along x, 1: slides along z
let travel = 0;
let pos = -RANGE;
let moving: Slab = { x: 0, z: 0, w: BASE_SIZE, d: BASE_SIZE };
const debris: Debris[] = Array.from({ length: POOL_DEBRIS }, () => ({ alive: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, rx: 0, rz: 0, wx: 0, wz: 0 }));
let debrisNext = 0;
let camY = 0;
let slabHandles: Handle[] = [];
let debrisHandles: Handle[] = [];
let ready = false;
let announced = false;

const height = (): number => tower.length - 1;

function publish(): void {
  if (score > best) best = score;
  window.__TASK_STATE__ = { status, score, height: height(), paused };
  scoreEl.textContent = `Score: ${score}  (slabs ${height()}/${MAX_LEVEL})`;
  bestEl.textContent = `Best: ${best}`;
  statusEl.textContent = paused ? `Status: ${status} - Paused` : `Status: ${status}`;
}

const speedFor = (level: number): number => Math.min(2.4 + 0.45 * Math.floor(level / 3), 6.5);

function placeSlab(i: number, s: Slab): void {
  const h = slabHandles[i];
  if (!h) return;
  h.setPosition(s.x, slabY(i), s.z).setScale([s.w, SLAB_H, s.d]).setVisible(true);
}

function spawnDebris(level: number, x: number, z: number, w: number, d: number, dirX: number, dirZ: number): void {
  const slot = debris[debrisNext];
  const handle = debrisHandles[debrisNext];
  debrisNext = (debrisNext + 1) % POOL_DEBRIS;
  if (!slot || !handle) return;
  Object.assign(slot, { alive: true, x, y: slabY(level), z, vx: dirX * 1.6, vy: 1.2, vz: dirZ * 1.6, rx: 0, rz: 0, wx: dirZ * 2.2, wz: -dirX * 2.2 });
  handle.setColor?.(slabColor(level));
  handle.setScale([w, SLAB_H, d]).setPosition(x, slot.y, z).setRotation(0, 0, 0).setVisible(true);
}

function beginMoving(): void {
  const top = tower[tower.length - 1]!;
  const level = tower.length;
  axis = level % 2 === 0 ? 0 : 1;
  moving = { x: top.x, z: top.z, w: top.w, d: top.d };
  travel = 0;
  pos = -RANGE;
  const h = slabHandles[level];
  h?.setVisible(true);
  syncMoving();
}

function syncMoving(): void {
  const level = tower.length;
  const top = tower[tower.length - 1]!;
  const mx = axis === 0 ? top.x + pos : top.x;
  const mz = axis === 1 ? top.z + pos : top.z;
  slabHandles[level]?.setPosition(mx, slabY(level), mz).setScale([moving.w, SLAB_H, moving.d]).setVisible(true);
}

function reset(): void {
  status = "playing";
  paused = false;
  score = 0;
  tower = [{ x: 0, z: 0, w: BASE_SIZE, d: BASE_SIZE }];
  debris.forEach((d, i) => { d.alive = false; debrisHandles[i]?.setVisible(false); });
  slabHandles.forEach((h, i) => { if (i > 0) h.setVisible(false); });
  placeSlab(0, tower[0]!);
  camY = 0;
  beginMoving();
  publish();
}

function drop(): void {
  if (status !== "playing" || paused || !ready) return;
  const level = tower.length;
  const top = tower[level - 1]!;
  const along = axis === 0 ? top.w : top.d;
  const topC = axis === 0 ? top.x : top.z;
  const curC = topC + pos;
  const overhang = Math.abs(pos);
  const dir = pos >= 0 ? 1 : -1;
  const dx = axis === 0 ? dir : 0;
  const dz = axis === 1 ? dir : 0;

  if (overhang <= TOLERANCE) {
    // perfect: snap to the slab below, keep full width
    const s: Slab = { x: top.x, z: top.z, w: top.w, d: top.d };
    tower.push(s);
    placeSlab(level, s);
    score += 1 + BONUS;
  } else if (overhang >= along) {
    // complete miss: the slab falls away
    const mx = axis === 0 ? curC : top.x;
    const mz = axis === 1 ? curC : top.z;
    slabHandles[level]?.setVisible(false);
    spawnDebris(level, mx, mz, moving.w, moving.d, dx, dz);
    status = "lost";
    publish();
    return;
  } else {
    const newLen = along - overhang;
    const newC = topC + pos / 2;
    const overhangC = newC + dir * (newLen / 2 + overhang / 2); // centre of the cut-off piece
    const s: Slab = axis === 0
      ? { x: newC, z: top.z, w: newLen, d: top.d }
      : { x: top.x, z: newC, w: top.w, d: newLen };
    tower.push(s);
    placeSlab(level, s);
    if (axis === 0) spawnDebris(level, overhangC, top.z, overhang, top.d, dx, dz);
    else spawnDebris(level, top.x, overhangC, top.w, overhang, dx, dz);
    score += 1;
  }

  if (height() >= MAX_LEVEL) {
    status = "won";
    slabHandles[level + 1]?.setVisible(false);
    publish();
    return;
  }
  beginMoving();
  publish();
}

// ---------- input ----------
window.addEventListener("keydown", (e) => {
  if (e.code === "Space") {
    e.preventDefault();
    if (!e.repeat) drop();
  } else if (e.code === "KeyR") {
    if (ready) reset();
  } else if (e.code === "KeyP") {
    if (ready && !e.repeat && status === "playing") {
      paused = !paused;
      publish();
    }
  }
});
const canvas = document.getElementById("app");
canvas?.addEventListener("click", () => {
  if (!ready || paused) return;
  if (status === "playing") drop();
  else reset();
});

// ---------- frame loop ----------
publish();
app.onFrame((f) => {
  if (!ready) {
    try {
      slabHandles = Array.from({ length: MAX_LEVEL + 2 }, (_, i) => app.nodes.require(`slab${i}`));
      debrisHandles = Array.from({ length: POOL_DEBRIS }, (_, i) => app.nodes.require(`debris${i}`));
      ready = true;
      reset();
    } catch {
      return;
    }
  }
  const dt = paused ? 0 : Math.min(f.dt, 0.05);

  if (status === "playing" && !paused) {
    travel += speedFor(height()) * dt;
    const m = travel % (4 * RANGE);
    pos = m < 2 * RANGE ? -RANGE + m : 3 * RANGE - m;
    syncMoving();
  }

  debris.forEach((d, i) => {
    if (!d.alive) return;
    d.vy -= GRAVITY * dt;
    d.x += d.vx * dt; d.y += d.vy * dt; d.z += d.vz * dt;
    d.rx += d.wx * dt; d.rz += d.wz * dt;
    const h = debrisHandles[i];
    h?.setPosition(d.x, d.y, d.z).setRotation(d.rx, 0, d.rz);
    if (d.y < camY - 14) { d.alive = false; h?.setVisible(false); }
  });

  const targetY = height() * SLAB_H;
  camY += (targetY - camY) * Math.min(1, dt * 4);
  app.camera?.setPose(framing(camY - 0.5));

  if (!announced) {
    announced = true;
    requestAnimationFrame(() => {
      window.__TASK_READY__ = true;
      window.__EVAL_READY__ = true;
    });
  }
});
void app.ready();
