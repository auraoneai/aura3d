// Vault Breakers printed art: the playfield and backglass are painted procedurally on 2D canvases (no paid
// generation, no image files) and bound as live `texture.canvas` handles: a base-colour print (black lacquer,
// gold pinstriping, engraved bank-note guilloche, lane guides, vault-door graphic) and an emissive insert map
// (the lamp inserts under the plastic: shot arrows, multiplier lamps, shoot-again). Without a DOM (unit tests)
// every function returns null and the scene falls back to plain lacquer.
import { texture } from "@aura3d/engine";

/** Playfield extent the print covers (the felt box: |x| <= 2.85, z in [-4.15, 4.15]). */
export const PRINT_HALF_WIDTH = 2.85;
export const PRINT_HALF_DEPTH = 4.15;
const PX_PER_M = 236;
const W = Math.round(PRINT_HALF_WIDTH * 2 * PX_PER_M);
const H = Math.round(PRINT_HALF_DEPTH * 2 * PX_PER_M);

const GOLD = "#e2b350";
const GOLD_DEEP = "#9a6a1e";
const GREEN = "#1fd17a";
const MAGENTA = "#ff3df0";
const CYAN = "#38e1ff";

type Ctx = CanvasRenderingContext2D;

export interface PlayfieldPrint {
  /** sRGB base colour map. */
  readonly base: unknown;
  /** sRGB emissive insert map (black where no lamp sits). */
  readonly inserts: unknown;
}

let cachedPrint: PlayfieldPrint | null | undefined;
let cachedBackglass: unknown | null | undefined;

function makeCanvas(width: number, height: number): { canvas: HTMLCanvasElement; ctx: Ctx } | null {
  if (typeof document === "undefined") return null;
  try {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    return ctx ? { canvas, ctx } : null;
  } catch {
    return null;
  }
}

/** Table metres -> print pixels (x right, z toward the player = down the canvas). */
const px = (x: number): number => (x + PRINT_HALF_WIDTH) * PX_PER_M;
const pz = (z: number): number => (z + PRINT_HALF_DEPTH) * PX_PER_M;
const m = (metres: number): number => metres * PX_PER_M;

function handleFor(canvas: HTMLCanvasElement): unknown {
  const handle = texture.canvas({ canvas, colorSpace: "srgb", flipY: false });
  (handle as { anisotropy?: number }).anisotropy = 8;
  return handle;
}

/** The shared playfield print, or null without a DOM. */
export function playfieldPrint(): PlayfieldPrint | null {
  if (cachedPrint !== undefined) return cachedPrint;
  const base = makeCanvas(W, H);
  const inserts = makeCanvas(W, H);
  if (!base || !inserts) return (cachedPrint = null);
  try {
    paintBase(base.ctx);
    paintInserts(inserts.ctx, false);
    // The base print carries the unlit insert plastics too (they read as coloured glass when the lamp is low).
    paintInserts(base.ctx, true);
    cachedPrint = { base: handleFor(base.canvas), inserts: handleFor(inserts.canvas) };
  } catch {
    cachedPrint = null;
  }
  return cachedPrint;
}

// ------------------------------------------------------------------ base print --

