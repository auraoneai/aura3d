// Re-derives the hero mech sockets from the idol GLB vertices and asserts src/scene.ts SOCKETS match (so a part
// swap or re-normalisation that moves a hardpoint fails here instead of floating an arm in a frame).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { orderedEulerToQuat } from "../../../../packages/engine/src/agent-api/nodes/physics-core";
import { pitchAfter, quatToEulerZYX, rotateVec, type Quat } from "../../src/mechPose";
import { ARM_HANG, ARM_OUTBOARD, SOCKETS } from "../../src/scene";

type V = [number, number, number];
const DIR = new URL("../../assets/idol/", import.meta.url);

function vertices(key: string): V[] {
  const b = readFileSync(new URL(`${key}.glb`, DIR));
  const jl = b.readUInt32LE(12);
  const j = JSON.parse(b.toString("utf8", 20, 20 + jl));
  const bin = 20 + jl + 8;
  const out: V[] = [];
  for (const m of j.meshes) for (const p of m.primitives) {
    const a = j.accessors[p.attributes.POSITION];
    const bv = j.bufferViews[a.bufferView];
    const off = bin + (bv.byteOffset ?? 0) + (a.byteOffset ?? 0);
    const st = bv.byteStride ?? 12;
    for (let i = 0; i < a.count; i += 1) out.push([b.readFloatLE(off + i * st), b.readFloatLE(off + i * st + 4), b.readFloatLE(off + i * st + 8)]);
  }
  return out;
}
const mean = (q: V[]): V => [0, 1, 2].map((k) => q.reduce((s, p) => s + p[k]!, 0) / q.length) as V;
const norm = (v: V): V => { const n = Math.hypot(...v); return v.map((x) => x / n) as V; };
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
function fromTo(a: V, b: V): Quat { a = norm(a); b = norm(b); const c = cross(a, b); const w = 1 + a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; const n = Math.hypot(c[0], c[1], c[2], w); return [c[0] / n, c[1] / n, c[2] / n, w / n]; }
function principal(p: V[]): { hub: V; tip: V } {
  const c = mean(p);
  const C = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const q of p) for (let i = 0; i < 3; i += 1) for (let k = 0; k < 3; k += 1) C[i]![k]! += (q[i]! - c[i]!) * (q[k]! - c[k]!);
  let v: V = [1, 1, 1];
  for (let it = 0; it < 200; it += 1) v = norm([0, 1, 2].map((i) => C[i]![0]! * v[0] + C[i]![1]! * v[1] + C[i]![2]! * v[2]) as V);
  const t = p.map((q) => (q[0] - c[0]) * v[0] + (q[1] - c[1]) * v[1] + (q[2] - c[2]) * v[2]);
  const s = [...t].sort((a, b) => a - b);
  const lo = s[Math.floor(0.02 * s.length)]!, hi = s[Math.floor(0.98 * s.length)]!, L = hi - lo;
  const a = mean(p.filter((_, i) => t[i]! >= lo && t[i]! <= lo + L * 0.15));
  const b = mean(p.filter((_, i) => t[i]! >= hi - L * 0.15 && t[i]! <= hi));
  return a[1] > b[1] ? { hub: a, tip: b } : { hub: b, tip: a };
}

describe("mech hangar measured sockets", () => {
  const legs = vertices("mechLegs");
  const torso = vertices("mechTorso");
  const deck = mean(legs.filter((p) => p[1] > 2.0));
  const waist = mean(torso.filter((p) => p[1] < 0.12));
  const column = legs.filter((p) => Math.abs(p[0]) < 0.3 && Math.abs(p[2] - deck[2]) < 0.3 && p[1] > 1.6).map((p) => p[1]).sort((a, b) => a - b);
  const seatY = column[Math.floor(column.length * 0.5)]!;
  const torsoPos: V = [deck[0] - waist[0], seatY, deck[2] - waist[2]];

  it("seats the torso waist ring on the legs' hip deck", () => {
    SOCKETS.torso.position.forEach((v, i) => expect(v).toBeCloseTo(torsoPos[i]!, 2));
  });

  for (const [socket, key, side] of [["armLeft", "mechArmLeft", 1], ["armRight", "mechArmRight", -1]] as const) {
    it(`${socket}: shoulder hub lands outboard of the torso hardpoint and the arm hangs down-forward`, () => {
      const hardpoint = mean(torso.filter((p) => side * p[0] > 0.75));
      const target: V = [torsoPos[0] + hardpoint[0] + side * ARM_OUTBOARD, torsoPos[1] + hardpoint[1], torsoPos[2] + hardpoint[2]];
      const { hub, tip } = principal(vertices(key));
      const q = fromTo([tip[0] - hub[0], tip[1] - hub[1], tip[2] - hub[2]], [side * ARM_HANG[0], ARM_HANG[1], ARM_HANG[2]]);
      SOCKETS[socket].quaternion.forEach((v, i) => expect(v).toBeCloseTo(q[i]!, 2));
      const hubWorld = rotateVec(SOCKETS[socket].quaternion, hub).map((v, i) => v + SOCKETS[socket].position[i]!);
      hubWorld.forEach((v, i) => expect(v).toBeCloseTo(target[i]!, 1));
      const tipWorld = rotateVec(SOCKETS[socket].quaternion, tip).map((v, i) => v + SOCKETS[socket].position[i]!);
      expect(tipWorld[1]).toBeLessThan(hubWorld[1]!); // hangs, does not point up
      expect(Math.sign(tipWorld[0]!)).toBe(side); // on its own side of the body
    });
  }

  it("quatToEulerZYX round-trips through the engine's ZYX Euler convention", () => {
    for (const raw of [SOCKETS.armLeft.quaternion, SOCKETS.armRight.quaternion, pitchAfter(SOCKETS.armRight.quaternion, 0.65)]) {
      const n = Math.hypot(...raw);
      const q = raw.map((v) => v / n) as unknown as Quat;
      const back = orderedEulerToQuat(quatToEulerZYX(q), "ZYX");
      const sign = Math.sign(back[3] * q[3] + back[0] * q[0] + back[1] * q[1] + back[2] * q[2]) || 1;
      back.forEach((v, i) => expect(v * sign).toBeCloseTo(q[i]!, 5));
    }
  });
});

describe("mech hangar part sizing", () => {
  it("each socketed part mounts fitted to its measured source size (robust to optimised root transforms)", async () => {
    const { PART_MAX_DIM } = await import("../../src/scene");
    for (const [socket, key] of [["legs", "mechLegs"], ["torso", "mechTorso"], ["armLeft", "mechArmLeft"], ["armRight", "mechArmRight"]] as const) {
      const p = vertices(key);
      const size = [0, 1, 2].map((k) => Math.max(...p.map((v) => v[k]!)) - Math.min(...p.map((v) => v[k]!)));
      expect(Math.max(...size)).toBeCloseTo(PART_MAX_DIM[socket], 2);
      expect(Math.min(...p.map((v) => v[1]))).toBeCloseTo(0, 3); // grounded at y 0, so fit keeps the socket frame
    }
  });
});