function paintBase(ctx: Ctx): void {
  // Black lacquer with a faint warm centre pool (printed, not lit: the lights do the rest).
  const bg = ctx.createRadialGradient(px(0), pz(0.6), m(0.4), px(0), pz(0.4), m(5.2));
  bg.addColorStop(0, "#15111c");
  bg.addColorStop(0.55, "#0b0910");
  bg.addColorStop(1, "#050407");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // Engraved bank-note guilloche: interfering rosettes in deep bank green behind the lower playfield.
  ctx.save();
  ctx.globalAlpha = 0.55;
  ctx.lineWidth = 1.4;
  guilloche(ctx, px(0), pz(0.95), m(1.55), 96, "#0f4a30");
  guilloche(ctx, px(0), pz(-1.45), m(1.2), 72, "#13311f");
  ctx.restore();

  // Fine diagonal security hatch over the whole field (bank cheque paper).
  ctx.save();
  ctx.globalAlpha = 0.08;
  ctx.strokeStyle = GREEN;
  ctx.lineWidth = 1;
  for (let i = -H; i < W + H; i += 14) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + H * 0.6, H);
    ctx.stroke();
  }
  ctx.restore();

  // Vault security lasers: thin magenta and cyan beams crossing the upper field.
  ctx.save();
  ctx.globalAlpha = 0.35;
  ctx.lineWidth = 3;
  for (const [x0, z0, x1, z1, colour] of [
    [-2.6, -3.6, 1.9, 0.6, MAGENTA],
    [2.0, -3.6, -2.5, 0.7, CYAN],
    [-2.6, -1.0, 1.9, -3.7, CYAN]
  ] as const) {
    ctx.strokeStyle = colour;
    ctx.beginPath();
    ctx.moveTo(px(x0), pz(z0));
    ctx.lineTo(px(x1), pz(z1));
    ctx.stroke();
  }
  ctx.restore();

  vaultDoorGraphic(ctx, 0, 0.95, 0.98);

  // Gold rings printed under the three pop bumpers (the lamps' landing pads) and a star burst.
  for (const [x, z] of [[-0.9, -1.7], [0.9, -1.7], [0, -0.7]] as const) {
    starBurst(ctx, x, z, 0.5, "rgba(226,179,80,0.22)");
    ring(ctx, x, z, 0.38, GOLD, 4);
    ring(ctx, x, z, 0.44, GOLD_DEEP, 2);
  }

  // Shooter lane: dark channel with gold chevrons and a "PLUNGE" rule.
  ctx.fillStyle = "#08070b";
  ctx.fillRect(px(2.29), pz(-2.6), m(0.33), m(6.75));
  for (let z = 3.4; z > -2.2; z -= 0.42) chevron(ctx, 2.45, z, 0.1, 0.12, -Math.PI / 2, "rgba(226,179,80,0.75)");

  // Lane guides: inlane / outlane rules and the drain apron hatch.
  ctx.strokeStyle = GOLD;
  ctx.lineWidth = 3;
  for (const side of [-1, 1] as const) {
    ctx.beginPath();
    ctx.moveTo(px(side * 2.25), pz(1.2));
    ctx.lineTo(px(side * 2.25), pz(3.35));
    ctx.lineTo(px(side * 0.95), pz(3.95));
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(px(side * 1.95), pz(1.45));
    ctx.lineTo(px(side * 1.95), pz(3.0));
    ctx.lineTo(px(side * 1.0), pz(3.55));
    ctx.stroke();
  }

  // Drain-side lettering.
  ctx.save();
  ctx.fillStyle = GOLD;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `700 ${Math.round(m(0.17))}px serif`;
  ctx.fillText("VAULT  BREAKERS", px(0), pz(2.35));
  ctx.font = `600 ${Math.round(m(0.075))}px serif`;
  ctx.globalAlpha = 0.85;
  ctx.fillText("FIRST NATIONAL HEIST & TRUST", px(0), pz(2.6));
  ctx.restore();

  // Gold pinstriping: double border inset with corner flourishes.
  ctx.strokeStyle = GOLD;
  ctx.lineWidth = 5;
  roundRect(ctx, m(0.1), m(0.1), W - m(0.2), H - m(0.2), m(0.22));
  ctx.stroke();
  ctx.strokeStyle = GOLD_DEEP;
  ctx.lineWidth = 2;
  roundRect(ctx, m(0.17), m(0.17), W - m(0.34), H - m(0.34), m(0.18));
  ctx.stroke();
  ctx.strokeStyle = MAGENTA;
  ctx.globalAlpha = 0.5;
  ctx.lineWidth = 2;
  roundRect(ctx, m(0.22), m(0.22), W - m(0.44), H - m(0.44), m(0.15));
  ctx.stroke();
  ctx.globalAlpha = 1;
}

/** Printed vault door: steel disc, gold bezel, locking bolts and a five-spoke wheel, seen face-on. */
function vaultDoorGraphic(ctx: Ctx, x: number, z: number, r: number): void {
  const cx = px(x), cy = pz(z), R = m(r);
  const steel = ctx.createRadialGradient(cx - R * 0.3, cy - R * 0.35, R * 0.1, cx, cy, R);
  steel.addColorStop(0, "#3a3f4a");
  steel.addColorStop(0.7, "#1a1d24");
  steel.addColorStop(1, "#0d0f14");
  ctx.fillStyle = steel;
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.fill();
  ring(ctx, x, z, r, GOLD, m(0.05));
  ring(ctx, x, z, r * 0.86, GOLD_DEEP, m(0.015));
  ring(ctx, x, z, r * 0.62, "#59606e", m(0.012));
  // Locking bolts round the bezel.
  for (let i = 0; i < 16; i += 1) {
    const a = (i / 16) * Math.PI * 2;
    ctx.fillStyle = i % 2 === 0 ? GOLD : "#c9ccd3";
    ctx.beginPath();
    ctx.arc(cx + Math.cos(a) * R * 0.93, cy + Math.sin(a) * R * 0.93, m(0.028), 0, Math.PI * 2);
    ctx.fill();
  }
  // Graduated dial ring.
  ctx.strokeStyle = "rgba(226,179,80,0.7)";
  ctx.lineWidth = 2;
  for (let i = 0; i < 60; i += 1) {
    const a = (i / 60) * Math.PI * 2;
    const inner = i % 5 === 0 ? 0.68 : 0.72;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * R * inner, cy + Math.sin(a) * R * inner);
    ctx.lineTo(cx + Math.cos(a) * R * 0.78, cy + Math.sin(a) * R * 0.78);
    ctx.stroke();
  }
  // Five-spoke wheel.
  ctx.strokeStyle = GOLD;
  ctx.lineCap = "round";
  ctx.lineWidth = m(0.035);
  for (let i = 0; i < 5; i += 1) {
    const a = (i / 5) * Math.PI * 2 - Math.PI / 2;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(a) * R * 0.5, cy + Math.sin(a) * R * 0.5);
    ctx.stroke();
    ctx.fillStyle = GOLD;
    ctx.beginPath();
    ctx.arc(cx + Math.cos(a) * R * 0.5, cy + Math.sin(a) * R * 0.5, m(0.035), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.lineCap = "butt";
  ring(ctx, x, z, r * 0.5, GOLD, m(0.02));
  ctx.fillStyle = "#c9a046";
  ctx.beginPath();
  ctx.arc(cx, cy, R * 0.14, 0, Math.PI * 2);
  ctx.fill();
}

// --------------------------------------------------------------- insert lamps --

/**
 * Lamp inserts. `unlit` paints the same plastics darker for the base print; the emissive pass paints them at full
 * colour so `emissiveMap` lights only the inserts.
 */
function paintInserts(ctx: Ctx, unlit: boolean): void {
  if (!unlit) {
    ctx.fillStyle = "#000000";
    ctx.fillRect(0, 0, W, H);
  }
  ctx.save();
  ctx.globalAlpha = unlit ? 0.55 : 1;
  // Vault shot: three magenta chevrons up the centre column toward the vault mouth.
  for (let i = 0; i < 3; i += 1) arrowInsert(ctx, 0, -1.15 - i * 0.36, 0.2, -Math.PI / 2, MAGENTA, unlit);
  // Jackpot diamond just below the centre bank.
  diamondInsert(ctx, 0, -2.05, 0.13, GOLD, unlit);
  // Side bank shots: cyan arrows toward the mid banks, green toward the top banks.
  arrowInsert(ctx, -1.75, -0.2, 0.2, Math.PI, CYAN, unlit);
  arrowInsert(ctx, 1.3, -0.2, 0.2, 0, CYAN, unlit);
  arrowInsert(ctx, -1.55, -2.0, 0.17, Math.PI * 1.25, GREEN, unlit);
  arrowInsert(ctx, 1.4, -2.15, 0.17, -Math.PI * 0.25, GREEN, unlit);
  // Multiplier row (x2..x5) and the five bank lamps on the lower field.
  ["2X", "3X", "4X", "5X"].forEach((label, i) => roundInsert(ctx, -0.66 + i * 0.44, -0.05 + (i === 0 || i === 3 ? 0.08 : 0), 0.11, GOLD, unlit, label));
  for (let i = 0; i < 5; i += 1) roundInsert(ctx, -0.8 + i * 0.4, 2.05, 0.075, GREEN, unlit);
  // Inlane / outlane rollover lamps.
  for (const x of [-2.1, -1.62, 1.62, 2.1]) roundInsert(ctx, x, 2.7, 0.07, x < 0 ? MAGENTA : CYAN, unlit);
  // Shoot again.
  roundInsert(ctx, 0, 3.55, 0.12, MAGENTA, unlit, "AGAIN");
  ctx.restore();
}

function insertFill(ctx: Ctx, colour: string, unlit: boolean, x: number, y: number, r: number): void {
  if (unlit) {
    ctx.fillStyle = colour;
    return;
  }
  const g = ctx.createRadialGradient(x, y, r * 0.1, x, y, r);
  g.addColorStop(0, "#ffffff");
  g.addColorStop(0.35, colour);
  g.addColorStop(1, colour);
  ctx.fillStyle = g;
}

function arrowInsert(ctx: Ctx, x: number, z: number, size: number, angle: number, colour: string, unlit: boolean): void {
  const cx = px(x), cy = pz(z), s = m(size);
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angle);
  ctx.beginPath();
  ctx.moveTo(s, 0);
  ctx.lineTo(-s * 0.6, -s * 0.75);
  ctx.lineTo(-s * 0.25, 0);
  ctx.lineTo(-s * 0.6, s * 0.75);
  ctx.closePath();
  insertFill(ctx, colour, unlit, 0, 0, s);
  ctx.fill();
  ctx.strokeStyle = unlit ? GOLD : "rgba(0,0,0,0)";
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.restore();
}

function diamondInsert(ctx: Ctx, x: number, z: number, size: number, colour: string, unlit: boolean): void {
  const cx = px(x), cy = pz(z), s = m(size);
  ctx.beginPath();
  ctx.moveTo(cx, cy - s);
  ctx.lineTo(cx + s * 1.4, cy);
  ctx.lineTo(cx, cy + s);
  ctx.lineTo(cx - s * 1.4, cy);
  ctx.closePath();
  insertFill(ctx, colour, unlit, cx, cy, s * 1.4);
  ctx.fill();
}

function roundInsert(ctx: Ctx, x: number, z: number, r: number, colour: string, unlit: boolean, label?: string): void {
  const cx = px(x), cy = pz(z), R = m(r);
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  insertFill(ctx, colour, unlit, cx, cy, R);
  ctx.fill();
  if (unlit) {
    ctx.strokeStyle = GOLD;
    ctx.lineWidth = 3;
    ctx.stroke();
  }
  if (label) {
    ctx.fillStyle = unlit ? "#140d06" : "rgba(0,0,0,0.55)";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `800 ${Math.round(R * (label.length > 2 ? 0.55 : 0.9))}px sans-serif`;
    ctx.fillText(label, cx, cy + 1);
  }
}

// --------------------------------------------------------------------- helpers --

function ring(ctx: Ctx, x: number, z: number, r: number, colour: string, width: number): void {
  ctx.strokeStyle = colour;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.arc(px(x), pz(z), m(r), 0, Math.PI * 2);
  ctx.stroke();
}

function starBurst(ctx: Ctx, x: number, z: number, r: number, colour: string): void {
  ctx.fillStyle = colour;
  ctx.beginPath();
  const n = 12;
  for (let i = 0; i <= n * 2; i += 1) {
    const a = (i / (n * 2)) * Math.PI * 2;
    const rr = i % 2 === 0 ? m(r) : m(r * 0.62);
    const X = px(x) + Math.cos(a) * rr, Y = pz(z) + Math.sin(a) * rr;
    if (i === 0) ctx.moveTo(X, Y); else ctx.lineTo(X, Y);
  }
  ctx.fill();
}

function chevron(ctx: Ctx, x: number, z: number, w: number, h: number, angle: number, colour: string): void {
  ctx.save();
  ctx.translate(px(x), pz(z));
  ctx.rotate(angle);
  ctx.strokeStyle = colour;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(-m(h) * 0.5, -m(w));
  ctx.lineTo(m(h) * 0.5, 0);
  ctx.lineTo(-m(h) * 0.5, m(w));
  ctx.stroke();
  ctx.restore();
}

function guilloche(ctx: Ctx, cx: number, cy: number, R: number, lobes: number, colour: string): void {
  ctx.strokeStyle = colour;
  for (let k = 0; k < 7; k += 1) {
    const r0 = R * (0.35 + k * 0.1);
    ctx.beginPath();
    for (let i = 0; i <= 720; i += 1) {
      const a = (i / 720) * Math.PI * 2;
      const r = r0 + R * 0.045 * Math.sin(a * lobes * 0.25 + k) + R * 0.03 * Math.cos(a * lobes * 0.125 - k * 0.7);
      const X = cx + Math.cos(a) * r, Y = cy + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(X, Y); else ctx.lineTo(X, Y);
    }
    ctx.stroke();
  }
}

function roundRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

// ------------------------------------------------------------------- backglass --

export const BACKGLASS_ASPECT = 2.4;

/** The backglass art (sRGB, used as both base and emissive map), or null without a DOM. */
export function backglassArt(): unknown | null {
  if (cachedBackglass !== undefined) return cachedBackglass;
  const bw = 1536, bh = Math.round(1536 / BACKGLASS_ASPECT);
  const made = makeCanvas(bw, bh);
  if (!made) return (cachedBackglass = null);
  try {
    const { ctx } = made;
    const bg = ctx.createLinearGradient(0, 0, 0, bh);
    bg.addColorStop(0, "#0a0810");
    bg.addColorStop(1, "#140b1a");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, bw, bh);
    // Vault vault-room perspective: gold bars stacked in rows receding to a lit doorway.
    ctx.save();
    const door = ctx.createRadialGradient(bw / 2, bh * 0.52, 10, bw / 2, bh * 0.52, bh * 0.55);
    door.addColorStop(0, "rgba(255,214,120,0.9)");
    door.addColorStop(0.35, "rgba(160,96,24,0.45)");
    door.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = door;
    ctx.fillRect(0, 0, bw, bh);
    ctx.restore();
    // Twin vault doors swung open at either side.
    for (const side of [-1, 1] as const) {
      const cx = bw / 2 + side * bw * 0.33, cy = bh * 0.5, R = bh * 0.36;
      const steel = ctx.createRadialGradient(cx - R * 0.3, cy - R * 0.3, 4, cx, cy, R);
      steel.addColorStop(0, "#4b515e");
      steel.addColorStop(1, "#14161c");
      ctx.fillStyle = steel;
      ctx.beginPath();
      ctx.ellipse(cx, cy, R * 0.62, R, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = GOLD;
      ctx.lineWidth = 10;
      ctx.stroke();
      ctx.lineWidth = 6;
      for (let i = 0; i < 5; i += 1) {
        const a = (i / 5) * Math.PI * 2 - Math.PI / 2;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + Math.cos(a) * R * 0.3, cy + Math.sin(a) * R * 0.48);
        ctx.stroke();
      }
    }
    // Gold bar stacks.
    for (let row = 0; row < 3; row += 1) {
      for (let i = 0; i < 6 - row; i += 1) {
        const w = bw * 0.05, h = bh * 0.06;
        const x = bw / 2 - ((6 - row) * w * 1.05) / 2 + i * w * 1.05;
        const y = bh * 0.86 - row * h * 1.05;
        const g = ctx.createLinearGradient(x, y, x, y + h);
        g.addColorStop(0, "#ffe7a0");
        g.addColorStop(1, "#a86f1c");
        ctx.fillStyle = g;
        ctx.fillRect(x, y, w, h);
      }
    }
    // Title.
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `900 ${Math.round(bh * 0.2)}px serif`;
    ctx.lineWidth = 14;
    ctx.strokeStyle = "#3a0b33";
    ctx.strokeText("VAULT BREAKERS", bw / 2, bh * 0.3);
    const title = ctx.createLinearGradient(0, bh * 0.2, 0, bh * 0.4);
    title.addColorStop(0, "#fff1b8");
    title.addColorStop(0.5, GOLD);
    title.addColorStop(1, "#9a6a1e");
    ctx.fillStyle = title;
    ctx.fillText("VAULT BREAKERS", bw / 2, bh * 0.3);
    ctx.font = `700 ${Math.round(bh * 0.06)}px serif`;
    ctx.fillStyle = CYAN;
    ctx.fillText("CRACK THE BANKS  \u2022  OPEN THE VAULT  \u2022  MULTIBALL", bw / 2, bh * 0.47);
    // Neon frame.
    ctx.strokeStyle = MAGENTA;
    ctx.lineWidth = 8;
    roundRect(ctx, 18, 18, bw - 36, bh - 36, 30);
    ctx.stroke();
    ctx.strokeStyle = GOLD;
    ctx.lineWidth = 4;
    roundRect(ctx, 34, 34, bw - 68, bh - 68, 24);
    ctx.stroke();
    cachedBackglass = handleFor(made.canvas);
  } catch {
    cachedBackglass = null;
  }
  return cachedBackglass;
}
